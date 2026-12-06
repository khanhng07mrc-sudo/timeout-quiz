import { Server as SocketIOServer, Socket } from "socket.io";
import { AsyncLocalStorage } from "async_hooks";
import { prisma } from "./prisma";
import { ensureQuizBankExists } from "./quiz-bank-seeder";
import { MAGIC_WHEEL_PRESET_BANKS, DEFAULT_OFFLINE_BANK } from "./offline-storage";
import { getOfflineRoom } from "./olympia/offline-room-store";
import {
  ClientToServerEvents,
  ServerToClientEvents,
  RoomState,
  TeamState,
  PlayerState,
  QuestionState,
  CardType,
  CARD_METADATA,
  TeamRevealSummary,
  ScoreUpdate,
  BloomLevel,
  getBloomLevelFromPoints,
  quantizeOlympiaTimeLimit,
  getBuzzedAnswerTimeLimit,
  getStandardQuestionTimeLimit,
  GamePreparePayload,
  TournamentMatch,
  TournamentState,
  MagicWheelState,
  MagicWheelSector,
  MagicWheelPuzzle,
  MagicWheelPuzzleType,
  CrosswordWordItem,
  GridCell,
  GridCaroState,
  DiceTile,
  DiceRaceState,
  TeamRaceProgress,
  TeamWager,
  WagerState,
  MysteryQuestState,
  MysteryMiniGameType,
  GameIntermissionPayload,
  GameMode,
  TeamMode,
} from "@/types";
import {
  generateMagicWheelSectors,
  calculateSpinDestination,
  normalizeVietnameseBaseLetter,
  isVietnameseAlphabetLetter,
  checkLetterInSecretPhrase,
  checkLetterInCrossword,
  validateCrosswordSolve,
  validateCrosswordLayout,
  isPuzzleFullyRevealed,
  matchWholeSecretPhrase,
  DEFAULT_MAGIC_WHEEL_PUZZLES,
  BASE_24_SECTORS,
  buildMagicWheelMatchPuzzles,
  detectQuizBankLanguage,
  calculateSpecialRoundAllowedLetters,
  generateFlexibleMCCommentary,
  MagicWheelOperationMode,
  hasRemainingConsonants,
  checkNoMoreConsonants,
  validateSameLetterPhrase,
  ENGLISH_BONUS_ROUND_GIVEN_LETTERS,
  ENGLISH_BONUS_ROUND_PICKABLE_CONSONANTS,
  ENGLISH_BONUS_ROUND_PICKABLE_VOWELS,
  applyBonusRoundGivenLetters,
} from "./game-engine/magic-wheel";
import { computePointsAwarded, computeTeamQuestionScore, computeStealAmount, normalizeToThreeLevels, calculateItemIRTMetrics } from "./game-engine/scoring";
import { generateBalancedDiceTiles, handleDiceRaceLanding } from "./game-engine/dice-race";
import {
  generateMysteryStageForTurn,
  handleFlipCard,
  handleCashOut,
  normalizeMiniGameType,
  handleMemoryPairsSecondChanceDecision,
  handleChooseStealTarget,
  handleOneShotDoorsDecision,
  handleTarotRedraw,
  handleTarotConfirmKeep,
  handlePushYourLuckUsePeek,
  handleTarotProphecyDecision,
  synchronizeMysteryStageWithQuestionPoints,
  getPerkType,
  handleAncientTarotSpinWheel,
  handleAncientTarotGambleDecision,
  startSurvivalPenaltyMinigame,
  getInitialMemoryPairsState,
} from "./game-engine/mystery-quest";
import { generatePrivateTeamNotices } from "./game-engine/mystery-quest-notices";
import { isPowerupAllowedForMode, isSharedPowerup, DEFAULT_SHARED_POWERUP_PROBABILITY } from "./game-engine/powerups";
import { allocateQuestionsForMatch, calculateModeDerivedConfig } from "./game-engine/question-allocator";
import { shuffleArray, getTargetTotalQuestions } from "./utils";
import { verifyAdminToken, sanitizePlayerName } from "./security";
import { checkPlayerJoinLimit, checkActionDebounce, MAX_PLAYERS_PER_ROOM } from "./rate-limiter";
import { getBroadTopic } from "./topics";
import {
  roomTieBreakers,
  cleanupTieBreaker,
  checkAndTriggerTieBreakerIfTied,
  handleTieBreakerBuzz,
  handleTieBreakerAnswer,
  handleTieBreakerLuckyPick,
  launchTieBreakerQuestion,
  launchTieBreakerLuckyDraw,
} from "./game-engine/tie-breaker";
import {
  evaluateAnswerCorrectness,
  normalizeTextForComparison,
  matchFillBlankText,
  matchTrueFalseText,
} from "./game-engine/evaluator";

type IO = SocketIOServer<ClientToServerEvents, ServerToClientEvents>;
type Sock = Socket<ClientToServerEvents, ServerToClientEvents>;

interface ActiveTeamCard {
  cardId: string;
  type: CardType;
  usedByPlayerId: string;
  usedByPlayerName: string;
  teamId: string;
  targetTeamId?: string;
  appliedAt: number;
}

interface RoomPrepareState {
  type: "STARTING" | "PREPARE";
  questionIndex: number;
  totalQuestions: number;
  targetTimestamp: number;
  timer?: NodeJS.Timeout;
  skipCallback?: () => void;
  preparePayload?: GamePreparePayload;
  remainingMs?: number;
}

let globalIO: IO | undefined;
const pendingDisconnects = new Map<string, NodeJS.Timeout>(); // playerId -> timeout for graceful reconnect

// In-memory session store
interface CachedPlayerSession {
  playerId: string;
  playerName: string;
  roomId: string;
  roomCode: string;
  teamId?: string;
  teamName?: string;
  roomMode?: GameMode;
  teamMode?: TeamMode;
}
const socketPlayerSessions = new Map<string, CachedPlayerSession>(); // socketId -> session
const playerSessions = new Map<string, CachedPlayerSession>(); // playerId -> session

// Fair Reaction Buzzer Arbitration
interface BuzzCandidate {
  teamId: string;
  teamName: string;
  playerId: string;
  playerName: string;
  clientBuzzedAt: number;
  receivedAt: number;
  socket: Sock;
  mode: "BUZZ" | "BOUNCEBACK";
}
const roomBuzzArbitration = new Map<string, { timer: NodeJS.Timeout; candidates: BuzzCandidate[]; deadline: number }>(); // qKey -> arbitration window
const roomBuzzWindowOpenedAt = new Map<string, number>(); // qKey -> timestamp when buzz window unlocked
const roomStealOpenedAt = new Map<string, number>(); // qKey -> timestamp when steal window opened
const roomStealEndsAt = new Map<string, number>(); // qKey -> timestamp when steal window ends
const roomQuestionStartedAt = new Map<string, number>(); // roomId -> timestamp when question answering timer started (ms)

const playerSockets = new Map<string, string>(); // socketId -> playerId
const adminSockets = new Map<string, string>(); // socketId -> roomId
const displaySockets = new Map<string, string>(); // socketId -> roomId
const roomCodeCache = new Map<string, string>(); // roomId -> roomCode (fast lookup)
const roomTeamsCache = new Map<string, Array<{ id: string; name: string }>>(); // roomId -> teams cache (zero-latency buzz)
const roomTimers = new Map<string, NodeJS.Timeout>(); // roomId -> timer
const roomRemainingTimes = new Map<string, number>(); // roomId -> remaining seconds
const roomTimerEndsAt = new Map<string, number>(); // roomId -> endsAt timestamp (epoch ms)
const roomQuestionTeamCards = new Map<string, Map<string, ActiveTeamCard[]>>(); // qKey -> Map(teamId -> ActiveTeamCard[])
const roomFrozenTeams = new Map<string, Set<string>>(); // qKey -> Set(teamId)
const roomFiftyFifty = new Map<string, Map<string, string[]>>(); // qKey -> Map(teamId -> hiddenOptionIds[])
const roomQuestionProcessed = new Set<string>(); // qKey to prevent double team scoring
const roomQuestionScoresCache = new Map<string, {
  teamScoresUpdates: ScoreUpdate[];
  teamSummaries: TeamRevealSummary[];
  roomAccuracy: number;
  rarityBonusPercent: number;
  effectiveDifficulty?: number;
  itemDiscrimination?: number;
}>();
const roomSandboxActiveTeam = new Map<string, string>(); // roomId -> active human teamId in sandbox
const roomPrepareStates = new Map<string, RoomPrepareState>(); // roomId -> preparation countdown state

// Mode-specific in-memory states
const roomPrimaryTeams = new Map<string, { teamId: string; teamName: string }>(); // qKey -> primaryTeam in BOUNCEBACK
const roomStealPhase = new Map<string, boolean>(); // qKey -> whether 5s steal buzz window is open
const roomStealBuzzed = new Map<string, { teamId: string; teamName: string; playerId: string; playerName: string }>(); // qKey -> steal buzz
const roomStealTimer = new Map<string, NodeJS.Timeout>(); // qKey -> 5s buzzer timer
const roomBuzzFirst = new Map<string, { teamId: string; teamName: string; playerId: string; playerName: string; attemptNumber: number; multiplier: number }>(); // qKey -> first buzz in BUZZ mode
const roomBuzzUnlocked = new Map<string, boolean>(); // qKey -> whether buzzer is unlocked in BUZZ mode
const roomBuzzDelayTimers = new Map<string, NodeJS.Timeout>(); // qKey -> delay timer for auto buzzer unlock
const roomBuzzAttemptOrder = new Map<string, Array<{ teamId: string; teamName: string; playerId: string; playerName: string; attemptNumber: number }>>(); // qKey -> ordered list of buzz attempts (attempt 1,2,3)
const roomBuzzWindowTimers = new Map<string, NodeJS.Timeout>(); // qKey -> 5s buzz window countdown timer
const roomBuzzWindowEndsAt = new Map<string, number>(); // qKey -> when the 5s buzz window expires
const roomBuzzWindowRemaining = new Map<string, number>(); // qKey -> remaining ms in 5s buzz window
const roomBuzzDisqualified = new Map<string, Set<string>>(); // qKey -> set of teamIds who answered wrong in this question
const roomBuzzAnsweringTimers = new Map<string, NodeJS.Timeout>(); // qKey -> 5s answering timer
const roomBuzzAutoRevealTimers = new Map<string, NodeJS.Timeout>(); // qKey -> auto reveal timer after 2s
const roomTotalActorsCache = new Map<string, number>(); // roomId -> cached total actors (teams or players) for 0ms buzz window openings

// New Game Modes in-memory stores
const roomTournaments = new Map<string, TournamentState>();
const roomMagicWheels = new Map<string, MagicWheelState>();
const roomTossUpBuzzLocks = new Map<string, { teamId: string; timestamp: number }>();
const roomTossUpPendingBuzz = new Set<string>();
const roomTossUpAnswerTimers = new Map<string, NodeJS.Timeout>();
const roomTossUpTickTimers = new Map<string, NodeJS.Timeout>();
const roomTossUpFirstTimers = new Map<string, NodeJS.Timeout>();
const roomLastAdvanceTimestamps = new Map<string, number>();
const roomGridCaros = new Map<string, GridCaroState>();
const roomDiceRaces = new Map<string, DiceRaceState>();
const roomWagers = new Map<string, WagerState>();
const roomMysteryQuests = new Map<string, MysteryQuestState>();
const roomTarotPendingScores = new Map<string, Array<{ teamId: string; delta: number }>>();
const roomUsedQuestions = new Map<string, Set<string>>(); // roomId -> Set(questionId)
const roomWagerTimers = new Map<string, NodeJS.Timeout>(); // roomId -> wager timer
const roomWagerAutoLaunchTimers = new Map<string, NodeJS.Timeout>(); // roomId -> auto launch timer after wager ends
const roomGridTimers = new Map<string, NodeJS.Timeout>(); // roomId -> preview timer
const roomActiveQuestions = new Map<string, QuestionState>(); // roomId -> active question
const roomRevealPayloads = new Map<string, any>(); // roomId -> active reveal payload for reconnect recovery
const roomIntermissions = new Map<string, GameIntermissionPayload>(); // roomId -> current intermission state
const roomIntermissionTimers = new Map<string, NodeJS.Timeout>(); // roomId -> auto-advance timer for intermission
const teamStreakMap = new Map<string, number>(); // teamId -> streak count
const playerStreakMap = new Map<string, number>(); // playerId -> streak count
const roomBouncebackSelectedPoints = new Map<string, 10 | 20 | 30>(); // qKey -> chosen point level
const roomFinalizedActors = new Map<string, Set<string>>(); // qKey -> set of actors who finalized
const roomSubmittedActors = new Map<string, Set<string>>(); // qKey -> set of actors who submitted at least once
const roomTeamImmunity = new Map<string, number>(); // roomId:teamId -> immuneUntilQuestionIndex
const roomSharedPowerupUsedInQuestion = new Map<string, boolean>(); // roomId -> whether a shared powerup (TIME_PLUS, SKIP) was used in current question
const inFlightPowerupCards = new Set<string>(); // cardId -> lock in-flight card use requests to prevent double spending
const inFlightAdminActions = new Set<string>(); // actionKey -> lock in-flight admin actions (e.g. admin:next) to prevent race conditions

// Classic Gold Rush Questions (Double Points)
const roomGoldQuestions = new Map<string, Set<string>>(); // roomId -> Set(questionId)

// Elimination Ghost Stats
interface EliminationGhostStat {
  ghostStreak: number;
  ghostTotalCorrect: number;
  ghostTotalAnswered: number;
  ghostTotalTimeSpent: number;
  ghostRoundAllCorrect: boolean;
  currentRoundCorrect: number;
  eliminatedAtStage?: number;
  eliminatedAtQuestion?: number;
  firstGhostStage?: number;
}
const roomEliminationGhostStats = new Map<string, Map<string, EliminationGhostStat>>(); // roomId -> Map(teamId -> stat)

function selectGoldQuestions(questions: any[]): Set<string> {
  const goldSet = new Set<string>();
  if (questions.length < 7) return goldSet;
  const count = Math.max(1, Math.floor(questions.length * 0.15));

  const highDiffIndices: number[] = [];
  const otherIndices: number[] = [];

  questions.forEach((q, idx) => {
    const isHigh = q.points === 30 || ["APPLY", "ANALYZE", "EVALUATE", "CREATE"].includes(q.bloomLevel);
    if (isHigh) {
      highDiffIndices.push(idx);
    } else {
      otherIndices.push(idx);
    }
  });

  const candidates = [...highDiffIndices, ...otherIndices.reverse()];
  for (const idx of candidates) {
    if (goldSet.size >= count) break;
    goldSet.add(questions[idx].id);
  }
  return goldSet;
}

/**
 * Snapshot & Recovery helpers (Solution 2):
 * Tự động sao lưu và khôi phục trạng thái bàn cờ (Grid Caro, Dice, Wager, Tournament, Ghost Stats) vào Database.
 */
async function persistGameStateSnapshot(roomId: string) {
  try {
    const room = await prisma.room.findUnique({ where: { id: roomId }, select: { config: true } });
    if (!room) return;
    const currentConfig = (room.config as any) || {};
    const snapshot: any = {};
    if (roomGridCaros.has(roomId)) snapshot.gridCaroState = roomGridCaros.get(roomId);
    if (roomDiceRaces.has(roomId)) snapshot.diceRaceState = roomDiceRaces.get(roomId);
    if (roomWagers.has(roomId)) snapshot.wagerState = roomWagers.get(roomId);
    if (roomMysteryQuests.has(roomId)) snapshot.mysteryQuestState = roomMysteryQuests.get(roomId);
    if (roomTournaments.has(roomId)) snapshot.tournamentState = roomTournaments.get(roomId);
    if (roomMagicWheels.has(roomId)) snapshot.magicWheelState = roomMagicWheels.get(roomId);
    if (roomActiveQuestions.has(roomId)) snapshot.activeQuestion = roomActiveQuestions.get(roomId);
    if (roomUsedQuestions.has(roomId)) {
      snapshot.usedQuestions = Array.from(roomUsedQuestions.get(roomId)!);
    }
    if (roomEliminationGhostStats.has(roomId)) {
      snapshot.ghostStats = Array.from(roomEliminationGhostStats.get(roomId)!.entries());
    }
    await prisma.room.update({
      where: { id: roomId },
      data: { config: { ...currentConfig, gameStateSnapshot: snapshot } },
    });
  } catch (err) {
    console.error("[persistGameStateSnapshot] Error:", err);
  }
}

function restoreGameStateSnapshot(room: any) {
  if (!room) return;
  try {
    const snapshot = (room.config as any)?.gameStateSnapshot;
    if (!snapshot) return;

    if (snapshot.gridCaroState && !roomGridCaros.has(room.id)) {
      roomGridCaros.set(room.id, snapshot.gridCaroState);
    }
    if (snapshot.diceRaceState && !roomDiceRaces.has(room.id)) {
      roomDiceRaces.set(room.id, snapshot.diceRaceState);
    }
    if (snapshot.wagerState && !roomWagers.has(room.id)) {
      roomWagers.set(room.id, snapshot.wagerState);
    }
    if (snapshot.mysteryQuestState && !roomMysteryQuests.has(room.id)) {
      roomMysteryQuests.set(room.id, snapshot.mysteryQuestState);
    }
    if (snapshot.tournamentState && !roomTournaments.has(room.id)) {
      roomTournaments.set(room.id, snapshot.tournamentState);
    }
    if (snapshot.magicWheelState && !roomMagicWheels.has(room.id)) {
      roomMagicWheels.set(room.id, snapshot.magicWheelState);
    }
    if (snapshot.activeQuestion && !roomActiveQuestions.has(room.id)) {
      roomActiveQuestions.set(room.id, snapshot.activeQuestion);
    }
    if (Array.isArray(snapshot.usedQuestions) && !roomUsedQuestions.has(room.id)) {
      roomUsedQuestions.set(room.id, new Set<string>(snapshot.usedQuestions));
    }
    if (snapshot.ghostStats && !roomEliminationGhostStats.has(room.id)) {
      if (Array.isArray(snapshot.ghostStats)) {
        roomEliminationGhostStats.set(room.id, new Map(snapshot.ghostStats));
      } else if (typeof snapshot.ghostStats === "object") {
        roomEliminationGhostStats.set(room.id, new Map(Object.entries(snapshot.ghostStats)));
      }
    }
  } catch (err) {
    console.warn("[restoreGameStateSnapshot] Error restoring snapshot:", err);
  }
}

export function isSandboxRoomEntity(room: any): boolean {
  if (!room) return false;
  return Boolean(
    room.name?.includes("Sandbox") ||
    room.name?.startsWith("[Sandbox]") ||
    (room.config as any)?.isSandbox ||
    room.code?.startsWith("sb_") ||
    roomSandboxActiveTeam.has(room.id)
  );
}

export function canPlayerActForTurn(player: any, questState: any, room: any): boolean {
  if (!questState?.currentTurnTeamId) return false;
  if (player?.teamId === questState.currentTurnTeamId) return true;
  if (isSandboxRoomEntity(room)) return true;
  if (player?.id?.startsWith("sb_") || player?.name?.includes("Tester")) return true;
  return false;
}

// In-memory Mutex locks to ensure strictly serialized score updates per team/player
const teamScoreLocks = new Map<string, Promise<void>>();
const playerScoreLocks = new Map<string, Promise<void>>();
const submissionLocks = new Map<string, Promise<void>>();

/**
 * Áp dụng thay đổi điểm số cho Đội, đảm bảo quy định:
 * "Điểm số của các đội xuyên suốt cuộc chơi luôn >= 0, nếu có một phép trừ có thể khiến điểm về âm, hệ thống chuyển điểm về 0 thay vì âm."
 * Được bọc trong Mutex + Prisma Transaction để triệt tiêu hoàn toàn Race Condition mất điểm khi nhiều máy nộp bài cùng lúc.
 */
async function applyScoreDeltaToTeam(
  teamId: string,
  delta: number
): Promise<{ oldScore: number; newScore: number; effectiveDelta: number }> {
  while (teamScoreLocks.has(teamId)) {
    try {
      await teamScoreLocks.get(teamId);
    } catch {}
  }

  let resolveLock!: () => void;
  const lockPromise = new Promise<void>((res) => { resolveLock = res; });
  teamScoreLocks.set(teamId, lockPromise);

  try {
    return await prisma.$transaction(async (tx) => {
      const current = await tx.team.findUnique({ where: { id: teamId }, select: { score: true } });
      const oldScore = current?.score ?? 0;
      const newScore = Math.max(0, oldScore + delta);
      const effectiveDelta = newScore - oldScore;
      await tx.team.update({
        where: { id: teamId },
        data: { score: newScore },
      });
      return { oldScore, newScore, effectiveDelta };
    });
  } finally {
    teamScoreLocks.delete(teamId);
    resolveLock();
  }
}

/**
 * Áp dụng thay đổi điểm số cho Thí sinh cá nhân, đảm bảo quy định điểm số luôn >= 0.
 * Được bọc trong Mutex + Prisma Transaction chống Race Condition.
 */
async function applyScoreDeltaToPlayer(
  playerId: string,
  delta: number
): Promise<{ oldScore: number; newScore: number; effectiveDelta: number }> {
  while (playerScoreLocks.has(playerId)) {
    try {
      await playerScoreLocks.get(playerId);
    } catch {}
  }

  let resolveLock!: () => void;
  const lockPromise = new Promise<void>((res) => { resolveLock = res; });
  playerScoreLocks.set(playerId, lockPromise);

  try {
    return await prisma.$transaction(async (tx) => {
      const current = await tx.player.findUnique({ where: { id: playerId }, select: { score: true } });
      const oldScore = current?.score ?? 0;
      const newScore = Math.max(0, oldScore + delta);
      const effectiveDelta = newScore - oldScore;
      await tx.player.update({
        where: { id: playerId },
        data: { score: newScore },
      });
      return { oldScore, newScore, effectiveDelta };
    });
  } finally {
    playerScoreLocks.delete(playerId);
    resolveLock();
  }
}

/**
 * Lấy câu hỏi tiếp theo đảm bảo KHÔNG BAO GIỜ bị lặp lại ở tất cả các mode.
 * Theo quy tắc: Nếu hết câu hỏi trong ngân hàng đề mà chưa ai về đích, hoặc không dùng hết ô,
 * thì dừng luôn cuộc chơi và tính hạng luôn (tuyệt đối không lặp lại câu hỏi cũ).
 */
function getNextUniqueQuestion(
  roomId: string,
  rawQuestions: any[],
  preferredIndex?: number,
  targetPoints?: number
): { question: any; index: number } | null {
  if (!rawQuestions || rawQuestions.length === 0) return null;

  let usedSet = roomUsedQuestions.get(roomId);
  if (!usedSet) {
    usedSet = new Set<string>();
    roomUsedQuestions.set(roomId, usedSet);
  }

  // Nếu tất cả câu hỏi trong ngân hàng đề đã được hỏi hết -> dừng luôn cuộc chơi, không lặp lại
  if (usedSet.size >= rawQuestions.length) {
    return null;
  }

  // 1. Thử lấy câu hỏi theo preferredIndex nếu câu đó chưa từng được dùng
  if (preferredIndex !== undefined && preferredIndex >= 0 && preferredIndex < rawQuestions.length) {
    const candidate = rawQuestions[preferredIndex];
    if (candidate && !usedSet.has(candidate.id)) {
      usedSet.add(candidate.id);
      if (targetPoints) {
        candidate.points = targetPoints;
        candidate.bloomLevel = getBloomLevelFromPoints(targetPoints);
      }
      return { question: candidate, index: preferredIndex };
    }
  }

  // 2. Nếu có targetPoints (đồng nhất điểm theo vòng), ưu tiên tìm câu hỏi trong kho khớp mức điểm này trước!
  if (targetPoints) {
    for (let i = 0; i < rawQuestions.length; i++) {
      const candidate = rawQuestions[i];
      if (!usedSet.has(candidate.id)) {
        const normPts = normalizeToThreeLevels(candidate.points || 10);
        if (normPts === targetPoints) {
          usedSet.add(candidate.id);
          candidate.points = targetPoints;
          candidate.bloomLevel = getBloomLevelFromPoints(targetPoints);
          return { question: candidate, index: i };
        }
      }
    }
  }

  // 3. Tìm câu hỏi đầu tiên chưa được sử dụng theo thứ tự của bộ đề
  for (let i = 0; i < rawQuestions.length; i++) {
    const candidate = rawQuestions[i];
    if (!usedSet.has(candidate.id)) {
      usedSet.add(candidate.id);
      if (targetPoints) {
        candidate.points = targetPoints;
        candidate.bloomLevel = getBloomLevelFromPoints(targetPoints);
      }
      return { question: candidate, index: i };
    }
  }

  // Không còn câu hỏi nào chưa sử dụng
  return null;
}

function startGridCaroPreview(ioInstance: IO, roomId: string, roomCode: string, durationSec: number = 5) {
  const gridState = roomGridCaros.get(roomId);
  if (!gridState) return;

  const prevTimer = roomGridTimers.get(roomId);
  if (prevTimer) clearInterval(prevTimer);

  gridState.previewActive = true;
  gridState.previewRemaining = durationSec;
  ioInstance.to(`room:${roomCode}`).emit("game:grid:update", gridState);

  let rem = durationSec;
  const pTimer = setInterval(() => {
    rem--;
    gridState.previewRemaining = rem;
    if (rem <= 0) {
      clearInterval(pTimer);
      roomGridTimers.delete(roomId);
      gridState.previewActive = false;
      gridState.previewRemaining = 0;
      ioInstance.to(`room:${roomCode}`).emit("game:grid:update", gridState);
    } else {
      ioInstance.to(`room:${roomCode}`).emit("game:grid:update", gridState);
    }
  }, 1000);
  roomGridTimers.set(roomId, pTimer);
}

function stopGridCaroPreview(ioInstance: IO, roomId: string, roomCode: string) {
  const gTimer = roomGridTimers.get(roomId);
  if (gTimer) {
    clearInterval(gTimer);
    roomGridTimers.delete(roomId);
  }
  const gridState = roomGridCaros.get(roomId);
  if (gridState) {
    gridState.previewActive = false;
    gridState.previewRemaining = 0;
    ioInstance.to(`room:${roomCode}`).emit("game:grid:update", gridState);
  }
}

async function assignDefaultWagerTeamIfNone(roomId: string, wagerState: WagerState) {
  if (!wagerState.lastWagerTeamId || !wagerState.wagerHistory || wagerState.wagerHistory.length === 0) {
    const teams = await prisma.team.findMany({ where: { roomId } });
    const activeTeams = teams.filter((t) => !t.isEliminated);
    const prevWagerTeamId = wagerState.previousQuestionWagerTeamId;
    const eligibleTeams = prevWagerTeamId && activeTeams.filter((t) => t.id !== prevWagerTeamId).length > 0
      ? activeTeams.filter((t) => t.id !== prevWagerTeamId)
      : activeTeams;

    const teamsGte10 = eligibleTeams.filter((t) => t.score >= 10);
    let pickedTeam: typeof activeTeams[0] | undefined;
    let assignedWager = 10;

    if (teamsGte10.length > 0) {
      pickedTeam = teamsGte10[Math.floor(Math.random() * teamsGte10.length)];
      assignedWager = 10;
    } else {
      const teams5 = eligibleTeams.filter((t) => t.score === 5);
      const pool5 = teams5.length > 0 ? teams5 : eligibleTeams.filter((t) => t.score > 0);
      if (pool5.length > 0) {
        pickedTeam = pool5[Math.floor(Math.random() * pool5.length)];
        assignedWager = Math.min(5, pickedTeam.score > 0 ? pickedTeam.score : 5);
      }
    }

    if (pickedTeam) {
      wagerState.currentHighestWager = assignedWager;
      wagerState.lastWagerTeamId = pickedTeam.id;
      wagerState.autoAssignedTeamId = pickedTeam.id;
      wagerState.autoAssignedTeamName = pickedTeam.name;
      wagerState.wagerHistory = [{
        order: 1,
        teamId: pickedTeam.id,
        teamName: pickedTeam.name,
        teamColor: pickedTeam.color,
        amount: assignedWager,
        timestamp: Date.now(),
      }];
      wagerState.teamWagers[pickedTeam.id] = {
        teamId: pickedTeam.id,
        teamName: pickedTeam.name,
        amount: assignedWager,
        submitted: true,
        order: 1,
      };
    }
  }
}

async function launchWagerQuestion(ioInstance: IO, roomId: string, _roomCode?: string) {
  const existingAutoTimer = roomWagerAutoLaunchTimers.get(roomId);
  if (existingAutoTimer) {
    clearTimeout(existingAutoTimer);
    roomWagerAutoLaunchTimers.delete(roomId);
  }

  const room = await prisma.room.findUnique({
    where: { id: roomId },
    include: { quizBank: { include: { questions: { orderBy: { order: "asc" } } } } },
  });
  if (!room || room.mode !== "WAGER" || room.status !== "PLAYING") return;
  const wagerState = roomWagers.get(room.id);
  if (!wagerState) return;

  const questions = room.quizBank?.questions ?? [];
  const q = questions[room.currentQuestion];
  if (!q) return;

  // Chuẩn hóa điểm câu hỏi về đúng quy chuẩn 10/20/30 điểm
  q.points = normalizeToThreeLevels(q.points || 10);

  wagerState.phase = "QUESTION_PERIOD";
  wagerState.questionReady = true;
  wagerState.autoLaunchCountdown = undefined;
  wagerState.baseQuestionPoints = q.points;
  const mult = wagerState.wagerMultiplierCap ?? 2.5;
  wagerState.maxBetCap = Math.floor(q.points * mult);

  const qKey = `${room.id}:${q.id}`;
  roomQuestionProcessed.delete(qKey);
  roomQuestionScoresCache.delete(qKey);

  let winningTeamName = wagerState.autoAssignedTeamName || "Đội cược";
  if (wagerState.lastWagerTeamId) {
    const teamObj = await prisma.team.findUnique({ where: { id: wagerState.lastWagerTeamId } });
    if (teamObj) winningTeamName = teamObj.name;
  }

  const answerMethod = (room.config as any)?.answerMethod ?? "DEVICE";
  const isDeviceAnswer = answerMethod === "DEVICE";
  const bloomLevel = getBloomLevelFromPoints(q.points);
  const effectiveTimeLimit = isDeviceAnswer ? getStandardQuestionTimeLimit(q) : quantizeOlympiaTimeLimit(q.points, q.timeLimit);
  const questionState = buildQuestionState(q, {
    bloomLevel,
    answerMethod,
    wagerPhase: "QUESTION_PERIOD",
    primaryTeamId: wagerState.lastWagerTeamId,
    primaryTeamName: winningTeamName,
  });
  questionState.question.points = q.points;
  questionState.timeLimit = effectiveTimeLimit;
  questionState.question.timeLimit = effectiveTimeLimit;

  const autoTimer = (room.config as any)?.autoTimerStart ?? false;
  if (autoTimer) {
    questionState.timerPending = false;
    questionState.timerStarted = true;
    startQuestionTimer(ioInstance, room.code, room.id, q.id, effectiveTimeLimit);
  } else {
    questionState.timerPending = true;
    questionState.timerStarted = false;
  }
  roomActiveQuestions.set(room.id, questionState);

  ioInstance.to(`room:${room.code}`).emit("game:question", questionState);
  ioInstance.to(`room:${room.code}:admin`).emit("admin:question:data", {
    questionId: q.id,
    options: q.options,
    answer: q.answer,
    type: q.type,
    explanation: q.hint || (q as any).explanation,
  });
  ioInstance.to(`room:${room.code}`).emit("game:wager:update", wagerState);
}

function scheduleWagerAutoLaunch(ioInstance: IO, roomId: string, roomCode: string) {
  const existingAutoTimer = roomWagerAutoLaunchTimers.get(roomId);
  if (existingAutoTimer) {
    clearTimeout(existingAutoTimer);
  }
  const timer = setTimeout(async () => {
    roomWagerAutoLaunchTimers.delete(roomId);
    await launchWagerQuestion(ioInstance, roomId, roomCode);
  }, 2500);
  roomWagerAutoLaunchTimers.set(roomId, timer);
}

function checkCanAnyTeamBet(
  allTeams: { id: string; score: number; isEliminated?: boolean }[],
  wagerState: WagerState,
  nextMinOption: number
): boolean {
  if (wagerState.maxBetCap && nextMinOption > wagerState.maxBetCap) {
    return false;
  }
  return allTeams.some((t) => {
    if (t.isEliminated) return false;
    if (wagerState.previousQuestionWagerTeamId && t.id === wagerState.previousQuestionWagerTeamId) {
      return false;
    }
    if (wagerState.lastWagerTeamId === t.id && wagerState.autoAssignedTeamId !== t.id) {
      return false;
    }
    return t.score >= nextMinOption;
  });
}

async function lockWagerAndScheduleAutoLaunch(
  ioInstance: IO,
  roomId: string,
  roomCode: string,
  wagerState: WagerState
) {
  const existingTimer = roomWagerTimers.get(roomId);
  if (existingTimer) {
    clearInterval(existingTimer);
    clearTimeout(existingTimer);
    roomWagerTimers.delete(roomId);
  }
  await assignDefaultWagerTeamIfNone(roomId, wagerState);
  wagerState.phase = "QUESTION_PERIOD";
  wagerState.questionReady = false;
  wagerState.wagerTimeRemaining = 0;
  ioInstance.to(`room:${roomCode}`).emit("game:wager:update", wagerState);
  scheduleWagerAutoLaunch(ioInstance, roomId, roomCode);
}

function startWager15sCountdown(ioInstance: IO, roomId: string, roomCode: string, duration?: number) {
  const existingTimer = roomWagerTimers.get(roomId);
  if (existingTimer) {
    clearInterval(existingTimer);
    clearTimeout(existingTimer);
    roomWagerTimers.delete(roomId);
  }

  const existingAutoLaunch = roomWagerAutoLaunchTimers.get(roomId);
  if (existingAutoLaunch) {
    clearTimeout(existingAutoLaunch);
    roomWagerAutoLaunchTimers.delete(roomId);
  }

  const wagerState = roomWagers.get(roomId);
  if (!wagerState) return;

  const wagerTime = duration && duration > 0 ? duration : 15;
  wagerState.wagerSubPhase = "MAIN_15S";
  wagerState.wagerTimeRemaining = wagerTime;
  wagerState.wagerTimeTotal = wagerTime;
  ioInstance.to(`room:${roomCode}`).emit("game:wager:update", wagerState);

  let wRem = wagerTime;
  const wTimer = setInterval(async () => {
    wRem--;
    wagerState.wagerTimeRemaining = wRem;
    if (wRem <= 0) {
      clearInterval(wTimer);
      roomWagerTimers.delete(roomId);
      await assignDefaultWagerTeamIfNone(roomId, wagerState);
      wagerState.phase = "QUESTION_PERIOD";
      wagerState.questionReady = false;
      wagerState.wagerTimeRemaining = 0;
      ioInstance.to(`room:${roomCode}`).emit("game:wager:update", wagerState);
      scheduleWagerAutoLaunch(ioInstance, roomId, roomCode);
    } else {
      ioInstance.to(`room:${roomCode}`).emit("game:wager:update", wagerState);
    }
  }, 1000);
  roomWagerTimers.set(roomId, wTimer);
}

// ── Helpers for Grid Caro, Tournament, Dice Race ─────────────────────────────

function checkGridCaroStreak(
  cells: GridCell[],
  rows: number,
  cols: number,
  teamId: string,
  targetK: number
): GridCell[] | null {
  if (rows < targetK || cols < targetK || targetK < 3) return null;

  const cellMap = new Map<string, GridCell>();
  cells.forEach((c) => {
    cellMap.set(`${c.row},${c.col}`, c);
  });

  // Check rows
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c <= cols - targetK; c++) {
      const streakCells: GridCell[] = [];
      for (let k = 0; k < targetK; k++) {
        const cell = cellMap.get(`${r},${c + k}`);
        if (cell && cell.isCompleted && cell.claimedByTeamId === teamId) {
          streakCells.push(cell);
        }
      }
      if (streakCells.length === targetK) return streakCells;
    }
  }

  // Check columns
  for (let c = 0; c < cols; c++) {
    for (let r = 0; r <= rows - targetK; r++) {
      const streakCells: GridCell[] = [];
      for (let k = 0; k < targetK; k++) {
        const cell = cellMap.get(`${r + k},${c}`);
        if (cell && cell.isCompleted && cell.claimedByTeamId === teamId) {
          streakCells.push(cell);
        }
      }
      if (streakCells.length === targetK) return streakCells;
    }
  }

  // Check diagonals (top-left to bottom-right)
  for (let r = 0; r <= rows - targetK; r++) {
    for (let c = 0; c <= cols - targetK; c++) {
      const streakCells: GridCell[] = [];
      for (let k = 0; k < targetK; k++) {
        const cell = cellMap.get(`${r + k},${c + k}`);
        if (cell && cell.isCompleted && cell.claimedByTeamId === teamId) {
          streakCells.push(cell);
        }
      }
      if (streakCells.length === targetK) return streakCells;
    }
  }

  // Check anti-diagonals (top-right to bottom-left)
  for (let r = 0; r <= rows - targetK; r++) {
    for (let c = targetK - 1; c < cols; c++) {
      const streakCells: GridCell[] = [];
      for (let k = 0; k < targetK; k++) {
        const cell = cellMap.get(`${r + k},${c - k}`);
        if (cell && cell.isCompleted && cell.claimedByTeamId === teamId) {
          streakCells.push(cell);
        }
      }
      if (streakCells.length === targetK) return streakCells;
    }
  }

  return null;
}

function buildTournamentMatches(teams: any[], questionsPerMatch: number): TournamentMatch[] {
  const matches: TournamentMatch[] = [];
  const teamCount = teams.length;

  if (teamCount <= 2) {
    matches.push({
      id: "FINAL",
      roundIndex: 0,
      roundName: "Chung kết",
      matchIndex: 0,
      team1Id: teams[0]?.id,
      team1Name: teams[0]?.name,
      team1Color: teams[0]?.color,
      team2Id: teams[1]?.id,
      team2Name: teams[1]?.name,
      team2Color: teams[1]?.color,
      team1Score: 0,
      team2Score: 0,
      status: "IN_PROGRESS",
      currentQuestionInMatch: 0,
      totalQuestionsInMatch: questionsPerMatch,
    });
    return matches;
  }

  if (teamCount === 3) {
    // 3 đội: Hạt giống 1 (teams[0]) nhận vé Đặc Cách (BYE) vào thẳng trận Chung kết!
    // Bán kết: Hạt giống 2 (teams[1]) đối đầu Hạt giống 3 (teams[2]).
    matches.push(
      {
        id: "SF-1",
        roundIndex: 0,
        roundName: "Bán kết",
        matchIndex: 0,
        team1Id: teams[1]?.id,
        team1Name: teams[1]?.name,
        team1Color: teams[1]?.color,
        team2Id: teams[2]?.id,
        team2Name: teams[2]?.name,
        team2Color: teams[2]?.color,
        team1Score: 0,
        team2Score: 0,
        status: "IN_PROGRESS",
        currentQuestionInMatch: 0,
        totalQuestionsInMatch: questionsPerMatch,
      },
      {
        id: "FINAL",
        roundIndex: 1,
        roundName: "Chung kết",
        matchIndex: 1,
        team1Id: teams[0]?.id,
        team1Name: teams[0]?.name,
        team1Color: teams[0]?.color,
        team1Score: 0,
        team2Score: 0,
        status: "UPCOMING",
        currentQuestionInMatch: 0,
        totalQuestionsInMatch: questionsPerMatch,
      }
    );
    return matches;
  }

  if (teamCount === 4) {
    matches.push(
      {
        id: "SF-1",
        roundIndex: 0,
        roundName: "Bán kết 1",
        matchIndex: 0,
        team1Id: teams[0]?.id,
        team1Name: teams[0]?.name,
        team1Color: teams[0]?.color,
        team2Id: teams[3]?.id,
        team2Name: teams[3]?.name,
        team2Color: teams[3]?.color,
        team1Score: 0,
        team2Score: 0,
        status: "IN_PROGRESS",
        currentQuestionInMatch: 0,
        totalQuestionsInMatch: questionsPerMatch,
      },
      {
        id: "SF-2",
        roundIndex: 0,
        roundName: "Bán kết 2",
        matchIndex: 1,
        team1Id: teams[1]?.id,
        team1Name: teams[1]?.name,
        team1Color: teams[1]?.color,
        team2Id: teams[2]?.id,
        team2Name: teams[2]?.name,
        team2Color: teams[2]?.color,
        team1Score: 0,
        team2Score: 0,
        status: "UPCOMING",
        currentQuestionInMatch: 0,
        totalQuestionsInMatch: questionsPerMatch,
      },
      {
        id: "FINAL",
        roundIndex: 1,
        roundName: "Chung kết",
        matchIndex: 2,
        team1Score: 0,
        team2Score: 0,
        status: "UPCOMING",
        currentQuestionInMatch: 0,
        totalQuestionsInMatch: questionsPerMatch,
      }
    );
    return matches;
  }

  if (teamCount === 5) {
    // 5 đội: Hạt giống 1, 2, 3 nhận vé BYE vào Bán kết. Hạt giống 4 vs 5 đá Tứ kết tranh vé còn lại.
    matches.push(
      {
        id: "QF-1",
        roundIndex: 0,
        roundName: "Vòng loại Tứ kết",
        matchIndex: 0,
        team1Id: teams[3]?.id,
        team1Name: teams[3]?.name,
        team1Color: teams[3]?.color,
        team2Id: teams[4]?.id,
        team2Name: teams[4]?.name,
        team2Color: teams[4]?.color,
        team1Score: 0,
        team2Score: 0,
        status: "IN_PROGRESS",
        currentQuestionInMatch: 0,
        totalQuestionsInMatch: questionsPerMatch,
      },
      {
        id: "SF-1",
        roundIndex: 1,
        roundName: "Bán kết 1",
        matchIndex: 1,
        team1Id: teams[0]?.id,
        team1Name: teams[0]?.name,
        team1Color: teams[0]?.color,
        team1Score: 0,
        team2Score: 0,
        status: "UPCOMING",
        currentQuestionInMatch: 0,
        totalQuestionsInMatch: questionsPerMatch,
      },
      {
        id: "SF-2",
        roundIndex: 1,
        roundName: "Bán kết 2",
        matchIndex: 2,
        team1Id: teams[1]?.id,
        team1Name: teams[1]?.name,
        team1Color: teams[1]?.color,
        team2Id: teams[2]?.id,
        team2Name: teams[2]?.name,
        team2Color: teams[2]?.color,
        team1Score: 0,
        team2Score: 0,
        status: "UPCOMING",
        currentQuestionInMatch: 0,
        totalQuestionsInMatch: questionsPerMatch,
      },
      {
        id: "FINAL",
        roundIndex: 2,
        roundName: "Chung kết",
        matchIndex: 3,
        team1Score: 0,
        team2Score: 0,
        status: "UPCOMING",
        currentQuestionInMatch: 0,
        totalQuestionsInMatch: questionsPerMatch,
      }
    );
    return matches;
  }

  if (teamCount === 6) {
    // 6 đội: Hạt giống 1, 2 vào thẳng Bán kết. 4 đội còn lại chia 2 cặp Tứ kết.
    matches.push(
      {
        id: "QF-1",
        roundIndex: 0,
        roundName: "Tứ kết 1",
        matchIndex: 0,
        team1Id: teams[2]?.id,
        team1Name: teams[2]?.name,
        team1Color: teams[2]?.color,
        team2Id: teams[5]?.id,
        team2Name: teams[5]?.name,
        team2Color: teams[5]?.color,
        team1Score: 0,
        team2Score: 0,
        status: "IN_PROGRESS",
        currentQuestionInMatch: 0,
        totalQuestionsInMatch: questionsPerMatch,
      },
      {
        id: "QF-2",
        roundIndex: 0,
        roundName: "Tứ kết 2",
        matchIndex: 1,
        team1Id: teams[3]?.id,
        team1Name: teams[3]?.name,
        team1Color: teams[3]?.color,
        team2Id: teams[4]?.id,
        team2Name: teams[4]?.name,
        team2Color: teams[4]?.color,
        team1Score: 0,
        team2Score: 0,
        status: "UPCOMING",
        currentQuestionInMatch: 0,
        totalQuestionsInMatch: questionsPerMatch,
      },
      {
        id: "SF-1",
        roundIndex: 1,
        roundName: "Bán kết 1",
        matchIndex: 2,
        team1Id: teams[0]?.id,
        team1Name: teams[0]?.name,
        team1Color: teams[0]?.color,
        team1Score: 0,
        team2Score: 0,
        status: "UPCOMING",
        currentQuestionInMatch: 0,
        totalQuestionsInMatch: questionsPerMatch,
      },
      {
        id: "SF-2",
        roundIndex: 1,
        roundName: "Bán kết 2",
        matchIndex: 3,
        team1Id: teams[1]?.id,
        team1Name: teams[1]?.name,
        team1Color: teams[1]?.color,
        team1Score: 0,
        team2Score: 0,
        status: "UPCOMING",
        currentQuestionInMatch: 0,
        totalQuestionsInMatch: questionsPerMatch,
      },
      {
        id: "FINAL",
        roundIndex: 2,
        roundName: "Chung kết",
        matchIndex: 4,
        team1Score: 0,
        team2Score: 0,
        status: "UPCOMING",
        currentQuestionInMatch: 0,
        totalQuestionsInMatch: questionsPerMatch,
      }
    );
    return matches;
  }

  // 7 hoặc 8+ đội
  const isSeven = teamCount === 7;
  const qfCount = isSeven ? 3 : 4;
  for (let i = 0; i < qfCount; i++) {
    const t1 = isSeven ? teams[i + 1] : teams[i * 2];
    const t2 = isSeven ? teams[6 - i] : teams[i * 2 + 1];
    matches.push({
      id: `QF-${i + 1}`,
      roundIndex: 0,
      roundName: `Tứ kết ${i + 1}`,
      matchIndex: i,
      team1Id: t1?.id,
      team1Name: t1?.name,
      team1Color: t1?.color,
      team2Id: t2?.id,
      team2Name: t2?.name,
      team2Color: t2?.color,
      team1Score: 0,
      team2Score: 0,
      status: i === 0 ? "IN_PROGRESS" : "UPCOMING",
      currentQuestionInMatch: 0,
      totalQuestionsInMatch: questionsPerMatch,
    });
  }

  matches.push(
    {
      id: "SF-1",
      roundIndex: 1,
      roundName: "Bán kết 1",
      matchIndex: qfCount,
      team1Id: isSeven ? teams[0]?.id : undefined,
      team1Name: isSeven ? teams[0]?.name : undefined,
      team1Color: isSeven ? teams[0]?.color : undefined,
      team1Score: 0,
      team2Score: 0,
      status: "UPCOMING",
      currentQuestionInMatch: 0,
      totalQuestionsInMatch: questionsPerMatch,
    },
    {
      id: "SF-2",
      roundIndex: 1,
      roundName: "Bán kết 2",
      matchIndex: qfCount + 1,
      team1Score: 0,
      team2Score: 0,
      status: "UPCOMING",
      currentQuestionInMatch: 0,
      totalQuestionsInMatch: questionsPerMatch,
    },
    {
      id: "FINAL",
      roundIndex: 2,
      roundName: "Chung kết",
      matchIndex: qfCount + 2,
      team1Score: 0,
      team2Score: 0,
      status: "UPCOMING",
      currentQuestionInMatch: 0,
      totalQuestionsInMatch: questionsPerMatch,
    }
  );
  return matches;
}

// In-memory cache for ultra-fast response
const roomCache = new Map<string, any>(); // roomId -> room with quizBank & questions
const roomQuestionsCache = new Map<string, any[]>(); // roomId -> questions
const roomActiveAnswers = new Map<string, Map<string, { teamId?: string; playerId?: string; answer: string | string[]; isCorrect: boolean | null; timeSpent: number; submittedAt: number }>>(); // qKey -> (actorKey -> answerData)
const roomOriginalQuestions = new Map<string, any>(); // qKey -> full question with isCorrect
const currentSubmissionStorage = new AsyncLocalStorage<Promise<void>>();
const roomPendingSubmissions = new Map<string, Set<Promise<void>>>(); // roomId -> Set of in-flight processAnswerSubmission promises

async function waitForPendingSubmissions(roomId: string, timeoutMs = 1500) {
  const pending = roomPendingSubmissions.get(roomId);
  if (!pending || pending.size === 0) return;
  const currentTask = currentSubmissionStorage.getStore();
  const otherTasks = Array.from(pending).filter((p) => p !== currentTask);
  if (otherTasks.length === 0) return;
  await Promise.race([
    Promise.allSettled(otherTasks),
    new Promise((r) => setTimeout(r, timeoutMs)),
  ]);
}

export function cleanupRoomInMemory(roomId: string) {
  try {
    // 1. Clear question timers
    for (const [key, timer] of roomTimers.entries()) {
      if (key === roomId || key.startsWith(`${roomId}:`)) {
        clearInterval(timer);
        roomTimers.delete(key);
      }
    }

    // 2. Clear wager and grid timers
    const wagerTimer = roomWagerTimers.get(roomId);
    if (wagerTimer) {
      clearInterval(wagerTimer);
      clearTimeout(wagerTimer);
      roomWagerTimers.delete(roomId);
    }
    const wagerAutoTimer = roomWagerAutoLaunchTimers.get(roomId);
    if (wagerAutoTimer) {
      clearTimeout(wagerAutoTimer);
      roomWagerAutoLaunchTimers.delete(roomId);
    }
    const gridTimer = roomGridTimers.get(roomId);
    if (gridTimer) {
      clearInterval(gridTimer);
      roomGridTimers.delete(roomId);
    }

    // 3. Clear steal and buzz delay timers
    for (const [key, timer] of roomStealTimer.entries()) {
      if (key.startsWith(`${roomId}:`)) {
        clearTimeout(timer);
        roomStealTimer.delete(key);
      }
    }
    for (const [key, timer] of roomBuzzDelayTimers.entries()) {
      if (key.startsWith(`${roomId}:`)) {
        clearTimeout(timer);
        roomBuzzDelayTimers.delete(key);
      }
    }
    for (const [key, timer] of roomBuzzAutoRevealTimers.entries()) {
      if (key.startsWith(`${roomId}:`)) {
        clearTimeout(timer);
        roomBuzzAutoRevealTimers.delete(key);
      }
    }

    // 4. Delete room-level entries and cancel zombie timers
    const prep = roomPrepareStates.get(roomId);
    if (prep?.timer) clearTimeout(prep.timer);
    roomPrepareStates.delete(roomId);

    const interTimer = roomIntermissionTimers.get(roomId);
    if (interTimer) {
      clearTimeout(interTimer);
      roomIntermissionTimers.delete(roomId);
    }
    roomIntermissions.delete(roomId);

    roomActiveQuestions.delete(roomId);
    roomRevealPayloads.delete(roomId);
    roomRemainingTimes.delete(roomId);
    roomTimerEndsAt.delete(roomId);
    roomTournaments.delete(roomId);
    roomMagicWheels.delete(roomId);
    roomGridCaros.delete(roomId);
    roomDiceRaces.delete(roomId);
    roomWagers.delete(roomId);
    roomMysteryQuests.delete(roomId);
    roomTotalActorsCache.delete(roomId);
    roomSharedPowerupUsedInQuestion.delete(roomId);
    roomUsedQuestions.delete(roomId);
    roomCache.delete(roomId);
    roomQuestionsCache.delete(roomId);
    roomGoldQuestions.delete(roomId);
    roomEliminationGhostStats.delete(roomId);
    roomPendingSubmissions.delete(roomId);

    // 5. Delete qKey-level entries (qKey starts with `${roomId}:`)
    const prefix = `${roomId}:`;
    for (const key of roomQuestionTeamCards.keys()) {
      if (key.startsWith(prefix)) roomQuestionTeamCards.delete(key);
    }
    for (const key of roomFrozenTeams.keys()) {
      if (key.startsWith(prefix)) roomFrozenTeams.delete(key);
    }
    for (const key of roomFiftyFifty.keys()) {
      if (key.startsWith(prefix)) roomFiftyFifty.delete(key);
    }
    for (const key of roomQuestionProcessed) {
      if (key.startsWith(prefix)) roomQuestionProcessed.delete(key);
    }
    for (const key of roomQuestionScoresCache.keys()) {
      if (key.startsWith(prefix)) roomQuestionScoresCache.delete(key);
    }
    roomSandboxActiveTeam.delete(roomId);
    for (const key of roomPrimaryTeams.keys()) {
      if (key.startsWith(prefix)) roomPrimaryTeams.delete(key);
    }
    for (const key of roomStealPhase.keys()) {
      if (key.startsWith(prefix)) roomStealPhase.delete(key);
    }
    for (const key of roomStealBuzzed.keys()) {
      if (key.startsWith(prefix)) roomStealBuzzed.delete(key);
    }
    for (const key of roomBuzzFirst.keys()) {
      if (key.startsWith(prefix)) roomBuzzFirst.delete(key);
    }
    for (const key of roomBuzzUnlocked.keys()) {
      if (key.startsWith(prefix)) roomBuzzUnlocked.delete(key);
    }
    for (const key of roomBuzzAttemptOrder.keys()) {
      if (key.startsWith(prefix)) roomBuzzAttemptOrder.delete(key);
    }
    for (const key of roomBuzzWindowTimers.keys()) {
      if (key.startsWith(prefix)) {
        clearTimeout(roomBuzzWindowTimers.get(key)!);
        roomBuzzWindowTimers.delete(key);
      }
    }
    for (const key of roomBuzzWindowEndsAt.keys()) {
      if (key.startsWith(prefix)) roomBuzzWindowEndsAt.delete(key);
    }
    for (const key of roomBuzzWindowRemaining.keys()) {
      if (key.startsWith(prefix)) roomBuzzWindowRemaining.delete(key);
    }
    for (const key of roomBuzzDisqualified.keys()) {
      if (key.startsWith(prefix)) roomBuzzDisqualified.delete(key);
    }
    for (const key of roomBuzzAnsweringTimers.keys()) {
      if (key.startsWith(prefix)) {
        clearTimeout(roomBuzzAnsweringTimers.get(key)!);
        roomBuzzAnsweringTimers.delete(key);
      }
    }
    for (const key of roomBouncebackSelectedPoints.keys()) {
      if (key.startsWith(prefix)) roomBouncebackSelectedPoints.delete(key);
    }
    for (const key of roomFinalizedActors.keys()) {
      if (key.startsWith(prefix)) roomFinalizedActors.delete(key);
    }
    for (const key of roomSubmittedActors.keys()) {
      if (key.startsWith(prefix)) roomSubmittedActors.delete(key);
    }
    for (const key of roomActiveAnswers.keys()) {
      if (key.startsWith(prefix)) roomActiveAnswers.delete(key);
    }
    for (const [key, val] of roomBuzzArbitration.entries()) {
      if (key.startsWith(prefix)) {
        clearTimeout(val.timer);
        roomBuzzArbitration.delete(key);
      }
    }
    for (const key of roomBuzzWindowOpenedAt.keys()) {
      if (key.startsWith(prefix)) roomBuzzWindowOpenedAt.delete(key);
    }
    for (const key of roomStealOpenedAt.keys()) {
      if (key.startsWith(prefix)) roomStealOpenedAt.delete(key);
    }
    for (const key of roomStealEndsAt.keys()) {
      if (key.startsWith(prefix)) roomStealEndsAt.delete(key);
    }
    for (const key of roomTeamImmunity.keys()) {
      if (key.startsWith(prefix)) roomTeamImmunity.delete(key);
    }

    // 6. Clean up player sessions, streak maps & pending disconnect timers for this room
    for (const [pId, timer] of pendingDisconnects.entries()) {
      const session = playerSessions.get(pId);
      if (session?.roomId === roomId) {
        clearTimeout(timer);
        pendingDisconnects.delete(pId);
        playerStreakMap.delete(pId);
        if (session.teamId) teamStreakMap.delete(session.teamId);
        playerSessions.delete(pId);
      }
    }
    for (const [sockId, session] of socketPlayerSessions.entries()) {
      if (session.roomId === roomId) {
        playerSockets.delete(sockId);
        socketPlayerSessions.delete(sockId);
      }
    }

    for (const key of inFlightAdminActions) {
      if (key.startsWith(prefix)) inFlightAdminActions.delete(key);
    }
    roomQuestionStartedAt.delete(roomId);
    cleanupTieBreaker(roomId);
  } catch (err) {
    console.error(`[cleanupRoomInMemory] Error clearing room ${roomId}:`, err);
  }
}

// Register on globalThis for cross-module accessibility in Node.js
const globalForSockets = globalThis as unknown as {
  cleanupRoomInMemory?: (roomId: string) => void;
};
globalForSockets.cleanupRoomInMemory = cleanupRoomInMemory;

async function getAdminRoom(socket: Sock, payloadCode?: string) {
  let roomId = adminSockets.get(socket.id);

  // If payloadCode is explicitly provided and differs from the cached room for this socket, switch to payloadCode
  if (roomId && payloadCode) {
    const existingCached = roomCache.get(roomId);
    if (existingCached && existingCached.code !== payloadCode) {
      roomId = undefined;
    }
  }

  if (!roomId && payloadCode) {
    let rByPayload: any = null;
    try {
      rByPayload = await prisma.room.findUnique({
        where: { code: payloadCode },
        include: { quizBank: { include: { questions: { orderBy: { order: "asc" } } } } },
      });
    } catch {
      rByPayload = await prisma.room.findUnique({
        where: { code: payloadCode },
        include: { quizBank: true },
      }).catch(() => null);
    }
    if (rByPayload) {
      roomId = rByPayload.id;
      adminSockets.set(socket.id, rByPayload.id);
      socket.join(`room:${payloadCode}`);
      socket.join(`room:${payloadCode}:admin`);
      roomCache.set(rByPayload.id, rByPayload);
      if (rByPayload.quizBank?.questions) {
        roomQuestionsCache.set(rByPayload.id, rByPayload.quizBank.questions);
      }
      restoreGameStateSnapshot(rByPayload);
      return rByPayload;
    }
  }

  if (!roomId) {
    for (const roomName of socket.rooms) {
      if (roomName.startsWith("room:") && roomName.endsWith(":admin")) {
        const extractedCode = roomName.replace("room:", "").replace(":admin", "");
        if (extractedCode) {
          let rByCode: any = null;
          try {
            rByCode = await prisma.room.findUnique({
              where: { code: extractedCode },
              include: { quizBank: { include: { questions: { orderBy: { order: "asc" } } } } },
            });
          } catch {
            rByCode = await prisma.room.findUnique({
              where: { code: extractedCode },
              include: { quizBank: true },
            }).catch(() => null);
          }
          if (rByCode) {
            roomId = rByCode.id;
            adminSockets.set(socket.id, rByCode.id);
            roomCache.set(rByCode.id, rByCode);
            if (rByCode.quizBank?.questions) {
              roomQuestionsCache.set(rByCode.id, rByCode.quizBank.questions);
            }
            restoreGameStateSnapshot(rByCode);
            return rByCode;
          }
        }
      }
    }
  }

  if (!roomId) return null;

  const cached = roomCache.get(roomId);
  if (cached && payloadCode && cached.code !== payloadCode) {
    return null;
  }
  if (cached) {
    if (!cached.quizBank?.questions?.length) {
      const qCached = roomQuestionsCache.get(roomId);
      if (qCached && qCached.length > 0) {
        if (!cached.quizBank) cached.quizBank = { questions: qCached };
        else cached.quizBank.questions = qCached;
      } else {
        let r: any = null;
        try {
          r = await prisma.room.findUnique({
            where: { id: roomId },
            include: { quizBank: { include: { questions: { orderBy: { order: "asc" } } } } },
          });
        } catch {
          r = await prisma.room.findUnique({
            where: { id: roomId },
            include: { quizBank: true },
          }).catch(() => null);
        }
        if (r) {
          roomCache.set(roomId, r);
          if (r.quizBank?.questions) roomQuestionsCache.set(roomId, r.quizBank.questions);
          restoreGameStateSnapshot(r);
          return r;
        }
      }
    }
    restoreGameStateSnapshot(cached);
    return cached;
  }

  let r: any = null;
  try {
    r = await prisma.room.findUnique({
      where: { id: roomId },
      include: { quizBank: { include: { questions: { orderBy: { order: "asc" } } } } },
    });
  } catch {
    r = await prisma.room.findUnique({
      where: { id: roomId },
      include: { quizBank: true },
    }).catch(() => null);
  }
  if (r) {
    roomCache.set(roomId, r);
    if (r.quizBank?.questions) {
      roomQuestionsCache.set(roomId, r.quizBank.questions);
    }
    restoreGameStateSnapshot(r);
  }
  return r;
}

export function registerSocketHandlers(io: IO) {
  globalIO = io;

  const startStealAnsweringTimer = async (
    roomId: string,
    roomCode: string,
    currentQ: any,
    customDuration?: number
  ) => {
    const qKey = `${roomId}:${currentQ.id}`;
    const prepKey = `${roomId}:steal_prep`;
    if (roomStealTimer.has(prepKey)) {
      clearTimeout(roomStealTimer.get(prepKey)!);
      roomStealTimer.delete(prepKey);
    }

    const steal = roomStealBuzzed.get(qKey);
    if (!steal) return;

    const chosenPoints = roomBouncebackSelectedPoints.get(qKey) ?? 20;
    const defaultDuration = getBuzzedAnswerTimeLimit(currentQ, chosenPoints);
    const timeLimit = customDuration && customDuration > 0 ? customDuration : defaultDuration;

    const activeQ = roomActiveQuestions.get(roomId);
    if (activeQ) {
      activeQ.stealAnsweringActive = true;
      activeQ.timeLimit = timeLimit;
      activeQ.startedAt = Date.now();
      activeQ.endsAt = Date.now() + timeLimit * 1000;
      activeQ.timerPending = false;
      activeQ.timerStarted = true;
      io.to(`room:${roomCode}`).emit("game:question", activeQ);
    }

    io.to(`room:${roomCode}`).emit("game:bounceback:steal_answering", {
      teamId: steal.teamId,
      teamName: steal.teamName,
      timeLimit,
    });
    io.to(`room:${roomCode}`).emit("game:timer:started", {
      timeLimit,
      endsAt: Date.now() + timeLimit * 1000,
      serverTime: Date.now(),
      questionId: currentQ.id,
    });
    startQuestionTimer(io, roomCode, roomId, currentQ.id, timeLimit);
  };

  const resolveBuzzArbitrationWinner = async (
    roomId: string,
    roomCode: string,
    questionId: string,
    mode: "BUZZ" | "BOUNCEBACK",
    candidates: BuzzCandidate[]
  ) => {
    if (!candidates || candidates.length === 0) return;
    const qKey = `${roomId}:${questionId}`;

    const openedAt = (mode === "BUZZ" ? roomBuzzWindowOpenedAt.get(qKey) : roomStealOpenedAt.get(qKey)) || Date.now();

    // Security: Sanitize clientBuzzedAt để chống hack timestamp (clientBuzzedAt: 1)
    for (const c of candidates) {
      if (
        typeof c.clientBuzzedAt !== "number" ||
        c.clientBuzzedAt < openedAt - 150 ||
        c.clientBuzzedAt > c.receivedAt + 150
      ) {
        c.clientBuzzedAt = c.receivedAt;
      }
    }

    // Sort candidates by clientBuzzedAt ascending; tiebreak by receivedAt
    candidates.sort((a, b) => {
      if (Math.abs(a.clientBuzzedAt - b.clientBuzzedAt) > 25) {
        return a.clientBuzzedAt - b.clientBuzzedAt;
      }
      return a.receivedAt - b.receivedAt;
    });

    const winner = candidates[0];

    if (mode === "BUZZ") {
      if (roomBuzzFirst.has(qKey)) return;

      const attempts = roomBuzzAttemptOrder.get(qKey) || [];
      const attemptNumber = attempts.length + 1;
      const multiplier = attemptNumber === 1 ? 1.5 : attemptNumber === 2 ? 1.0 : 0.5;
      const buzzInfo = {
        teamId: winner.teamId,
        teamName: winner.teamName,
        playerId: winner.playerId,
        playerName: winner.playerName,
        attemptNumber,
        multiplier,
      };

      roomBuzzFirst.set(qKey, buzzInfo);
      attempts.push(buzzInfo);
      roomBuzzAttemptOrder.set(qKey, attempts);

      // Stop standard question timer
      stopQuestionTimer(roomId);

      const activeQ = roomActiveQuestions.get(roomId);
      const currentQ = activeQ?.question;
      const isDeviceAnswer = (activeQ as any)?.answerMethod !== "MC";
      const answerTimeLimit = currentQ ? (isDeviceAnswer ? getBuzzedAnswerTimeLimit(currentQ) : 15) : 15;

      if (activeQ) {
        activeQ.buzzedTeamId = winner.teamId;
        activeQ.buzzedTeamName = winner.teamName;
        activeQ.buzzedBy = winner.playerName;
        activeQ.buzzGraceActive = true;
        activeQ.buzzAnsweringActive = false;
        activeQ.buzzAttemptNumber = attemptNumber;
        activeQ.buzzMaxAttempts = activeQ.buzzMaxAttempts ?? (attempts.length <= 2 ? 2 : 3);
        activeQ.buzzMultiplier = multiplier;
        activeQ.buzzWindowActive = false;
        activeQ.timeLimit = answerTimeLimit;
        activeQ.timerPending = true;
        activeQ.timerStarted = false;
        io.to(`room:${roomCode}`).emit("game:question", activeQ);
      }

      io.to(`room:${roomCode}`).emit("game:buzz", {
        ...buzzInfo,
        graceActive: true,
        graceSeconds: 1,
      });

      // 1.0s buffer delay: Thí sinh hồi sức 1s trước khi đồng hồ trả lời chính thức đếm ngược
      setTimeout(() => {
        const curActiveQ = roomActiveQuestions.get(roomId);
        if (!curActiveQ || curActiveQ.buzzedTeamId !== winner.teamId) return;

        const answerEndsAt = Date.now() + answerTimeLimit * 1000;
        curActiveQ.buzzGraceActive = false;
        curActiveQ.buzzAnsweringActive = true;
        curActiveQ.startedAt = Date.now();
        curActiveQ.endsAt = answerEndsAt;
        curActiveQ.timerPending = false;
        curActiveQ.timerStarted = true;

        io.to(`room:${roomCode}`).emit("game:question", curActiveQ);
        io.to(`room:${roomCode}`).emit("game:buzz:answering", {
          teamId: winner.teamId,
          teamName: winner.teamName,
          timeLimit: answerTimeLimit,
          attemptNumber,
          maxAttempts: curActiveQ.buzzMaxAttempts,
          multiplier,
        });
        io.to(`room:${roomCode}`).emit("game:timer:started", {
          timeLimit: answerTimeLimit,
          endsAt: answerEndsAt,
          serverTime: Date.now(),
          questionId,
        });

        startQuestionTimer(io, roomCode, roomId, questionId, answerTimeLimit);
      }, 1000);
    } else if (mode === "BOUNCEBACK") {
      if (roomStealBuzzed.has(qKey)) return;

      // Stop steal timer & ticker
      if (roomStealTimer.has(qKey)) {
        clearTimeout(roomStealTimer.get(qKey)!);
        roomStealTimer.delete(qKey);
      }
      roomStealPhase.set(qKey, false);
      stopQuestionTimer(roomId);

      const stealInfo = {
        teamId: winner.teamId,
        teamName: winner.teamName,
        playerId: winner.playerId,
        playerName: winner.playerName,
      };
      roomStealBuzzed.set(qKey, stealInfo);

      const activeQ = roomActiveQuestions.get(roomId);
      const currentQ = activeQ?.question;

      if (activeQ) {
        activeQ.isStealPhase = false;
        activeQ.stealBuzzedTeamId = stealInfo.teamId;
        activeQ.stealBuzzedTeamName = stealInfo.teamName;
        activeQ.stealAnsweringActive = false; // 3s buffer first
        activeQ.timerPending = true;
        activeQ.timerStarted = false;
        io.to(`room:${roomCode}`).emit("game:question", activeQ);
      }

      io.to(`room:${roomCode}`).emit("game:bounceback:steal_buzzed", {
        ...stealInfo,
        prepSeconds: 3,
      });

      // 3 giây đệm 'SẴN SÀNG' để thí sinh chuẩn bị tâm lý trước khi đồng hồ trả lời chính thức chạy
      const prepKey = `${roomId}:steal_prep`;
      if (roomStealTimer.has(prepKey)) {
        clearTimeout(roomStealTimer.get(prepKey)!);
      }
      const prepTimeout = setTimeout(async () => {
        roomStealTimer.delete(prepKey);
        const currentActiveQ = roomActiveQuestions.get(roomId);
        if (currentActiveQ && currentActiveQ.stealBuzzedTeamId === stealInfo.teamId && !currentActiveQ.stealAnsweringActive) {
          await startStealAnsweringTimer(roomId, roomCode, currentQ);
        }
      }, 3000);
      roomStealTimer.set(prepKey, prepTimeout);
    }
  };

  io.on("connection", (socket: Sock) => {
    console.log(`[Socket] Connected: ${socket.id}`);

    // ── Clock Synchronization (NTP-style) ───────────────────────────────────
    socket.on("time:sync", (clientTime, callback) => {
      if (typeof callback === "function") {
        callback({ clientTime, serverTime: Date.now() });
      }
    });

    // ── Join Room ────────────────────────────────────────────────────────────
    socket.on("room:join", async ({ code, playerName, playerId, teamId, passcode }: any, callback) => {
      try {
        const isSandbox =
          Boolean(socket.handshake.query?.sandbox === "1") ||
          Boolean(playerName?.includes("🤖")) ||
          Boolean(playerName?.includes("(Tester)"));

        if (!isSandbox) {
          // Bỏ qua rate limit nếu người chơi đang kết nối lại (đã có playerId hợp lệ) để tránh bị chặn khi mạng chập chờn
          if (!playerId) {
            const clientIp = (socket.handshake.headers["x-forwarded-for"] as string)?.split(",")[0]?.trim() || socket.handshake.address || socket.id;
            const joinLimit = checkPlayerJoinLimit(clientIp);
            if (!joinLimit.allowed) {
              return callback({ success: false, error: `Bạn đang gửi yêu cầu quá nhanh. Vui lòng thử lại sau ${joinLimit.retryAfterSeconds}s.` });
            }
          }
        }

        let room: any = null;
        try {
          room = await prisma.room.findUnique({
            where: { code },
            include: {
              teams: {
                orderBy: { createdAt: "asc" },
                include: { players: true, powerupCards: true },
              },
              players: true,
              powerupCards: { where: { teamId: null } },
              quizBank: { include: { questions: { orderBy: { order: "asc" } } } },
            },
          });
        } catch {
          room = await prisma.room.findUnique({
            where: { code },
            include: {
              teams: {
                orderBy: { createdAt: "asc" },
                include: { players: true, powerupCards: true },
              },
              players: true,
              powerupCards: { where: { teamId: null } },
              quizBank: true,
            },
          }).catch(() => null);
        }

        if (!room) {
          return callback({ success: false, error: "Không tìm thấy phòng chơi" });
        }
        if (room.status === "FINISHED") {
          return callback({ success: false, error: "Trận đấu đã kết thúc" });
        }

        const roomCfg = (typeof room.config === "object" && room.config !== null) ? (room.config as any) : {};
        const isExistingPlayer = Boolean(playerId && room.players?.some((p: any) => p.id === playerId));

        // 1. Kiểm tra Khóa phòng (Host Lock)
        if (roomCfg.isLocked && !isSandbox && !isExistingPlayer) {
          return callback({ success: false, error: "Phòng thi hiện đang bị khóa bởi Quản trò" });
        }

        // 2. Kiểm tra Mật khẩu phòng (Passcode)
        if (roomCfg.passcode && !isSandbox && !isExistingPlayer) {
          const expectedPass = String(roomCfg.passcode).trim();
          const providedPass = String((socket.handshake.query?.passcode as string) || (arguments[0]?.passcode as string) || "").trim();
          if (!providedPass) {
            return callback({ success: false, error: "Vui lòng nhập mật khẩu phòng thi", requiresPasscode: true });
          }
          if (providedPass !== expectedPass) {
            return callback({ success: false, error: "Mật khẩu phòng không chính xác", requiresPasscode: true });
          }
        }

        // Cancel any pending disconnect timer for this playerId
        if (playerId && pendingDisconnects.has(playerId)) {
          clearTimeout(pendingDisconnects.get(playerId)!);
          pendingDisconnects.delete(playerId);
        }

        const cleanedName = sanitizePlayerName(playerName || "Thí sinh");
        if (!cleanedName || cleanedName.length === 0) {
          return callback({ success: false, error: "Tên người chơi không hợp lệ (không chứa mã độc hoặc rỗng)" });
        }

        let player: any = null;

        // 1. Try reconnecting via persistent playerId (search globally to handle moved/recreated rooms)
        if (playerId) {
          const existingById = await prisma.player.findUnique({
            where: { id: playerId },
          });
          if (existingById) {
            // Enforce single active session: disconnect prior active socket if different
            if (!isSandbox && existingById.socketId && existingById.socketId !== socket.id) {
              const oldSock = io.sockets.sockets.get(existingById.socketId);
              if (oldSock && oldSock.connected) {
                oldSock.emit("error", "Tài khoản của bạn đã được đăng nhập từ một thiết bị hoặc tab khác!");
                oldSock.disconnect(true);
              }
            }

            // Cancel pending disconnect timer
            if (pendingDisconnects.has(existingById.id)) {
              clearTimeout(pendingDisconnects.get(existingById.id)!);
              pendingDisconnects.delete(existingById.id);
            }

            const finalName = (cleanedName && cleanedName !== "Player" && cleanedName !== "Thí sinh")
              ? cleanedName
              : existingById.name;

            player = await prisma.player.update({
              where: { id: existingById.id },
              data: {
                roomId: room.id,
                name: finalName,
                socketId: socket.id,
                ...(teamId ? { teamId } : {}),
              },
            });

            // Clean up any stale disconnected ghost clones with same name in this room
            await prisma.player.deleteMany({
              where: {
                roomId: room.id,
                name: finalName,
                id: { not: existingById.id },
                socketId: null,
              },
            }).catch(() => {});
          }
        }

        // 2. If no playerId match, try reclaiming an offline player with the exact same name
        if (!player) {
          const offlineSameName = await prisma.player.findFirst({
            where: {
              roomId: room.id,
              name: cleanedName,
              socketId: null,
            },
          });
          if (offlineSameName) {
            if (pendingDisconnects.has(offlineSameName.id)) {
              clearTimeout(pendingDisconnects.get(offlineSameName.id)!);
              pendingDisconnects.delete(offlineSameName.id);
            }

            player = await prisma.player.update({
              where: { id: offlineSameName.id },
              data: {
                socketId: socket.id,
                ...(teamId ? { teamId } : {}),
              },
            });

            // Clean up any remaining duplicate offline entries with same name
            await prisma.player.deleteMany({
              where: {
                roomId: room.id,
                name: cleanedName,
                id: { not: offlineSameName.id },
                socketId: null,
              },
            }).catch(() => {});
          }
        }

        // 3. Otherwise, check capacity before creating/upserting player record
        if (!player) {
          if (room.players.length >= MAX_PLAYERS_PER_ROOM) {
            return callback({ success: false, error: `Phòng thi đã đạt giới hạn tối đa (${MAX_PLAYERS_PER_ROOM} người tham gia)` });
          }
          // Clean up any old disconnected duplicates in lobby before creating
          if (room.status === "LOBBY") {
            await prisma.player.deleteMany({
              where: {
                roomId: room.id,
                name: cleanedName,
                socketId: null,
              },
            }).catch(() => {});
          }

          const newId = (playerId && playerId.length > 5) ? playerId : `p_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
          player = await prisma.player.upsert({
            where: { id: newId },
            create: {
              id: newId,
              name: cleanedName,
              socketId: socket.id,
              roomId: room.id,
              teamId: teamId ?? null,
            },
            update: {
              roomId: room.id,
              name: cleanedName,
              socketId: socket.id,
              teamId: teamId ?? null,
            },
          });
        }

        if (player && pendingDisconnects.has(player.id)) {
          clearTimeout(pendingDisconnects.get(player.id)!);
          pendingDisconnects.delete(player.id);
        }

        playerSockets.set(socket.id, player.id);
        socket.join(`room:${code}`);
        socket.join(`room:${code}:players`);

        restoreGameStateSnapshot(room);

        const roomState = await buildRoomState(room.id);
        const matchedTeam = roomState.teams.find((t) => t.id === player.teamId);
        const cachedSession: CachedPlayerSession = {
          playerId: player.id,
          playerName: player.name,
          roomId: room.id,
          roomCode: code,
          teamId: player.teamId ?? undefined,
          teamName: matchedTeam?.name ?? undefined,
          roomMode: room.mode as any,
          teamMode: room.teamMode as any,
        };
        socketPlayerSessions.set(socket.id, cachedSession);
        playerSessions.set(player.id, cachedSession);

        // Broadcast updated room state so all participants see the online status & team counts
        io.to(`room:${code}`).emit("room:state", roomState);

        // Safely recover questions, timer and sub-states if PLAYING/INTERMISSION
        try {
          const isPreparing = roomPrepareStates.has(room.id);
          const effectiveRoomStatus = roomCache.get(room.id)?.status ?? room.status;
          if (roomIntermissions.has(room.id)) {
            socket.emit("game:intermission", roomIntermissions.get(room.id)!);
          } else if (effectiveRoomStatus === "PLAYING" && !isPreparing) {
            const isMysteryMinigame = room.mode === "MYSTERY_QUEST" &&
              roomMysteryQuests.has(room.id) &&
              roomMysteryQuests.get(room.id)!.phase !== "QUESTION_ACTIVE";

            if (isMysteryMinigame) {
              socket.emit("game:question:clear");
            } else if (roomRevealPayloads.has(room.id)) {
              socket.emit("game:answer:reveal", roomRevealPayloads.get(room.id)!);
            } else if (room.quizBank?.questions) {
              const activeQ = roomActiveQuestions.get(room.id);
              const remaining = roomRemainingTimes.get(`${room.id}:timer`);
              const endsAt = roomTimerEndsAt.get(room.id) || activeQ?.endsAt;
              const isTimerRunning =
                (typeof remaining === "number" && remaining > 0) ||
                Boolean(endsAt && endsAt > Date.now());

              if (activeQ) {
                if (isTimerRunning) {
                  activeQ.timerPending = false;
                  activeQ.timerStarted = true;
                  if (endsAt) activeQ.endsAt = endsAt;
                  activeQ.serverTime = Date.now();
                }
                socket.emit("game:question", activeQ);
                if (isTimerRunning) {
                  const effRemaining =
                    typeof remaining === "number" && remaining > 0
                      ? remaining
                      : Math.max(1, Math.ceil(((endsAt || Date.now()) - Date.now()) / 1000));
                  socket.emit("game:timer:started", {
                    timeLimit: activeQ.timeLimit,
                    endsAt,
                    serverTime: Date.now(),
                    questionId: activeQ.question.id,
                  });
                  socket.emit("game:timer", {
                    remaining: effRemaining,
                    total: activeQ.timeLimit,
                    endsAt,
                    serverTime: Date.now(),
                  });
                }
              } else {
                socket.emit("game:question:clear");
              }
            }

            // Phục hồi sub-states của các game mode đặc thù khi reconnect
            if (roomDiceRaces.has(room.id)) {
              socket.emit("game:dice:update", roomDiceRaces.get(room.id)!);
            }
            if (roomGridCaros.has(room.id)) {
              socket.emit("game:grid:update", roomGridCaros.get(room.id)!);
            }
            if (roomWagers.has(room.id)) {
              socket.emit("game:wager:update", roomWagers.get(room.id)!);
            }
            if (roomTournaments.has(room.id)) {
              socket.emit("game:tournament:update", roomTournaments.get(room.id)!);
            }
            if (roomMagicWheels.has(room.id)) {
              socket.emit("game:magic_wheel:update", roomMagicWheels.get(room.id)!);
            }
            if (roomMysteryQuests.has(room.id)) {
              socket.emit("game:mystery:update", roomMysteryQuests.get(room.id)!);
            }
            if (roomTieBreakers.has(room.id)) {
              socket.emit("game:tie_breaker:state", roomTieBreakers.get(room.id)!);
            }
            const currentQ = roomActiveQuestions.get(room.id)?.question || room.quizBank?.questions?.[room.currentQuestion];
            if (currentQ) {
              const qKey = `${room.id}:${currentQ.id}`;
              if (roomStealPhase.get(qKey)) {
                socket.emit("game:bounceback:open_steal", { questionId: currentQ.id, timeLimit: 5 });
              }
              if (roomStealBuzzed.has(qKey)) {
                socket.emit("game:bounceback:steal_buzzed", roomStealBuzzed.get(qKey)!);
              }
            }
          }

          if (roomPrepareStates.has(room.id)) {
            const prep = roomPrepareStates.get(room.id)!;
            const remainingSec = Math.max(1, Math.ceil((prep.targetTimestamp - Date.now()) / 1000));
            if (prep.type === "STARTING") {
              socket.emit("game:starting", { seconds: remainingSec, endsAt: prep.targetTimestamp, total: 5 });
            } else if (prep.type === "PREPARE" && prep.preparePayload) {
              socket.emit("game:prepare", { ...prep.preparePayload, seconds: remainingSec, endsAt: prep.targetTimestamp, total: prep.preparePayload.total || 3 });
            }
          }
        } catch (recoveryErr) {
          console.warn("[room:join] Non-fatal state recovery error:", recoveryErr);
        }

        callback({ success: true, playerId: player.id, teamId: player.teamId ?? undefined, roomState });
      } catch (err: any) {
        console.error("[room:join] Error joining room:", err);
        callback({ success: false, error: err?.message ? `Lỗi kết nối máy chủ (${err.message})` : "Lỗi kết nối máy chủ" });
      }
    });

    // ── Admin Join ───────────────────────────────────────────────────────────
    socket.on("admin:join", async (arg1: any, arg2?: any, arg3?: any) => {
      let callback: any;
      try {
        let code = "";
        let hostKey: string | undefined;

        if (typeof arg1 === "object" && arg1 !== null) {
          code = arg1.code;
          hostKey = arg1.hostKey;
          callback = typeof arg2 === "function" ? arg2 : undefined;
        } else if (typeof arg1 === "string") {
          code = arg1;
          if (typeof arg2 === "string") {
            hostKey = arg2;
            callback = typeof arg3 === "function" ? arg3 : undefined;
          } else if (typeof arg2 === "function") {
            callback = arg2;
          }
        }

        let room: any = null;
        try {
          room = await prisma.room.findUnique({
            where: { code },
            include: { quizBank: { include: { questions: { orderBy: { order: "asc" } } } } },
          });
        } catch {
          room = await prisma.room.findUnique({
            where: { code },
            include: { quizBank: true },
          }).catch(() => null);
        }
        if (!room) {
          const offlineRoom = code ? getOfflineRoom(code) : null;
          if (!offlineRoom) {
            return callback?.({ success: false, error: "Phòng không tồn tại" });
          }
          const rawAuthHeader = socket.handshake.auth?.token || socket.handshake.headers["authorization"];
          const authHeader = typeof rawAuthHeader === "string" ? rawAuthHeader : Array.isArray(rawAuthHeader) ? rawAuthHeader[0] : "";
          const isAdminTokenValid = authHeader ? verifyAdminToken(authHeader.replace("Bearer ", "").trim()) : false;
          const isSandboxQuery = socket.handshake.query?.sandbox === "1";
          const isHostKeyValid = isSandboxRoomEntity(offlineRoom as any) || isSandboxQuery || !offlineRoom.hostKey
            ? true
            : hostKey === offlineRoom.hostKey;
          if (!isAdminTokenValid && !isHostKeyValid) {
            return callback?.({
              success: false,
              error: "Khóa bảo mật Host không hợp lệ. Vui lòng sử dụng đúng liên kết Host hoặc nhập Master Admin Passcode.",
              requiresAuth: true,
            });
          }
          adminSockets.set(socket.id, offlineRoom.id);
          socket.join(`room:${code}`);
          socket.join(`room:${code}:admin`);
          const offlineRoomState = {
            id: offlineRoom.id,
            code: offlineRoom.code,
            name: offlineRoom.name,
            hostId: offlineRoom.hostId,
            mode: offlineRoom.mode,
            teamMode: offlineRoom.teamMode,
            status: offlineRoom.status,
            currentQuestion: 0,
            teams: (offlineRoom.teams || []).map((t) => ({
              ...t,
              players: t.players || [],
              powerupCards: t.powerupCards || [],
            })),
            players: offlineRoom.players || [],
            powerupCards: offlineRoom.powerupCards || [],
            config: offlineRoom.config || {},
            quizBank: offlineRoom.quizBank || null,
          };
          io.to(`room:${code}`).emit("room:state", offlineRoomState as any);
          return callback?.({ success: true, hostKey: offlineRoom.hostKey, roomState: offlineRoomState });
        }

        // Verify Host Authorization:
        // 1. Check if token in handshake/auth is valid Admin/User Token
        const rawAuthHeader = socket.handshake.auth?.token || socket.handshake.headers["authorization"];
        const authHeader = typeof rawAuthHeader === "string" ? rawAuthHeader : Array.isArray(rawAuthHeader) ? rawAuthHeader[0] : "";
        const isAdminTokenValid = authHeader ? verifyAdminToken(authHeader.replace("Bearer ", "").trim()) : false;
        // 2. Check if hostKey matches room.hostKey or if room/client is in Sandbox
        const isSandboxQuery = socket.handshake.query?.sandbox === "1";
        const isSandboxRoom = isSandboxRoomEntity(room) || isSandboxQuery;
        const isHostKeyValid = isSandboxRoom || !room.hostKey ? true : (hostKey === room.hostKey);

        if (!isAdminTokenValid && !isHostKeyValid) {
          return callback?.({
            success: false,
            error: "Khóa bảo mật Host không hợp lệ. Vui lòng sử dụng đúng liên kết Host hoặc nhập Master Admin Passcode.",
            requiresAuth: true,
          });
        }

        // Clean up any ghost host players in this room
        await prisma.player.deleteMany({
          where: {
            roomId: room.id,
            OR: [
              { isHost: true },
              { name: "Host" },
              { name: "Admin Host" },
            ],
          },
        }).catch(() => {});

        adminSockets.set(socket.id, room.id);
        socket.join(`room:${code}`);
        socket.join(`room:${code}:admin`);

        restoreGameStateSnapshot(room);

        const roomState = await buildRoomState(room.id);
        io.to(`room:${code}`).emit("room:state", roomState);

        // Safely recover active questions, timer and sub-states if room is running
        try {
          const isPreparing = roomPrepareStates.has(room.id);
          const effectiveRoomStatus = roomCache.get(room.id)?.status ?? room.status;
          const isMysteryMinigame = room.mode === "MYSTERY_QUEST" &&
            roomMysteryQuests.has(room.id) &&
            roomMysteryQuests.get(room.id)!.phase !== "QUESTION_ACTIVE";

          if (effectiveRoomStatus === "LOBBY") {
            socket.emit("game:question:clear");
          } else if (roomIntermissions.has(room.id)) {
            socket.emit("game:intermission", roomIntermissions.get(room.id)!);
          } else if (isMysteryMinigame) {
            socket.emit("game:question:clear");
          } else if (effectiveRoomStatus === "PLAYING" && room.quizBank?.questions && !isPreparing) {
            const activeQ = roomActiveQuestions.get(room.id);
            const remaining = roomRemainingTimes.get(`${room.id}:timer`);
            const endsAt = roomTimerEndsAt.get(room.id) || activeQ?.endsAt;
            const isTimerRunning =
              (typeof remaining === "number" && remaining > 0) ||
              Boolean(endsAt && endsAt > Date.now());

            if (activeQ) {
              if (isTimerRunning) {
                activeQ.timerPending = false;
                activeQ.timerStarted = true;
                if (endsAt) activeQ.endsAt = endsAt;
                activeQ.serverTime = Date.now();
              }
              socket.emit("game:question", activeQ);
              const rawQ = room.quizBank.questions.find((item: any) => item.id === activeQ.question.id) || room.quizBank.questions[room.currentQuestion];
              if (rawQ) {
                socket.emit("admin:question:data", {
                  questionId: rawQ.id,
                  options: rawQ.options,
                  answer: rawQ.answer,
                  type: rawQ.type,
                  explanation: rawQ.hint || (rawQ as any).explanation,
                });
              }
              if (isTimerRunning) {
                const effRemaining =
                  typeof remaining === "number" && remaining > 0
                    ? remaining
                    : Math.max(1, Math.ceil(((endsAt || Date.now()) - Date.now()) / 1000));
                socket.emit("game:timer:started", {
                  timeLimit: activeQ.timeLimit,
                  endsAt,
                  serverTime: Date.now(),
                  questionId: activeQ.question.id,
                });
                socket.emit("game:timer", {
                  remaining: effRemaining,
                  total: activeQ.timeLimit,
                  endsAt,
                  serverTime: Date.now(),
                });
              }
            } else {
              const currentQuestions = await getRoomQuestions(room.id);
              const currentQ = currentQuestions[room.currentQuestion] || room.quizBank.questions[room.currentQuestion];
              if (currentQ) {
                const qKey = `${room.id}:${currentQ.id}`;
                const primary = roomPrimaryTeams.get(qKey);
                const stealBuzzed = roomStealBuzzed.get(qKey);
                const buzzFirst = roomBuzzFirst.get(qKey);
                const isSteal = roomStealPhase.get(qKey) ?? false;
                const config = room.config as any;
                const mysteryState = roomMysteryQuests.get(room.id);
                const gridState = roomGridCaros.get(room.id);
                const diceState = roomDiceRaces.get(room.id);
                const tournamentState = roomTournaments.get(room.id);
                const activeMatch =
                  room.mode === "TOURNAMENT" && tournamentState && tournamentState.matches
                    ? tournamentState.matches.find((m) => m.id === tournamentState.currentMatchId || m.status === "IN_PROGRESS")
                    : undefined;

                const qState = buildQuestionState(currentQ, {
                  order:
                    room.mode === "MYSTERY_QUEST" && mysteryState
                      ? mysteryState.currentTurnIndex + 1
                      : currentQ.order,
                  primaryTeamId:
                    primary?.teamId ||
                    (room.mode === "MYSTERY_QUEST"
                      ? mysteryState?.currentTurnTeamId
                      : room.mode === "GRID_CARO"
                      ? gridState?.currentTurnTeamId
                      : room.mode === "DICE_RACE"
                      ? diceState?.currentTurnTeamId
                      : room.mode === "TOURNAMENT"
                      ? activeMatch?.team1Id
                      : undefined),
                  primaryTeamName:
                    primary?.teamName ||
                    (room.mode === "MYSTERY_QUEST"
                      ? mysteryState?.currentTurnTeamName
                      : room.mode === "GRID_CARO"
                      ? gridState?.currentTurnTeamName
                      : room.mode === "DICE_RACE"
                      ? diceState?.currentTurnTeamName
                      : room.mode === "TOURNAMENT" && activeMatch
                      ? `${activeMatch.team1Name} vs ${activeMatch.team2Name}`
                      : undefined),
                  tournamentTeam1Id: activeMatch?.team1Id ?? undefined,
                  tournamentTeam2Id: activeMatch?.team2Id ?? undefined,
                  bloomLevel: getBloomLevelFromPoints(currentQ.points),
                  answerMethod: config?.answerMethod ?? "DEVICE",
                  isStealPhase: isSteal,
                  stealBuzzedTeamId: stealBuzzed?.teamId,
                  stealBuzzedTeamName: stealBuzzed?.teamName,
                  buzzedTeamId: buzzFirst?.teamId,
                  buzzedTeamName: buzzFirst?.teamName,
                  timerPending: !isTimerRunning,
                  timerStarted: isTimerRunning,
                });

                if (endsAt) {
                  qState.endsAt = endsAt;
                  qState.serverTime = Date.now();
                }

                roomActiveQuestions.set(room.id, qState);
                socket.emit("game:question", qState);
                socket.emit("admin:question:data", {
                  questionId: currentQ.id,
                  options: currentQ.options,
                  answer: currentQ.answer,
                  type: currentQ.type,
                  explanation: currentQ.hint || (currentQ as any).explanation,
                });

                if (isTimerRunning) {
                  const effRemaining =
                    typeof remaining === "number" && remaining > 0
                      ? remaining
                      : Math.max(1, Math.ceil(((endsAt || Date.now()) - Date.now()) / 1000));
                  socket.emit("game:timer:started", {
                    timeLimit: qState.timeLimit,
                    endsAt,
                    serverTime: Date.now(),
                    questionId: currentQ.id,
                  });
                  socket.emit("game:timer", {
                    remaining: effRemaining,
                    total: qState.timeLimit,
                    endsAt,
                    serverTime: Date.now(),
                  });
                }
              }
            }
          }

          if (roomPrepareStates.has(room.id)) {
            const prep = roomPrepareStates.get(room.id)!;
            const remainingSec = Math.max(1, Math.ceil((prep.targetTimestamp - Date.now()) / 1000));
            if (prep.type === "STARTING") {
              socket.emit("game:starting", { seconds: remainingSec, endsAt: prep.targetTimestamp, total: 5 });
            } else if (prep.type === "PREPARE" && prep.preparePayload) {
              socket.emit("game:prepare", { ...prep.preparePayload, seconds: remainingSec, endsAt: prep.targetTimestamp, total: prep.preparePayload.total || 3 });
            }
          }

          if (roomDiceRaces.has(room.id)) {
            socket.emit("game:dice:update", roomDiceRaces.get(room.id)!);
          }
          if (roomGridCaros.has(room.id)) {
            socket.emit("game:grid:update", roomGridCaros.get(room.id)!);
          }
          if (roomWagers.has(room.id)) {
            socket.emit("game:wager:update", roomWagers.get(room.id)!);
          }
          if (roomTournaments.has(room.id)) {
            socket.emit("game:tournament:update", roomTournaments.get(room.id)!);
          }
          if (roomMagicWheels.has(room.id)) {
            socket.emit("game:magic_wheel:update", roomMagicWheels.get(room.id)!);
          }
          if (roomMysteryQuests.has(room.id)) {
            socket.emit("game:mystery:update", roomMysteryQuests.get(room.id)!);
          }
          if (roomTieBreakers.has(room.id)) {
            socket.emit("game:tie_breaker:state", roomTieBreakers.get(room.id)!);
          }
        } catch (recoveryErr) {
          console.warn("[admin:join] Non-fatal state recovery error:", recoveryErr);
        }

        callback?.({ success: true, hostKey: room.hostKey, roomState });
      } catch (err: any) {
        console.error("[admin:join] Error joining room:", err);
        callback?.({ success: false, error: err?.message ? `Lỗi kết nối máy chủ (${err.message})` : "Lỗi kết nối máy chủ" });
      }
    });

    // ── Player Select Team ───────────────────────────────────────────────────
    socket.on("player:select:team", async ({ teamId, playerId: clientPlayerId, pin }, callback) => {
      try {
        const playerId = clientPlayerId || playerSockets.get(socket.id);
        if (!playerId) {
          return callback?.({ success: false, error: "Không tìm thấy thông tin thí sinh" });
        }

        const player = await prisma.player.findUnique({
          where: { id: playerId },
          include: { room: true },
        });
        if (!player || !player.room) {
          return callback?.({ success: false, error: "Không tìm thấy thí sinh trong phòng này" });
        }

        const isSandboxHuman = isSandboxRoomEntity(player.room) && !isPlayerBot(player);
        playerSockets.set(socket.id, playerId);

        const cachedRoom = roomCache.get(player.room.id);
        if (cachedRoom?.teamsLocked && !isSandboxHuman) {
          return callback?.({ success: false, error: "Đội hình đã được Host khóa, không thể tự ý đổi đội!" });
        }

        // Re-join socket to rooms in case of transport upgrade or reconnect
        socket.join(`room:${player.room.code}`);
        socket.join(`room:${player.room.code}:players`);

        const team = await prisma.team.findFirst({
          where: { id: teamId, roomId: player.room.id },
        });
        if (!team) {
          return callback?.({ success: false, error: "Đội không tồn tại trong phòng này" });
        }

        const teamConfigPin = (player.room.config as any)?.teamPins?.[teamId];
        if (teamConfigPin && String(teamConfigPin).trim() !== String(pin || "").trim()) {
          return callback?.({ success: false, error: "Mã PIN của đội không chính xác!" });
        }

        await prisma.player.update({
          where: { id: playerId },
          data: {
            teamId,
            socketId: socket.id,
          },
        });

        if (isSandboxHuman) {
          roomSandboxActiveTeam.set(player.room.id, team.id);
        }

        const state = await buildRoomState(player.room.id);
        const sess = socketPlayerSessions.get(socket.id) || playerSessions.get(playerId);
        if (sess) {
          sess.teamId = team.id;
          sess.teamName = team.name;
          socketPlayerSessions.set(socket.id, sess);
          playerSessions.set(playerId, sess);
        } else {
          const newSess: CachedPlayerSession = {
            playerId,
            playerName: player.name,
            roomId: player.room.id,
            roomCode: player.room.code,
            teamId: team.id,
            teamName: team.name,
            roomMode: player.room.mode as any,
            teamMode: player.room.teamMode as any,
          };
          socketPlayerSessions.set(socket.id, newSess);
          playerSessions.set(playerId, newSess);
        }

        io.to(`room:${player.room.code}`).emit("room:state", state);
        socket.emit("room:state", state);
        callback?.({ success: true });
      } catch (err) {
        console.error("[player:select:team]", err);
        callback?.({ success: false, error: "Lỗi khi chọn đội" });
      }
    });

    // ── Display Join ────────────────────────────────────────────────────────
    socket.on("display:join", async (code) => {
      socket.join(`room:${code}`);
      socket.join(`room:${code}:display`);
      let room: any = null;
      try {
        room = await prisma.room.findUnique({
          where: { code },
          include: { quizBank: { include: { questions: { orderBy: { order: "asc" } } } } },
        });
      } catch {
        room = await prisma.room.findUnique({
          where: { code },
          include: { quizBank: true },
        }).catch(() => null);
      }
      if (room) {
        displaySockets.set(socket.id, room.id);
        restoreGameStateSnapshot(room);

        const state = await buildRoomState(room.id);
        socket.emit("room:state", state);

        // If the room is in intermission, send intermission payload; otherwise if PLAYING recover question, reveal, and timer
        const isPreparing = roomPrepareStates.has(room.id);
        const effectiveRoomStatus = roomCache.get(room.id)?.status ?? room.status;
        if (roomIntermissions.has(room.id)) {
          socket.emit("game:intermission", roomIntermissions.get(room.id)!);
        } else if (effectiveRoomStatus === "PLAYING" && !isPreparing) {
          if (roomRevealPayloads.has(room.id)) {
            socket.emit("game:answer:reveal", roomRevealPayloads.get(room.id)!);
          }
          const activeQ = roomActiveQuestions.get(room.id);
          const remaining = roomRemainingTimes.get(`${room.id}:timer`);
          const endsAt = roomTimerEndsAt.get(room.id) || activeQ?.endsAt;
          const isTimerRunning =
            (typeof remaining === "number" && remaining > 0) ||
            Boolean(endsAt && endsAt > Date.now());

          if (activeQ) {
            if (isTimerRunning) {
              activeQ.timerPending = false;
              activeQ.timerStarted = true;
              if (endsAt) activeQ.endsAt = endsAt;
              activeQ.serverTime = Date.now();
            }
            socket.emit("game:question", activeQ);
            if (isTimerRunning) {
              const effRemaining =
                typeof remaining === "number" && remaining > 0
                  ? remaining
                  : Math.max(1, Math.ceil(((endsAt || Date.now()) - Date.now()) / 1000));
              socket.emit("game:timer:started", {
                timeLimit: activeQ.timeLimit,
                endsAt,
                serverTime: Date.now(),
                questionId: activeQ.question.id,
              });
              socket.emit("game:timer", {
                remaining: effRemaining,
                total: activeQ.timeLimit,
                endsAt,
                serverTime: Date.now(),
              });
            }
          } else {
            socket.emit("game:question:clear");
          }
        }

        // Mode-specific state recovery for Display
        if (roomMysteryQuests.has(room.id)) {
          socket.emit("game:mystery:update", roomMysteryQuests.get(room.id)!);
        }
        if (roomDiceRaces.has(room.id)) {
          socket.emit("game:dice:update", roomDiceRaces.get(room.id)!);
        }
        if (roomGridCaros.has(room.id)) {
          socket.emit("game:grid:update", roomGridCaros.get(room.id)!);
        }
        if (roomWagers.has(room.id)) {
          socket.emit("game:wager:update", roomWagers.get(room.id)!);
        }
        if (roomTournaments.has(room.id)) {
          socket.emit("game:tournament:update", roomTournaments.get(room.id)!);
        }
        if (roomMagicWheels.has(room.id)) {
          socket.emit("game:magic_wheel:update", roomMagicWheels.get(room.id)!);
        }
        if (roomTieBreakers.has(room.id)) {
          socket.emit("game:tie_breaker:state", roomTieBreakers.get(room.id)!);
        }

        if (roomPrepareStates.has(room.id)) {
          const prep = roomPrepareStates.get(room.id)!;
          const remainingSec = Math.max(1, Math.ceil((prep.targetTimestamp - Date.now()) / 1000));
          if (prep.type === "STARTING") {
            socket.emit("game:starting", { seconds: remainingSec, endsAt: prep.targetTimestamp, total: 5 });
          } else if (prep.type === "PREPARE" && prep.preparePayload) {
            socket.emit("game:prepare", { ...prep.preparePayload, seconds: remainingSec, endsAt: prep.targetTimestamp, total: prep.preparePayload.total || 3 });
          }
        }
      }
    });

    // ── Submit Answer (Player Device) ─────────────────────────────────────────
    socket.on("game:answer:submit", async ({ questionId, answer, teamId, playerId: clientPlayerId, clientAnsweredAt }: any) => {
      try {
        // Security: Ràng buộc định danh chặt chẽ với socket (chống packet spoofing / mạo danh)
        let playerId = playerSockets.get(socket.id);
        if (!playerId) {
          const dbPlayer = await prisma.player.findFirst({
            where: { socketId: socket.id },
            include: { room: true },
          }).catch(() => null);
          if (dbPlayer) {
            playerId = dbPlayer.id;
            playerSockets.set(socket.id, dbPlayer.id);
          }
        }

        const isSandboxClient = Boolean(
          socket.handshake?.query?.sandbox === "1" ||
          playerId?.startsWith("sb_") ||
          playerId?.startsWith("p_sb_") ||
          clientPlayerId?.startsWith("sb_") ||
          clientPlayerId?.startsWith("p_sb_")
        );

        // Nếu client cố tình gửi clientPlayerId khác với ID thật của socket: Từ chối gói tin (trừ Sandbox Tester đổi đội)
        if (!isSandboxClient && clientPlayerId && playerId && clientPlayerId !== playerId) {
          console.warn(`[Security] Gói tin nộp bài mạo danh từ socket ${socket.id}: khai ${clientPlayerId}, thực tế ${playerId}`);
          return;
        }
        if (!playerId && isSandboxClient && clientPlayerId) {
          playerId = clientPlayerId;
          playerSockets.set(socket.id, clientPlayerId);
        }
        if (!playerId) return;

        let session = socketPlayerSessions.get(socket.id) || playerSessions.get(playerId);
        if (!session || !session.teamId) {
          const player = await prisma.player.findFirst({
            where: {
              OR: [
                { id: playerId },
                { socketId: socket.id },
                ...(clientPlayerId ? [{ id: clientPlayerId }] : []),
              ],
            },
            include: { room: true, team: true },
          });
          if (!player || !player.room) return;
          session = {
            playerId: player.id,
            playerName: player.name,
            roomId: player.room.id,
            roomCode: player.room.code,
            teamId: player.teamId || undefined,
            teamName: player.team?.name ?? player.name,
            roomMode: player.room.mode as any,
            teamMode: player.room.teamMode as any,
          };
          socketPlayerSessions.set(socket.id, session);
          playerSessions.set(player.id, session);
        }

        // Chống nộp bài thay đội khác: Chỉ chấp nhận nộp cho chính đội của socket (trong Sandbox cho phép đổi đội tức thời)
        let submissionTeamId = session.teamId;
        if (isSandboxClient && teamId) {
          session.teamId = teamId;
          submissionTeamId = teamId;
          roomSandboxActiveTeam.set(session.roomId, teamId);
        } else if (teamId && submissionTeamId && teamId !== submissionTeamId) {
          console.warn(`[Security] Gói tin nộp bài mạo danh đội từ socket ${socket.id}: khai team ${teamId}, thực tế ${submissionTeamId}`);
          return;
        }

        await processAnswerSubmission({
          io,
          roomId: session.roomId,
          questionId,
          playerId,
          teamId: submissionTeamId,
          answer,
          clientAnsweredAt,
          isAdminOverride: false,
          socket,
        });
      } catch (err) {
        console.error("[game:answer:submit] Lỗi xử lý nộp bài:", err);
      }
    });

    // ── Admin Submit Answer (MC Mode / Override / After Timeout) ──────────────
    socket.on("admin:submit:answer", async ({ questionId, teamId, playerId, answer, code }: any) => {
      const room = await getAdminRoom(socket, code);
      if (!room) return;

      const activeQ = roomActiveQuestions.get(room.id);
      const rawQuestions = room.quizBank?.questions ?? [];
      const effectiveQuestionId = questionId || activeQ?.question.id || (rawQuestions[room.currentQuestion] as any)?.id;
      if (!effectiveQuestionId) return;

      const qKey = `${room.id}:${effectiveQuestionId}`;

      let effTeamId = teamId;
      let effPlayerId = playerId;

      if (room.mode === "BOUNCEBACK") {
        const steal = roomStealBuzzed.get(qKey);
        const primary = roomPrimaryTeams.get(qKey);
        if (steal) {
          effTeamId = effTeamId || steal.teamId;
          effPlayerId = effPlayerId || steal.playerId;
        } else if (primary) {
          effTeamId = effTeamId || primary.teamId;
        }
      } else if (room.mode === "BUZZ") {
        const buzz = roomBuzzFirst.get(qKey);
        if (buzz) {
          effTeamId = effTeamId || buzz.teamId;
          effPlayerId = effPlayerId || buzz.playerId;
        }
      } else if (room.mode === "GRID_CARO") {
        const gridState = roomGridCaros.get(room.id);
        if (gridState?.currentTurnTeamId) {
          effTeamId = effTeamId || gridState.currentTurnTeamId;
        }
      } else if (room.mode === "DICE_RACE") {
        const diceState = roomDiceRaces.get(room.id);
        if (diceState?.currentTurnTeamId) {
          effTeamId = effTeamId || diceState.currentTurnTeamId;
        }
      } else if (room.mode === "MYSTERY_QUEST") {
        const questState = roomMysteryQuests.get(room.id);
        if (questState?.currentTurnTeamId) {
          effTeamId = effTeamId || questState.currentTurnTeamId;
        }
      }

      if (isSandboxRoomEntity(room) && effTeamId) {
        roomSandboxActiveTeam.set(room.id, effTeamId);
      }

      await processAnswerSubmission({
        io,
        roomId: room.id,
        questionId: effectiveQuestionId,
        playerId: effPlayerId,
        teamId: effTeamId,
        answer,
        isAdminOverride: true,
        socket,
      });
    });



    // ── Buzz ────────────────────────────────────────────────────────────────
    socket.on("game:buzz", async (payload?: { clientBuzzedAt?: number }) => {
      if (!checkActionDebounce(socket.id, 150)) return;

      const now = Date.now();
      const clientBuzzedAt = typeof payload?.clientBuzzedAt === "number" ? payload.clientBuzzedAt : now;

      const playerId = playerSockets.get(socket.id);
      if (!playerId) return;

      // Fast-path: read from memory cache (0ms DB query)
      let session = socketPlayerSessions.get(socket.id) || playerSessions.get(playerId);
      if (!session) {
        const player = await prisma.player.findUnique({
          where: { id: playerId },
          include: { room: true, team: true },
        });
        if (!player?.room || player.room.status !== "PLAYING") return;
        session = {
          playerId: player.id,
          playerName: player.name,
          roomId: player.room.id,
          roomCode: player.room.code,
          teamId: player.teamId ?? undefined,
          teamName: player.team?.name ?? player.name,
          roomMode: player.room.mode as any,
          teamMode: player.room.teamMode as any,
        };
        socketPlayerSessions.set(socket.id, session);
        playerSessions.set(player.id, session);
      }

      const activeQ = roomActiveQuestions.get(session.roomId);
      if (!activeQ || !activeQ.question?.id) return;
      const questionId = activeQ.question.id;
      const qKey = `${session.roomId}:${questionId}`;
      const mode = session.roomMode;

      if (mode === "BUZZ") {
        // Buzzer lock check
        const isUnlocked = roomBuzzUnlocked.get(qKey) ?? false;
        if (!isUnlocked) {
          socket.emit("error", "Chuông đang bị khóa! Vui lòng chờ mở chuông.");
          socket.emit("game:buzz:closed");
          return;
        }

        // Only accept if no team is currently in answering mode
        if (roomBuzzFirst.has(qKey)) {
          socket.emit("error", "Đã có đội giành quyền bấm chuông!");
          socket.emit("game:buzz:closed");
          return;
        }

        const teamId = session.teamId ?? session.playerId;
        const teamName = session.teamName ?? session.playerName;
        const maxAttempts = activeQ.buzzMaxAttempts ?? 3;
        const attempts = roomBuzzAttemptOrder.get(qKey) || [];

        if (attempts.length >= maxAttempts) {
          socket.emit("error", `Đã hết ${maxAttempts} lượt bấm chuông cho câu hỏi này!`);
          socket.emit("game:buzz:closed");
          return;
        }

        // Rule: "mỗi đội có tối đa 1 lần bấm"
        const disqSet = roomBuzzDisqualified.get(qKey);
        const alreadyBuzzed = attempts.some((a) => a.teamId === teamId) || Boolean(disqSet && disqSet.has(teamId));
        if (alreadyBuzzed) {
          socket.emit("error", "Mỗi đội chỉ được bấm chuông tối đa 1 lần cho mỗi câu hỏi!");
          socket.emit("game:buzz:closed");
          return;
        }

        // PURE FIRST-TO-ARRIVE (FIFO): Lock instantly in RAM (0ms delay)
        roomBuzzUnlocked.set(qKey, false);

        if (roomBuzzWindowTimers.has(qKey)) {
          clearTimeout(roomBuzzWindowTimers.get(qKey)!);
          roomBuzzWindowTimers.delete(qKey);
        }
        const wEndsAt = roomBuzzWindowEndsAt.get(qKey) || now;
        const remWindowMs = Math.max(0, wEndsAt - now);
        roomBuzzWindowRemaining.set(qKey, remWindowMs);

        const winnerCandidate: BuzzCandidate = {
          teamId,
          teamName,
          playerId: session.playerId,
          playerName: session.playerName,
          clientBuzzedAt,
          receivedAt: now,
          socket,
          mode: "BUZZ",
        };

        // Instant resolution: 0ms delay!
        await resolveBuzzArbitrationWinner(session.roomId, session.roomCode, questionId, "BUZZ", [winnerCandidate]);

      } else if (mode === "BOUNCEBACK") {
        const isSteal = roomStealPhase.get(qKey) ?? false;
        if (!isSteal) {
          socket.emit("error", "Chưa mở lượt cướp điểm!");
          socket.emit("game:buzz:closed");
          return;
        }

        // Primary team cannot steal their own question!
        const primary = roomPrimaryTeams.get(qKey);
        if (session.teamId && primary && session.teamId === primary.teamId) {
          socket.emit("error", "Đội của bạn là đội trả lời chính, không thể cướp lượt câu này!");
          socket.emit("game:buzz:closed");
          return;
        }

        // Only first steal buzz wins
        if (roomStealBuzzed.has(qKey)) {
          socket.emit("error", "Đã có đội cướp chuông trước!");
          socket.emit("game:buzz:closed");
          return;
        }

        const teamId = session.teamId ?? session.playerId;
        const teamName = session.teamName ?? session.playerName;

        // PURE FIRST-TO-ARRIVE (FIFO): Lock steal phase instantly in RAM (0ms delay)
        if (roomStealTimer.has(qKey)) {
          clearTimeout(roomStealTimer.get(qKey)!);
          roomStealTimer.delete(qKey);
        }
        roomStealPhase.set(qKey, false);

        const winnerCandidate: BuzzCandidate = {
          teamId,
          teamName,
          playerId: session.playerId,
          playerName: session.playerName,
          clientBuzzedAt,
          receivedAt: now,
          socket,
          mode: "BOUNCEBACK",
        };

        // Instant resolution: 0ms delay!
        await resolveBuzzArbitrationWinner(session.roomId, session.roomCode, questionId, "BOUNCEBACK", [winnerCandidate]);
      }
    });

    // ── Admin: Buzz Unlock (Manual or Early Unlock) ───────────────────────────
    socket.on("admin:buzz:unlock", async () => {
      const room = await getAdminRoom(socket);
      if (!room || room.mode !== "BUZZ") return;

      const questions = await getRoomQuestions(room.id);
      const currentQ = questions[room.currentQuestion];
      if (!currentQ) return;
      const qKey = `${room.id}:${currentQ.id}`;

      if (roomBuzzDelayTimers.has(qKey)) {
        clearTimeout(roomBuzzDelayTimers.get(qKey)!);
        roomBuzzDelayTimers.delete(qKey);
      }
      if (roomBuzzAutoRevealTimers.has(qKey)) {
        clearTimeout(roomBuzzAutoRevealTimers.get(qKey)!);
        roomBuzzAutoRevealTimers.delete(qKey);
      }

      // Mở mới 5s khi MC bấm mở chuông
      roomBuzzWindowRemaining.set(qKey, 5000);
      await openBuzzWindow(io, room.id, room.code, currentQ.id, 5000);
    });

    // ── Admin: Buzz Judge (MC manual Correct/Wrong override) ──────────────────
    socket.on("admin:buzz:judge", async ({ isCorrect, code }: any) => {
      const room = await getAdminRoom(socket, code);
      if (!room || room.mode !== "BUZZ") return;

      const questions = await getRoomQuestions(room.id);
      const currentQ = questions[room.currentQuestion];
      if (!currentQ) return;

      const qKey = `${room.id}:${currentQ.id}`;
      if (roomBuzzAutoRevealTimers.has(qKey)) {
        clearTimeout(roomBuzzAutoRevealTimers.get(qKey)!);
        roomBuzzAutoRevealTimers.delete(qKey);
      }

      await finalizeBuzzAnswer(io, room.id, room.code, currentQ.id, isCorrect);
    });

    // ── Admin: Buzz Reveal Now (Host clicks manual reveal without waiting 2s) ──
    socket.on("admin:buzz:reveal_now", async ({ code }: any = {}) => {
      const room = await getAdminRoom(socket, code);
      if (!room || room.mode !== "BUZZ") return;

      const questions = await getRoomQuestions(room.id);
      const currentQ = questions[room.currentQuestion];
      if (!currentQ) return;

      const qKey = `${room.id}:${currentQ.id}`;
      if (roomBuzzAutoRevealTimers.has(qKey)) {
        clearTimeout(roomBuzzAutoRevealTimers.get(qKey)!);
        roomBuzzAutoRevealTimers.delete(qKey);
      }

      await finalizeBuzzAnswer(io, room.id, room.code, currentQ.id);
    });

    // ── Admin: Room Toggle Lock ───────────────────────────────────────────────
    socket.on("admin:room:toggle_lock", async ({ code }: any = {}) => {
      const room = await getAdminRoom(socket, code);
      if (!room) return;

      const currentConfig = (typeof room.config === "object" && room.config !== null) ? (room.config as any) : {};
      const newLocked = !Boolean(currentConfig.isLocked);
      const updatedConfig = { ...currentConfig, isLocked: newLocked };

      await prisma.room.update({
        where: { id: room.id },
        data: { config: updatedConfig },
      });

      const refreshedState = await buildRoomState(room.id);
      io.to(`room:${room.code}`).emit("room:state", refreshedState);
    });

    // ── Admin: Buzz Start Answer ──────────────────────────────────────────────
    socket.on("admin:buzz:start_answer", async (payload?: { duration?: number }) => {
      const room = await getAdminRoom(socket);
      if (!room) return;

      const questions = await getRoomQuestions(room.id);
      const currentQ = questions[room.currentQuestion];
      if (!currentQ) return;
      const qKey = `${room.id}:${currentQ.id}`;

      const buzz = roomBuzzFirst.get(qKey);
      if (!buzz) return;

      const isDeviceAnswer = (room.config as any)?.answerMethod !== "MC";
      const defaultDuration = isDeviceAnswer ? getBuzzedAnswerTimeLimit(currentQ) : 15;
      const timeLimit = payload?.duration && payload.duration > 0
        ? payload.duration
        : defaultDuration;

      const activeQ = roomActiveQuestions.get(room.id);
      if (activeQ) {
        activeQ.buzzAnsweringActive = true;
        activeQ.timeLimit = timeLimit;
        activeQ.startedAt = Date.now();
        activeQ.endsAt = Date.now() + timeLimit * 1000;
        activeQ.timerPending = false;
        activeQ.timerStarted = true;
        io.to(`room:${room.code}`).emit("game:question", activeQ);
      }

      io.to(`room:${room.code}`).emit("game:buzz:answering", {
        teamId: buzz.teamId,
        teamName: buzz.teamName,
        timeLimit,
        attemptNumber: buzz.attemptNumber,
        maxAttempts: activeQ?.buzzMaxAttempts,
        multiplier: buzz.multiplier,
      });
      io.to(`room:${room.code}`).emit("game:timer:started", {
        timeLimit,
        endsAt: Date.now() + timeLimit * 1000,
        serverTime: Date.now(),
        questionId: currentQ.id,
      });
      startQuestionTimer(io, room.code, room.id, currentQ.id, timeLimit);
    });

    // ── Admin: Bounceback Open Steal (5s buzzer) ──────────────────────────────
    socket.on("admin:bounceback:open_steal", async () => {
      const room = await getAdminRoom(socket);
      if (!room) return;

      const questions = await getRoomQuestions(room.id);
      const currentQ = questions[room.currentQuestion];
      if (!currentQ) return;
      await openBouncebackStealWindow(io, room.id, room.code, currentQ.id);
    });

    // ── Admin: Bounceback Judge (Primary or Steal) ────────────────────────────
    socket.on("admin:bounceback:judge", async ({ isCorrect, code }) => {
      const room = await getAdminRoom(socket, code);
      if (!room || room.mode !== "BOUNCEBACK") return;

      const rawQuestions = room.quizBank?.questions ?? [];
      const activeQ = roomActiveQuestions.get(room.id);
      const q = (activeQ ? rawQuestions.find((item: any) => item.id === activeQ.question.id) : null) || rawQuestions[room.currentQuestion];
      if (!q) return;

      const qKey = `${room.id}:${q.id}`;
      if (roomQuestionProcessed.has(qKey)) return;

      const stealInfo = roomStealBuzzed.get(qKey);
      if (stealInfo) {
        // Áp dụng lên ĐỘI CƯỚP
        await finalizeBouncebackSteal(io, room.id, room.code, q.id, isCorrect);
      } else {
        // Áp dụng lên ĐỘI CHÍNH
        await finalizeBouncebackPrimary(io, room.id, room.code, q.id, isCorrect);
      }
    });

    // ── Admin: Bounceback Start Steal Answer (Manual Trigger) ─────────────────
    socket.on("admin:bounceback:start_steal_answer", async (payload?: { duration?: number }) => {
      const room = await getAdminRoom(socket);
      if (!room) return;

      const questions = await getRoomQuestions(room.id);
      const currentQ = questions[room.currentQuestion];
      if (!currentQ) return;
      await startStealAnsweringTimer(room.id, room.code, currentQ, payload?.duration);
    });

    // ── Bounceback Select Point Level (Olympia 10, 20, 30đ) ───────────────────
    const handleBouncebackPointSelect = async (roomId: string, points: 10 | 20 | 30) => {
      const room = await prisma.room.findUnique({
        where: { id: roomId },
        include: { quizBank: { include: { questions: { orderBy: { order: "asc" } } } }, teams: true },
      });
      if (!room || room.mode !== "BOUNCEBACK") return;

      const q = room.quizBank?.questions[room.currentQuestion];
      if (!q) return;
      const qKey = `${room.id}:${q.id}`;

      const validPoints: 10 | 20 | 30 = [10, 20, 30].includes(points) ? points : 20;
      const timeLimit = validPoints === 10 ? 15 : validPoints === 20 ? 20 : 30;
      roomBouncebackSelectedPoints.set(qKey, validPoints);

      const activeQ = roomActiveQuestions.get(room.id);
      const primary = roomPrimaryTeams.get(qKey);

      if (activeQ) {
        activeQ.bouncebackSelectPhase = false;
        activeQ.selectedPointLevel = validPoints;
        activeQ.timeLimit = timeLimit;
        activeQ.question.points = validPoints;
        activeQ.question.timeLimit = timeLimit;
        activeQ.timerPending = true; // Wait for MC to start timer manually!
        activeQ.timerStarted = false;
        activeQ.startedAt = Date.now();
        activeQ.endsAt = undefined;
      }

      // 1. Emit points selected notification to all clients
      io.to(`room:${room.code}`).emit("game:bounceback:points_selected", {
        teamId: primary?.teamId || "",
        points: validPoints,
        timeLimit,
      });

      // 2. Sau khi chọn điểm xong: MỚI ĐẾM 3s chuẩn bị!
      const teamsCount = (await prisma.team.count({ where: { roomId: room.id } })) || 4;
      const totalQuestionsCount = getTargetTotalQuestions(
        room.mode,
        room.config as any,
        teamsCount,
        room.quizBank?.questions?.length || 1
      );
      const prepEndsAt = Date.now() + 3000 + 250;
      const preparePayload: GamePreparePayload = {
        questionIndex: room.currentQuestion,
        totalQuestions: totalQuestionsCount,
        points: validPoints,
        timeLimit,
        seconds: 3,
        endsAt: prepEndsAt,
        total: 3,
        bloomLevel: getBloomLevelFromPoints(validPoints),
        primaryTeamName: primary?.teamName,
      };
      io.to(`room:${room.code}`).emit("game:prepare", preparePayload);

      const launchQuestionAfterPrepare = () => {
        roomPrepareStates.delete(room.id);
        if (activeQ) {
          activeQ.timerPending = true;
          activeQ.timerStarted = false;
          io.to(`room:${room.code}`).emit("game:question", activeQ);
        }
      };

      const prepTimer = setTimeout(launchQuestionAfterPrepare, 3250);
      roomPrepareStates.set(room.id, {
        type: "PREPARE",
        questionIndex: room.currentQuestion,
        totalQuestions: totalQuestionsCount,
        targetTimestamp: prepEndsAt,
        timer: prepTimer,
        skipCallback: launchQuestionAfterPrepare,
        preparePayload,
      });
    };

    socket.on("game:bounceback:select_points", async ({ points }) => {
      const playerId = playerSockets.get(socket.id);
      if (!playerId) return;
      const player = await prisma.player.findUnique({ where: { id: playerId }, include: { room: true } });
      if (!player?.room) return;
      const room = player.room;
      const activeQ = roomActiveQuestions.get(room.id);
      const qId = activeQ?.question?.id;
      const primary = qId ? roomPrimaryTeams.get(`${room.id}:${qId}`) : undefined;
      const expectedPrimaryTeamId = primary?.teamId || activeQ?.primaryTeamId;
      const sess = socketPlayerSessions.get(socket.id) || playerSessions.get(playerId);
      const effectivePlayerTeamId = sess?.teamId || player.teamId;
      if (expectedPrimaryTeamId && effectivePlayerTeamId !== expectedPrimaryTeamId && player.id !== expectedPrimaryTeamId) {
        socket.emit("error", "Hiện đang là lượt chọn gói câu hỏi của đội chính!");
        return;
      }
      await handleBouncebackPointSelect(room.id, points as any);
    });

    socket.on("admin:bounceback:select_points", async ({ points }) => {
      const room = await getAdminRoom(socket);
      if (!room) return;
      await handleBouncebackPointSelect(room.id, points as any);
    });

    // ── Use Power-up ─────────────────────────────────────────────────────────
    socket.on("game:powerup:use", async ({ cardId, targetTeamId }) => {
      const playerId = playerSockets.get(socket.id);
      if (!playerId) return;

      const player = await prisma.player.findUnique({
        where: { id: playerId },
        include: { room: { include: { quizBank: { include: { questions: { orderBy: { order: "asc" } } } } } }, team: true },
      });
      if (!player?.room || !player.team || !player.teamId) return;

      const room = player.room;
      if (room.status !== "PLAYING") return;

      const currentQ = room.quizBank?.questions[room.currentQuestion];
      const qKey = currentQ ? `${room.id}:${currentQ.id}` : "";

      // Khóa dùng thẻ ở 5s cuối câu hỏi để đảm bảo nhịp độ thi đấu
      const timerKey = `${room.id}:timer`;
      const curRem = roomRemainingTimes.get(timerKey);
      if (typeof curRem === "number" && curRem <= 5) {
        socket.emit("error", "Đã vào 5 giây đếm ngược cuối cùng, thẻ hỗ trợ đã bị khóa để đảm bảo nhịp độ thi đấu!");
        return;
      }

      if (room.mode === "MYSTERY_QUEST") {
        socket.emit("error", "Chế độ Hành Trình Bí Ẩn không hỗ trợ thẻ bổ trợ (Power-up)!");
        return;
      }

      if (room.mode === "BOUNCEBACK" && qKey) {
        if (roomStealPhase.get(qKey) || roomStealBuzzed.has(qKey)) {
          socket.emit("error", "Toàn bộ thẻ hỗ trợ (power-up) bị vô hiệu hoá trong lượt cướp điểm!");
          return;
        }
        const primary = roomPrimaryTeams.get(qKey);
        if (primary && player.teamId !== primary.teamId) {
          socket.emit("error", "Ở phần thi Về đích, chỉ đội chính mới được dùng thẻ hỗ trợ ở câu này!");
          return;
        }
        const activeQ = roomActiveQuestions.get(room.id);
        if (activeQ?.timerStarted) {
          socket.emit("error", "Ở phần thi Về đích, Ngôi sao hy vọng và thẻ hỗ trợ chỉ được kích hoạt trước khi bắt đầu đếm ngược!");
          return;
        }
      }

      if (room.mode === "BUZZ" && qKey) {
        const activeQ = roomActiveQuestions.get(room.id);
        if (roomBuzzFirst.has(qKey) || activeQ?.buzzedTeamId || activeQ?.timerStarted) {
          socket.emit("error", "Không thể dùng thẻ hỗ trợ sau khi chuông đã bấm hoặc thời gian trả lời đã bắt đầu!");
          return;
        }
      }

      if (inFlightPowerupCards.has(cardId)) {
        socket.emit("error", "Thẻ này đang được xử lý, vui lòng không bấm liên tục!");
        return;
      }
      inFlightPowerupCards.add(cardId);

      try {
        // Fetch card from DB first (needed for type checks below)
        const card = await prisma.powerupCard.findUnique({ where: { id: cardId } });
        if (!card || card.used) {
          socket.emit("error", "Thẻ này đã được dùng hoặc không hợp lệ!");
          return;
        }
      if (card.ownerType === "TEAM" && card.teamId !== player.teamId) {
        socket.emit("error", "Thẻ này không thuộc về đội của bạn!");
        return;
      }

      if (room.teamMode === "TEAM" && qKey) {
        let teamCardsMap = roomQuestionTeamCards.get(qKey);
        if (!teamCardsMap) {
          teamCardsMap = new Map();
          roomQuestionTeamCards.set(qKey, teamCardsMap);
        }

        const existingCards = teamCardsMap.get(player.teamId) || [];
        if (existingCards.some((c) => c.type === card.type)) {
          socket.emit("error", `Đội của bạn đã kích hoạt thẻ ${CARD_METADATA[card.type as CardType]?.nameVi || card.type} ở câu hỏi này rồi!`);
          return;
        }

        // Quy tắc Mutex: Không được vừa dùng Khiên vừa dùng x2 điểm trong cùng một câu
        if (card.type === "SHIELD" && existingCards.some((c) => c.type === "SCORE_X2" || c.type === "DOUBLE")) {
          socket.emit("error", "Không thể vừa dùng Khiên Bảo Vệ vừa dùng Ngôi Sao Hy Vọng (x2 điểm) trong cùng một câu!");
          return;
        }
        if ((card.type === "SCORE_X2" || card.type === "DOUBLE") && existingCards.some((c) => c.type === "SHIELD")) {
          socket.emit("error", "Không thể vừa dùng Ngôi Sao Hy Vọng (x2 điểm) vừa dùng Khiên Bảo Vệ trong cùng một câu!");
          return;
        }
      }

      if (!isPowerupAllowedForMode(room.mode as any, card.type as any)) {
        socket.emit("error", `Thẻ ${CARD_METADATA[card.type as CardType]?.nameVi || card.type} không được phép sử dụng trong chế độ ${room.mode}!`);
        return;
      }

      if (isSharedPowerup(card.type as CardType)) {
        if (roomSharedPowerupUsedInQuestion.get(room.id)) {
          socket.emit("error", "Một đội khác đã kích hoạt thẻ dùng chung trong câu hỏi này rồi! Mỗi câu chỉ được dùng tối đa 1 thẻ dùng chung.");
          return;
        }
      }

      if (card.type === "SKIP") {
        const questions = room.quizBank?.questions ?? [];
        const nextQ = getNextUniqueQuestion(room.id, questions);
        if (!nextQ) {
          socket.emit("error", "Không còn câu hỏi dự phòng để đổi!");
          return;
        }
      }

      // Cơ chế chống 'Úp sọt' (Gang-up Protection): Miễn nhiễm 1 câu sau khi bị dính ATTACK, FREEZE hoặc PENALTY
      if ((card.type === "ATTACK" || card.type === "FREEZE" || card.type === "PENALTY") && targetTeamId) {
        const immunityKey = `${room.id}:${targetTeamId}`;
        const immuneUntilQ = roomTeamImmunity.get(immunityKey);
        if (immuneUntilQ !== undefined && immuneUntilQ >= room.currentQuestion) {
          socket.emit("error", "Đội này vừa bị tấn công và đang được kích hoạt Khiên miễn nhiễm bảo hộ trong câu hỏi này!");
          return;
        }
        // Thiết lập miễn nhiễm cho câu hỏi tiếp theo
        roomTeamImmunity.set(immunityKey, room.currentQuestion + 1);
      }

      // RÀNG BUỘC KÍCH HOẠT THẺ STEAL: Chặn dùng nếu không có đối thủ nào đủ điều kiện cướp điểm
      let stealAmount = 0;
      let stealTargetTeam: any = null;
      if (card.type === "STEAL") {
        const teams = await prisma.team.findMany({
          where: { roomId: room.id },
          orderBy: { score: "desc" },
        });
        const myTeam = teams.find((t) => t.id === player.teamId);
        const otherTeams = teams.filter((t) => t.id !== player.teamId);
        stealTargetTeam = otherTeams[0];
        stealAmount = stealTargetTeam ? computeStealAmount(stealTargetTeam.score, myTeam?.score ?? 0) : 0;
        if (!stealTargetTeam || stealAmount <= 0) {
          socket.emit("error", "Không có đối thủ nào đủ điều kiện để cướp điểm! Thẻ của bạn được bảo toàn.");
          return;
        }
      }

      await prisma.powerupCard.update({
        where: { id: cardId },
        data: { used: true, usedAt: new Date(), usedByTeamId: player.teamId },
      });

      if (room.teamMode === "TEAM" && qKey) {
        const teamCardsMap = roomQuestionTeamCards.get(qKey)!;
        const currentList = teamCardsMap.get(player.teamId) || [];
        currentList.push({
          cardId,
          type: card.type as CardType,
          usedByPlayerId: player.id,
          usedByPlayerName: player.name,
          teamId: player.teamId,
          targetTeamId,
          appliedAt: Date.now(),
        });
        teamCardsMap.set(player.teamId, currentList);
      }

      // Handle card effects
      if (card.type === "FIFTY_FIFTY" && currentQ) {
        const options = currentQ.options as any[] | null;
        if (options && options.length > 2) {
          const wrongOpts = options.filter((o: any) => !o.isCorrect);
          const shuffledWrong = shuffleArray(wrongOpts).slice(0, 2);
          const hiddenIds = shuffledWrong.map((o: any) => o.id);

          let fMap = roomFiftyFifty.get(qKey);
          if (!fMap) {
            fMap = new Map();
            roomFiftyFifty.set(qKey, fMap);
          }
          fMap.set(player.teamId, hiddenIds);

          io.to(`room:${room.code}`).emit("game:fifty_fifty:applied", {
            teamId: player.teamId,
            hiddenOptionIds: hiddenIds,
          });
        }
      } else if (card.type === "FREEZE" && targetTeamId && qKey) {
        let fSet = roomFrozenTeams.get(qKey);
        if (!fSet) {
          fSet = new Set();
          roomFrozenTeams.set(qKey, fSet);
        }
        fSet.add(targetTeamId);
      } else if (card.type === "TIME_PLUS") {
        const tKey = `${room.id}:timer`;
        const curRem = roomRemainingTimes.get(tKey);
        if (curRem !== undefined) {
          const nextRem = curRem + 15;
          roomRemainingTimes.set(tKey, nextRem);
          const curEndsAt = roomTimerEndsAt.get(room.id) ?? (Date.now() + curRem * 1000);
          const newEndsAt = curEndsAt + 15000;
          roomTimerEndsAt.set(room.id, newEndsAt);
          io.to(`room:${room.code}`).emit("game:timer", {
            remaining: nextRem,
            total: (currentQ?.timeLimit ?? 30) + 15,
            endsAt: newEndsAt,
            serverTime: Date.now(),
          });
        }
      } else if (card.type === "STEAL") {
        if (stealTargetTeam && stealAmount > 0 && player.teamId) {
          const leaderRes = await applyScoreDeltaToTeam(stealTargetTeam.id, -stealAmount);
          const myRes = await applyScoreDeltaToTeam(player.teamId, stealAmount);
          io.to(`room:${room.code}`).emit("game:score:update", [
            { teamId: stealTargetTeam.id, score: leaderRes.newScore, delta: leaderRes.effectiveDelta },
            { teamId: player.teamId, score: myRes.newScore, delta: myRes.effectiveDelta },
          ]);
        }
      } else if (card.type === "SKIP") {
        const questions = room.quizBank?.questions ?? [];
        const nextQ = getNextUniqueQuestion(room.id, questions);
        if (nextQ) {
          stopQuestionTimer(room.id);
          roomActiveQuestions.delete(room.id);
          roomRevealPayloads.delete(room.id);
          room.currentQuestion = nextQ.index;
          roomCache.set(room.id, room);
          await prisma.room.update({
            where: { id: room.id },
            data: { currentQuestion: nextQ.index },
          }).catch(console.error);

          await startQuestionPrepareAndLaunch(room, questions, nextQ.index, nextQ.question);
        }
      }

      await prisma.gameLog.create({
        data: {
          roomId: room.id,
          event: "powerup_used",
          payload: { cardId, type: card.type, usedByPlayerName: player.name, usedByTeamId: player.teamId, targetTeamId },
        },
      });

      io.to(`room:${room.code}`).emit("game:powerup:used", {
        cardId,
        type: card.type as any,
        usedByTeamId: player.teamId,
        usedByName: `${player.name} (${player.team.name})`,
        targetTeamId,
        targetTeamName: undefined,
        effect: `${CARD_METADATA[card.type as CardType]?.nameVi || card.type} đã được kích hoạt cho toàn đội!`,
      });

      if (isSharedPowerup(card.type as CardType)) {
        roomSharedPowerupUsedInQuestion.set(room.id, true);
        const activeQ = roomActiveQuestions.get(room.id);
        if (activeQ) {
          activeQ.hasSharedPowerupUsed = true;
        }
        io.to(`room:${room.code}`).emit("game:powerup:shared_locked", {
          cardType: card.type as CardType,
          usedByTeamId: player.teamId,
          usedByTeamName: player.team.name,
          questionIndex: room.currentQuestion,
        });
      }

      const state = await buildRoomState(room.id);
      io.to(`room:${room.code}`).emit("room:state", state);
    } catch (err) {
      console.error("[game:powerup:use] Error:", err);
      socket.emit("error", "Lỗi xử lý sử dụng thẻ bổ trợ!");
      const state = await buildRoomState(player.room.id).catch(() => null);
      if (state) socket.emit("room:state", state);
    } finally {
      inFlightPowerupCards.delete(cardId);
    }
  });

    async function startQuestionPrepareAndLaunch(
      room: any,
      questions: any[],
      questionIndex: number,
      specificQ?: any
    ) {
      stopQuestionTimer(room.id);
      roomRevealPayloads.delete(room.id);
      roomIntermissions.delete(room.id);
      if (roomIntermissionTimers.has(room.id)) {
        clearTimeout(roomIntermissionTimers.get(room.id)!);
        roomIntermissionTimers.delete(room.id);
      }
      io.to(`room:${room.code}`).emit("game:intermission", null);
      const existingPrepare = roomPrepareStates.get(room.id);
      if (existingPrepare?.timer) {
        clearTimeout(existingPrepare.timer);
      }
      roomPrepareStates.delete(room.id);

      const existingWagerTimer = roomWagerTimers.get(room.id);
      if (existingWagerTimer) {
        clearInterval(existingWagerTimer);
        clearTimeout(existingWagerTimer);
        roomWagerTimers.delete(room.id);
      }
      const existingWagerAutoTimer = roomWagerAutoLaunchTimers.get(room.id);
      if (existingWagerAutoTimer) {
        clearTimeout(existingWagerAutoTimer);
        roomWagerAutoLaunchTimers.delete(room.id);
      }

      const q = specificQ || questions[questionIndex];
      if (!q) return;

      // Đánh dấu câu hỏi đã được sử dụng trong phòng này để không bao giờ bị lặp lại
      let usedSet = roomUsedQuestions.get(room.id);
      if (!usedSet) {
        usedSet = new Set<string>();
        roomUsedQuestions.set(room.id, usedSet);
      }
      usedSet.add(q.id);

      const qKey = `${room.id}:${q.id}`;

      // Reset mode states for new question
      roomStealPhase.delete(qKey);
      roomStealBuzzed.delete(qKey);
      roomStealOpenedAt.delete(qKey);
      roomStealEndsAt.delete(qKey);
      roomBuzzFirst.delete(qKey);
      roomBuzzUnlocked.delete(qKey);
      roomBuzzWindowOpenedAt.delete(qKey);
      if (roomBuzzArbitration.has(qKey)) {
        clearTimeout(roomBuzzArbitration.get(qKey)!.timer);
        roomBuzzArbitration.delete(qKey);
      }
      if (roomBuzzDelayTimers.has(qKey)) {
        clearTimeout(roomBuzzDelayTimers.get(qKey)!);
        roomBuzzDelayTimers.delete(qKey);
      }
      if (roomBuzzAutoRevealTimers.has(qKey)) {
        clearTimeout(roomBuzzAutoRevealTimers.get(qKey)!);
        roomBuzzAutoRevealTimers.delete(qKey);
      }
      roomQuestionProcessed.delete(qKey);
      roomQuestionScoresCache.delete(qKey);
      roomSharedPowerupUsedInQuestion.delete(room.id);

      let primaryTeamId: string | undefined;
      let primaryTeamName: string | undefined;
      let tournamentMatchId: string | undefined;
      let gridCellId: number | undefined;
      let diceRollValue: number | undefined;

      if (room.mode === "BOUNCEBACK") {
        const teams = await prisma.team.findMany({ where: { roomId: room.id }, orderBy: { createdAt: "asc" } });
        if (teams.length > 0) {
          const config = room.config as any;
          const questionsPerTurn = config?.bouncebackQuestionsPerTurn || 1;
          const turnIndex = Math.floor(questionIndex / questionsPerTurn) % teams.length;
          const primary = teams[turnIndex];
          primaryTeamId = primary.id;
          primaryTeamName = primary.name;
          roomPrimaryTeams.set(qKey, { teamId: primary.id, teamName: primary.name });
        }
      } else if (room.mode === "TOURNAMENT") {
        const tournament = roomTournaments.get(room.id);
        const currentMatch = tournament?.matches.find((m) => m.id === tournament.currentMatchId);
        if (currentMatch) {
          primaryTeamId = currentMatch.team1Id;
          primaryTeamName = `${currentMatch.team1Name || "?"} vs ${currentMatch.team2Name || "?"}`;
          tournamentMatchId = currentMatch.id;
        }
      } else if (room.mode === "GRID_CARO") {
        const gridState = roomGridCaros.get(room.id);
        if (gridState) {
          primaryTeamId = gridState.currentTurnTeamId;
          primaryTeamName = gridState.currentTurnTeamName;
          gridCellId = gridState.selectedCellId;
        }
      } else if (room.mode === "DICE_RACE") {
        const diceState = roomDiceRaces.get(room.id);
        if (diceState) {
          primaryTeamId = diceState.currentTurnTeamId;
          primaryTeamName = diceState.currentTurnTeamName;
          diceRollValue = diceState.lastDiceRoll;
          diceState.canRollDice = false;
          diceState.dicePendingAnswer = true;
          io.to(`room:${room.code}`).emit("game:dice:update", diceState);
        }
      } else if (room.mode === "MYSTERY_QUEST") {
        const questState = roomMysteryQuests.get(room.id);
        const round = questState ? questState.currentRound : 1;
        const fallbackPts = round === 1 ? 10 : round === 2 ? 20 : round === 3 ? 30 : 40;
        q.points = normalizeToThreeLevels(q.points || fallbackPts);
        if (questState) {
          primaryTeamId = questState.currentTurnTeamId;
          primaryTeamName = questState.currentTurnTeamName;
          // Crucial fix: question launch resets phase to QUESTION_ACTIVE and clears all turn/minigame leftovers cleanly
          questState.phase = "QUESTION_ACTIVE";
          questState.baseQuestionPoints = q.points;
          questState.cardsFlippedCount = 0;
          questState.potPoints = 0;
          questState.potMultiplier = 1;
          questState.bombExploded = undefined;
          questState.turnFinishedReason = undefined;
          questState.storyResult = undefined;
          questState.lastFlippedTile = undefined;
          questState.decisionMade = undefined;
          questState.pendingSteal = undefined;
          questState.survivalDilemmaPending = false;
          questState.survivalDilemmaChoice = undefined;
          questState.isPenaltySurvivalMode = false;
          questState.memoryPairsState = getInitialMemoryPairsState(questState.promoPerk);

          const teams = await prisma.team.findMany({ where: { roomId: room.id } });
          synchronizeMysteryStageWithQuestionPoints({
            state: questState,
            questionPoints: q.points,
            theme: questState.theme,
            teams,
          });

          roomMysteryQuests.set(room.id, questState);
          io.to(`room:${room.code}`).emit("game:mystery:update", questState);
        }
      }

      const config = room.config as any;

      let bouncebackSelectPhase = false;
      const chosenPoints: (10 | 20 | 30) | undefined = roomBouncebackSelectedPoints.get(qKey);

      if (room.mode === "BOUNCEBACK") {
        if (!chosenPoints) {
          bouncebackSelectPhase = true;
        } else {
          q.points = chosenPoints;
        }
      } else if (room.mode === "MYSTERY_QUEST") {
        // Points already normalized and synchronized above
      } else if (room.mode === "DICE_RACE") {
        const teamsCount = await prisma.team.count({ where: { roomId: room.id } }).catch(() => 4);
        const round = Math.floor((room.currentQuestion || 0) / Math.max(1, teamsCount)) + 1;
        q.points = round === 1 ? 10 : round === 2 ? 20 : 30;
      } else {
        q.points = normalizeToThreeLevels(q.points || 10);
      }

      const bloomLevel = getBloomLevelFromPoints(q.points);

      const launchQuestion = async () => {
        roomPrepareStates.delete(room.id);
        const buzzMode = room.mode === "BUZZ";
        const buzzUnlockMode = config?.autoTimerStart ? (config?.buzzUnlockMode ?? "AUTO") : "MANUAL";
        const buzzAutoDelay = Math.max(3, Number(config?.buzzAutoDelay) || 3);
        const buzzUnlocked = !buzzMode;
        roomBuzzUnlocked.set(qKey, buzzUnlocked);

        let buzzMaxAttempts: number | undefined = undefined;
        if (buzzMode) {
          const totalActors = room.teamMode === "TEAM"
            ? (await prisma.team.count({ where: { roomId: room.id } }))
            : (await prisma.player.count({ where: { roomId: room.id } }));
          buzzMaxAttempts = totalActors <= 2 ? 2 : 3;
          roomBuzzWindowRemaining.set(qKey, 5000);
          roomBuzzDisqualified.set(qKey, new Set<string>());
          roomBuzzAttemptOrder.set(qKey, []);
          roomBuzzFirst.delete(qKey);
          if (roomBuzzWindowTimers.has(qKey)) {
            clearTimeout(roomBuzzWindowTimers.get(qKey)!);
            roomBuzzWindowTimers.delete(qKey);
          }
        }

        const mysteryState = roomMysteryQuests.get(room.id);
        const questionOrder =
          room.mode === "MYSTERY_QUEST" && mysteryState
            ? mysteryState.currentTurnIndex + 1
            : q.order;

        const questionState = buildQuestionState(q, {
          order: questionOrder,
          primaryTeamId,
          primaryTeamName,
          bloomLevel,
          answerMethod: config?.answerMethod ?? "DEVICE",
          tournamentMatchId,
          gridCellId,
          diceRollValue,
          wagerPhase: room.mode === "WAGER" ? "QUESTION_PERIOD" : undefined,
          buzzUnlockMode,
          buzzAutoDelaySeconds: buzzAutoDelay,
          buzzUnlocked,
          canRollDice: false,
          bouncebackSelectPhase,
          selectedPointLevel: chosenPoints,
          streakCount: primaryTeamId ? (teamStreakMap.get(primaryTeamId) || 0) : undefined,
          answerSubmissionMode: config?.answerSubmissionMode || "ALLOW_CHANGE",
        });

        if (room.mode === "CLASSIC" && !roomGoldQuestions.has(room.id)) {
          const goldSet = selectGoldQuestions(questions);
          roomGoldQuestions.set(room.id, goldSet);
        }
        questionState.isGoldQuestion = room.mode === "CLASSIC" && Boolean(roomGoldQuestions.get(room.id)?.has(q.id));

        if (buzzMode) {
          questionState.buzzAttemptNumber = 1;
          questionState.buzzMaxAttempts = buzzMaxAttempts;
          questionState.buzzDisqualifiedTeamIds = [];
        }

        const standardTimeLimit = getStandardQuestionTimeLimit(q, chosenPoints);
        questionState.timeLimit = standardTimeLimit;
        questionState.question.timeLimit = standardTimeLimit;

        roomOriginalQuestions.set(qKey, q);

        // Đếm ngược thủ công (Manual Timer) mặc định cho TẤT CẢ các mode
        // Tự động đếm ngay nếu config.autoTimerStart === true hoặc (Classic / Elimination) bật setting autoTimerOnQuestionShow
        const isAutoTimer = (config?.autoTimerStart === true || ((room.mode === "CLASSIC" || room.mode === "ELIMINATION") && (config?.autoTimerOnQuestionShow === true || config?.autoTimerStart === true))) && !bouncebackSelectPhase;
        if (!isAutoTimer) {
          questionState.timerPending = true;
          questionState.timerStarted = false;
          roomActiveQuestions.set(room.id, questionState);
          io.to(`room:${room.code}`).emit("game:question", questionState);
        } else {
          if (buzzMode) {
            questionState.timerPending = true;
            questionState.timerStarted = false;
            roomActiveQuestions.set(room.id, questionState);
            io.to(`room:${room.code}`).emit("game:question", questionState);

            const autoTimer = setTimeout(async () => {
              roomBuzzDelayTimers.delete(qKey);
              await openBuzzWindow(io, room.id, room.code, q.id);
            }, buzzAutoDelay * 1000);
            roomBuzzDelayTimers.set(qKey, autoTimer);
          } else {
            const endsAt = Date.now() + standardTimeLimit * 1000;
            questionState.timerPending = false;
            questionState.timerStarted = true;
            questionState.endsAt = endsAt;
            questionState.serverTime = Date.now();
            roomActiveQuestions.set(room.id, questionState);
            io.to(`room:${room.code}`).emit("game:question", questionState);
            startQuestionTimer(io, room.code, room.id, q.id, standardTimeLimit);
          }
        }

        io.to(`room:${room.code}:admin`).emit("admin:question:data", {
          questionId: q.id,
          options: q.options,
          answer: q.answer,
          type: q.type,
          explanation: q.hint || (q as any).explanation,
        });
        persistGameStateSnapshot(room.id).catch(() => {});
      };

      if (room.mode === "WAGER") {
        roomActiveQuestions.delete(room.id);
        io.to(`room:${room.code}`).emit("game:question:clear");
        const teams = await prisma.team.findMany({ where: { roomId: room.id } });
        const initialWagers: Record<string, TeamWager> = {};
        teams.forEach((t) => {
          initialWagers[t.id] = { teamId: t.id, teamName: t.name, amount: 10, submitted: false };
        });

        const prevWagerState = roomWagers.get(room.id);
        const prevWagerTeamId = prevWagerState?.lastWagerTeamId;
        const bailoutMax = config?.wagerBailoutLimit ?? 1;
        const teamBailouts = prevWagerState?.teamBailouts ?? {};
        teams.forEach((t) => {
          if (!teamBailouts[t.id]) {
            teamBailouts[t.id] = { remaining: bailoutMax, max: bailoutMax };
          }
        });

        const teamsCount = Math.max(1, teams.length);
        const wagerRounds = config?.wagerRoundsPerTeam || 2;
        const currentRoundIdx = Math.floor(questionIndex / teamsCount);
        const wagerMultCap = Math.max(1.0, Math.min(3.0, Number(config?.wagerMultiplierCap) || 2.5));
        const basePts = q.points || 10;
        const calculatedMaxBetCap = Math.floor(basePts * wagerMultCap);

        const wagerState: WagerState = {
          phase: "WAGER_PERIOD",
          wagerSubPhase: "INITIAL_5S",
          wagerTimeRemaining: 5,
          wagerTimeTotal: 5,
          minWager: 5,
          currentHighestWager: 0,
          lastWagerTeamId: undefined,
          previousQuestionWagerTeamId: prevWagerTeamId,
          autoAssignedTeamName: undefined,
          questionReady: false,
          wagerHistory: [],
          allowanceMinScore: config?.wagerMinAllowance || 50,
          initialPoints: config?.wagerInitialPoints || 50,
          topicPreview: getBroadTopic({
            topic: (q as any).topic,
            content: q.content,
            bankTitle: room.quizBank?.title || (q as any).quizBank?.title,
          }),
          difficultyPreview: bloomLevel,
          teamWagers: initialWagers,
          teamBailouts,
          bailoutQueue: prevWagerState?.bailoutQueue ?? [],
          currentQuestionBailoutUsed: false,
          maxBetCap: calculatedMaxBetCap,
          wagerMultiplierCap: wagerMultCap,
          baseQuestionPoints: basePts,
          roundIndex: currentRoundIdx,
          totalRounds: wagerRounds,
        };
        roomWagers.set(room.id, wagerState);
        io.to(`room:${room.code}`).emit("game:wager:update", wagerState);

        let initRem = 5;
        const initTimer = setInterval(async () => {
          initRem--;
          wagerState.wagerTimeRemaining = initRem;
          if (initRem <= 0) {
            clearInterval(initTimer);
            roomWagerTimers.delete(room.id);

            // Nếu không ai tự cược trong 5s, hệ thống chọn theo luật luân phiên (round-robin)
            if (!wagerState.lastWagerTeamId || wagerState.wagerHistory.length === 0) {
              const activeTeams = teams.filter((t) => !t.isEliminated);
              // Lọc bỏ đội đã cược ở câu trước để đảm bảo công bằng (không cược 2 câu liên tiếp)
              const eligibleTeams = prevWagerTeamId && activeTeams.filter((t) => t.id !== prevWagerTeamId).length > 0
                ? activeTeams.filter((t) => t.id !== prevWagerTeamId)
                : activeTeams;

              // Round-robin opening assignment: câu 1 đội 1, câu 2 đội 2, câu 3 đội 3...
              const roundRobinIndex = questionIndex % eligibleTeams.length;
              const pickedTeam = eligibleTeams[roundRobinIndex] || activeTeams[0];
              const assignedWager = pickedTeam && pickedTeam.score < 10 ? Math.min(5, pickedTeam.score > 0 ? pickedTeam.score : 5) : 10;

              if (pickedTeam) {
                wagerState.currentHighestWager = assignedWager;
                wagerState.lastWagerTeamId = pickedTeam.id;
                wagerState.autoAssignedTeamId = pickedTeam.id;
                wagerState.autoAssignedTeamName = pickedTeam.name;
                wagerState.wagerHistory = [{
                  order: 1,
                  teamId: pickedTeam.id,
                  teamName: pickedTeam.name,
                  teamColor: pickedTeam.color,
                  amount: assignedWager,
                  timestamp: Date.now(),
                }];
                wagerState.teamWagers[pickedTeam.id] = {
                  teamId: pickedTeam.id,
                  teamName: pickedTeam.name,
                  amount: assignedWager,
                  submitted: true,
                  order: 1,
                };
              }
            }

            const nextMin = (wagerState.currentHighestWager || 10) + 5;
            const canAnyBet = checkCanAnyTeamBet(teams, wagerState, nextMin);
            if (!canAnyBet) {
              // Không còn đội nào đủ điều kiện nâng cược: Tự động chốt cược ngay lập tức!
              await lockWagerAndScheduleAutoLaunch(io, room.id, room.code, wagerState);
            } else {
              // Đếm tiếp thời gian cho các đội kế tiếp cược (theo cấu hình hoặc mặc định 15s)
              const wagerDuration = (room.config as any)?.wagerTimeSeconds || 15;
              startWager15sCountdown(io, room.id, room.code, wagerDuration);
            }
          } else {
            io.to(`room:${room.code}`).emit("game:wager:update", wagerState);
          }
        }, 1000);
        roomWagerTimers.set(room.id, initTimer);
        return;
      }

      if (room.mode === "BOUNCEBACK" && bouncebackSelectPhase) {
        // Sau 5s khởi động hoặc khi chuyển câu, đội chính chọn luôn mức điểm (10, 20, 30đ) mà KHÔNG đếm 3s trước đó.
        // Sau khi đội chính chọn mức điểm xong thì mới đếm 3s chuẩn bị!
        await launchQuestion();
        return;
      }

      // Launch question directly without 3s artificial countdown!
      await launchQuestion();
    }

    // ── Fair Card Distribution & Multi-round Replenishment ──────────────────
    async function ensureInitialTeamPowerups(roomId: string, ioInstance: IO) {
      try {
        const room = await prisma.room.findUnique({
          where: { id: roomId },
          include: { teams: { include: { powerupCards: true } } },
        });
        if (!room) return;
        const config = room.config as any;
        if (room.mode === "MYSTERY_QUEST" || !config?.powerupEnabled) return;

        const allowed = (config.allowedPowerups as CardType[]) || [
          "FIFTY_FIFTY", "DOUBLE", "FREEZE", "ATTACK", "SKIP", "TIME_PLUS", "SHIELD", "STEAL", "PENALTY", "SCORE_X2"
        ];
        if (allowed.length === 0) return;

        const initialCount = config.powerupCountPerTeam || 2;
        // RÀNG BUỘC VÒNG 1: Tuyệt đối không phát thẻ STEAL ở đợt phát đầu trận (Vòng 1 / Câu 1)
        const roundOneAllowed = allowed.filter((t) => t !== "STEAL");
        const sharedAllowed = roundOneAllowed.filter((t) => isSharedPowerup(t));
        const privateAllowed = roundOneAllowed.filter((t) => !isSharedPowerup(t));
        const safePrivatePool = privateAllowed.length > 0 ? privateAllowed : roundOneAllowed;

        const sharedQuota = config.sharedPowerupTeamQuota ?? (room.teams.length <= 3 ? 1 : 2);
        const sharedProbability = config.sharedPowerupProbability ?? DEFAULT_SHARED_POWERUP_PROBABILITY;

        // Count how many teams currently have an active unused shared card
        const teamsWithShared = new Set(
          room.teams
            .filter((t) => t.powerupCards.some((c) => !c.used && isSharedPowerup(c.type as CardType)))
            .map((t) => t.id)
        );

        // Teams that currently need cards
        const teamsNeedingCards = room.teams.filter((t) => {
          const activeUnused = t.powerupCards.filter((c) => !c.used).length;
          return activeUnused < initialCount;
        });

        // How many more teams can receive a shared card?
        const slotsForShared = Math.max(0, sharedQuota - teamsWithShared.size);
        const candidatesForShared = teamsNeedingCards.filter((t) => !teamsWithShared.has(t.id));
        const luckyTeams = new Set<string>();

        if (slotsForShared > 0 && sharedAllowed.length > 0 && candidatesForShared.length > 0) {
          const shuffledCandidates = [...candidatesForShared].sort(() => Math.random() - 0.5);
          for (const cand of shuffledCandidates) {
            if (luckyTeams.size >= slotsForShared) break;
            if (Math.random() < sharedProbability) {
              luckyTeams.add(cand.id);
            }
          }
        }

        let addedAny = false;

        for (const team of room.teams) {
          const activeUnused = team.powerupCards.filter((c) => !c.used).length;
          const need = Math.max(0, initialCount - activeUnused);
          if (need <= 0) continue;

          let giveShared = luckyTeams.has(team.id) && sharedAllowed.length > 0;

          for (let i = 0; i < need; i++) {
            let cardTypeToGive: CardType;
            if (giveShared) {
              cardTypeToGive = sharedAllowed[Math.floor(Math.random() * sharedAllowed.length)];
              giveShared = false; // Only 1 shared card per team!
            } else {
              cardTypeToGive = safePrivatePool[Math.floor(Math.random() * safePrivatePool.length)];
            }

            await prisma.powerupCard.create({
              data: {
                type: cardTypeToGive as any,
                ownerType: "TEAM",
                teamId: team.id,
                roomId: room.id,
              },
            });
            addedAny = true;
          }
        }

        if (addedAny) {
          const updatedState = await buildRoomState(room.id);
          ioInstance.to(`room:${room.code}`).emit("room:state", updatedState);
        }
      } catch (err) {
        console.error("[ensureInitialTeamPowerups]", err);
      }
    }

    async function replenishTeamPowerups(roomId: string, ioInstance: IO) {
      try {
        const room = await prisma.room.findUnique({
          where: { id: roomId },
          include: { teams: { include: { powerupCards: true } } },
        });
        if (!room) return;
        const config = room.config as any;
        if (room.mode === "MYSTERY_QUEST" || !config?.powerupEnabled) return;

        const allowed = (config.allowedPowerups as CardType[]) || [
          "FIFTY_FIFTY", "DOUBLE", "FREEZE", "ATTACK", "SKIP", "TIME_PLUS", "SHIELD", "STEAL", "PENALTY", "SCORE_X2"
        ];
        if (allowed.length === 0) return;

        const maxHand = config.maxHandSize || 3;
        const sharedQuota = config.sharedPowerupTeamQuota ?? (room.teams.length <= 3 ? 1 : 2);
        const sharedProbability = config.sharedPowerupProbability ?? DEFAULT_SHARED_POWERUP_PROBABILITY;

        const sharedAllowed = allowed.filter((t) => isSharedPowerup(t));
        const privateAllowed = allowed.filter((t) => !isSharedPowerup(t));
        const safePrivatePool = privateAllowed.length > 0 ? privateAllowed : allowed;

        // Count how many teams currently have an active unused shared card
        let currentSharedTeamCount = room.teams.filter((t) =>
          !t.isEliminated && t.powerupCards.some((c) => !c.used && isSharedPowerup(c.type as CardType))
        ).length;

        let addedAny = false;

        for (const team of room.teams) {
          if (team.isEliminated) continue;
          const activeUnused = team.powerupCards.filter((c) => !c.used).length;
          if (activeUnused < maxHand) {
            // RÀNG BUỘC CƯỚP ĐIỂM: Chỉ cho phép phát thẻ STEAL nếu có ít nhất 1 đối thủ đang dẫn trước đủ điều kiện cướp
            const myScore = team.score || 0;
            const hasEligibleOpponent = room.teams.some(
              (other) => !other.isEliminated && other.id !== team.id && computeStealAmount(other.score || 0, myScore) > 0
            );
            const teamPrivatePool = hasEligibleOpponent
              ? safePrivatePool
              : safePrivatePool.filter((t) => t !== "STEAL");
            const effectivePrivatePool = teamPrivatePool.length > 0 ? teamPrivatePool : safePrivatePool;

            // Check if team is eligible for a rare shared card drop
            const hasShared = team.powerupCards.some((c) => !c.used && isSharedPowerup(c.type as CardType));
            let cardTypeToGive: CardType;

            if (
              !hasShared &&
              currentSharedTeamCount < sharedQuota &&
              sharedAllowed.length > 0 &&
              Math.random() < sharedProbability
            ) {
              cardTypeToGive = sharedAllowed[Math.floor(Math.random() * sharedAllowed.length)];
              currentSharedTeamCount++;
            } else {
              cardTypeToGive = effectivePrivatePool[Math.floor(Math.random() * effectivePrivatePool.length)];
            }

            await prisma.powerupCard.create({
              data: {
                type: cardTypeToGive as any,
                ownerType: "TEAM",
                teamId: team.id,
                roomId: room.id,
              },
            });
            addedAny = true;
          }
        }

        if (addedAny) {
          const updatedState = await buildRoomState(room.id);
          ioInstance.to(`room:${room.code}`).emit("room:state", updatedState);
        }
      } catch (err) {
        console.error("[replenishTeamPowerups]", err);
      }
    }

    // ── Admin: Next Question ──────────────────────────────────────────────────
    socket.on("admin:next", async (payload?: { code?: string }) => {
      const room = await getAdminRoom(socket, payload?.code);
      if (!room) {
        console.warn(`[admin:next] Unable to find admin room for socket ${socket.id}, payload:`, payload);
        return;
      }

      const actionKey = `${room.id}:next`;
      if (inFlightAdminActions.has(actionKey)) return;
      inFlightAdminActions.add(actionKey);
      setTimeout(() => inFlightAdminActions.delete(actionKey), 800);

      // Fast-skip if preparation/countdown is already active
      if (roomPrepareStates.has(room.id)) {
        const prep = roomPrepareStates.get(room.id);
        if (prep) {
          if (prep.timer) clearTimeout(prep.timer);
          roomPrepareStates.delete(room.id);
          if (prep.skipCallback) {
            prep.skipCallback();
            return;
          }
        }
      }

      let questions = room.quizBank?.questions ?? [];
      if (questions.length === 0) {
        questions = await getRoomQuestions(room.id);
        if (room.quizBank) {
          room.quizBank.questions = questions;
        }
      }

      if (room.mode !== "MAGIC_WHEEL" && questions.length === 0) {
        socket.emit("error", "Phòng chưa có câu hỏi nào! Vui lòng chọn bộ đề câu hỏi trước khi bắt đầu.");
        return;
      }

      if (room.status === "LOBBY") {
        // Reset state so each match starts clean with full questions bank
        roomUsedQuestions.delete(room.id);
        roomIntermissions.delete(room.id);
        if (roomIntermissionTimers.has(room.id)) {
          clearTimeout(roomIntermissionTimers.get(room.id)!);
          roomIntermissionTimers.delete(room.id);
        }

        // 1. Broadcast game:starting immediately (0ms latency so clients start countdown instantly)
        const startEndsAt = Date.now() + 5000 + 250;
        io.to(`room:${room.code}`).emit("game:starting", { seconds: 5, endsAt: startEndsAt, total: 5 });

        // Immediately register roomPrepareStates so any joining socket recognizes the warmup countdown
        roomPrepareStates.set(room.id, {
          type: "STARTING",
          questionIndex: 0,
          totalQuestions: 0,
          targetTimestamp: startEndsAt,
        });

        room.currentQuestion = 0;
        room.status = "PLAYING";
        roomCache.set(room.id, room);
        await prisma.room.update({ where: { id: room.id }, data: { currentQuestion: 0, status: "PLAYING" } }).catch(console.error);

        // Ensure 2 initial cards distributed per team
        ensureInitialTeamPowerups(room.id, io).catch(console.error);

        // Mode Initializations
        const teams = await prisma.team.findMany({ where: { roomId: room.id }, orderBy: { createdAt: "asc" } });
        const config = room.config as any;

        if (room.mode !== "MAGIC_WHEEL" || questions.length > 0) {
          // Auto allocate questions based on matchMaxQuestions and mode
          const targetQCount = config?.matchMaxQuestions && config.matchMaxQuestions > 0 ? config.matchMaxQuestions : undefined;
          const allocation = allocateQuestionsForMatch({
            questions,
            targetCount: targetQCount,
            mode: room.mode as GameMode,
            teamsCount: teams.length,
            allocationStrategy: config?.questionAllocationStrategy || "ORIGINAL_POINTS",
            options: {
              eliminationStages: config?.eliminationRounds,
              bouncebackQuestionsPerTurn: config?.bouncebackQuestionsPerTurn,
              tournamentQuestionsPerMatch: config?.tournamentQuestionsPerMatch,
            },
          });

          questions = allocation.allocatedQuestions;
          roomQuestionsCache.set(room.id, questions);
          if (room.quizBank) {
            room.quizBank.questions = questions;
          }

          if (allocation.derivedConfig) {
            Object.assign(config, allocation.derivedConfig);
            room.config = config;
            prisma.room.update({ where: { id: room.id }, data: { config } }).catch(console.error);
          }
        }

        if (room.mode === "CLASSIC") {
          const goldSet = selectGoldQuestions(questions);
          roomGoldQuestions.set(room.id, goldSet);
        } else if (room.mode === "TOURNAMENT") {
          const questionsPerMatch = config?.tournamentQuestionsPerMatch || 3;
          const matches = buildTournamentMatches(teams, questionsPerMatch);
          roomTournaments.set(room.id, {
            matches,
            currentMatchId: matches[0]?.id,
            questionsPerMatch,
          });
        } else if (room.mode === "MAGIC_WHEEL") {
          const subMode = config?.magicWheelSubMode || "WORD_PUZZLE";
          const edition = config?.magicWheelEdition || "VIETNAMESE";
          const englishPreset = config?.magicWheelEnglishPreset || "RANDOM_MIX";
          const blackoutGuessedLetters = config?.magicWheelBlackoutGuessedLetters !== false;
          const operationMode: MagicWheelOperationMode =
            config?.magicWheelOperationMode === "HOST_ASSISTED" || config?.answerMethod === "MC"
              ? "HOST_ASSISTED"
              : "SELF_SERVICE";
          const totalMainRounds = Math.max(3, teams.length);
          const puzzles = buildMagicWheelMatchPuzzles(teams.length, config?.magicWheelPuzzles, edition, englishPreset);
          const firstPuzzle = puzzles[0];
          const firstStage = firstPuzzle?.stage || "TOSS_UP_1";

          const wheelState: MagicWheelState = {
            subMode,
            edition,
            englishPreset,
            blackoutGuessedLetters,
            operationMode,
            boardStage: "EMPTY_56",
            sectors: generateMagicWheelSectors(1, firstStage, edition),
            currentTurnTeamId: teams[0]?.id || "",
            currentTurnTeamName: teams[0]?.name || "",
            currentRound: 1,
            maxRounds: puzzles.length,
            roundStage: firstStage,
            mainRoundNumber: firstPuzzle?.mainRoundIndex || 0,
            totalMainRounds,
            round1StarterTeamId: teams[0]?.id || "",
            puzzles,
            currentPuzzle: firstPuzzle,
            isSpinning: false,
            spinPower: 50,
            targetRotationDegrees: 352.5,
            guessedLetters: [],
            wrongGuessesCount: {},
            freeSpinCount: {},
            roundScores: {},
            disqualifiedTeamIdsInRound: [],
            consecutiveWrongGuesses: {},
            pendingSpecialAction: "NONE",
            phase:
              firstStage === "TOSS_UP_1" || firstStage === "TOSS_UP_2"
                ? "TOSS_UP_READY"
                : "SPIN_WAITING",
            lastActionMessage: generateFlexibleMCCommentary("TOSS_UP_START", { round: 1 }),
          };
          roomMagicWheels.set(room.id, wheelState);
          // Do NOT emit game:magic_wheel:update here at 0ms — wait for completeWarmupForBoard after the 5s countdown!
        } else if (room.mode === "GRID_CARO") {
          const rows = config?.gridRows || 4;
          const cols = config?.gridCols || 4;
          const streakK = config?.gridStreakTargetK || 3;
          const bonusPts = config?.gridCaroBonusPoints || 30;
          const totalCells = rows * cols;
          const isCaroEligible = rows >= 4 && cols >= 4;
          const caroEnabled = isCaroEligible && config?.gridCaroEnabled !== false && questions.length >= totalCells;

          // 3 mức điểm chuẩn hoá cho GRID_CARO: 10đ (Dễ), 20đ (Trung bình), 30đ (Khó)
          const pointPalette: (10 | 20 | 30)[] = [10, 20, 30];

          const cells: GridCell[] = [];
          for (let r = 0; r < rows; r++) {
            for (let c = 0; c < cols; c++) {
              const cellId = r * cols + c + 1;
              const pts = pointPalette[(r * cols + c) % pointPalette.length];
              const diff: "DỄ" | "TRUNG BÌNH" | "KHÓ" =
                pts === 10 ? "DỄ" : pts === 20 ? "TRUNG BÌNH" : "KHÓ";

              cells.push({
                id: cellId,
                row: r,
                col: c,
                points: pts,
                difficulty: diff,
                isCompleted: false,
                attemptCount: 0,
              });
            }
          }

          const numTeams = Math.max(1, teams.length);
          const configuredRounds = config?.gridRoundsPerTeam || 3;
          const maxPossibleRounds = Math.max(1, Math.floor(questions.length / numTeams));
          const maxRounds = Math.min(configuredRounds, maxPossibleRounds);
          const maxTurns = maxRounds * numTeams;

          const gridCaroState: GridCaroState = {
            rows,
            cols,
            totalCells,
            cells,
            previewActive: false,
            previewRemaining: 0,
            currentTurnTeamId: teams[0]?.id,
            currentTurnTeamName: teams[0]?.name,
            currentRound: 1,
            maxRounds,
            turnsCompleted: 0,
            maxTurns,
            caroEnabled,
            streakTargetK: streakK,
            caroAchievedTeams: [],
            caroBonusPoints: bonusPts,
          };
          roomGridCaros.set(room.id, gridCaroState);
        } else if (room.mode === "DICE_RACE") {
          const configuredTiles = config?.diceTrackTotalTiles || 60;
          const totalTiles = Math.min(100, Math.max(60, configuredTiles));
          const tiles = generateBalancedDiceTiles(totalTiles);
          const teamPositions: Record<string, TeamRaceProgress> = {};
          for (const t of teams) {
            // Điểm số mặc định tính theo vị trí ô: ô xuất phát #1 tương ứng 1 điểm (thấp nhất là 1 điểm)
            await prisma.team.update({
              where: { id: t.id },
              data: { score: 1 },
            }).catch(console.error);
            t.score = 1;
            teamPositions[t.id] = {
              teamId: t.id,
              teamName: t.name,
              teamColor: t.color,
              position: 0,
              hasFinished: false,
            };
          }

          roomDiceRaces.set(room.id, {
            totalTiles,
            tiles,
            teamPositions,
            currentTurnTeamId: teams[0]?.id,
            currentTurnTeamName: teams[0]?.name,
            isRolling: false,
            dicePendingAnswer: false,
            finishLeaderboard: [],
          });
        } else if (room.mode === "WAGER") {
          const initPoints = Math.max(30, config?.wagerInitialPoints || 50);
          const bailoutMax = config?.wagerBailoutLimit ?? 1;
          for (const team of teams) {
            await prisma.team.update({
              where: { id: team.id },
              data: { score: initPoints },
            });
            team.score = initPoints;
          }
          const teamBailouts: Record<string, { remaining: number; max: number }> = {};
          teams.forEach((t) => {
            teamBailouts[t.id] = { remaining: bailoutMax, max: bailoutMax };
          });
          roomWagers.set(room.id, {
            phase: "WAGER_PERIOD",
            wagerTimeRemaining: config?.wagerTimeSeconds || 15,
            wagerTimeTotal: config?.wagerTimeSeconds || 15,
            minWager: 5,
            currentHighestWager: 0,
            lastWagerTeamId: undefined,
            wagerHistory: [],
            allowanceMinScore: config?.wagerMinAllowance || 50,
            initialPoints: initPoints,
            teamWagers: {},
            teamBailouts,
          });
        } else if (room.mode === "MYSTERY_QUEST") {
          const turnsPerTeam = config?.mysteryQuestTurnsPerTeam || 2;
          const fallbackTeam = { id: "t1", name: "Đội 1", color: "#ef4444", score: 0 };
          const activeTeams = teams.length > 0 ? teams : [fallbackTeam];
          const questState = generateMysteryStageForTurn({
            turnIndex: 0,
            currentTeam: activeTeams[0],
            teams: activeTeams,
            turnsPerTeam,
          });
          roomMysteryQuests.set(room.id, questState);
        } else if (room.mode !== "DICE_RACE" && config?.initialTeamScore && config.initialTeamScore > 0) {
          const initScore = Math.max(0, config.initialTeamScore);
          for (const team of teams) {
            if (team.score === 0) {
              await prisma.team.update({
                where: { id: team.id },
                data: { score: initScore },
              });
              team.score = initScore;
            }
          }
        }

        const updatedState = await buildRoomState(room.id);
        io.to(`room:${room.code}`).emit("room:state", updatedState);

        if (room.mode === "MYSTERY_QUEST") {
          const questState = roomMysteryQuests.get(room.id);
          if (questState) {
            io.to(`room:${room.code}`).emit("game:mystery:update", questState);
          }
        }

        if (room.mode === "GRID_CARO" || room.mode === "DICE_RACE" || room.mode === "MAGIC_WHEEL") {
          const completeWarmupForBoard = () => {
            roomPrepareStates.delete(room.id);
            io.to(`room:${room.code}`).emit("game:prepare:clear");
            if (room.mode === "GRID_CARO") {
              startGridCaroPreview(io, room.id, room.code, config?.gridPreviewDuration || 5);
            } else if (room.mode === "DICE_RACE") {
              const diceState = roomDiceRaces.get(room.id);
              if (diceState) {
                io.to(`room:${room.code}`).emit("game:dice:update", diceState);
              }
            } else if (room.mode === "MAGIC_WHEEL") {
              const wheelState = roomMagicWheels.get(room.id);
              if (wheelState) {
                io.to(`room:${room.code}`).emit("game:magic_wheel:update", wheelState);
              }
            }
          };

          const remainingWarmupDelay = Math.max(0, startEndsAt - Date.now());
          const timer = setTimeout(completeWarmupForBoard, remainingWarmupDelay);

          roomPrepareStates.set(room.id, {
            type: "STARTING",
            questionIndex: 0,
            totalQuestions: 0,
            targetTimestamp: startEndsAt,
            timer,
            skipCallback: completeWarmupForBoard,
          });
          return;
        }

        const launchWarmupToFirstQuestion = async () => {
          try {
            roomPrepareStates.delete(room.id);
            const firstRoundTargetPoints = (room.mode === "MYSTERY_QUEST" || room.mode === "DICE_RACE") ? 10 : undefined;
            const nextQ = getNextUniqueQuestion(room.id, questions, 0, firstRoundTargetPoints);
            if (nextQ) {
              const currentQIndex = nextQ.index;
              room.currentQuestion = currentQIndex;
              room.status = "PLAYING";
              roomCache.set(room.id, room);
              await prisma.room.update({
                where: { id: room.id },
                data: { currentQuestion: currentQIndex, status: "PLAYING" },
              }).catch(console.error);

              await startQuestionPrepareAndLaunch(room, questions, nextQ.index, nextQ.question);

              const refreshedState = await buildRoomState(room.id);
              io.to(`room:${room.code}`).emit("room:state", refreshedState);

              if (room.mode === "MYSTERY_QUEST") {
                const questState = roomMysteryQuests.get(room.id);
                if (questState) {
                  io.to(`room:${room.code}`).emit("game:mystery:update", questState);
                }
              }
            } else {
              console.warn(`[launchWarmupToFirstQuestion] No next question available in room ${room.code}`);
            }
          } catch (err) {
            console.error("[launchWarmupToFirstQuestion] Error:", err);
          }
        };

        const remainingWarmupDelay = Math.max(0, startEndsAt - Date.now());
        const timer = setTimeout(() => {
          launchWarmupToFirstQuestion();
        }, remainingWarmupDelay);

        const targetStartingQuestions = getTargetTotalQuestions(
          room.mode,
          config,
          teams.length,
          questions.length
        );

        roomPrepareStates.set(room.id, {
          type: "STARTING",
          questionIndex: 0,
          totalQuestions: targetStartingQuestions,
          targetTimestamp: startEndsAt,
          timer,
          skipCallback: launchWarmupToFirstQuestion,
        });
        return;
      }

      if (room.mode === "GRID_CARO") {
        stopQuestionTimer(room.id);
        roomActiveQuestions.delete(room.id);
        roomRevealPayloads.delete(room.id);
        await advanceGridToBoard(io, room.id, room.code);
        return;
      }

      if (room.mode === "MYSTERY_QUEST") {
        stopQuestionTimer(room.id);
        roomActiveQuestions.delete(room.id);
        roomRevealPayloads.delete(room.id);
        io.to(`room:${room.code}`).emit("game:question:clear");
        const questState = roomMysteryQuests.get(room.id);
        if (questState) {
          await executeMysteryAdvanceTurn(room, questState);
        }
        return;
      }

      if (room.mode === "DICE_RACE") {
        stopQuestionTimer(room.id);
        roomActiveQuestions.delete(room.id);
        roomRevealPayloads.delete(room.id);
        io.to(`room:${room.code}`).emit("game:question:clear");
        const diceState = roomDiceRaces.get(room.id);
        if (diceState) {
          const allFinished = Object.values(diceState.teamPositions).every((p) => p.hasFinished);
          if (allFinished) {
            const ended = await safelyFinishGame({ io, room, questions });
            if (!ended) return;
            return;
          }
          io.to(`room:${room.code}`).emit("game:dice:update", diceState);
        }
        return;
      }

      // Nếu đang ở màn hình Bảng xếp hạng giữa hiệp (Intermission):
      // Bấm nút sẽ vào thẳng câu hỏi tiếp theo NGAY LẬP TỨC (0s delay)!
      if (roomIntermissions.has(room.id)) {
        if (roomIntermissionTimers.has(room.id)) {
          clearTimeout(roomIntermissionTimers.get(room.id)!);
          roomIntermissionTimers.delete(room.id);
        }
        const interPayload = roomIntermissions.get(room.id)!;
        roomIntermissions.delete(room.id);
        io.to(`room:${room.code}`).emit("game:intermission", null);

        const nextIndex = interPayload.nextQuestionIndex;
        room.currentQuestion = nextIndex;
        room.status = "PLAYING";
        roomCache.set(room.id, room);
        await prisma.room.update({ where: { id: room.id }, data: { currentQuestion: nextIndex, status: "PLAYING" } }).catch(console.error);

        // Multi-round replenish: Replenish +1 card for each team with < 3 cards every 3 questions
        if (nextIndex > 0 && nextIndex % 3 === 0) {
          replenishTeamPowerups(room.id, io).catch(console.error);
        }

        const candidateQ = questions[nextIndex] || (await getRoomQuestions(room.id))[nextIndex];
        await startQuestionPrepareAndLaunch(room, questions, nextIndex, candidateQ);
        return;
      }

      // Kiểm tra giới hạn số câu hỏi của trận đấu theo luật thi đấu
      const config = room.config as any;
      const targetQuestions = getTargetTotalQuestions(
        room.mode,
        config,
        (await prisma.team.count({ where: { roomId: room.id } })) || 4,
        questions.length
      );

      const usedCount = roomUsedQuestions.get(room.id)?.size ?? 0;
      if (usedCount >= targetQuestions) {
        stopQuestionTimer(room.id);
        const ended = await safelyFinishGame({ io, room, questions });
        if (!ended) return;
        return;
      }

      const nextQ = getNextUniqueQuestion(room.id, questions);
      if (!nextQ) {
        stopQuestionTimer(room.id);
        const ended = await safelyFinishGame({ io, room, questions });
        if (!ended) return;
        return;
      }

      const nextIndex = nextQ.index;

      // Nếu đang trong câu hỏi hoặc vừa công bố đáp án xong:
      // Chuyển qua màn hình Bảng xếp hạng giữa hiệp (Leaderboard Intermission)
      stopQuestionTimer(room.id);
      roomActiveQuestions.delete(room.id);
      roomRevealPayloads.delete(room.id);

      const intermissionPayload: GameIntermissionPayload = {
        nextQuestionIndex: nextIndex,
        totalQuestions: targetQuestions,
        previousQuestionIndex: room.currentQuestion,
        titleVi: `BẢNG XẾP HẠNG SAU CÂU #${(room.currentQuestion ?? 0) + 1}`,
        countdownSeconds: 3,
      };
      roomIntermissions.set(room.id, intermissionPayload);

      io.to(`room:${room.code}`).emit("game:intermission", intermissionPayload);
      io.to(`room:${room.code}`).emit("game:question:clear");

      // Auto-advance to next question after 3s leaderboard countdown
      if (roomIntermissionTimers.has(room.id)) {
        clearTimeout(roomIntermissionTimers.get(room.id)!);
      }
      const autoTimer = setTimeout(async () => {
        try {
          if (!roomIntermissions.has(room.id)) return;
          roomIntermissions.delete(room.id);
          roomIntermissionTimers.delete(room.id);
          io.to(`room:${room.code}`).emit("game:intermission", null);

          room.currentQuestion = nextIndex;
          room.status = "PLAYING";
          roomCache.set(room.id, room);
          await prisma.room.update({ where: { id: room.id }, data: { currentQuestion: nextIndex, status: "PLAYING" } }).catch(console.error);

          if (nextIndex > 0 && nextIndex % 3 === 0) {
            replenishTeamPowerups(room.id, io).catch(console.error);
          }

          await startQuestionPrepareAndLaunch(room, questions, nextIndex, nextQ.question);
        } catch (err) {
          console.error(`[admin:next autoTimer] Error launching next question for room ${room.id}:`, err);
        }
      }, 3000);
      roomIntermissionTimers.set(room.id, autoTimer);
    });

    socket.on("admin:skip:prepare", async (payload?: { code?: string }) => {
      const room = await getAdminRoom(socket, payload?.code);
      if (!room) return;
      if (roomPrepareStates.has(room.id)) {
        const prep = roomPrepareStates.get(room.id);
        if (prep) {
          if (prep.timer) clearTimeout(prep.timer);
          roomPrepareStates.delete(room.id);
          if (prep.skipCallback) {
            prep.skipCallback();
          }
        }
      }
    });

    socket.on("admin:pause", async (payload?: { code?: string }) => {
      const room = await getAdminRoom(socket, payload?.code);
      if (!room) return;

      const timerKey = `${room.id}:timer`;
      if (roomTimers.has(timerKey)) {
        clearInterval(roomTimers.get(timerKey)!);
        roomTimers.delete(timerKey);
      }
      roomTimerEndsAt.delete(room.id);

      if (roomPrepareStates.has(room.id)) {
        const prep = roomPrepareStates.get(room.id);
        if (prep) {
          if (prep.timer) {
            clearTimeout(prep.timer);
            prep.timer = undefined;
          }
          prep.remainingMs = Math.max(500, prep.targetTimestamp - Date.now());
        }
      }

      if (roomIntermissionTimers.has(room.id)) {
        clearTimeout(roomIntermissionTimers.get(room.id)!);
        roomIntermissionTimers.delete(room.id);
      }

      room.status = "PAUSED";
      roomCache.set(room.id, room);
      await prisma.room.update({ where: { id: room.id }, data: { status: "PAUSED" } }).catch(console.error);
      io.to(`room:${room.code}`).emit("game:paused");
      const state = await buildRoomState(room.id);
      io.to(`room:${room.code}`).emit("room:state", state);
    });

    socket.on("admin:resume", async (payload?: { code?: string }) => {
      const room = await getAdminRoom(socket, payload?.code);
      if (!room) return;

      room.status = "PLAYING";
      roomCache.set(room.id, room);
      await prisma.room.update({ where: { id: room.id }, data: { status: "PLAYING" } }).catch(console.error);

      // 1. Resume preparation if it was paused
      if (roomPrepareStates.has(room.id)) {
        const prep = roomPrepareStates.get(room.id)!;
        const remainingMs = prep.remainingMs || 3000;
        prep.targetTimestamp = Date.now() + remainingMs;
        prep.remainingMs = undefined;
        prep.timer = setTimeout(() => {
          if (prep.skipCallback) {
            prep.skipCallback();
          }
        }, remainingMs);

        const remainingSec = Math.max(1, Math.ceil(remainingMs / 1000));
        if (prep.type === "STARTING") {
          io.to(`room:${room.code}`).emit("game:starting", { seconds: remainingSec, endsAt: prep.targetTimestamp, total: prep.totalQuestions || 5 });
        } else if (prep.type === "PREPARE" && prep.preparePayload) {
          io.to(`room:${room.code}`).emit("game:prepare", { ...prep.preparePayload, seconds: remainingSec, endsAt: prep.targetTimestamp });
        }
      } else {
        // 2. Resume active question timer if in progress and not revealed
        const timerKey = `${room.id}:timer`;
        const activeQ = roomActiveQuestions.get(room.id);
        const qKey = activeQ ? `${room.id}:${activeQ.question.id}` : null;
        if (activeQ && qKey && !roomQuestionProcessed.has(qKey)) {
          const remainingSec = Math.max(1, roomRemainingTimes.get(timerKey) ?? activeQ.question.timeLimit ?? 15);
          startQuestionTimer(io, room.code, room.id, activeQ.question.id, remainingSec);
          io.to(`room:${room.code}`).emit("game:timer:started");
        }
      }

      io.to(`room:${room.code}`).emit("game:resumed");
      const state = await buildRoomState(room.id);
      io.to(`room:${room.code}`).emit("room:state", state);
    });

    socket.on("admin:reveal", async (payload?: { code?: string }) => {
      const room = await getAdminRoom(socket, payload?.code);
      if (!room) {
        console.warn(`[admin:reveal] Unable to find admin room for socket ${socket.id}, payload:`, payload);
        return;
      }

      const activeQ = roomActiveQuestions.get(room.id);
      const rawQuestions = room.quizBank?.questions ?? [];
      const q = (activeQ ? rawQuestions.find((item: any) => item.id === activeQ.question.id) : null) || rawQuestions[room.currentQuestion];
      if (!q) return;

      stopQuestionTimer(room.id);
      const qKey = `${room.id}:${q.id}`;

      if (room.mode === "BOUNCEBACK") {
        if (roomStealBuzzed.has(qKey)) {
          await finalizeBouncebackSteal(io, room.id, room.code, q.id);
        } else if (roomPrimaryTeams.has(qKey)) {
          const correct = await finalizeBouncebackPrimary(io, room.id, room.code, q.id);
          if (!correct) {
            await revealCurrentAnswer(io, room.id, room.code, q.id);
          }
        } else {
          await revealCurrentAnswer(io, room.id, room.code, q.id);
        }
      } else if (room.mode === "BUZZ") {
        if (roomBuzzFirst.has(qKey)) {
          await finalizeBuzzAnswer(io, room.id, room.code, q.id);
        } else {
          await revealCurrentAnswer(io, room.id, room.code, q.id);
        }
      } else if (room.mode === "TOURNAMENT") {
        await finalizeTournamentQuestion(io, room.id, room.code, q.id);
      } else if (room.mode === "GRID_CARO") {
        await finalizeGridCaroQuestion(io, room.id, room.code, q.id);
      } else if (room.mode === "DICE_RACE") {
        await finalizeDiceRaceQuestion(io, room.id, room.code, q.id);
      } else if (room.mode === "WAGER") {
        await finalizeWagerQuestion(io, room.id, room.code, q.id);
      } else {
        if (room.teamMode !== "TEAM") {
          await finalizeIndividualScores(io, room.id, room.code, q.id);
        }
        await revealCurrentAnswer(io, room.id, room.code, q.id);
      }
    });

    socket.on("admin:score:manual", async ({ answerId, points }) => {
      const room = await getAdminRoom(socket);
      if (!room) return;

      const answer = await prisma.answer.update({
        where: { id: answerId },
        data: { isCorrect: points > 0, pointsAwarded: points },
      });

      if (answer.playerId) {
        const pRes = await applyScoreDeltaToPlayer(answer.playerId, points);
        io.to(`room:${room.code}`).emit("game:score:update", [
          { playerId: answer.playerId, score: pRes.newScore, delta: pRes.effectiveDelta },
        ]);
      }
      if (answer.teamId) {
        const tRes = await applyScoreDeltaToTeam(answer.teamId, points);
        io.to(`room:${room.code}`).emit("game:score:update", [
          { teamId: answer.teamId, score: tRes.newScore, delta: tRes.effectiveDelta },
        ]);
      }
    });

    // ── Admin: Answer Override Verdict (MC/Admin manual intervention for any question/mode) ──
    socket.on("admin:answer:override_verdict", async ({
      questionId,
      teamId,
      playerId,
      answerId,
      isCorrect,
      code,
    }: {
      questionId: string;
      teamId?: string;
      playerId?: string;
      answerId?: string;
      isCorrect: boolean;
      code?: string;
    }) => {
      const room = await getAdminRoom(socket, code);
      if (!room) return;

      const qKey = `${room.id}:${questionId}`;
      let answer = answerId ? await prisma.answer.findUnique({ where: { id: answerId } }) : null;
      if (!answer && questionId) {
        answer = await prisma.answer.findFirst({
          where: {
            roomId: room.id,
            questionId,
            ...(teamId ? { teamId } : playerId ? { playerId } : {}),
          },
          orderBy: { submittedAt: "desc" },
        });
      }

      const dbQuestion = await prisma.question.findUnique({ where: { id: questionId } });
      const rawQ = (await getResolvedQuestion(room.id, questionId, dbQuestion)) || (room.quizBank?.questions as any[])?.find((q: any) => q.id === questionId);
      const basePts = normalizeToThreeLevels(rawQ?.points || 10);
      const prevAwarded = answer?.pointsAwarded ?? 0;
      let newAwarded = isCorrect ? basePts : 0;
      const targetTid = teamId || answer?.teamId;
      const targetPid = playerId || answer?.playerId;

      if (!answer && (targetTid || targetPid)) {
        answer = await prisma.answer.create({
          data: {
            roomId: room.id,
            questionId,
            teamId: targetTid || null,
            playerId: targetPid || null,
            answer: "MC_OVERRIDE",
            isCorrect,
            pointsAwarded: newAwarded,
            timeSpent: 0,
          },
        }).catch(() => null);
      }

      // 1. MYSTERY_QUEST Mode: Unblock or revert decision phase
      if (room.mode === "MYSTERY_QUEST") {
        const questState = roomMysteryQuests.get(room.id);
        if (questState && questState.currentTurnTeamId === targetTid) {
          if (isCorrect) {
            newAwarded = basePts;
            questState.phase = "DECISION_CHOICE";
            questState.baseQuestionPoints = basePts;
            questState.potPoints = basePts;
            questState.potMultiplier = 1;
            questState.turnFinishedReason = undefined;
            questState.storyResult = undefined;
            questState.decisionMade = undefined;

            const allTeams = await prisma.team.findMany({ where: { roomId: room.id } });
            synchronizeMysteryStageWithQuestionPoints({
              state: questState,
              questionPoints: basePts,
              theme: questState.theme,
              teams: allTeams,
            });
          } else {
            newAwarded = 0;
            questState.phase = "TURN_SUMMARY";
            questState.turnFinishedReason = "QUESTION_FAILED";
            questState.potPoints = 0;
            questState.decisionMade = undefined;
            questState.storyResult = {
              teamId: questState.currentTurnTeamId,
              teamName: questState.currentTurnTeamName,
              teamColor: questState.currentTurnTeamColor,
              rewardText: "MC can thiệp chấm lại: Không chính xác. Lượt thi kết thúc với 0 điểm tích lũy.",
              scoreDelta: 0,
              oldScore: 0,
              newScore: 0,
            };
          }
          roomMysteryQuests.set(room.id, questState);
          io.to(`room:${room.code}`).emit("game:mystery:update", questState);
        }
      }

      // 2. GRID_CARO Mode: Claim or unclaim grid cell and check streak
      if (room.mode === "GRID_CARO") {
        const gridState = roomGridCaros.get(room.id);
        if (gridState) {
          const cell = gridState.selectedCellId ? gridState.cells.find((c) => c.id === gridState.selectedCellId) : null;
          if (cell && gridState.currentTurnTeamId === targetTid) {
            if (isCorrect && targetTid) {
              cell.isCompleted = true;
              cell.claimedByTeamId = targetTid;
              const tObj = await prisma.team.findUnique({ where: { id: targetTid } });
              cell.claimedByTeamName = tObj?.name;
              cell.claimedByTeamColor = tObj?.color;
              let awardedPoints = cell.points;

              if (gridState.caroEnabled && tObj) {
                const winningStreak = checkGridCaroStreak(
                  gridState.cells,
                  gridState.rows,
                  gridState.cols,
                  targetTid,
                  gridState.streakTargetK
                );
                if (winningStreak && winningStreak.length > 0 && !gridState.caroAchievedTeams.includes(tObj.name)) {
                  const streakPtsSum = winningStreak.reduce((acc, c) => acc + c.points, 0);
                  const avgPts = streakPtsSum / winningStreak.length;
                  const dynamicBonus = Math.max(10, Math.round(avgPts / 5) * 5);
                  gridState.caroAchievedTeams.push(tObj.name);
                  awardedPoints += dynamicBonus;
                  io.to(`room:${room.code}`).emit("game:grid:caro:celebrate", {
                    teamId: targetTid,
                    teamName: tObj.name,
                    bonusPoints: dynamicBonus,
                  });
                }
              }
              newAwarded = awardedPoints;
            } else {
              cell.isCompleted = false;
              cell.claimedByTeamId = undefined;
              cell.claimedByTeamName = undefined;
              cell.claimedByTeamColor = undefined;
              newAwarded = 0;
            }
            roomGridCaros.set(room.id, gridState);
            io.to(`room:${room.code}`).emit("game:grid:update", gridState);
          }
        }
      }

      // 3. DICE_RACE Mode: Unlock or lock dice rolling
      if (room.mode === "DICE_RACE") {
        const diceState = roomDiceRaces.get(room.id);
        if (diceState && diceState.currentTurnTeamId === targetTid) {
          diceState.canRollDice = isCorrect;
          diceState.dicePendingAnswer = false;
          newAwarded = 0;
          roomDiceRaces.set(room.id, diceState);
          io.to(`room:${room.code}`).emit("game:dice:update", diceState);
        }
      }

      // 4. WAGER Mode: Apply multiplier winnings or loss deduction
      if (room.mode === "WAGER") {
        const wagerState = roomWagers.get(room.id);
        if (wagerState && targetTid) {
          const wAmount = wagerState.teamWagers?.[targetTid]?.amount || 10;
          const wagerMult = wagerState.wagerMultiplierCap || 2.5;
          newAwarded = isCorrect ? Math.round(wAmount * wagerMult) : -wAmount;
          io.to(`room:${room.code}`).emit("game:wager:update", wagerState);
        }
      }

      // 5. BOUNCEBACK Mode: If primary team marked correct, close steal
      if (room.mode === "BOUNCEBACK") {
        const primary = roomPrimaryTeams.get(qKey);
        if (primary && primary.teamId === targetTid && isCorrect) {
          roomStealBuzzed.delete(qKey);
          roomStealPhase.delete(qKey);
        }
      }

      // Persist Answer record
      if (answer) {
        await prisma.answer.update({
          where: { id: answer.id },
          data: { isCorrect, pointsAwarded: newAwarded },
        }).catch(console.error);
      }

      // Apply net score difference
      const netDelta = newAwarded - prevAwarded;
      if (netDelta !== 0 && targetTid) {
        const tRes = await applyScoreDeltaToTeam(targetTid, netDelta);
        io.to(`room:${room.code}`).emit("game:score:update", [
          { teamId: targetTid, score: tRes.newScore, delta: tRes.effectiveDelta },
        ]);
      } else if (netDelta !== 0 && targetPid) {
        const pRes = await applyScoreDeltaToPlayer(targetPid, netDelta);
        io.to(`room:${room.code}`).emit("game:score:update", [
          { playerId: targetPid, score: pRes.newScore, delta: pRes.effectiveDelta },
        ]);
      }

      // Update in-memory reveal payload and re-broadcast
      let rev = roomRevealPayloads.get(room.id);
      if (rev && rev.answers) {
        const existingIdx = rev.answers.findIndex((a: any) =>
          (targetTid && a.teamId === targetTid) ||
          (targetPid && a.playerId === targetPid) ||
          (answer?.id && a.id === answer.id)
        );
        if (existingIdx >= 0) {
          rev.answers[existingIdx].isCorrect = isCorrect;
          rev.answers[existingIdx].pointsAwarded = newAwarded;
        } else {
          const tObj = targetTid ? await prisma.team.findUnique({ where: { id: targetTid } }) : null;
          rev.answers.push({
            id: answer?.id,
            teamId: targetTid || null,
            teamName: tObj?.name || "Đội",
            playerId: targetPid || null,
            playerName: tObj?.name || "Thí sinh",
            answer: answer?.answer || "(MC duyệt đúng)",
            isCorrect,
            pointsAwarded: newAwarded,
            timeSpent: 0,
          });
        }
        roomRevealPayloads.set(room.id, rev);
        io.to(`room:${room.code}`).emit("game:answer:reveal", rev);
      }

      // Refresh snapshot and state
      await persistGameStateSnapshot(room.id);
      const refreshedState = await buildRoomState(room.id);
      io.to(`room:${room.code}`).emit("room:state", refreshedState);
    });

    socket.on("admin:shuffle:cards", async () => {
      const room = await getAdminRoom(socket);
      if (!room) return;
      const state = await buildRoomState(room.id);
      io.to(`room:${room.code}`).emit("room:state", state);
    });

    socket.on("admin:lock:cards", async (locked: boolean) => {
      const room = await getAdminRoom(socket);
      if (!room) return;
      const config = room.config as any;
      await prisma.room.update({
        where: { id: room.id },
        data: { config: { ...config, cardsLocked: locked } },
      });
      const state = await buildRoomState(room.id);
      io.to(`room:${room.code}`).emit("room:state", state);
    });

    socket.on("admin:buzz:clear", async () => {
      const room = await getAdminRoom(socket);
      if (!room) return;
      io.to(`room:${room.code}`).emit("game:buzz:closed");
    });

    // ── Admin: Toggle Teams Lock ─────────────────────────────────────────────
    socket.on("admin:teams:toggle_lock", async ({ code }: { code?: string } = {}, callback?: (res: any) => void) => {
      try {
        const room = await getAdminRoom(socket, code);
        if (!room) return callback?.({ success: false, error: "Không có quyền Admin" });
        const cur = roomCache.get(room.id) || {};
        const newLocked = !cur.teamsLocked;
        roomCache.set(room.id, { ...cur, teamsLocked: newLocked });
        const state = await buildRoomState(room.id);
        io.to(`room:${room.code}`).emit("room:state", state);
        callback?.({ success: true, teamsLocked: newLocked });
      } catch (err: any) {
        callback?.({ success: false, error: err?.message || "Lỗi khi khóa đội hình" });
      }
    });

    // ── Admin: Reassign Player Team ───────────────────────────────────────────
    socket.on("admin:player:reassign_team", async ({ playerId, targetTeamId, code }: { playerId: string; targetTeamId?: string | null; code?: string }, callback?: (res: any) => void) => {
      try {
        const room = await getAdminRoom(socket, code);
        if (!room) return callback?.({ success: false, error: "Không có quyền Admin" });
        const player = await prisma.player.findFirst({ where: { id: playerId, roomId: room.id } });
        if (!player) return callback?.({ success: false, error: "Không tìm thấy thí sinh" });
        await prisma.player.update({
          where: { id: playerId },
          data: { teamId: targetTeamId || null },
        });
        const state = await buildRoomState(room.id);
        io.to(`room:${room.code}`).emit("room:state", state);
        callback?.({ success: true });
      } catch (err: any) {
        callback?.({ success: false, error: err?.message || "Lỗi khi chuyển đội" });
      }
    });

    // ── Admin: Kick Player ───────────────────────────────────────────────────
    socket.on("admin:kick:player", async ({ playerId }, callback) => {
      try {
        const room = await getAdminRoom(socket);
        if (!room) {
          callback?.({ success: false, error: "Không có quyền Admin" });
          return;
        }

        const playerToKick = await prisma.player.findFirst({
          where: { id: playerId, roomId: room.id },
        });

        if (!playerToKick) {
          callback?.({ success: false, error: "Không tìm thấy người chơi" });
          return;
        }

        // Delete player
        await prisma.player.delete({ where: { id: playerId } });

        // Disconnect their socket if active
        if (playerToKick.socketId) {
          const clientSock = io.sockets.sockets.get(playerToKick.socketId);
          if (clientSock) {
            clientSock.emit("error", "Bạn đã bị chủ phòng mời ra khỏi phòng.");
            clientSock.disconnect(true);
          }
          playerSockets.delete(playerToKick.socketId);
        }

        const state = await buildRoomState(room.id);
        io.to(`room:${room.code}`).emit("room:state", state);
        callback?.({ success: true });
      } catch (err) {
        console.error("[admin:kick:player]", err);
        callback?.({ success: false, error: "Lỗi khi xoá người chơi" });
      }
    });

    // ── Admin: Clean All Offline Players in Lobby ─────────────────────────────
    socket.on("admin:clean:offline", async (callback) => {
      try {
        const room = await getAdminRoom(socket);
        if (!room) {
          callback?.({ success: false, error: "Không có quyền Admin" });
          return;
        }

        const offlineCandidates = await prisma.player.findMany({
          where: {
            roomId: room.id,
            socketId: null,
            isHost: false,
          },
        });

        // Filter out anyone currently in pendingDisconnects grace period (refreshing)
        const toDeleteIds = offlineCandidates
          .filter((p) => !pendingDisconnects.has(p.id))
          .map((p) => p.id);

        let count = 0;
        if (toDeleteIds.length > 0) {
          const result = await prisma.player.deleteMany({
            where: { id: { in: toDeleteIds } },
          });
          count = result.count;
        }

        const state = await buildRoomState(room.id);
        io.to(`room:${room.code}`).emit("room:state", state);
        callback?.({ success: true, count });
      } catch (err) {
        console.error("[admin:clean:offline]", err);
        callback?.({ success: false, error: "Lỗi khi dọn dẹp thí sinh offline" });
      }
    });

    // ── Grid Caro Events ──────────────────────────────────────────────────────
    async function handleGridCellSelect(room: any, cellId: number) {
      const gridState = roomGridCaros.get(room.id);
      if (!gridState || gridState.selectedCellId || roomPrepareStates.has(room.id)) {
        if (gridState) io.to(`room:${room.code}`).emit("game:grid:update", gridState);
        return;
      }

      const cell = gridState.cells.find((c) => c.id === cellId);
      if (!cell || cell.isCompleted) {
        io.to(`room:${room.code}`).emit("game:grid:update", gridState);
        return;
      }

      const autoAdvanceKey = `${room.id}:auto_advance`;
      if (roomGridTimers.has(autoAdvanceKey)) {
        clearInterval(roomGridTimers.get(autoAdvanceKey)!);
        roomGridTimers.delete(autoAdvanceKey);
      }
      gridState.autoAdvanceSeconds = undefined;

      gridState.selectedCellId = cellId;
      gridState.selectedCellAnimation = true;
      gridState.questionReady = false;

      const currentTeam = room.teams?.find((t: any) => t.id === gridState.currentTurnTeamId);
      gridState.selectedCellInfo = {
        cellId: cell.id,
        points: cell.points,
        difficulty: cell.difficulty,
        teamId: gridState.currentTurnTeamId,
        teamName: currentTeam?.name || gridState.currentTurnTeamName || "Thí sinh",
        teamColor: currentTeam?.color,
      };

      io.to(`room:${room.code}`).emit("game:grid:update", gridState);

      let usedSet = roomUsedQuestions.get(room.id);
      if (!usedSet) {
        usedSet = new Set<string>();
        roomUsedQuestions.set(room.id, usedSet);
      }

      const rawQuestions = ((roomQuestionsCache.get(room.id) || room.quizBank?.questions || []) as any[]);
      const getEffPoints = (q: any, idx: number): number => {
        if (q.points && [10, 20, 30].includes(q.points)) return q.points;
        const diff = String(q.difficulty || "").toUpperCase();
        const bloom = String(q.bloomLevel || "").toUpperCase();
        if (diff === "EASY" || bloom === "REMEMBER" || bloom === "UNDERSTAND") return 10;
        if (diff === "MEDIUM" || bloom === "APPLY" || bloom === "ANALYZE") return 20;
        if (diff === "HARD" || bloom === "EVALUATE" || bloom === "CREATE") return 30;
        return ((idx % 3) + 1) * 10;
      };

      // Ưu tiên câu hỏi chưa dùng có điểm chuẩn hoá hoặc độ khó Bloom khớp với điểm của ô
      let targetQ = rawQuestions.find((q: any, idx: number) => !usedSet!.has(q.id) && getEffPoints(q, idx) === cell.points);
      if (!targetQ) {
        targetQ = rawQuestions.find((q: any) => !usedSet!.has(q.id));
      }
      if (!targetQ) {
        // Theo quy tắc: Hết câu hỏi mà chưa ai thắng hoặc không dùng hết ô -> Dừng luôn cuộc chơi và tính hạng luôn
        gridState.selectedCellAnimation = false;
        io.to(`room:${room.code}`).emit("game:grid:update", gridState);
        const ended = await safelyFinishGame({ io, room, questions: rawQuestions });
        if (!ended) return;
        return;
      }

      usedSet.add(targetQ.id);
      targetQ.points = cell.points; // Đảm bảo điểm câu hỏi chuẩn hoá khớp chính xác ô đã chọn
      cell.questionId = targetQ.id;

      const qIndex = rawQuestions.findIndex((q: any) => q.id === targetQ!.id);
      room.currentQuestion = qIndex >= 0 ? qIndex : 0;
      await prisma.room.update({
        where: { id: room.id },
        data: { currentQuestion: room.currentQuestion },
      }).catch(console.error);
      roomCache.delete(room.id);

      // 1.5-second 3D flip animation completes, staying on board for Admin to click "Hiện câu hỏi"
      setTimeout(() => {
        gridState.selectedCellAnimation = false;
        io.to(`room:${room.code}`).emit("game:grid:update", gridState);
      }, 1500);
    }

    socket.on("game:grid:select", async ({ cellId }) => {
      const playerId = playerSockets.get(socket.id);
      if (!playerId) return;
      const player = await prisma.player.findUnique({
        where: { id: playerId },
        include: { room: { include: { teams: true, quizBank: { include: { questions: { orderBy: { order: "asc" } } } } } } },
      });
      if (!player || !player.room || player.room.mode !== "GRID_CARO" || player.room.status !== "PLAYING") return;

      const gridState = roomGridCaros.get(player.room.id);
      if (!gridState) return;

      const actingTeamId =
        (!isPlayerBot(player) && isSandboxRoomEntity(player.room) && roomSandboxActiveTeam.get(player.room.id)) ||
        socketPlayerSessions.get(socket.id)?.teamId ||
        player.teamId;

      // In Sandbox mode, switched tester team or bot on current turn can select:
      if (gridState.currentTurnTeamId === actingTeamId) {
        await handleGridCellSelect(player.room, cellId);
      } else {
        socket.emit("error", "Chưa tới lượt chọn ô của đội bạn!");
        socket.emit("game:grid:update", gridState);
      }
    });

    // ── Dice Race Events ──────────────────────────────────────────────────────
    async function executeDiceRoll(room: any, diceState: DiceRaceState, teamId: string) {
      const teamProg = diceState.teamPositions[teamId];
      if (!teamProg) return;

      const d1 = Math.floor(Math.random() * 6) + 1;
      const d2 = Math.floor(Math.random() * 6) + 1;
      const roll = d1 + d2;
      diceState.lastDiceRoll = roll;
      diceState.lastDiceValues = [d1, d2];
      diceState.rollTimestamp = Date.now();

      const landingResult = handleDiceRaceLanding({ diceState, teamId, roll });
      const newPos = landingResult.finalPosition;
      const grantAnotherRoll = landingResult.grantAnotherRoll;

      teamProg.position = newPos;
      teamProg.hasShield = landingResult.hasShield;

      // Đồng bộ điểm đội theo vị trí ô để hiển thị trên UI nhất quán (thấp nhất là 1 điểm ở ô xuất phát #1)
      const newScore = newPos + 1;
      await prisma.team.update({
        where: { id: teamId },
        data: { score: newScore },
      }).catch(console.error);

      io.to(`room:${room.code}`).emit("game:score:update", [{ teamId, score: newScore, delta: roll }]);

      io.to(`room:${room.code}`).emit("game:dice:rolled", {
        teamId,
        teamName: teamProg.teamName,
        roll,
        diceValues: [d1, d2],
      });

      // Log/message if special effect or teleport triggered
      if (landingResult.effectMessage) {
        console.log(`[DiceRace] ${teamProg.teamName}: ${landingResult.effectMessage}`);
      }

      // Kiểm tra cán đích
      if (newPos >= diceState.totalTiles - 1 && !teamProg.hasFinished) {
        teamProg.hasFinished = true;
        if (!diceState.finishLeaderboard.includes(teamProg.teamName)) {
          diceState.finishLeaderboard.push(teamProg.teamName);
        }
        teamProg.finishRank = diceState.finishLeaderboard.length;
        io.to(`room:${room.code}`).emit("game:dice:update", diceState);

        // Đội đầu tiên cán đích sẽ kết thúc trận đấu và giành chiến thắng ngay lập tức
        await prisma.room.update({ where: { id: room.id }, data: { status: "FINISHED", endedAt: new Date() } });
        const leaderboard = await buildLeaderboard(room.id);
        io.to(`room:${room.code}`).emit("game:ended", { leaderboard });
        setTimeout(() => cleanupRoomInMemory(room.id), 5000);
        return;
      }

      if (grantAnotherRoll) {
        // Ô x2 Cơ hội: được thêm 1 lần gieo nữa trước khi chuyển lượt (không mất lượt, được gieo tiếp ngay)
        diceState.canRollDice = true;
        diceState.dicePendingAnswer = false;
        diceState.extraRollGranted = true;
        teamProg.extraRollGranted = true;
      } else {
        diceState.extraRollGranted = false;
        teamProg.extraRollGranted = false;
        diceState.dicePendingAnswer = false;

        const teams = await prisma.team.findMany({ where: { roomId: room.id }, orderBy: { createdAt: "asc" } });
        if (teams.length > 0) {
          const curIdx = teams.findIndex((t) => t.id === teamId);
          const nextIdx = (curIdx + 1) % teams.length;
          diceState.currentTurnTeamId = teams[nextIdx].id;
          diceState.currentTurnTeamName = teams[nextIdx].name;
        }

        diceState.canRollDice = false;
      }

      io.to(`room:${room.code}`).emit("game:dice:update", diceState);
    }

    socket.on("game:dice:roll", async () => {
      const playerId = playerSockets.get(socket.id);
      if (!playerId) return;
      const player = await prisma.player.findUnique({
        where: { id: playerId },
        include: { room: true },
      });
      if (!player || !player.room) return;

      const actingTeamId =
        (!isPlayerBot(player) && isSandboxRoomEntity(player.room) && roomSandboxActiveTeam.get(player.room.id)) ||
        socketPlayerSessions.get(socket.id)?.teamId ||
        player.teamId;
      if (!actingTeamId) return;

      const room = player.room;
      if (room.mode !== "DICE_RACE" || room.status !== "PLAYING") return;

      const diceState = roomDiceRaces.get(room.id);
      if (!diceState || !diceState.canRollDice) {
        socket.emit("error", "Chưa được phép gieo xúc xắc hoặc bạn chưa trả lời đúng câu hỏi!");
        if (diceState) socket.emit("game:dice:update", diceState);
        return;
      }

      if (diceState.currentTurnTeamId !== actingTeamId) {
        socket.emit("error", "Chưa tới lượt tung xúc xắc của đội bạn!");
        socket.emit("game:dice:update", diceState);
        return;
      }

      // Tự động chuyển về bàn cờ trước nếu màn hình còn đang hiển thị câu hỏi / đáp án!
      if (roomActiveQuestions.has(room.id)) {
        roomActiveQuestions.delete(room.id);
        io.to(`room:${room.code}`).emit("game:question:clear");
        io.to(`room:${room.code}`).emit("game:dice:update", diceState);
        await new Promise((resolve) => setTimeout(resolve, 400));
      }

      await executeDiceRoll(room, diceState, actingTeamId);
    });

    // ── Secret Wager Events ───────────────────────────────────────────────────
    socket.on("game:wager:submit", async ({ amount }) => {
      const playerId = playerSockets.get(socket.id);
      if (!playerId) return;
      const player = await prisma.player.findUnique({
        where: { id: playerId },
        include: { room: true },
      });
      if (!player || !player.room) return;

      const actingTeamId =
        (!isPlayerBot(player) && isSandboxRoomEntity(player.room) && roomSandboxActiveTeam.get(player.room.id)) ||
        socketPlayerSessions.get(socket.id)?.teamId ||
        player.teamId;
      if (!actingTeamId) return;

      const room = player.room;
      if (room.mode !== "WAGER" || room.status !== "PLAYING") return;

      const wagerState = roomWagers.get(room.id);
      if (!wagerState || wagerState.phase !== "WAGER_PERIOD") return;

      const team = await prisma.team.findUnique({ where: { id: actingTeamId } });
      if (!team) return;

      // 0. "Và để đảm bảo công bằng, một đội không được cược 2 câu liên tiếp"
      if (wagerState.previousQuestionWagerTeamId && team.id === wagerState.previousQuestionWagerTeamId) {
        socket.emit("error", "Đội bạn đã đặt cược ở câu hỏi trước! Theo luật công bằng, đội bạn tạm nghỉ cược câu này để nhường các đội khác.");
        socket.emit("game:wager:update", wagerState);
        return;
      }

      // 1. "tránh việc spam cược, mỗi đội không được cược từ 2 lần liên tiếp trở lên"
      // Ngoại lệ: Đội được chỉ định ngẫu nhiên 10đ vẫn được chọn cược 1 lần kế tiếp
      const isAutoAssignedFirstBid = wagerState.autoAssignedTeamId === team.id;
      if (wagerState.lastWagerTeamId === team.id && !isAutoAssignedFirstBid) {
        socket.emit("error", "Đội bạn vừa đặt cược! Không được cược 2 lần liên tiếp, vui lòng chờ đội khác cược trước.");
        socket.emit("game:wager:update", wagerState);
        return;
      }

      // 2. "mỗi đội không được cược số điểm vượt quá điểm hiện tại của đội"
      if (amount > team.score) {
        socket.emit("error", `Không được cược số điểm (${amount}đ) vượt quá điểm hiện tại của đội bạn (${team.score}đ)!`);
        socket.emit("game:wager:update", wagerState);
        return;
      }

      // 2b. Kiểm tra trần cược tối đa theo hệ số điểm câu hỏi (maxBetCap)
      if (wagerState.maxBetCap && amount > wagerState.maxBetCap) {
        socket.emit("error", `Không được cược số điểm (${amount}đ) vượt quá trần cược tối đa (${wagerState.maxBetCap}đ) của câu hỏi này!`);
        socket.emit("game:wager:update", wagerState);
        return;
      }

      // 3. "ô nhỏ nhất lớn hơn số điểm hiện tại 5 điểm, các ô cược cách nhau 5 điểm, tránh cược quá tay"
      const currentHighest = wagerState.currentHighestWager || 0;
      const minOption = currentHighest + 5;
      const maxOption = currentHighest + 60;
      const isValidStep = (amount - currentHighest) % 5 === 0;

      if (amount < minOption || amount > maxOption || !isValidStep) {
        socket.emit("error", `Mức cược không hợp lệ. Vui lòng chọn 1 trong 12 ô cược từ ${minOption}đ đến ${maxOption}đ.`);
        socket.emit("game:wager:update", wagerState);
        return;
      }

      // 4. "khi số điểm cược hiện lên đã vượt quá điểm đội mình, đội mình sẽ mất quyền cược trong câu hỏi đó"
      if (team.score < minOption) {
        socket.emit("error", `Mức cược tối thiểu (${minOption}đ) đã vượt quá điểm đội bạn (${team.score}đ). Đội bạn đã mất quyền cược trong câu hỏi này!`);
        socket.emit("game:wager:update", wagerState);
        return;
      }

      // Apply the bet
      wagerState.currentHighestWager = amount;
      wagerState.lastWagerTeamId = team.id;
      if (isAutoAssignedFirstBid) {
        // Sau khi đã cược lần kế tiếp thì xóa cờ để các lượt sau tuân thủ quy tắc chống spam cược liên tiếp
        wagerState.autoAssignedTeamId = undefined;
      }
      if (!wagerState.wagerHistory) wagerState.wagerHistory = [];
      const order = wagerState.wagerHistory.length + 1;
      wagerState.wagerHistory.push({
        order,
        teamId: team.id,
        teamName: team.name,
        teamColor: team.color,
        amount,
        timestamp: Date.now(),
      });

      wagerState.teamWagers[team.id] = {
        teamId: team.id,
        teamName: team.name,
        amount,
        submitted: true,
        order,
      };

      // Check which teams are now disqualified because next minimum bet > team.score
      const allTeams = await prisma.team.findMany({ where: { roomId: room.id } });
      const nextMinOption = amount + 5;
      allTeams.forEach((t) => {
        if (!wagerState.teamWagers[t.id]?.submitted && t.score < nextMinOption) {
          wagerState.teamWagers[t.id] = {
            teamId: t.id,
            teamName: t.name,
            amount: 0,
            submitted: false,
            disqualified: true,
          };
        }
      });

      const canAnyTeamBet = checkCanAnyTeamBet(allTeams, wagerState, nextMinOption);

      if (!canAnyTeamBet) {
        // Không còn đội nào có thể cược tiếp: Chốt phiên cược & tự động mở câu hỏi sau 2.5s ngay lập tức!
        await lockWagerAndScheduleAutoLaunch(io, room.id, room.code, wagerState);
        return;
      }

      const wasInitial5s = wagerState.wagerSubPhase === "INITIAL_5S";
      if (wasInitial5s) {
        // Có đội đầu tiên cược trong 5s: Tự đếm tiếp theo với thời gian đã cấu hình
        const wagerDuration = (room.config as any)?.wagerTimeSeconds || 15;
        startWager15sCountdown(io, room.id, room.code, wagerDuration);
      } else {
        // Broadcast update
        io.to(`room:${room.code}`).emit("game:wager:update", wagerState);
      }
    });

    // ── Admin Mode Controls ───────────────────────────────────────────────────
    socket.on("admin:grid:preview:start", async () => {
      const room = await getAdminRoom(socket);
      if (!room || room.mode !== "GRID_CARO") return;
      const duration = (room.config as any)?.gridPreviewDuration || 5;
      startGridCaroPreview(io, room.id, room.code, duration);
    });

    socket.on("admin:grid:preview:stop", async () => {
      const room = await getAdminRoom(socket);
      if (!room || room.mode !== "GRID_CARO") return;
      stopGridCaroPreview(io, room.id, room.code);
    });

    socket.on("admin:grid:select:manual", async ({ cellId }) => {
      const room = await getAdminRoom(socket);
      if (!room || room.mode !== "GRID_CARO" || room.status !== "PLAYING") return;
      await handleGridCellSelect(room, cellId);
    });

    socket.on("admin:grid:launch_question", async () => {
      const room = await getAdminRoom(socket);
      if (!room || room.mode !== "GRID_CARO" || room.status !== "PLAYING") return;
      const gridState = roomGridCaros.get(room.id);
      if (!gridState || !gridState.selectedCellId) return;

      const cell = gridState.cells.find((c) => c.id === gridState.selectedCellId);
      const rawQuestions = ((roomQuestionsCache.get(room.id) || room.quizBank?.questions || []) as any[]);
      const q = (cell?.questionId ? rawQuestions.find((item: any) => item.id === cell.questionId) : null) || rawQuestions[room.currentQuestion];
      if (!q) return;

      const qKey = `${room.id}:${q.id}`;
      roomQuestionProcessed.delete(qKey);
      roomQuestionScoresCache.delete(qKey);

      const qIndex = rawQuestions.findIndex((item: any) => item.id === q.id);
      if (qIndex >= 0 && room.currentQuestion !== qIndex) {
        room.currentQuestion = qIndex;
        await prisma.room.update({ where: { id: room.id }, data: { currentQuestion: qIndex } }).catch(console.error);
        roomCache.delete(room.id);
      }

      gridState.questionReady = true;
      io.to(`room:${room.code}`).emit("game:grid:update", gridState);

      const bloomLevel = getBloomLevelFromPoints(q.points);
      const config = room.config as any;

      const questionState = buildQuestionState(q, {
        primaryTeamId: gridState.currentTurnTeamId,
        primaryTeamName: gridState.currentTurnTeamName,
        bloomLevel,
        answerMethod: config?.answerMethod ?? "DEVICE",
        gridCellId: gridState.selectedCellId,
      });

      const isDeviceAnswer = (config?.answerMethod ?? "DEVICE") === "DEVICE";
      const effectiveTimeLimit = isDeviceAnswer ? getStandardQuestionTimeLimit(q, cell?.points) : (q.timeLimit || 30);
      questionState.timeLimit = effectiveTimeLimit;
      questionState.question.timeLimit = effectiveTimeLimit;

      // Do NOT start timer yet! Await Admin "Bắt đầu tính giờ"!
      questionState.timerPending = true;
      questionState.timerStarted = false;
      roomActiveQuestions.set(room.id, questionState);

      io.to(`room:${room.code}`).emit("game:question", questionState);
      io.to(`room:${room.code}:admin`).emit("admin:question:data", {
        questionId: q.id,
        options: q.options,
        answer: q.answer,
        type: q.type,
        explanation: q.hint || (q as any).explanation,
      });
    });

    socket.on("admin:question:get_data", async ({ code }: { code?: string } = {}) => {
      const room = await getAdminRoom(socket, code);
      if (!room || room.status === "LOBBY") return;
      const activeQ = roomActiveQuestions.get(room.id);
      const rawQuestions = room.quizBank?.questions ?? [];
      const q = (activeQ ? rawQuestions.find((item: any) => item.id === activeQ.question.id) : null) || rawQuestions[room.currentQuestion];
      if (q) {
        socket.emit("admin:question:data", {
          questionId: q.id,
          options: q.options,
          answer: q.answer,
          type: q.type,
          explanation: q.hint || (q as any).explanation,
        });
      }
    });

    socket.on("admin:question:start_timer", async (payload?: { code?: string }) => {
      const room = await getAdminRoom(socket, payload?.code);
      if (!room || room.status !== "PLAYING") return;

      const activeQ = roomActiveQuestions.get(room.id);
      const rawQuestions = room.quizBank?.questions ?? [];
      const q = (activeQ ? rawQuestions.find((item: any) => item.id === activeQ.question.id) : null) || rawQuestions[room.currentQuestion];
      if (!q) return;

      // 1. BOUNCEBACK Steal Timer trigger:
      if (room.mode === "BOUNCEBACK" && activeQ?.stealBuzzedTeamId) {
        await startStealAnsweringTimer(room.id, room.code, q);
        return;
      }

      // 2. BUZZ Mode: Khi MC bấm bắt đầu tính giờ, mở cửa sổ 5s bấm chuông
      if (room.mode === "BUZZ") {
        const qKey = `${room.id}:${q.id}`;
        if (roomBuzzDelayTimers.has(qKey)) {
          clearTimeout(roomBuzzDelayTimers.get(qKey)!);
          roomBuzzDelayTimers.delete(qKey);
        }
        await openBuzzWindow(io, room.id, room.code, q.id);
        return;
      }

      const effectiveTimeLimit = getStandardQuestionTimeLimit(q);
      const endsAt = Date.now() + effectiveTimeLimit * 1000;
      if (activeQ) {
        activeQ.timerPending = false;
        activeQ.timerStarted = true;
        activeQ.startedAt = Date.now();
        activeQ.endsAt = endsAt;
        activeQ.serverTime = Date.now();
        io.to(`room:${room.code}`).emit("game:question", activeQ);
        persistGameStateSnapshot(room.id).catch(() => {});
      }

      io.to(`room:${room.code}`).emit("game:timer:started", {
        timeLimit: effectiveTimeLimit,
        endsAt,
        serverTime: Date.now(),
        questionId: q.id,
      });
      startQuestionTimer(io, room.code, room.id, q.id, effectiveTimeLimit);
    });

    socket.on("admin:grid:advance_now", async () => {
      const room = await getAdminRoom(socket);
      if (!room || room.mode !== "GRID_CARO") return;
      await advanceGridToBoard(io, room.id, room.code);
    });

    socket.on("admin:dice:roll:manual", async (payload?: { code?: string }) => {
      const room = await getAdminRoom(socket, payload?.code);
      if (!room || room.mode !== "DICE_RACE") return;
      const diceState = roomDiceRaces.get(room.id);
      if (!diceState) return;

      const teamId = diceState.currentTurnTeamId;
      if (!teamId) return;

      // Tự động chuyển về bàn cờ trước nếu màn hình còn đang hiển thị câu hỏi / đáp án!
      if (roomActiveQuestions.has(room.id)) {
        roomActiveQuestions.delete(room.id);
        io.to(`room:${room.code}`).emit("game:question:clear");
        io.to(`room:${room.code}`).emit("game:dice:update", diceState);
        // Chờ 400ms để màn hình chuyển cảnh mượt về bàn cờ trước khi tung xúc xắc
        await new Promise((resolve) => setTimeout(resolve, 400));
      }

      await executeDiceRoll(room, diceState, teamId);
    });

    socket.on("admin:dice:advance_to_board", async (payload?: { code?: string }) => {
      const room = await getAdminRoom(socket, payload?.code);
      if (!room || room.mode !== "DICE_RACE") return;
      stopQuestionTimer(room.id);
      roomActiveQuestions.delete(room.id);
      roomRevealPayloads.delete(room.id);
      io.to(`room:${room.code}`).emit("game:question:clear");
      const diceState = roomDiceRaces.get(room.id);
      if (diceState) {
        io.to(`room:${room.code}`).emit("game:dice:update", diceState);
      }
    });

    // ── Mystery Quest (Hành Trình Bí Ẩn) Events ──────────────────────────────
    const roomMysteryFlipCooldown = new Map<string, number>();
    const roomMysteryTileCooldown = new Map<string, number>();
    const roomMysteryActionQueues = new Map<string, Promise<any>>();

    const enqueueMysteryAction = (roomId: string, action: () => Promise<void>) => {
      const prev = roomMysteryActionQueues.get(roomId) || Promise.resolve();
      const next = prev.then(action).catch((err) => {
        console.error("[MysteryActionQueue] Lỗi trong room:", roomId, err);
      });
      roomMysteryActionQueues.set(roomId, next);
      return next;
    };

    const executeMysteryFlip = async (room: any, _initialQuestState: any, team: any, tileId: number) => {
      return enqueueMysteryAction(room.id, async () => {
        const questState = roomMysteryQuests.get(room.id);
        if (!questState || questState.phase !== "PUSH_YOUR_LUCK") return;

        const now = Date.now();
        const normMiniType = normalizeMiniGameType(questState?.miniGameType);

        if (normMiniType === "MEMORY_PAIRS") {
          // Trong Thử Thách Lật Cặp, cho phép chọn 2 lá bài khác nhau nhanh chóng để ghép cặp mượt mà.
          // Chỉ debounce khi người chơi click đúp cùng một lá bài trong vòng 150ms.
          const lastTileFlip = roomMysteryTileCooldown.get(`${room.id}:${tileId}`) || 0;
          if (now - lastTileFlip < 150) {
            return;
          }
          roomMysteryTileCooldown.set(`${room.id}:${tileId}`, now);
        } else if (normMiniType === "ONE_SHOT_DOORS" && (questState?.oneShotState?.phase === "SELECTING" || !questState?.oneShotState?.phase)) {
          // Trong Chọn Cửa Giai Đoạn 1: Chọn 3 cửa để ra riêng nhanh chóng, không debounce nặng!
          const lastTileFlip = roomMysteryTileCooldown.get(`${room.id}:${tileId}`) || 0;
          if (now - lastTileFlip < 80) {
            return;
          }
          roomMysteryTileCooldown.set(`${room.id}:${tileId}`, now);
        } else {
          const lastFlipTime = roomMysteryFlipCooldown.get(room.id) || 0;
          if (now - lastFlipTime < 250) {
            return;
          }
          roomMysteryFlipCooldown.set(room.id, now);
        }

        const allTeams = await prisma.team.findMany({ where: { roomId: room.id } });
        const freshState = roomMysteryQuests.get(room.id) || questState;
        if (!freshState || freshState.phase !== "PUSH_YOUR_LUCK") return;

        const {
          updatedState,
          isBomb,
          scorePenalty,
          finalScoreDelta,
          shouldResetMismatchedCards,
          recipientTeamId,
          giftedPoints,
          darkBombRecipients,
          victimTeamId,
          stolenPoints,
          temperanceBonusRecipients,
        } = handleFlipCard({
          state: freshState,
          tileId,
          team,
          allTeams,
        });

        roomMysteryQuests.set(room.id, updatedState);
        io.to(`room:${room.code}`).emit("game:mystery:update", updatedState);

        // Tối ưu hóa cho Chọn Cửa: nếu chưa kết thúc lượt và chưa chọn cướp điểm thì không ghi nhận điểm
        if (normMiniType === "ONE_SHOT_DOORS" && updatedState.phase !== "TURN_SUMMARY" && !updatedState.turnFinishedReason && updatedState.phase !== "STEAL_TARGET_SELECT") {
          return;
        }

        if (updatedState.phase === "STEAL_TARGET_SELECT") {
          // CƯỚP ĐIỂM: Chờ người chơi hoặc MC chọn đội mục tiêu trong modal
        } else if (victimTeamId && stolenPoints && stolenPoints > 0) {
          // CƯỚP ĐIỂM CÓ GIỚI HẠN: Trừ điểm đội bị cướp và cộng điểm cho đội đang chơi
          const victimDelta = await applyScoreDeltaToTeam(victimTeamId, -stolenPoints);
          const stealerDelta = await applyScoreDeltaToTeam(team.id, finalScoreDelta || stolenPoints);
          io.to(`room:${room.code}`).emit("game:score:update", [
            { teamId: victimTeamId, score: victimDelta.newScore, delta: victimDelta.effectiveDelta },
            { teamId: team.id, score: stealerDelta.newScore, delta: stealerDelta.effectiveDelta },
          ]);
        } else if (isBomb) {
          if (darkBombRecipients && darkBombRecipients.length > 0) {
            // BOM HẮC ÁM: Trừ điểm đội chính và chia đều cho các đội đối thủ
            const updates: Array<{ teamId: string; score: number; delta: number }> = [];
            if (scorePenalty > 0) {
              const donorDelta = await applyScoreDeltaToTeam(team.id, -scorePenalty);
              updates.push({ teamId: team.id, score: donorDelta.newScore, delta: donorDelta.effectiveDelta });
            }
            for (const rec of darkBombRecipients) {
              if (rec.points > 0) {
                const recDelta = await applyScoreDeltaToTeam(rec.teamId, rec.points);
                updates.push({ teamId: rec.teamId, score: recDelta.newScore, delta: recDelta.effectiveDelta });
              }
            }
            if (updates.length > 0) {
              io.to(`room:${room.code}`).emit("game:score:update", updates);
            }
          } else if (recipientTeamId && giftedPoints && giftedPoints > 0) {
            // BOM TỪ THIỆN: Trừ 50% điểm của đội chính và chuyển tặng cho đội đối thủ cao điểm nhất (không phải đội trả lời chính)
            const donorDelta = await applyScoreDeltaToTeam(team.id, -giftedPoints);
            const recipientDelta = await applyScoreDeltaToTeam(recipientTeamId, giftedPoints);
            io.to(`room:${room.code}`).emit("game:score:update", [
              { teamId: team.id, score: donorDelta.newScore, delta: donorDelta.effectiveDelta },
              { teamId: recipientTeamId, score: recipientDelta.newScore, delta: recipientDelta.effectiveDelta },
            ]);
          } else if (scorePenalty > 0) {
            const deltaToApply = (finalScoreDelta !== undefined && finalScoreDelta !== 0) ? finalScoreDelta : -scorePenalty;
            const deltaRes = await applyScoreDeltaToTeam(team.id, deltaToApply);
            io.to(`room:${room.code}`).emit("game:score:update", [
              { teamId: team.id, score: deltaRes.newScore, delta: deltaRes.effectiveDelta },
            ]);
          }
        } else if (finalScoreDelta !== undefined && finalScoreDelta !== 0) {
          const deltaRes = await applyScoreDeltaToTeam(team.id, finalScoreDelta);
          const updates: Array<{ teamId: string; score: number; delta: number }> = [
            { teamId: team.id, score: deltaRes.newScore, delta: deltaRes.effectiveDelta },
          ];
          if (temperanceBonusRecipients && temperanceBonusRecipients.length > 0) {
            for (const rec of temperanceBonusRecipients) {
              if (rec.points > 0) {
                const recDelta = await applyScoreDeltaToTeam(rec.teamId, rec.points);
                updates.push({ teamId: rec.teamId, score: recDelta.newScore, delta: recDelta.effectiveDelta });
              }
            }
          }
          io.to(`room:${room.code}`).emit("game:score:update", updates);
        } else if (updatedState.turnFinishedReason === "ALL_CLEARED") {
          const deltaRes = await applyScoreDeltaToTeam(team.id, updatedState.potPoints);
          io.to(`room:${room.code}`).emit("game:score:update", [
            { teamId: team.id, score: deltaRes.newScore, delta: deltaRes.effectiveDelta },
          ]);
        }

        if (updatedState.phase === "TURN_SUMMARY" || updatedState.turnFinishedReason) {
          try {
            const allCurrentTeams = await prisma.team.findMany({ where: { roomId: room.id } });
            const notices = generatePrivateTeamNotices({
              questState: updatedState,
              allTeams: allCurrentTeams,
              currentTeamId: team.id,
              actorName: team.name,
              scoreDeltas: [
                ...(victimTeamId && stolenPoints ? [{ teamId: victimTeamId, delta: -stolenPoints }, { teamId: team.id, delta: finalScoreDelta || stolenPoints }] : []),
                ...(darkBombRecipients ? darkBombRecipients.map((r: any) => ({ teamId: r.teamId, delta: r.points })) : []),
                ...(recipientTeamId && giftedPoints ? [{ teamId: recipientTeamId, delta: giftedPoints }] : []),
                ...(scorePenalty > 0 && !darkBombRecipients && !recipientTeamId ? [{ teamId: team.id, delta: -scorePenalty }] : []),
                ...(finalScoreDelta !== undefined && finalScoreDelta !== 0 && !victimTeamId && !isBomb ? [{ teamId: team.id, delta: finalScoreDelta }] : []),
              ],
            });
            updatedState.teamNotices = notices;
          } catch (err) {
            console.error("[MysteryQuestNotices] error in executeMysteryFlip:", err);
          }
        }

        // ── Audio Trigger determination ──
        const normType = normalizeMiniGameType(updatedState.miniGameType);
        let audioTrigger: "CORRECT" | "WRONG" | "NONE" = "NONE";

        if (normType === "MEMORY_PAIRS") {
          if (updatedState.memoryPairsState?.matchedPairKey) {
            // Chỉ phát khi lật được cặp trùng nhau:
            // Nếu cặp cộng điểm -> phát đúng, nếu cặp trừ điểm (bom) -> phát sai!
            audioTrigger = isBomb ? "WRONG" : "CORRECT";
          } else if (isBomb) {
            audioTrigger = "WRONG";
          } else {
            // Flip lẻ hoặc flip lệch 2 lá không khớp: TUYỆT ĐỐI KHÔNG CÓ NHẠC!
            audioTrigger = "NONE";
          }
        } else if (normType === "ONE_SHOT_DOORS") {
          audioTrigger = updatedState.oneShotState?.phase === "RESOLVED" ? (isBomb ? "WRONG" : "CORRECT") : "NONE";
        } else if (normType === "TAROT_DESTINY") {
          audioTrigger = isBomb ? "WRONG" : "CORRECT";
        } else if (normType === "PUSH_YOUR_LUCK") {
          audioTrigger = isBomb ? "WRONG" : "NONE";
        }

        const refreshedState = await buildRoomState(room.id);
        io.to(`room:${room.code}`).emit("room:state", refreshedState);
        io.to(`room:${room.code}`).emit("game:mystery:update", updatedState);
        if (updatedState.lastFlippedTile) {
          io.to(`room:${room.code}`).emit("game:mystery:card_flipped", {
            tile: updatedState.lastFlippedTile,
            potPoints: updatedState.potPoints,
            potMultiplier: updatedState.potMultiplier,
            isBomb,
            bombExploded: updatedState.bombExploded,
            audioTrigger,
          });
        }

        // Memory Pairs mismatch: auto flip back after 1.5s
        if (shouldResetMismatchedCards && updatedState.memoryPairsState) {
          const turnIndexSnapshot = updatedState.currentTurnIndex;
          setTimeout(async () => {
            enqueueMysteryAction(room.id, async () => {
              const cur = roomMysteryQuests.get(room.id);
              if (!cur || !cur.memoryPairsState || cur.currentTurnIndex !== turnIndexSnapshot) return;
              if (!cur.memoryPairsState.isMismatchResolving && !cur.memoryPairsState.promptSecondChance) return;
              if (cur.memoryPairsState.isBombRescueActive) return; // Nếu đang trong lượt giải cứu bom, các lá phạt giữ nguyên ngửa!
              const { firstFlippedTileId, secondFlippedTileId, thirdFlippedTileId, keptBombTileIds } = cur.memoryPairsState;
              const keptBombsSet = new Set((keptBombTileIds || []).map(Number));
              cur.tiles = cur.tiles.map((t: any) => {
                const isTurnTile = Number(t.id) === Number(firstFlippedTileId) ||
                                   Number(t.id) === Number(secondFlippedTileId) ||
                                   Number(t.id) === Number(thirdFlippedTileId);
                if (isTurnTile && !keptBombsSet.has(Number(t.id))) {
                  return { ...t, isOpened: false };
                }
                return { ...t };
              });
              cur.memoryPairsState.firstFlippedTileId = null;
              cur.memoryPairsState.secondFlippedTileId = null;
              cur.memoryPairsState.thirdFlippedTileId = null;
              cur.memoryPairsState.isMismatchResolving = false;
              roomMysteryQuests.set(room.id, cur);
              io.to(`room:${room.code}`).emit("game:mystery:update", cur);
            });
          }, 1500);
        }
      });
    };

    const executeMysteryCashOut = async (room: any, questState: any, team: any) => {
      const allTeams = await prisma.team.findMany({
        where: { roomId: room.id },
        select: { id: true, name: true, color: true, score: true, isEliminated: true },
      });

      const { updatedState, finalScoreDelta, victimTeamId, stolenPoints } = handleCashOut({
        state: questState,
        team,
        allTeams,
      });

      try {
        const notices = generatePrivateTeamNotices({
          questState: updatedState,
          allTeams,
          currentTeamId: team.id,
          actorName: team.name,
          scoreDeltas: [
            ...(victimTeamId && stolenPoints ? [{ teamId: victimTeamId, delta: -stolenPoints }, { teamId: team.id, delta: finalScoreDelta || stolenPoints }] : [{ teamId: team.id, delta: finalScoreDelta }]),
          ],
        });
        updatedState.teamNotices = notices;
      } catch (err) {
        console.error("[MysteryQuestNotices] error in executeMysteryCashOut:", err);
      }

      // Save in-memory quest state and emit immediately for 0ms UI transition
      roomMysteryQuests.set(room.id, updatedState);
      io.to(`room:${room.code}`).emit("game:mystery:update", updatedState);
      io.to(`room:${room.code}`).emit("game:mystery:cashed_out", {
        teamId: team.id,
        teamName: team.name,
        totalGained: finalScoreDelta,
        newScore: (team.score || 0) + finalScoreDelta,
      });

      // Background DB persistence and room state refresh
      if (victimTeamId && stolenPoints && stolenPoints > 0) {
        Promise.all([
          applyScoreDeltaToTeam(victimTeamId, -stolenPoints),
          applyScoreDeltaToTeam(team.id, finalScoreDelta),
        ]).then(async ([victimDelta, stealerDelta]) => {
          io.to(`room:${room.code}`).emit("game:score:update", [
            { teamId: victimTeamId, score: victimDelta.newScore, delta: victimDelta.effectiveDelta },
            { teamId: team.id, score: stealerDelta.newScore, delta: stealerDelta.effectiveDelta },
          ]);
          const refreshedState = await buildRoomState(room.id);
          io.to(`room:${room.code}`).emit("room:state", refreshedState);
        }).catch((err) => {
          console.error("[MysteryCashOut] steal delta error:", err);
        });
      } else if (finalScoreDelta > 0) {
        applyScoreDeltaToTeam(team.id, finalScoreDelta).then(async (deltaRes) => {
          io.to(`room:${room.code}`).emit("game:score:update", [
            { teamId: team.id, score: deltaRes.newScore, delta: deltaRes.effectiveDelta },
          ]);
          const refreshedState = await buildRoomState(room.id);
          io.to(`room:${room.code}`).emit("room:state", refreshedState);
        }).catch((err) => {
          console.error("[MysteryCashOut] score delta error:", err);
        });
      } else {
        buildRoomState(room.id).then((refreshedState) => {
          io.to(`room:${room.code}`).emit("room:state", refreshedState);
        }).catch((err) => {
          console.error("[MysteryCashOut] buildRoomState error:", err);
        });
      }
    };

    const executeMysteryPairsDecision = async (
      room: any,
      questState: any,
      team: any,
      choice: "CASH_OUT" | "PLAY_ROUND_2"
    ) => {
      const allTeams = await prisma.team.findMany({ where: { roomId: room.id } });
      const { updatedState, finalScoreDelta } = handleMemoryPairsSecondChanceDecision({
        state: questState,
        team,
        allTeams,
        choice,
      });

      // Save in-memory quest state and emit immediately for 0ms UI transition
      roomMysteryQuests.set(room.id, updatedState);
      io.to(`room:${room.code}`).emit("game:mystery:update", updatedState);

      // Background DB persistence and room state refresh
      if (finalScoreDelta !== 0) {
        applyScoreDeltaToTeam(team.id, finalScoreDelta).then(async (deltaRes) => {
          io.to(`room:${room.code}`).emit("game:score:update", [
            { teamId: team.id, score: deltaRes.newScore, delta: deltaRes.effectiveDelta },
          ]);
          const refreshedState = await buildRoomState(room.id);
          io.to(`room:${room.code}`).emit("room:state", refreshedState);
        }).catch((err) => {
          console.error("[MysteryPairsDecision] score delta error:", err);
        });
      } else {
        buildRoomState(room.id).then((refreshedState) => {
          io.to(`room:${room.code}`).emit("room:state", refreshedState);
        }).catch((err) => {
          console.error("[MysteryPairsDecision] buildRoomState error:", err);
        });
      }
    };

    const executeMysteryDoorsDecision = async (
      room: any,
      questState: any,
      team: any,
      decision: "SAFE_EXIT" | "RISK_OPEN" | "SWAP_DOOR" | "TAKE_BASE_MINUS_HEART" | "TAKE_100_BASE" | "PROCEED_TO_SELECT_2",
      chosenDoorId?: number,
      swapRemovedDoorId?: number,
      swapAddedDoorId?: number
    ) => {
      const allTeams = await prisma.team.findMany({ where: { roomId: room.id } });
      const {
        updatedState,
        finalScoreDelta,
        victimTeamId,
        stolenPoints,
        recipientTeamId,
        giftedPoints,
        darkBombRecipients,
        temperanceBonusRecipients,
      } = handleOneShotDoorsDecision({
        state: questState,
        team,
        allTeams,
        decision,
        chosenDoorId,
        swapRemovedDoorId,
        swapAddedDoorId,
      });

      if (updatedState.phase === "TURN_SUMMARY" || updatedState.turnFinishedReason) {
        try {
          const notices = generatePrivateTeamNotices({
            questState: updatedState,
            allTeams,
            currentTeamId: team.id,
            actorName: team.name,
            scoreDeltas: [
              ...(victimTeamId && stolenPoints ? [{ teamId: victimTeamId, delta: -stolenPoints }, { teamId: team.id, delta: finalScoreDelta || stolenPoints }] : []),
              ...(darkBombRecipients ? darkBombRecipients.map((r: any) => ({ teamId: r.teamId, delta: r.points })) : []),
              ...(recipientTeamId && giftedPoints ? [{ teamId: recipientTeamId, delta: giftedPoints }] : []),
              ...(temperanceBonusRecipients ? temperanceBonusRecipients.map((r: any) => ({ teamId: r.teamId, delta: r.points })) : []),
              ...(finalScoreDelta !== undefined && finalScoreDelta !== 0 && !victimTeamId ? [{ teamId: team.id, delta: finalScoreDelta }] : []),
            ],
          });
          updatedState.teamNotices = notices;
        } catch (err) {
          console.error("[MysteryQuestNotices] error in executeMysteryDoorsDecision:", err);
        }
      }

      roomMysteryQuests.set(room.id, updatedState);
      io.to(`room:${room.code}`).emit("game:mystery:update", updatedState);

      if (victimTeamId && stolenPoints && stolenPoints > 0) {
        Promise.all([
          applyScoreDeltaToTeam(victimTeamId, -stolenPoints),
          applyScoreDeltaToTeam(team.id, finalScoreDelta),
        ]).then(async ([victimDelta, stealerDelta]) => {
          io.to(`room:${room.code}`).emit("game:score:update", [
            { teamId: victimTeamId, score: victimDelta.newScore, delta: victimDelta.effectiveDelta },
            { teamId: team.id, score: stealerDelta.newScore, delta: stealerDelta.effectiveDelta },
          ]);
          const refreshedState = await buildRoomState(room.id);
          io.to(`room:${room.code}`).emit("room:state", refreshedState);
        }).catch((err) => {
          console.error("[MysteryDoorsDecision] steal delta error:", err);
        });
      } else if (darkBombRecipients && darkBombRecipients.length > 0) {
        (async () => {
          const updates: Array<{ teamId: string; score: number; delta: number }> = [];
          if (finalScoreDelta < 0) {
            const donorDelta = await applyScoreDeltaToTeam(team.id, finalScoreDelta);
            updates.push({ teamId: team.id, score: donorDelta.newScore, delta: donorDelta.effectiveDelta });
          }
          for (const rec of darkBombRecipients) {
            if (rec.points > 0) {
              const recDelta = await applyScoreDeltaToTeam(rec.teamId, rec.points);
              updates.push({ teamId: rec.teamId, score: recDelta.newScore, delta: recDelta.effectiveDelta });
            }
          }
          if (updates.length > 0) {
            io.to(`room:${room.code}`).emit("game:score:update", updates);
          }
          const refreshedState = await buildRoomState(room.id);
          io.to(`room:${room.code}`).emit("room:state", refreshedState);
        })().catch(console.error);
      } else if (recipientTeamId && giftedPoints && giftedPoints > 0) {
        Promise.all([
          applyScoreDeltaToTeam(team.id, finalScoreDelta || -giftedPoints),
          applyScoreDeltaToTeam(recipientTeamId, giftedPoints),
        ]).then(async ([donorDelta, recipientDelta]) => {
          io.to(`room:${room.code}`).emit("game:score:update", [
            { teamId: team.id, score: donorDelta.newScore, delta: donorDelta.effectiveDelta },
            { teamId: recipientTeamId, score: recipientDelta.newScore, delta: recipientDelta.effectiveDelta },
          ]);
          const refreshedState = await buildRoomState(room.id);
          io.to(`room:${room.code}`).emit("room:state", refreshedState);
        }).catch((err) => {
          console.error("[MysteryDoorsDecision] charity bomb delta error:", err);
        });
      } else if (finalScoreDelta !== 0) {
        (async () => {
          const deltaRes = await applyScoreDeltaToTeam(team.id, finalScoreDelta);
          const updates: Array<{ teamId: string; score: number; delta: number }> = [
            { teamId: team.id, score: deltaRes.newScore, delta: deltaRes.effectiveDelta },
          ];
          if (temperanceBonusRecipients && temperanceBonusRecipients.length > 0) {
            for (const rec of temperanceBonusRecipients) {
              if (rec.points > 0) {
                const recDelta = await applyScoreDeltaToTeam(rec.teamId, rec.points);
                updates.push({ teamId: rec.teamId, score: recDelta.newScore, delta: recDelta.effectiveDelta });
              }
            }
          }
          io.to(`room:${room.code}`).emit("game:score:update", updates);
          const refreshedState = await buildRoomState(room.id);
          io.to(`room:${room.code}`).emit("room:state", refreshedState);
        })().catch((err) => {
          console.error("[MysteryDoorsDecision] score delta error:", err);
        });
      } else {
        buildRoomState(room.id).then((refreshedState) => {
          io.to(`room:${room.code}`).emit("room:state", refreshedState);
        }).catch((err) => {
          console.error("[MysteryDoorsDecision] buildRoomState error:", err);
        });
      }
    };

    const executeMysteryTarotRedraw = async (
      room: any,
      questState: any
    ) => {
      const { updatedState } = handleTarotRedraw({
        state: questState,
      });

      roomMysteryQuests.set(room.id, updatedState);
      io.to(`room:${room.code}`).emit("game:mystery:update", updatedState);
    };

    const executeMysteryTarotKeep = async (
      room: any,
      questState: any,
      team: any
    ) => {
      const teams = await prisma.team.findMany({
        where: { roomId: room.id },
        orderBy: { createdAt: "asc" },
      });

      const { updatedState, finalScoreDelta } = handleTarotConfirmKeep({
        state: questState,
        team,
        allTeams: teams,
      });

      roomMysteryQuests.set(room.id, updatedState);
      io.to(`room:${room.code}`).emit("game:mystery:update", updatedState);

      const delta = finalScoreDelta || 0;
      if (delta !== 0) {
        const newScore = Math.max(0, (team.score || 0) + delta);
        await prisma.team.update({
          where: { id: team.id },
          data: { score: newScore },
        });
        io.to(`room:${room.code}`).emit("game:score:update", [
          { teamId: team.id, score: newScore, delta },
        ]);
      }

      buildRoomState(room.id).then((rState) => {
        io.to(`room:${room.code}`).emit("room:state", rState);
      }).catch(console.error);
    };

    const executeMysteryUsePeek = async (room: any, questState: any) => {
      const { updatedState } = handlePushYourLuckUsePeek({
        state: questState,
      });
      roomMysteryQuests.set(room.id, updatedState);
      io.to(`room:${room.code}`).emit("game:mystery:update", updatedState);
    };

    const executeMysteryTarotProphecyDecision = async (
      room: any,
      questState: any,
      team: any,
      choice: "KEEP" | "DISCARD"
    ) => {
      if (choice === "KEEP") {
        const prophecyCardId = questState.tarotState?.prophecyCardId;
        if (prophecyCardId) {
          if (questState.tarotState) {
            questState.tarotState.prophecyResolved = true;
          }
          const tile = questState.tiles.find((t: any) => t.id === prophecyCardId);
          if (tile) tile.isOpened = false;
          await executeMysteryFlip(room, questState, team, prophecyCardId);
        }
      } else {
        const allTeams = await prisma.team.findMany({ where: { roomId: room.id } });
        const { updatedState } = handleTarotProphecyDecision({
          state: questState,
          team,
          allTeams,
          choice: "DISCARD",
        });
        roomMysteryQuests.set(room.id, updatedState);
        io.to(`room:${room.code}`).emit("game:mystery:update", updatedState);
        const refreshedState = await buildRoomState(room.id);
        io.to(`room:${room.code}`).emit("room:state", refreshedState);
      }
    };

    async function executeMysteryAdvanceTurn(room: any, questState: any) {
      // Clear and apply pending tarot scores if MC advanced before reveal finished
      if (roomTarotPendingScores.has(room.id)) {
        const pendingDeltas = roomTarotPendingScores.get(room.id) || [];
        roomTarotPendingScores.delete(room.id);
        const scoreUpdates: Array<{ teamId: string; score: number; delta: number }> = [];
        for (const item of pendingDeltas) {
          if (item.delta !== 0) {
            const deltaRes = await applyScoreDeltaToTeam(item.teamId, item.delta);
            scoreUpdates.push({
              teamId: item.teamId,
              score: deltaRes.newScore,
              delta: deltaRes.effectiveDelta,
            });
          }
        }
        if (scoreUpdates.length > 0) {
          io.to(`room:${room.code}`).emit("game:score:update", scoreUpdates);
        }
      }

      // Immediately clear previous question state across display and player devices (0ms latency)
      stopQuestionTimer(room.id);
      roomActiveQuestions.delete(room.id);
      roomRevealPayloads.delete(room.id);
      io.to(`room:${room.code}`).emit("game:question:clear");

      const teams = await prisma.team.findMany({
        where: { roomId: room.id },
        orderBy: { createdAt: "asc" },
      });
      if (teams.length === 0) return;

      const nextTurnIndex = questState.currentTurnIndex + 1;
      if (nextTurnIndex >= questState.totalTurns) {
        const ended = await safelyFinishGame({ io, room, questions: questState.questions });
        if (!ended) return;
        return;
      }

      const nextRound = Math.floor(nextTurnIndex / teams.length) + 1;
      const targetPoints = nextRound === 1 ? 10 : nextRound === 2 ? 20 : 30;
      const nextTeam = teams[nextTurnIndex % teams.length];
      const nextStage = generateMysteryStageForTurn({
        turnIndex: nextTurnIndex,
        currentTeam: nextTeam,
        teams,
        turnsPerTeam: questState.turnsPerTeam,
        prevTheme: questState.theme,
        prevMiniGameType: questState.miniGameType,
        baseQuestionPoints: targetPoints,
        initialHeartsPerTeam: questState.initialHeartsPerTeam,
        teamHearts: questState.teamHearts,
        teamMaxHearts: questState.teamMaxHearts,
        timesStolenInCycle: questState.timesStolenInCycle,
        consecutiveBombsByTeam: questState.consecutiveBombsByTeam,
        teamShields: questState.teamShields,
        teamImmunities: questState.teamImmunities,
      });
      nextStage.phase = "QUESTION_ACTIVE";
      roomMysteryQuests.set(room.id, nextStage);

      io.to(`room:${room.code}`).emit("game:mystery:update", nextStage);
      const updatedState = await buildRoomState(room.id);
      io.to(`room:${room.code}`).emit("room:state", updatedState);

      // Launch next unique question for this team immediately with round-uniform points!
      const questions = await getRoomQuestions(room.id);
      const nextQ = getNextUniqueQuestion(room.id, questions, undefined, targetPoints);
      if (nextQ) {
        const actualPts = normalizeToThreeLevels(nextQ.question.points || targetPoints);
        if (nextStage.baseQuestionPoints !== actualPts) {
          synchronizeMysteryStageWithQuestionPoints({
            state: nextStage,
            questionPoints: actualPts,
            theme: nextStage.theme,
            teams,
          });
          roomMysteryQuests.set(room.id, nextStage);
          io.to(`room:${room.code}`).emit("game:mystery:update", nextStage);
        }

        room.currentQuestion = nextQ.index;
        room.status = "PLAYING";
        roomCache.set(room.id, room);
        await prisma.room.update({ where: { id: room.id }, data: { currentQuestion: nextQ.index, status: "PLAYING" } }).catch(console.error);
        await startQuestionPrepareAndLaunch(room, questions, nextQ.index, nextQ.question);
      }
    }

    const executeMysteryChooseAction = async (
      room: any,
      questState: any,
      action: "TAKE_BASE_POINTS" | "PLAY_MINIGAME"
    ) => {
      await enqueueMysteryAction(room.id, async () => {
        const activeQuest = roomMysteryQuests.get(room.id) || questState;
        if (!activeQuest || activeQuest.phase !== "DECISION_CHOICE") return;

        const team = await prisma.team.findUnique({ where: { id: activeQuest.currentTurnTeamId } });
        if (!team) return;

        const basePts = normalizeToThreeLevels(activeQuest.baseQuestionPoints || 10);
        const teamHearts = activeQuest.teamHearts ? { ...activeQuest.teamHearts } : {};
        const currentHearts = teamHearts[team.id] ?? activeQuest.initialHeartsPerTeam ?? 0;

        let chosenAction = action;
        if (chosenAction === "TAKE_BASE_POINTS") {
          if (currentHearts <= 0) {
            // Khóa tùy chọn Ăn điểm gốc khi hết tim, bắt buộc chuyển sang lật minigame né bom
            chosenAction = "PLAY_MINIGAME";
          } else {
            // Tiêu hao 1 tim, cộng điểm an toàn
            teamHearts[team.id] = Math.max(0, currentHearts - 1);
            activeQuest.teamHearts = teamHearts;

            const deltaRes = await applyScoreDeltaToTeam(team.id, basePts);
            io.to(`room:${room.code}`).emit("game:score:update", [
              { teamId: team.id, score: deltaRes.newScore, delta: deltaRes.effectiveDelta },
            ]);

            activeQuest.phase = "TURN_SUMMARY";
            activeQuest.turnFinishedReason = "TOOK_BASE_POINTS";
            activeQuest.decisionMade = "TAKE_BASE_POINTS";
            activeQuest.potPoints = 0;
            activeQuest.storyResult = {
              teamId: team.id,
              teamName: team.name,
              teamColor: team.color || "#ef4444",
              rewardText: `🛡️ Đội đã dùng 1 ❤️ để chốt an toàn +${basePts} điểm từ câu hỏi! (Còn ${teamHearts[team.id]} ❤️)`,
              scoreDelta: basePts,
              oldScore: team.score || 0,
              newScore: (team.score || 0) + basePts,
            };

            try {
              const allTeams = await prisma.team.findMany({ where: { roomId: room.id } });
              const notices = generatePrivateTeamNotices({
                questState: activeQuest,
                allTeams,
                currentTeamId: team.id,
                actorName: team.name,
                scoreDeltas: [{ teamId: team.id, delta: basePts }],
              });
              activeQuest.teamNotices = notices;
            } catch (err) {
              console.error("[MysteryQuestNotices] error in executeMysteryChooseAction:", err);
            }
          }
        }

        if (chosenAction === "PLAY_MINIGAME") {
          activeQuest.decisionMade = "PLAY_MINIGAME";
          activeQuest.cardsFlippedCount = 0;
          let initialPot = basePts;
          if (getPerkType(activeQuest.promoPerk) === "EXTRA_POT_PROMO") {
            initialPot += 5;
          }
          activeQuest.potPoints = initialPot;
          activeQuest.potMultiplier = 1;
          activeQuest.hasShield = getPerkType(activeQuest.promoPerk) === "SHIELD_PROMO";
          activeQuest.phase = "PUSH_YOUR_LUCK";
          if (normalizeMiniGameType(activeQuest.miniGameType) === "MEMORY_PAIRS") {
            activeQuest.memoryPairsState = getInitialMemoryPairsState(activeQuest.promoPerk);
          }

          const allTeams = await prisma.team.findMany({ where: { roomId: room.id } });
          synchronizeMysteryStageWithQuestionPoints({
            state: activeQuest,
            questionPoints: basePts,
            theme: activeQuest.theme,
            teams: allTeams,
          });
        }

        roomMysteryQuests.set(room.id, activeQuest);
        io.to(`room:${room.code}`).emit("game:mystery:update", activeQuest);
        const refreshedState = await buildRoomState(room.id);
        io.to(`room:${room.code}`).emit("room:state", refreshedState);
      });
    };

    socket.on("game:mystery:choose_action", async ({ action }: { action: "TAKE_BASE_POINTS" | "PLAY_MINIGAME" }) => {
      const playerId = playerSockets.get(socket.id);
      if (!playerId) return;
      const player = await prisma.player.findUnique({
        where: { id: playerId },
        include: { room: true },
      });
      if (!player || !player.room || !player.teamId) return;

      const room = player.room;
      if (room.mode !== "MYSTERY_QUEST" || room.status !== "PLAYING") return;

      const questState = roomMysteryQuests.get(room.id);
      if (!questState || questState.phase !== "DECISION_CHOICE") return;

      if (!canPlayerActForTurn(player, questState, room)) {
        socket.emit("error", "Chưa đến lượt lựa chọn của đội bạn!");
        return;
      }

      await executeMysteryChooseAction(room, questState, action);
    });

    socket.on("admin:mystery:choose_action", async ({ action, code }: { action: "TAKE_BASE_POINTS" | "PLAY_MINIGAME"; code?: string }) => {
      const room = await getAdminRoom(socket, code);
      if (!room || room.mode !== "MYSTERY_QUEST" || room.status !== "PLAYING") return;

      const questState = roomMysteryQuests.get(room.id);
      if (!questState || questState.phase !== "DECISION_CHOICE") return;

      await executeMysteryChooseAction(room, questState, action);
    });

    const executeMysterySurvivalChoice = async (
      room: any,
      questState: any,
      choice: "SACRIFICE_HEART" | "RISK_SURVIVAL"
    ) => {
      await enqueueMysteryAction(room.id, async () => {
        const activeQuest = roomMysteryQuests.get(room.id) || questState;
        if (!activeQuest || !activeQuest.survivalDilemmaPending) return;

        const team = await prisma.team.findUnique({ where: { id: activeQuest.currentTurnTeamId } });
        if (!team) return;

        const teamHearts = activeQuest.teamHearts ? { ...activeQuest.teamHearts } : {};
        const currentHearts = teamHearts[team.id] ?? activeQuest.initialHeartsPerTeam ?? 0;
        const allTeams = await prisma.team.findMany({ where: { roomId: room.id } });
        const basePts = normalizeToThreeLevels(activeQuest.baseQuestionPoints || 10);

        activeQuest.survivalDilemmaPending = false;
        activeQuest.survivalDilemmaChoice = choice;

        if (choice === "SACRIFICE_HEART") {
          const maxHearts = activeQuest.teamMaxHearts?.[team.id] ?? activeQuest.initialHeartsPerTeam ?? 3;
          teamHearts[team.id] = 0; // Mất hết tim!
          activeQuest.teamHearts = teamHearts;
          activeQuest.phase = "TURN_SUMMARY";
          activeQuest.turnFinishedReason = "QUESTION_FAILED";
          activeQuest.potPoints = 0;
          activeQuest.storyResult = {
            teamId: team.id,
            teamName: team.name,
            teamColor: team.color || "#ef4444",
            rewardText: `💔 Đội đã hiến tế toàn bộ ${maxHearts} ❤️ để bảo toàn nguyên vẹn ${team.score || 0} điểm tích lũy trước đó (Điểm câu hiện tại: 0đ, phạt trừ: 0đ)!`,
            scoreDelta: 0,
            oldScore: team.score || 0,
            newScore: team.score || 0,
          };

          try {
            const notices = generatePrivateTeamNotices({
              questState: activeQuest,
              allTeams,
              currentTeamId: team.id,
              actorName: team.name,
              scoreDeltas: [{ teamId: team.id, delta: 0 }],
            });
            activeQuest.teamNotices = notices;
          } catch (err) {
            console.error("[MysteryQuestNotices] error in executeMysterySurvivalChoice:", err);
          }
        } else if (choice === "RISK_SURVIVAL") {
          activeQuest.baseQuestionPoints = basePts;
          startSurvivalPenaltyMinigame({
            state: activeQuest,
            team,
            allTeams,
          });
        }

        roomMysteryQuests.set(room.id, activeQuest);
        io.to(`room:${room.code}`).emit("game:mystery:update", activeQuest);
        const refreshedState = await buildRoomState(room.id);
        io.to(`room:${room.code}`).emit("room:state", refreshedState);
      });
    };

    socket.on("game:mystery:survival_choice", async ({ choice }: { choice: "SACRIFICE_HEART" | "RISK_SURVIVAL" }) => {
      const playerId = playerSockets.get(socket.id);
      if (!playerId) return;
      const player = await prisma.player.findUnique({
        where: { id: playerId },
        include: { room: true },
      });
      if (!player || !player.room || !player.teamId) return;

      const room = player.room;
      if (room.mode !== "MYSTERY_QUEST" || room.status !== "PLAYING") return;

      const questState = roomMysteryQuests.get(room.id);
      if (!questState || !questState.survivalDilemmaPending) return;

      if (questState.currentTurnTeamId !== player.teamId) {
        socket.emit("error", "Chưa đến lượt lựa chọn của đội bạn!");
        return;
      }

      await executeMysterySurvivalChoice(room, questState, choice);
    });

    socket.on("admin:mystery:survival_choice", async ({ choice, code }: { choice: "SACRIFICE_HEART" | "RISK_SURVIVAL"; code?: string }) => {
      const room = await getAdminRoom(socket, code);
      if (!room || room.mode !== "MYSTERY_QUEST" || room.status !== "PLAYING") return;

      const questState = roomMysteryQuests.get(room.id);
      if (!questState || !questState.survivalDilemmaPending) return;

      await executeMysterySurvivalChoice(room, questState, choice);
    });

    socket.on("game:mystery:flip_card", async ({ tileId }) => {
      const playerId = playerSockets.get(socket.id);
      if (!playerId) return;
      const player = await prisma.player.findUnique({
        where: { id: playerId },
        include: { room: true },
      });
      if (!player || !player.room || !player.teamId) return;

      const room = player.room;
      if (room.mode !== "MYSTERY_QUEST" || room.status !== "PLAYING") return;

      const questState = roomMysteryQuests.get(room.id);
      if (!questState || questState.phase === "TURN_SUMMARY") return;

      if (!canPlayerActForTurn(player, questState, room)) {
        socket.emit("error", "Chưa đến lượt lật bài của đội bạn!");
        return;
      }

      const actingTeamId = (isSandboxRoomEntity(room) && questState.currentTurnTeamId) || player.teamId;
      const team = await prisma.team.findUnique({ where: { id: actingTeamId } });
      if (!team) return;

      await executeMysteryFlip(room, questState, team, tileId);
    });

    socket.on("admin:mystery:flip_card", async (payload: { tileId: number; code?: string }) => {
      const room = await getAdminRoom(socket, payload?.code);
      if (!room || room.mode !== "MYSTERY_QUEST" || room.status !== "PLAYING") return;

      const questState = roomMysteryQuests.get(room.id);
      if (!questState || questState.phase === "TURN_SUMMARY") return;

      const team = await prisma.team.findUnique({ where: { id: questState.currentTurnTeamId } });
      if (!team) return;

      await executeMysteryFlip(room, questState, team, payload.tileId);
    });

    socket.on("game:mystery:cash_out", async () => {
      const playerId = playerSockets.get(socket.id);
      if (!playerId) return;
      const player = await prisma.player.findUnique({
        where: { id: playerId },
        include: { room: true },
      });
      if (!player || !player.room || !player.teamId) return;

      const room = player.room;
      if (room.mode !== "MYSTERY_QUEST" || room.status !== "PLAYING") return;

      const questState = roomMysteryQuests.get(room.id);
      if (!questState || questState.phase !== "PUSH_YOUR_LUCK") return;

      if (!canPlayerActForTurn(player, questState, room)) {
        socket.emit("error", "Chưa đến lượt bảo toàn điểm của đội bạn!");
        return;
      }

      const actingTeamId = (isSandboxRoomEntity(room) && questState.currentTurnTeamId) || player.teamId;
      const team = await prisma.team.findUnique({ where: { id: actingTeamId } });
      if (!team) return;

      await executeMysteryCashOut(room, questState, team);
    });

    socket.on("admin:mystery:cash_out", async (payload?: { code?: string }) => {
      const room = await getAdminRoom(socket, payload?.code);
      if (!room || room.mode !== "MYSTERY_QUEST" || room.status !== "PLAYING") return;

      const questState = roomMysteryQuests.get(room.id);
      if (!questState || questState.phase !== "PUSH_YOUR_LUCK") return;

      const team = await prisma.team.findUnique({ where: { id: questState.currentTurnTeamId } });
      if (!team) return;

      await executeMysteryCashOut(room, questState, team);
    });

    socket.on("game:mystery:pairs_decision", async ({ choice }: { choice: "CASH_OUT" | "PLAY_ROUND_2" }) => {
      const playerId = playerSockets.get(socket.id);
      if (!playerId) return;
      const player = await prisma.player.findUnique({
        where: { id: playerId },
        include: { room: true },
      });
      if (!player || !player.room || !player.teamId) return;

      const room = player.room;
      if (room.mode !== "MYSTERY_QUEST" || room.status !== "PLAYING") return;

      const questState = roomMysteryQuests.get(room.id);
      if (!questState || !questState.memoryPairsState?.promptSecondChance) return;

      if (!canPlayerActForTurn(player, questState, room)) {
        socket.emit("error", "Chưa đến lượt quyết định của đội bạn!");
        return;
      }

      const actingTeamId = (isSandboxRoomEntity(room) && questState.currentTurnTeamId) || player.teamId;
      const team = await prisma.team.findUnique({ where: { id: actingTeamId } });
      if (!team) return;

      await executeMysteryPairsDecision(room, questState, team, choice);
    });

    socket.on("admin:mystery:pairs_decision", async ({ choice, code }: { choice: "CASH_OUT" | "PLAY_ROUND_2"; code?: string }) => {
      const room = await getAdminRoom(socket, code);
      if (!room || room.mode !== "MYSTERY_QUEST" || room.status !== "PLAYING") return;

      const questState = roomMysteryQuests.get(room.id);
      if (!questState || !questState.memoryPairsState?.promptSecondChance) return;

      const team = await prisma.team.findUnique({ where: { id: questState.currentTurnTeamId } });
      if (!team) return;

      await executeMysteryPairsDecision(room, questState, team, choice);
    });

    socket.on("game:mystery:doors_decision", async ({ decision, chosenDoorId, swapRemovedDoorId, swapAddedDoorId }: { decision: "SAFE_EXIT" | "RISK_OPEN" | "SWAP_DOOR" | "TAKE_BASE_MINUS_HEART" | "TAKE_100_BASE" | "PROCEED_TO_SELECT_2"; chosenDoorId?: number; swapRemovedDoorId?: number; swapAddedDoorId?: number }) => {
      const playerId = playerSockets.get(socket.id);
      if (!playerId) return;
      const player = await prisma.player.findUnique({
        where: { id: playerId },
        include: { room: true },
      });
      if (!player || !player.room || !player.teamId) return;

      const room = player.room;
      if (room.mode !== "MYSTERY_QUEST" || room.status !== "PLAYING") return;

      const questState = roomMysteryQuests.get(room.id);
      const osPhase = questState?.oneShotState?.phase;
      if (!questState || (osPhase !== "STAGE_1_DECISION" && osPhase !== "FINAL_DECISION" && osPhase !== "SWAP_DOOR" && osPhase !== "OPEN_FINAL" && osPhase !== "PENALTY_DECISION" && osPhase !== "SCANNED" && osPhase !== "STAGE_2_PICK")) return;

      if (!canPlayerActForTurn(player, questState, room)) {
        socket.emit("error", "Chưa đến lượt quyết định của đội bạn!");
        return;
      }

      const actingTeamId = (isSandboxRoomEntity(room) && questState.currentTurnTeamId) || player.teamId;
      const team = await prisma.team.findUnique({ where: { id: actingTeamId } });
      if (!team) return;

      await executeMysteryDoorsDecision(room, questState, team, decision, chosenDoorId, swapRemovedDoorId, swapAddedDoorId);
    });

    socket.on("admin:mystery:doors_decision", async ({ decision, chosenDoorId, swapRemovedDoorId, swapAddedDoorId, code }: { decision: "SAFE_EXIT" | "RISK_OPEN" | "SWAP_DOOR" | "TAKE_BASE_MINUS_HEART" | "TAKE_100_BASE" | "PROCEED_TO_SELECT_2"; chosenDoorId?: number; swapRemovedDoorId?: number; swapAddedDoorId?: number; code?: string }) => {
      const room = await getAdminRoom(socket, code);
      if (!room || room.mode !== "MYSTERY_QUEST" || room.status !== "PLAYING") return;

      const questState = roomMysteryQuests.get(room.id);
      const osPhase = questState?.oneShotState?.phase;
      if (!questState || (osPhase !== "STAGE_1_DECISION" && osPhase !== "FINAL_DECISION" && osPhase !== "SWAP_DOOR" && osPhase !== "OPEN_FINAL" && osPhase !== "PENALTY_DECISION" && osPhase !== "SCANNED" && osPhase !== "STAGE_2_PICK")) return;

      const team = await prisma.team.findUnique({ where: { id: questState.currentTurnTeamId } });
      if (!team) return;

      await executeMysteryDoorsDecision(room, questState, team, decision, chosenDoorId, swapRemovedDoorId, swapAddedDoorId);
    });

    socket.on("game:mystery:tarot_redraw", async () => {
      const playerId = playerSockets.get(socket.id);
      if (!playerId) return;
      const player = await prisma.player.findUnique({
        where: { id: playerId },
        include: { room: true },
      });
      if (!player || !player.room || !player.teamId) return;

      const room = player.room;
      if (room.mode !== "MYSTERY_QUEST" || room.status !== "PLAYING") return;

      const questState = roomMysteryQuests.get(room.id);
      if (!questState || !questState.tarotState?.canRedraw) return;

      if (!canPlayerActForTurn(player, questState, room)) {
        socket.emit("error", "Chưa đến lượt quyết định của đội bạn!");
        return;
      }

      await executeMysteryTarotRedraw(room, questState);
    });

    socket.on("admin:mystery:tarot_redraw", async ({ code }: { code?: string } = {}) => {
      const room = await getAdminRoom(socket, code);
      if (!room || room.mode !== "MYSTERY_QUEST" || room.status !== "PLAYING") return;

      const questState = roomMysteryQuests.get(room.id);
      if (!questState || !questState.tarotState?.canRedraw) return;

      await executeMysteryTarotRedraw(room, questState);
    });

    socket.on("game:mystery:tarot_keep", async () => {
      const playerId = playerSockets.get(socket.id);
      if (!playerId) return;
      const player = await prisma.player.findUnique({
        where: { id: playerId },
        include: { room: true },
      });
      if (!player || !player.room || !player.teamId) return;

      const room = player.room;
      if (room.mode !== "MYSTERY_QUEST" || room.status !== "PLAYING") return;

      const questState = roomMysteryQuests.get(room.id);
      if (!questState || !questState.tarotState?.chosenCardId) return;

      if (!canPlayerActForTurn(player, questState, room)) {
        socket.emit("error", "Chưa đến lượt quyết định của đội bạn!");
        return;
      }

      const actingTeamId = (isSandboxRoomEntity(room) && questState.currentTurnTeamId) || player.teamId;
      const team = await prisma.team.findUnique({ where: { id: actingTeamId } });
      if (!team) return;

      await executeMysteryTarotKeep(room, questState, team);
    });

    socket.on("admin:mystery:tarot_keep", async ({ code }: { code?: string } = {}) => {
      const room = await getAdminRoom(socket, code);
      if (!room || room.mode !== "MYSTERY_QUEST" || room.status !== "PLAYING") return;

      const questState = roomMysteryQuests.get(room.id);
      if (!questState || !questState.tarotState?.chosenCardId) return;

      const team = await prisma.team.findUnique({ where: { id: questState.currentTurnTeamId } });
      if (!team) return;

      await executeMysteryTarotKeep(room, questState, team);
    });

    socket.on("game:mystery:use_peek", async () => {
      const playerId = playerSockets.get(socket.id);
      if (!playerId) return;
      const player = await prisma.player.findUnique({
        where: { id: playerId },
        include: { room: true },
      });
      if (!player || !player.room || !player.teamId) return;

      const room = player.room;
      if (room.mode !== "MYSTERY_QUEST" || room.status !== "PLAYING") return;

      const questState = roomMysteryQuests.get(room.id);
      if (!questState || questState.phase !== "PUSH_YOUR_LUCK") return;

      if (questState.currentTurnTeamId !== player.teamId) {
        socket.emit("error", "Chưa đến lượt dùng Mắt Thần của đội bạn!");
        return;
      }

      if ((questState.peekUsesRemaining ?? 0) <= 0) {
        socket.emit("error", "Bạn đã hết lượt sử dụng Mắt Thần!");
        return;
      }

      await executeMysteryUsePeek(room, questState);
    });

    socket.on("admin:mystery:use_peek", async ({ code }: { code?: string } = {}) => {
      const room = await getAdminRoom(socket, code);
      if (!room || room.mode !== "MYSTERY_QUEST" || room.status !== "PLAYING") return;

      const questState = roomMysteryQuests.get(room.id);
      if (!questState || questState.phase !== "PUSH_YOUR_LUCK") return;

      if ((questState.peekUsesRemaining ?? 0) <= 0) return;

      await executeMysteryUsePeek(room, questState);
    });

    socket.on("game:mystery:tarot_prophecy_decision", async ({ choice }: { choice: "KEEP" | "DISCARD" }) => {
      const playerId = playerSockets.get(socket.id);
      if (!playerId) return;
      const player = await prisma.player.findUnique({
        where: { id: playerId },
        include: { room: true },
      });
      if (!player || !player.room || !player.teamId) return;

      const room = player.room;
      if (room.mode !== "MYSTERY_QUEST" || room.status !== "PLAYING") return;

      const questState = roomMysteryQuests.get(room.id);
      if (!questState || !questState.tarotState?.prophecyCardId || questState.tarotState?.prophecyResolved) return;

      if (questState.currentTurnTeamId !== player.teamId) {
        socket.emit("error", "Chưa đến lượt quyết định của đội bạn!");
        return;
      }

      const team = await prisma.team.findUnique({ where: { id: player.teamId } });
      if (!team) return;

      await executeMysteryTarotProphecyDecision(room, questState, team, choice);
    });

    socket.on("admin:mystery:tarot_prophecy_decision", async ({ choice, code }: { choice: "KEEP" | "DISCARD"; code?: string }) => {
      const room = await getAdminRoom(socket, code);
      if (!room || room.mode !== "MYSTERY_QUEST" || room.status !== "PLAYING") return;

      const questState = roomMysteryQuests.get(room.id);
      if (!questState || !questState.tarotState?.prophecyCardId || questState.tarotState?.prophecyResolved) return;

      const team = await prisma.team.findUnique({ where: { id: questState.currentTurnTeamId } });
      if (!team) return;

      await executeMysteryTarotProphecyDecision(room, questState, team, choice);
    });

    const executeMysterySpinTarotWheel = async (
      room: any,
      questState: any,
      teamOrTeamId: any,
      powerPercent: number = 50
    ) => {
      const targetTeamId = typeof teamOrTeamId === "string" ? teamOrTeamId : teamOrTeamId?.id;
      if (!targetTeamId) return;
      if (questState.miniGameType !== "TAROT_DESTINY" || (questState.tarotState?.isDrawn && !questState.tarotState?.isShieldRespin) || questState.tarotState?.isWheelSpinning) return;

      const rawTeams = await prisma.team.findMany({ where: { roomId: room.id }, orderBy: { createdAt: "asc" } });
      const allTeams = rawTeams.map((t) => ({
        id: t.id,
        name: t.name,
        color: t.color || "#ef4444",
        score: t.score || 0,
      }));

      const teamRef = allTeams.find((t) => t.id === targetTeamId) || {
        id: targetTeamId,
        name: typeof teamOrTeamId === "object" ? teamOrTeamId?.name || "Đội chơi" : "Đội chơi",
        color: typeof teamOrTeamId === "object" ? teamOrTeamId?.color || "#ef4444" : "#ef4444",
        score: typeof teamOrTeamId === "object" ? teamOrTeamId?.score || 0 : 0,
      };

      const result = handleAncientTarotSpinWheel({
        state: questState,
        team: teamRef,
        allTeams,
        powerPercent,
      });

      if (!result.isGambleTrigger && result.scoreDeltas.length > 0) {
        roomTarotPendingScores.set(room.id, result.scoreDeltas);
      } else {
        roomTarotPendingScores.delete(room.id);
      }

      // Mark wheel as spinning on clients immediately (keep phase = PUSH_YOUR_LUCK)
      const spinningState: MysteryQuestState = {
        ...result.updatedState,
        phase: "PUSH_YOUR_LUCK",
        tarotState: {
          ...result.updatedState.tarotState,
          isWheelSpinning: true,
          wheelPower: Math.max(1, Math.min(100, Math.round(powerPercent))),
          startAngle: result.startAngle,
          targetAngle: result.targetAngle,
          spinDurationMs: result.spinDurationMs,
          selectedSegmentIndex: result.landedIndex,
          drawnCard: result.drawnCard,
          isDrawn: false,
          isRevealPending: false,
        },
      };

      roomMysteryQuests.set(room.id, spinningState);
      io.to(`room:${room.code}`).emit("game:mystery:update", spinningState);

      const turnIndexSnapshot = questState.currentTurnIndex;
      const roundSnapshot = questState.currentRound;

      // Settle wheel stop & mark isRevealPending: true (still in PUSH_YOUR_LUCK until player clicks Reveal!)
      setTimeout(async () => {
        const curQuest = roomMysteryQuests.get(room.id);
        if (!curQuest || curQuest.currentTurnIndex !== turnIndexSnapshot || curQuest.currentRound !== roundSnapshot) return;

        const settledState: MysteryQuestState = {
          ...result.updatedState,
          phase: "PUSH_YOUR_LUCK",
          tarotState: {
            ...result.updatedState.tarotState,
            isWheelSpinning: false,
            wheelPower: Math.max(1, Math.min(100, Math.round(powerPercent))),
            startAngle: result.startAngle,
            targetAngle: result.targetAngle,
            spinDurationMs: result.spinDurationMs,
            selectedSegmentIndex: result.landedIndex,
            drawnCard: result.drawnCard,
            isDrawn: true,
            isRevealPending: true,
            isGambling: Boolean(result.isGambleTrigger),
          },
        };

        roomMysteryQuests.set(room.id, settledState);
        io.to(`room:${room.code}`).emit("game:mystery:update", settledState);
        const refreshedState = await buildRoomState(room.id);
        io.to(`room:${room.code}`).emit("room:state", refreshedState);

        // Tự động lật bài sau 2.8s (khớp 800ms dừng ngắm ô + 750ms bay ra + 1200ms đính ấn lật mở trên client)
        setTimeout(async () => {
          const currentQuest = roomMysteryQuests.get(room.id);
          if (currentQuest && currentQuest.tarotState?.isRevealPending) {
            await executeMysteryTarotReveal(room, currentQuest);
          }
        }, 2800);
      }, result.spinDurationMs + 100);
    };

    const executeMysteryTarotReveal = async (room: any, questState: any) => {
      if (!questState.tarotState) return;
      if (!questState.tarotState.isRevealPending || questState.phase !== "PUSH_YOUR_LUCK") return;
      questState.tarotState.isRevealPending = false;

      const drawnCard = questState.tarotState.drawnCard;
      const isShieldRespin = Boolean(questState.tarotState.isShieldRespin);
      const isGamble = !questState.isPenaltySurvivalMode && (drawnCard?.key === "THE_STAR" || drawnCard?.key === "THE_MOON");

      // Nếu lá bài yêu cầu chọn đội cướp (The Empress, The Lovers, The Chariot, The Death, Judgement, The World)
      // Chuyển sang phase STEAL_TARGET_SELECT để người chơi tự chọn đối thủ!
      if (questState.pendingSteal && (questState.pendingSteal.eligibleTeamIds?.length || 0) > 0) {
        roomTarotPendingScores.delete(room.id);
        const targetSelectState: MysteryQuestState = {
          ...questState,
          phase: "STEAL_TARGET_SELECT",
          turnFinishedReason: undefined,
          tarotState: {
            ...questState.tarotState,
            isRevealPending: false,
          },
        };
        roomMysteryQuests.set(room.id, targetSelectState);
        io.to(`room:${room.code}`).emit("game:mystery:update", targetSelectState);
        const refreshedState = await buildRoomState(room.id);
        io.to(`room:${room.code}`).emit("room:state", refreshedState);
        return;
      }

      let pendingDeltas: Array<{ teamId: string; delta: number }> = [];
      if (!isGamble && !isShieldRespin) {
        pendingDeltas = roomTarotPendingScores.get(room.id) || [];
        roomTarotPendingScores.delete(room.id);

        if (pendingDeltas.length === 0 && questState.currentTurnTeamId) {
          if (drawnCard?.scoreDelta) {
            pendingDeltas.push({ teamId: questState.currentTurnTeamId, delta: drawnCard.scoreDelta });
          }
          if (drawnCard?.temperanceBonusRecipients) {
            for (const rec of drawnCard.temperanceBonusRecipients) {
              if (rec.points) pendingDeltas.push({ teamId: rec.teamId, delta: rec.points });
            }
          }
          if (drawnCard?.hierophantPenalties) {
            for (const pen of drawnCard.hierophantPenalties) {
              if (pen.points) pendingDeltas.push({ teamId: pen.teamId, delta: -pen.points });
            }
          }
          if (drawnCard?.darkBombRecipients) {
            for (const rec of drawnCard.darkBombRecipients) {
              if (rec.points) pendingDeltas.push({ teamId: rec.teamId, delta: rec.points });
            }
          }
          if (drawnCard?.recipientTeamId && drawnCard?.giftedPoints) {
            pendingDeltas.push({ teamId: drawnCard.recipientTeamId, delta: drawnCard.giftedPoints });
          }
          if (drawnCard?.victimTeamId && drawnCard?.stolenPoints) {
            pendingDeltas.push({ teamId: drawnCard.victimTeamId, delta: -drawnCard.stolenPoints });
          }
        }

        const scoreUpdates: Array<{ teamId: string; score: number; delta: number }> = [];
        for (const item of pendingDeltas) {
          if (item.delta !== 0) {
            const deltaRes = await applyScoreDeltaToTeam(item.teamId, item.delta);
            scoreUpdates.push({
              teamId: item.teamId,
              score: deltaRes.newScore,
              delta: deltaRes.effectiveDelta,
            });
          }
        }

        if (scoreUpdates.length > 0) {
          io.to(`room:${room.code}`).emit("game:score:update", scoreUpdates);
        }
      }

      const nextPhase = (isGamble || isShieldRespin) ? "PUSH_YOUR_LUCK" : "TURN_SUMMARY";
      const nextFinishedReason = (isGamble || isShieldRespin)
        ? undefined
        : questState.isPenaltySurvivalMode
        ? drawnCard?.key === "THE_PEACE"
          ? "SURVIVAL_ESCAPE"
          : "SURVIVAL_FAILED"
        : "TAROT_WHEEL_SPUN";

      const revealedState: MysteryQuestState = {
        ...questState,
        phase: nextPhase,
        turnFinishedReason: nextFinishedReason,
        tarotState: {
          ...questState.tarotState,
          isRevealPending: false,
          isGambling: isGamble,
          isShieldRespin,
          shieldTransformedCardKey: questState.tarotState.shieldTransformedCardKey,
        },
        ...(isGamble
          ? {
              tarotGambleState: {
                isGambling: true,
                triggerCardKey: drawnCard?.key || "THE_STAR",
                spinCount: questState.tarotGambleState?.spinCount || 0,
              },
            }
          : {
              tarotGambleState: undefined,
            }),
      };

      if (nextPhase === "TURN_SUMMARY") {
        try {
          const allTeams = await prisma.team.findMany({ where: { roomId: room.id } });
          const actorTeam = allTeams.find((t) => t.id === revealedState.currentTurnTeamId);
          const notices = generatePrivateTeamNotices({
            questState: revealedState,
            allTeams,
            currentTeamId: revealedState.currentTurnTeamId,
            actorName: actorTeam?.name || "Đội bạn",
            scoreDeltas: pendingDeltas,
          });
          revealedState.teamNotices = notices;
        } catch (err) {
          console.error("[MysteryQuestNotices] error in executeMysteryTarotReveal:", err);
        }
      }

      roomMysteryQuests.set(room.id, revealedState);
      io.to(`room:${room.code}`).emit("game:mystery:update", revealedState);
      const refreshedState = await buildRoomState(room.id);
      io.to(`room:${room.code}`).emit("room:state", refreshedState);
    };

    const executeMysteryTarotRespin = async (room: any, questState: any) => {
      if (!questState.tarotState || !questState.tarotState.isShieldRespin) return;

      const respinState: MysteryQuestState = {
        ...questState,
        phase: "PUSH_YOUR_LUCK",
        turnFinishedReason: undefined,
        tarotState: {
          ...questState.tarotState,
          isDrawn: false,
          isRevealPending: false,
          drawnCard: undefined,
          isWheelSpinning: false,
          shieldTransformedCardKey: questState.tarotState.shieldTransformedCardKey,
          isShieldRespin: false,
        },
      };

      roomMysteryQuests.set(room.id, respinState);
      io.to(`room:${room.code}`).emit("game:mystery:update", respinState);
      const refreshedState = await buildRoomState(room.id);
      io.to(`room:${room.code}`).emit("room:state", refreshedState);
    };

    const executeMysteryTarotGamblePrepare = async (room: any, questState: any) => {
      if (!questState.tarotState || !questState.tarotState.isGambling) return;

      const prepareState: MysteryQuestState = {
        ...questState,
        phase: "PUSH_YOUR_LUCK",
        turnFinishedReason: undefined,
        tarotState: {
          ...questState.tarotState,
          isDrawn: false,
          isRevealPending: false,
          isWheelSpinning: false,
          isGamblingWaitingSpin: true,
        },
      };

      roomMysteryQuests.set(room.id, prepareState);
      io.to(`room:${room.code}`).emit("game:mystery:update", prepareState);
      const refreshedState = await buildRoomState(room.id);
      io.to(`room:${room.code}`).emit("room:state", refreshedState);
    };

    const executeMysteryTarotGambleDecision = async (
      room: any,
      questState: any,
      teamOrTeamId: any,
      spinAgain: boolean,
      powerPercent: number = 50
    ) => {
      const targetTeamId = typeof teamOrTeamId === "string" ? teamOrTeamId : teamOrTeamId?.id;
      if (!targetTeamId) return;

      const rawTeams = await prisma.team.findMany({ where: { roomId: room.id }, orderBy: { createdAt: "asc" } });
      const allTeams = rawTeams.map((t) => ({
        id: t.id,
        name: t.name,
        color: t.color || "#ef4444",
        score: t.score || 0,
      }));

      const teamRef = allTeams.find((t) => t.id === targetTeamId) || {
        id: targetTeamId,
        name: typeof teamOrTeamId === "object" ? teamOrTeamId?.name || "Đội chơi" : "Đội chơi",
        color: typeof teamOrTeamId === "object" ? teamOrTeamId?.color || "#ef4444" : "#ef4444",
        score: typeof teamOrTeamId === "object" ? teamOrTeamId?.score || 0 : 0,
      };

      const gambleResult = handleAncientTarotGambleDecision({
        state: questState,
        team: teamRef,
        allTeams,
        spinAgain,
        powerPercent,
      });

      if (!spinAgain) {
        roomTarotPendingScores.delete(room.id);
        const scoreUpdates: Array<{ teamId: string; score: number; delta: number }> = [];
        for (const item of gambleResult.scoreDeltas || []) {
          if (item.delta !== 0) {
            const deltaRes = await applyScoreDeltaToTeam(item.teamId, item.delta);
            scoreUpdates.push({
              teamId: item.teamId,
              score: deltaRes.newScore,
              delta: deltaRes.effectiveDelta,
            });
          }
        }
        if (scoreUpdates.length > 0) {
          io.to(`room:${room.code}`).emit("game:score:update", scoreUpdates);
        }

        try {
          const notices = generatePrivateTeamNotices({
            questState: gambleResult.updatedState,
            allTeams,
            currentTeamId: targetTeamId,
            actorName: teamRef.name,
            scoreDeltas: gambleResult.scoreDeltas || [],
          });
          gambleResult.updatedState.teamNotices = notices;
        } catch (err) {
          console.error("[MysteryQuestNotices] error in executeMysteryTarotGambleDecision:", err);
        }

        roomMysteryQuests.set(room.id, gambleResult.updatedState);
        io.to(`room:${room.code}`).emit("game:mystery:update", gambleResult.updatedState);
        const refreshedState = await buildRoomState(room.id);
        io.to(`room:${room.code}`).emit("room:state", refreshedState);
        return;
      }

      if (!gambleResult.isGambleAgain && gambleResult.scoreDeltas.length > 0) {
        roomTarotPendingScores.set(room.id, gambleResult.scoreDeltas);
      } else {
        roomTarotPendingScores.delete(room.id);
      }

      // If spin again, show wheel spinning (keep phase = PUSH_YOUR_LUCK)
      const spinningGambleState: MysteryQuestState = {
        ...gambleResult.updatedState,
        phase: "PUSH_YOUR_LUCK",
        tarotState: {
          ...gambleResult.updatedState.tarotState,
          isWheelSpinning: true,
          wheelPower: Math.max(1, Math.min(100, Math.round(powerPercent))),
          startAngle: gambleResult.startAngle,
          targetAngle: gambleResult.targetAngle,
          spinDurationMs: gambleResult.spinDurationMs,
          selectedSegmentIndex: gambleResult.landedIndex,
          drawnCard: gambleResult.drawnCard,
          isDrawn: false,
          isRevealPending: false,
          isGambling: false,
          isGamblingWaitingSpin: false,
        },
      };

      roomMysteryQuests.set(room.id, spinningGambleState);
      io.to(`room:${room.code}`).emit("game:mystery:update", spinningGambleState);

      const dur = gambleResult.spinDurationMs ?? 20000;
      const turnIndexSnapshot = questState.currentTurnIndex;
      const roundSnapshot = questState.currentRound;

      setTimeout(async () => {
        const curQuest = roomMysteryQuests.get(room.id);
        if (!curQuest || curQuest.currentTurnIndex !== turnIndexSnapshot || curQuest.currentRound !== roundSnapshot) return;

        const settledGambleState: MysteryQuestState = {
          ...gambleResult.updatedState,
          phase: "PUSH_YOUR_LUCK",
          tarotState: {
            ...gambleResult.updatedState.tarotState,
            isWheelSpinning: false,
            wheelPower: Math.max(1, Math.min(100, Math.round(powerPercent))),
            startAngle: gambleResult.startAngle,
            targetAngle: gambleResult.targetAngle,
            spinDurationMs: gambleResult.spinDurationMs,
            selectedSegmentIndex: gambleResult.landedIndex,
            drawnCard: gambleResult.drawnCard,
            isDrawn: true,
            isRevealPending: true,
            isGambling: Boolean(gambleResult.isGambleAgain),
            isGamblingWaitingSpin: false,
          },
        };

        roomMysteryQuests.set(room.id, settledGambleState);
        io.to(`room:${room.code}`).emit("game:mystery:update", settledGambleState);
        const refreshedState = await buildRoomState(room.id);
        io.to(`room:${room.code}`).emit("room:state", refreshedState);

        setTimeout(async () => {
          const currentQuest = roomMysteryQuests.get(room.id);
          if (currentQuest && currentQuest.tarotState?.isRevealPending) {
            await executeMysteryTarotReveal(room, currentQuest);
          }
        }, 2800);
      }, dur + 100);
    };

    const executeMysteryDrawTarot = async (room: any, questState: any, team: any) => {
      await executeMysterySpinTarotWheel(room, questState, team, 50);
    };

    socket.on("game:mystery:spin_tarot_wheel", async ({ powerPercent = 50, code }: { powerPercent?: number; code?: string } = {}) => {
      const playerId = playerSockets.get(socket.id);
      let room: any = null;
      let playerTeamId: string | null = null;
      if (playerId) {
        const player = await prisma.player.findUnique({
          where: { id: playerId },
          include: { room: true },
        });
        if (player?.room) {
          room = player.room;
          playerTeamId = player.teamId;
        }
      }
      if (!room && code) {
        room = await getAdminRoom(socket, code);
      }
      if (!room || room.mode !== "MYSTERY_QUEST" || room.status !== "PLAYING") return;

      const questState = roomMysteryQuests.get(room.id);
      if (!questState || questState.miniGameType !== "TAROT_DESTINY") return;

      if (playerTeamId && !code && !canPlayerActForTurn({ id: playerId, teamId: playerTeamId }, questState, room)) {
        socket.emit("error", "Chưa đến lượt quay của đội bạn!");
        return;
      }

      await executeMysterySpinTarotWheel(room, questState, questState.currentTurnTeamId, powerPercent);
    });

    socket.on("admin:mystery:spin_tarot_wheel", async ({ powerPercent = 50, code }: { powerPercent?: number; code?: string } = {}) => {
      const room = await getAdminRoom(socket, code);
      if (!room || room.mode !== "MYSTERY_QUEST" || room.status !== "PLAYING") return;

      const questState = roomMysteryQuests.get(room.id);
      if (!questState || questState.miniGameType !== "TAROT_DESTINY") return;

      await executeMysterySpinTarotWheel(room, questState, questState.currentTurnTeamId, powerPercent);
    });

    socket.on("ancient-tarot-reveal", async ({ code }: { code?: string } = {}) => {
      const playerId = playerSockets.get(socket.id);
      let room: any = null;
      let playerTeamId: string | null = null;
      if (playerId) {
        const player = await prisma.player.findUnique({
          where: { id: playerId },
          include: { room: true },
        });
        if (player?.room) {
          room = player.room;
          playerTeamId = player.teamId;
        }
      }
      if (!room && code) {
        room = await getAdminRoom(socket, code);
      }
      if (!room || room.mode !== "MYSTERY_QUEST" || room.status !== "PLAYING") return;

      const questState = roomMysteryQuests.get(room.id);
      if (!questState || questState.miniGameType !== "TAROT_DESTINY") return;

      // SECURITY FIX: Chống phá hoại từ đối thủ - chỉ admin hoặc đội đang trong lượt mới được reveal
      if (playerTeamId && !code && !canPlayerActForTurn({ id: playerId, teamId: playerTeamId }, questState, room)) {
        socket.emit("error", "Chưa đến lượt lật bài của đội bạn!");
        return;
      }

      await executeMysteryTarotReveal(room, questState);
    });

    socket.on("game:mystery:ancient_tarot_reveal", async ({ code }: { code?: string } = {}) => {
      const playerId = playerSockets.get(socket.id);
      let room: any = null;
      let playerTeamId: string | null = null;
      if (playerId) {
        const player = await prisma.player.findUnique({
          where: { id: playerId },
          include: { room: true },
        });
        if (player?.room) {
          room = player.room;
          playerTeamId = player.teamId;
        }
      }
      if (!room && code) {
        room = await getAdminRoom(socket, code);
      }
      if (!room || room.mode !== "MYSTERY_QUEST" || room.status !== "PLAYING") return;

      const questState = roomMysteryQuests.get(room.id);
      if (!questState || questState.miniGameType !== "TAROT_DESTINY") return;

      // SECURITY FIX: Chống phá hoại từ đối thủ - chỉ admin hoặc đội đang trong lượt mới được reveal
      if (playerTeamId && !code && !canPlayerActForTurn({ id: playerId, teamId: playerTeamId }, questState, room)) {
        socket.emit("error", "Chưa đến lượt lật bài của đội bạn!");
        return;
      }

      await executeMysteryTarotReveal(room, questState);
    });

    socket.on("admin:mystery:ancient_tarot_reveal", async ({ code }: { code?: string } = {}) => {
      const room = await getAdminRoom(socket, code);
      if (!room || room.mode !== "MYSTERY_QUEST" || room.status !== "PLAYING") return;

      const questState = roomMysteryQuests.get(room.id);
      if (!questState || questState.miniGameType !== "TAROT_DESTINY") return;

      await executeMysteryTarotReveal(room, questState);
    });

    socket.on("ancient-tarot-respin", async ({ code }: { code?: string } = {}) => {
      const playerId = playerSockets.get(socket.id);
      let room: any = null;
      if (playerId) {
        const player = await prisma.player.findUnique({
          where: { id: playerId },
          include: { room: true },
        });
        if (player?.room) room = player.room;
      }
      if (!room && code) {
        room = await getAdminRoom(socket, code);
      }
      if (!room || room.mode !== "MYSTERY_QUEST" || room.status !== "PLAYING") return;

      const questState = roomMysteryQuests.get(room.id);
      if (!questState || questState.miniGameType !== "TAROT_DESTINY") return;

      await executeMysteryTarotRespin(room, questState);
    });

    socket.on("game:mystery:ancient_tarot_respin", async ({ code }: { code?: string } = {}) => {
      const playerId = playerSockets.get(socket.id);
      let room: any = null;
      if (playerId) {
        const player = await prisma.player.findUnique({
          where: { id: playerId },
          include: { room: true },
        });
        if (player?.room) room = player.room;
      }
      if (!room && code) {
        room = await getAdminRoom(socket, code);
      }
      if (!room || room.mode !== "MYSTERY_QUEST" || room.status !== "PLAYING") return;

      const questState = roomMysteryQuests.get(room.id);
      if (!questState || questState.miniGameType !== "TAROT_DESTINY") return;

      await executeMysteryTarotRespin(room, questState);
    });

    socket.on("admin:mystery:ancient_tarot_respin", async ({ code }: { code?: string } = {}) => {
      const room = await getAdminRoom(socket, code);
      if (!room || room.mode !== "MYSTERY_QUEST" || room.status !== "PLAYING") return;

      const questState = roomMysteryQuests.get(room.id);
      if (!questState || questState.miniGameType !== "TAROT_DESTINY") return;

      await executeMysteryTarotRespin(room, questState);
    });

    socket.on("ancient-tarot-gamble-prepare", async ({ code }: { code?: string } = {}) => {
      const playerId = playerSockets.get(socket.id);
      let room: any = null;
      if (playerId) {
        const player = await prisma.player.findUnique({
          where: { id: playerId },
          include: { room: true },
        });
        if (player?.room) room = player.room;
      }
      if (!room && code) {
        room = await getAdminRoom(socket, code);
      }
      if (!room || room.mode !== "MYSTERY_QUEST" || room.status !== "PLAYING") return;

      const questState = roomMysteryQuests.get(room.id);
      if (!questState || questState.miniGameType !== "TAROT_DESTINY") return;

      await executeMysteryTarotGamblePrepare(room, questState);
    });

    socket.on("game:mystery:ancient_tarot_gamble_prepare", async ({ code }: { code?: string } = {}) => {
      const playerId = playerSockets.get(socket.id);
      let room: any = null;
      if (playerId) {
        const player = await prisma.player.findUnique({
          where: { id: playerId },
          include: { room: true },
        });
        if (player?.room) room = player.room;
      }
      if (!room && code) {
        room = await getAdminRoom(socket, code);
      }
      if (!room || room.mode !== "MYSTERY_QUEST" || room.status !== "PLAYING") return;

      const questState = roomMysteryQuests.get(room.id);
      if (!questState || questState.miniGameType !== "TAROT_DESTINY") return;

      await executeMysteryTarotGamblePrepare(room, questState);
    });

    socket.on("admin:mystery:ancient_tarot_gamble_prepare", async ({ code }: { code?: string } = {}) => {
      const room = await getAdminRoom(socket, code);
      if (!room || room.mode !== "MYSTERY_QUEST" || room.status !== "PLAYING") return;

      const questState = roomMysteryQuests.get(room.id);
      if (!questState || questState.miniGameType !== "TAROT_DESTINY") return;

      await executeMysteryTarotGamblePrepare(room, questState);
    });

    socket.on("ancient-tarot-gamble-decision", async ({ spinAgain = false, powerPercent = 50, code }: { spinAgain?: boolean; powerPercent?: number; code?: string } = {}) => {
      const playerId = playerSockets.get(socket.id);
      let room: any = null;
      if (playerId) {
        const player = await prisma.player.findUnique({
          where: { id: playerId },
          include: { room: true },
        });
        if (player?.room) room = player.room;
      }
      if (!room && code) {
        room = await getAdminRoom(socket, code);
      }
      if (!room || room.mode !== "MYSTERY_QUEST" || room.status !== "PLAYING") return;

      const questState = roomMysteryQuests.get(room.id);
      if (!questState || questState.miniGameType !== "TAROT_DESTINY") return;

      await executeMysteryTarotGambleDecision(room, questState, questState.currentTurnTeamId, spinAgain, powerPercent);
    });

    socket.on("game:mystery:ancient_tarot_gamble_decision", async ({ spinAgain = false, powerPercent = 50, code }: { spinAgain?: boolean; powerPercent?: number; code?: string } = {}) => {
      const playerId = playerSockets.get(socket.id);
      let room: any = null;
      if (playerId) {
        const player = await prisma.player.findUnique({
          where: { id: playerId },
          include: { room: true },
        });
        if (player?.room) room = player.room;
      }
      if (!room && code) {
        room = await getAdminRoom(socket, code);
      }
      if (!room || room.mode !== "MYSTERY_QUEST" || room.status !== "PLAYING") return;

      const questState = roomMysteryQuests.get(room.id);
      if (!questState || questState.miniGameType !== "TAROT_DESTINY") return;

      await executeMysteryTarotGambleDecision(room, questState, questState.currentTurnTeamId, spinAgain, powerPercent);
    });

    socket.on("admin:mystery:ancient_tarot_gamble_decision", async ({ spinAgain = false, powerPercent = 50, code }: { spinAgain?: boolean; powerPercent?: number; code?: string } = {}) => {
      const room = await getAdminRoom(socket, code);
      if (!room || room.mode !== "MYSTERY_QUEST" || room.status !== "PLAYING") return;

      const questState = roomMysteryQuests.get(room.id);
      if (!questState || questState.miniGameType !== "TAROT_DESTINY") return;

      await executeMysteryTarotGambleDecision(room, questState, questState.currentTurnTeamId, spinAgain, powerPercent);
    });

    socket.on("game:mystery:draw_tarot", async () => {
      const playerId = playerSockets.get(socket.id);
      if (!playerId) return;
      const player = await prisma.player.findUnique({
        where: { id: playerId },
        include: { room: true },
      });
      if (!player || !player.room || !player.teamId) return;

      const room = player.room;
      if (room.mode !== "MYSTERY_QUEST" || room.status !== "PLAYING") return;

      const questState = roomMysteryQuests.get(room.id);
      if (!questState || questState.miniGameType !== "TAROT_DESTINY") return;

      if (!canPlayerActForTurn(player, questState, room)) {
        socket.emit("error", "Chưa đến lượt rút bài của đội bạn!");
        return;
      }

      const actingTeamId = (isSandboxRoomEntity(room) && questState.currentTurnTeamId) || player.teamId;
      const team = await prisma.team.findUnique({ where: { id: actingTeamId } });
      if (!team) return;

      await executeMysteryDrawTarot(room, questState, team);
    });

    socket.on("admin:mystery:draw_tarot", async ({ code }: { code?: string } = {}) => {
      const room = await getAdminRoom(socket, code);
      if (!room || room.mode !== "MYSTERY_QUEST" || room.status !== "PLAYING") return;

      const questState = roomMysteryQuests.get(room.id);
      if (!questState || questState.miniGameType !== "TAROT_DESTINY") return;

      const team = await prisma.team.findUnique({ where: { id: questState.currentTurnTeamId } });
      if (!team) return;

      await executeMysteryDrawTarot(room, questState, team);
    });

    socket.on("admin:mystery:advance_turn", async (payload?: { code?: string }) => {
      const room = await getAdminRoom(socket, payload?.code);
      if (!room || room.mode !== "MYSTERY_QUEST" || room.status !== "PLAYING") return;

      const questState = roomMysteryQuests.get(room.id);
      if (!questState) return;

      await executeMysteryAdvanceTurn(room, questState);
    });

    socket.on("admin:mystery:set_minigame_type", async ({ miniGameType, code }: { miniGameType: MysteryMiniGameType; code?: string }) => {
      const room = await getAdminRoom(socket, code);
      if (!room || room.mode !== "MYSTERY_QUEST" || room.status !== "PLAYING") return;

      const questState = roomMysteryQuests.get(room.id);
      if (!questState) return;

      const teams = await prisma.team.findMany({ where: { roomId: room.id }, orderBy: { createdAt: "asc" } });
      const currentTeam = teams.find((t) => t.id === questState.currentTurnTeamId) || teams[0] || { id: "t1", name: "Đội 1" };

      const newStage = generateMysteryStageForTurn({
        turnIndex: questState.currentTurnIndex,
        currentTeam,
        teams,
        turnsPerTeam: questState.turnsPerTeam,
        prevTheme: questState.theme,
        forcedMiniGameType: miniGameType,
        baseQuestionPoints: questState.baseQuestionPoints,
        initialHeartsPerTeam: questState.initialHeartsPerTeam,
        teamHearts: questState.teamHearts,
        teamMaxHearts: questState.teamMaxHearts,
        timesStolenInCycle: questState.timesStolenInCycle,
        consecutiveBombsByTeam: questState.consecutiveBombsByTeam,
        teamShields: questState.teamShields,
        teamImmunities: questState.teamImmunities,
      });
      // Retain active phase, potPoints & perks
      newStage.phase = questState.phase;
      newStage.potPoints = questState.potPoints;
      if (questState.promoPerk) newStage.promoPerk = questState.promoPerk;
      if (questState.hasShield !== undefined) newStage.hasShield = questState.hasShield;
      if (questState.teamHearts) newStage.teamHearts = questState.teamHearts;
      if (questState.teamMaxHearts) newStage.teamMaxHearts = questState.teamMaxHearts;
      if (questState.teamShields) newStage.teamShields = questState.teamShields;
      if (questState.teamImmunities) newStage.teamImmunities = questState.teamImmunities;
      if (questState.initialHeartsPerTeam !== undefined) newStage.initialHeartsPerTeam = questState.initialHeartsPerTeam;
      if (questState.timesStolenInCycle) newStage.timesStolenInCycle = questState.timesStolenInCycle;
      if (questState.consecutiveBombsByTeam) newStage.consecutiveBombsByTeam = questState.consecutiveBombsByTeam;
      roomMysteryQuests.set(room.id, newStage);

      io.to(`room:${room.code}`).emit("game:mystery:update", newStage);
      const refreshedState = await buildRoomState(room.id);
      io.to(`room:${room.code}`).emit("room:state", refreshedState);
    });

    const executeMysteryChooseStealTarget = async (room: any, questState: any, targetTeamId: string) => {
      const allTeams = await prisma.team.findMany({
        where: { roomId: room.id },
        select: { id: true, name: true, color: true, score: true, isEliminated: true },
      });

      const { updatedState, victimTeamId, stolenPoints, finalScoreDelta } = handleChooseStealTarget({
        state: questState,
        targetTeamId,
        allTeams,
      });

      roomMysteryQuests.set(room.id, updatedState);
      io.to(`room:${room.code}`).emit("game:mystery:update", updatedState);

      const scoreUpdates: Array<{ teamId: string; score: number; delta: number }> = [];

      // CHỈ trừ điểm đối thủ ngay lập tức đối với các minigame kết thúc lượt ngay (như TAROT_DESTINY, ONE_SHOT_DOORS, MEMORY_PAIRS).
      // Đối với PUSH_YOUR_LUCK (Lật Liều), điểm cướp chỉ được nạp vào Hũ điểm (Quỹ thưởng).
      // CHỈ KHI NÀO CHỐT ĐIỂM (CASH OUT) THÌ MỚI THỰC SỰ TRỪ ĐIỂM ĐỐI THỦ! NẾU DÍNH BOM THÌ HỦY TOÀN BỘ VỤ CƯỚP!
      if (updatedState.miniGameType !== "PUSH_YOUR_LUCK") {
        if (victimTeamId && stolenPoints > 0) {
          const victimDelta = await applyScoreDeltaToTeam(victimTeamId, -stolenPoints);
          scoreUpdates.push({ teamId: victimTeamId, score: victimDelta.newScore, delta: victimDelta.effectiveDelta });
        }

        if (updatedState.currentTurnTeamId && finalScoreDelta && finalScoreDelta !== 0) {
          const stealerDelta = await applyScoreDeltaToTeam(updatedState.currentTurnTeamId, finalScoreDelta);
          scoreUpdates.push({ teamId: updatedState.currentTurnTeamId, score: stealerDelta.newScore, delta: stealerDelta.effectiveDelta });
        }
      }

      if (scoreUpdates.length > 0) {
        io.to(`room:${room.code}`).emit("game:score:update", scoreUpdates);
      }

      const refreshedState = await buildRoomState(room.id);
      io.to(`room:${room.code}`).emit("room:state", refreshedState);
    };

    socket.on("game:mystery:choose_steal_target", async ({ targetTeamId }: { targetTeamId: string }) => {
      const playerId = playerSockets.get(socket.id);
      if (!playerId) return;
      const player = await prisma.player.findUnique({
        where: { id: playerId },
        include: { room: true },
      });
      if (!player || !player.room || !player.teamId) return;

      const room = player.room;
      if (room.mode !== "MYSTERY_QUEST" || room.status !== "PLAYING") return;

      const questState = roomMysteryQuests.get(room.id);
      if (!questState || questState.phase !== "STEAL_TARGET_SELECT") return;

      if (!canPlayerActForTurn(player, questState, room)) {
        socket.emit("error", "Chưa đến lượt lựa chọn của đội bạn!");
        return;
      }

      await executeMysteryChooseStealTarget(room, questState, targetTeamId);
    });

    socket.on("admin:mystery:choose_steal_target", async (payload: { targetTeamId: string; code?: string }) => {
      const room = await getAdminRoom(socket, payload?.code);
      if (!room || room.mode !== "MYSTERY_QUEST" || room.status !== "PLAYING") return;

      const questState = roomMysteryQuests.get(room.id);
      if (!questState || questState.phase !== "STEAL_TARGET_SELECT") return;

      await executeMysteryChooseStealTarget(room, questState, payload.targetTeamId);
    });

    // ── Admin Sandbox Adjust Score (Sandbox Cheats) ───────────────────────────
    socket.on("admin:sandbox:adjust_score", async ({ teamId, delta, setScore, code }: { teamId: string; delta?: number; setScore?: number; code?: string }) => {
      const room = await getAdminRoom(socket, code);
      if (!room) return;

      const team = await prisma.team.findUnique({ where: { id: teamId } });
      if (!team) return;

      let newScore = team.score;
      let effectiveDelta = 0;

      if (typeof setScore === "number") {
        newScore = Math.max(0, setScore);
        effectiveDelta = newScore - team.score;
      } else if (typeof delta === "number") {
        newScore = Math.max(0, team.score + delta);
        effectiveDelta = newScore - team.score;
      }

      await prisma.team.update({
        where: { id: teamId },
        data: { score: newScore },
      });

      if (room.mode === "MAGIC_WHEEL") {
        const wheelState = roomMagicWheels.get(room.id);
        if (wheelState) {
          if (!wheelState.roundScores) wheelState.roundScores = {};
          if (typeof setScore === "number") {
            wheelState.roundScores[teamId] = Math.max(0, setScore);
          } else if (typeof delta === "number") {
            wheelState.roundScores[teamId] = Math.max(0, (wheelState.roundScores[teamId] || 0) + delta);
          }
          io.to(`room:${room.code}`).emit("game:magic_wheel:update", wheelState);
        }
      }

      io.to(`room:${room.code}`).emit("game:score:update", [
        { teamId, score: newScore, delta: effectiveDelta },
      ]);

      const updatedState = await buildRoomState(room.id);
      io.to(`room:${room.code}`).emit("room:state", updatedState);
    });

    socket.on("admin:sandbox:set_active_team", async ({ teamId, teamIndex, code }: { teamId: string; teamIndex?: number; code?: string }) => {
      const room = await getAdminRoom(socket, code);
      if (!room) return;

      roomSandboxActiveTeam.set(room.id, teamId);
      console.log(`[admin:sandbox:set_active_team] Room ${room.code} active human team set to ${teamId} (index ${teamIndex})`);

      // Sync in-memory player sessions for tester sockets immediately
      for (const [, sess] of socketPlayerSessions.entries()) {
        if (
          sess.roomId === room.id &&
          (sess.playerId.startsWith("sb_") || sess.playerId.startsWith("p_sb_") || sess.playerName.includes("Tester"))
        ) {
          sess.teamId = teamId;
        }
      }
      for (const [, sess] of playerSessions.entries()) {
        if (
          sess.roomId === room.id &&
          (sess.playerId.startsWith("sb_") || sess.playerId.startsWith("p_sb_") || sess.playerName.includes("Tester"))
        ) {
          sess.teamId = teamId;
        }
      }

      await prisma.player.updateMany({
        where: {
          roomId: room.id,
          isHost: false,
          OR: [
            { name: { contains: "Tester" } },
            { id: { startsWith: "sb_" } },
            { id: { startsWith: "p_sb_" } },
          ],
        },
        data: { teamId },
      }).catch(() => {});

      if (room.mode === "MAGIC_WHEEL") {
        const wheelState = roomMagicWheels.get(room.id);
        if (wheelState) {
          const targetTeam = await prisma.team.findUnique({ where: { id: teamId } });
          if (targetTeam) {
            wheelState.currentTurnTeamId = targetTeam.id;
            wheelState.currentTurnTeamName = targetTeam.name;
            io.to(`room:${room.code}`).emit("game:magic_wheel:update", wheelState);
          }
        }
      }

      const refState = await buildRoomState(room.id);
      io.to(`room:${room.code}`).emit("room:state", refState);
    });

    // ── Cài đặt điểm số ban đầu cho các đội khi bắt đầu thi ────────────────────
    socket.on("admin:teams:set_initial_scores", async ({ defaultScore, teamScores, code }, callback) => {
      try {
        const room = await getAdminRoom(socket, code);
        if (!room) {
          if (callback) callback({ success: false, error: "Không tìm thấy phòng hoặc không có quyền Admin" });
          return;
        }

        const scoreUpdates: ScoreUpdate[] = [];
        const teams = await prisma.team.findMany({ where: { roomId: room.id } });

        for (const t of teams) {
          let targetScore = t.score;
          if (typeof defaultScore === "number") {
            targetScore = Math.max(0, defaultScore);
          }
          if (teamScores && typeof teamScores[t.id] === "number") {
            targetScore = Math.max(0, teamScores[t.id]);
          }

          if (targetScore !== t.score) {
            const effectiveDelta = targetScore - t.score;
            await prisma.team.update({
              where: { id: t.id },
              data: { score: targetScore },
            });
            scoreUpdates.push({ teamId: t.id, score: targetScore, delta: effectiveDelta });
          }
        }

        // Persist initialTeamScore in room config if defaultScore is provided
        if (typeof defaultScore === "number") {
          const config = (room.config as any) || {};
          await prisma.room.update({
            where: { id: room.id },
            data: { config: { ...config, initialTeamScore: Math.max(0, defaultScore) } },
          });
        }

        if (scoreUpdates.length > 0) {
          io.to(`room:${room.code}`).emit("game:score:update", scoreUpdates);
        }

        const updatedState = await buildRoomState(room.id);
        io.to(`room:${room.code}`).emit("room:state", updatedState);

        if (callback) callback({ success: true });
      } catch (err) {
        console.error("[admin:teams:set_initial_scores]", err);
        if (callback) callback({ success: false, error: "Lỗi hệ thống khi cập nhật điểm" });
      }
    });

    socket.on("admin:team:update_score", async ({ teamId, score, code }, callback) => {
      try {
        const room = await getAdminRoom(socket, code);
        if (!room) {
          if (callback) callback({ success: false, error: "Không tìm thấy phòng hoặc không có quyền Admin" });
          return;
        }

        const team = await prisma.team.findUnique({ where: { id: teamId } });
        if (!team || team.roomId !== room.id) {
          if (callback) callback({ success: false, error: "Không tìm thấy đội trong phòng này" });
          return;
        }

        const newScore = Math.max(0, score);
        const effectiveDelta = newScore - team.score;
        await prisma.team.update({
          where: { id: teamId },
          data: { score: newScore },
        });

        io.to(`room:${room.code}`).emit("game:score:update", [
          { teamId, score: newScore, delta: effectiveDelta },
        ]);

        const updatedState = await buildRoomState(room.id);
        io.to(`room:${room.code}`).emit("room:state", updatedState);

        if (callback) callback({ success: true });
      } catch (err) {
        console.error("[admin:team:update_score]", err);
        if (callback) callback({ success: false, error: "Lỗi hệ thống khi cập nhật điểm đội" });
      }
    });

    socket.on("admin:tournament:advance", async () => {
      const room = await getAdminRoom(socket);
      if (!room || room.mode !== "TOURNAMENT") return;
      const tournament = roomTournaments.get(room.id);
      if (!tournament) return;

      const nextPending = tournament.matches.find((m) => m.status === "UPCOMING" && m.team1Id && m.team2Id);
      if (nextPending) {
        nextPending.status = "IN_PROGRESS";
        tournament.currentMatchId = nextPending.id;
        tournament.activeRecapMatchId = undefined;
        tournament.recapCountdownSeconds = undefined;
        io.to(`room:${room.code}`).emit("game:tournament:update", tournament);
      }
    });

    socket.on("tournament:predict", async ({ matchId, predictedWinnerId }) => {
      const playerId = playerSockets.get(socket.id);
      if (!playerId) return;
      const player = await prisma.player.findUnique({
        where: { id: playerId },
        include: { room: true, team: true },
      });
      if (!player || !player.room || player.room.mode !== "TOURNAMENT") return;
      const tournament = roomTournaments.get(player.room.id);
      if (!tournament) return;
      const match = tournament.matches.find((m) => m.id === matchId);
      if (!match || match.status === "COMPLETED") return;
      const teamId = player.teamId;
      if (!teamId) return;
      if (teamId === match.team1Id || teamId === match.team2Id) return;

      match.predictions = match.predictions || {};
      match.predictions[teamId] = predictedWinnerId;
      io.to(`room:${player.room.code}`).emit("game:tournament:update", tournament);
    });

    socket.on("tournament:cheer", async ({ matchId, targetTeamId, emoji }) => {
      const playerId = playerSockets.get(socket.id);
      let roomCode: string | undefined;
      let roomId: string | undefined;

      if (playerId) {
        const player = await prisma.player.findUnique({
          where: { id: playerId },
          select: { roomId: true, room: { select: { code: true, mode: true } } },
        });
        if (player?.room?.mode === "TOURNAMENT") {
          roomId = player.roomId;
          roomCode = player.room.code;
        }
      } else {
        roomId = adminSockets.get(socket.id);
        if (roomId) {
          const room = await prisma.room.findUnique({
            where: { id: roomId },
            select: { code: true, mode: true },
          });
          if (room?.mode === "TOURNAMENT") {
            roomCode = room.code;
          }
        }
      }

      if (!roomId || !roomCode) return;
      const tournament = roomTournaments.get(roomId);
      if (!tournament) return;
      const match = tournament.matches.find((m) => m.id === matchId) ||
                    tournament.matches.find((m) => m.id === tournament.currentMatchId);
      if (!match) return;

      match.cheers = match.cheers || { countA: 0, countB: 0 };
      if (targetTeamId === match.team1Id) {
        match.cheers.countA = (match.cheers.countA || 0) + 1;
      } else if (targetTeamId === match.team2Id) {
        match.cheers.countB = (match.cheers.countB || 0) + 1;
      }
      tournament.cheers = match.cheers;

      const countA = match.cheers.countA;
      const countB = match.cheers.countB;
      const total = countA + countB;
      const percentA = total > 0 ? Math.round((countA / total) * 100) : 50;
      const percentB = 100 - percentA;

      io.to(`room:${roomCode}`).emit("tournament:cheer:broadcast", {
        matchId: match.id,
        targetTeamId,
        emoji: emoji || "🔥",
        countA,
        countB,
        percentA,
        percentB,
      });
    });

    // ── Magic Wheel (Vòng Quay Tri Thức - Chiếc Nón Kỳ Diệu) Handlers ─────────
    const resolveMagicWheelSocketContext = async () => {
      const playerId = playerSockets.get(socket.id);
      let roomCode: string | undefined;
      let roomId: string | undefined;
      let teamId: string | undefined;
      const isAdmin = Boolean(adminSockets.get(socket.id));
      const isSandboxSocket = Boolean(playerId && playerId.startsWith("sb_"));

      const sess = socketPlayerSessions.get(socket.id) || (playerId ? playerSessions.get(playerId) : undefined);
      if (sess && sess.roomId) {
        roomId = sess.roomId;
        roomCode = sess.roomCode || roomCodeCache.get(sess.roomId);
        teamId = (isSandboxSocket && roomSandboxActiveTeam.get(sess.roomId)) || sess.teamId || undefined;
      } else if (playerId) {
        const player = await prisma.player.findUnique({ where: { id: playerId }, include: { room: true } });
        if (player?.room?.mode === "MAGIC_WHEEL") {
          roomId = player.roomId;
          roomCode = player.room.code;
          teamId = (isSandboxSocket && roomSandboxActiveTeam.get(player.roomId)) || player.teamId || undefined;
          roomCodeCache.set(player.roomId, player.room.code);
          const cachedSession: CachedPlayerSession = {
            playerId,
            playerName: player.name,
            roomId: player.roomId,
            roomCode: player.room.code,
            teamId: player.teamId || undefined,
            roomMode: player.room.mode as any,
          };
          socketPlayerSessions.set(socket.id, cachedSession);
          playerSessions.set(playerId, cachedSession);
        }
      } else {
        roomId = adminSockets.get(socket.id) || displaySockets.get(socket.id);
        if (roomId) {
          if (roomCodeCache.has(roomId)) {
            roomCode = roomCodeCache.get(roomId);
          } else {
            const room = await prisma.room.findUnique({ where: { id: roomId }, select: { code: true, mode: true } });
            if (room?.mode === "MAGIC_WHEEL") {
              roomCode = room.code;
              roomCodeCache.set(roomId, room.code);
            }
          }
        }
      }
      const isDisplay = displaySockets.has(socket.id);
      return { roomId, roomCode, teamId, isSandboxSocket, isAdmin, isDisplay };
    };

    const advanceMagicWheelTurnHelper = (wheelState: MagicWheelState, teams: any[]): void => {
      const eliminatedSet = new Set([
        ...(wheelState.disqualifiedTeamIdsInRound || []),
        ...(wheelState.roundEliminatedTeamIds || []),
      ]);
      const eligibleTeams = teams.filter((t) => !eliminatedSet.has(t.id));
      if (eligibleTeams.length === 0) {
        if (wheelState.currentPuzzle) {
          if (wheelState.currentPuzzle.puzzleType === "CROSSWORD" && wheelState.currentPuzzle.crosswordWords) {
            const layout = validateCrosswordLayout(wheelState.currentPuzzle.crosswordWords);
            wheelState.currentPuzzle.revealedIndices = Array.from(layout.cellMap.keys());
          } else {
            wheelState.currentPuzzle.revealedIndices = Array.from(
              { length: wheelState.currentPuzzle.secretPhrase.length },
              (_, i) => i
            );
          }
        }
        wheelState.phase = "ROUND_RECAP";
        wheelState.lastActionMessage = `⚠️ Tất cả các đội đều đã hết quyền thi đấu trong vòng này! Đáp án chính xác là: "${wheelState.currentPuzzle?.secretPhrase || ""}"`;
        return;
      }
      const activeIdx = eligibleTeams.findIndex((t) => t.id === wheelState.currentTurnTeamId);
      const nextIdx = (activeIdx + 1) % eligibleTeams.length;
      wheelState.currentTurnTeamId = eligibleTeams[nextIdx]?.id || "";
      wheelState.currentTurnTeamName = eligibleTeams[nextIdx]?.name || "";
      wheelState.expressModeActive = false;
      wheelState.selectedSector = undefined;
      wheelState.pendingSpecialAction = "NONE";
      if (wheelState.mustSolveWithTones || wheelState.speedUpBellActive) {
        wheelState.phase = "ACTION_INPUT";
      } else {
        wheelState.phase = "SPIN_WAITING";
      }
    };

    const setupMagicWheelRoundStage = (wheelState: MagicWheelState, nextRound1Based: number, teams: any[], roomId?: string) => {
      wheelState.currentRound = nextRound1Based;
      const puzzle = wheelState.puzzles[(nextRound1Based - 1) % wheelState.puzzles.length] || wheelState.puzzles[0];
      wheelState.currentPuzzle = puzzle;
      if (wheelState.currentPuzzle) {
        wheelState.currentPuzzle.revealedIndices = [];
      }
      const stage = puzzle?.stage || "MAIN";
      const mainIdx = puzzle?.mainRoundIndex || Math.max(1, nextRound1Based - 2);
      wheelState.roundStage = stage;
      wheelState.mainRoundNumber = stage === "MAIN" ? mainIdx : 0;
      wheelState.guessedLetters = [];
      wheelState.noMoreConsonants = false;
      wheelState.wrongGuessesCount = {};
      wheelState.roundScores = {};
      wheelState.freeSpinCount = {};
      wheelState.disqualifiedTeamIdsInRound = [];
      wheelState.roundEliminatedTeamIds = [];
      wheelState.lastSolveFeedback = null;
      wheelState.consecutiveWrongGuesses = {};
      wheelState.pendingSpecialAction = "NONE";
      wheelState.selectedSector = undefined;
      wheelState.mustSolveWithTones = false;
      wheelState.expressModeActive = false;
      wheelState.speedUpBellActive = false;
      wheelState.tossUpBuzzedTeamId = undefined;
      wheelState.tossUpBuzzedTeamName = undefined;
      wheelState.tossUpAnswerEndsAt = undefined;
      wheelState.tossUpWrongTeamIds = [];
      wheelState.boardStage = "EMPTY_56";
      wheelState.temporaryDisplayText = undefined;
      wheelState.temporaryDisplayActive = false;
      wheelState.sameLetterBonusAwarded = false;
      wheelState.sameLetterBonusEarnedTeamId = undefined;
      wheelState.sameLetterChar = undefined;

      if (puzzle?.category && /SAME[\s_-]*LETTER|CÙNG CHỮ CÁI ĐẦU/i.test(puzzle.category)) {
        const slCheck = validateSameLetterPhrase(puzzle.secretPhrase);
        if (slCheck.valid && slCheck.sameLetter) {
          wheelState.sameLetterChar = slCheck.sameLetter;
        }
      }

      if (roomId) {
        roomTossUpBuzzLocks.delete(roomId);
        roomTossUpPendingBuzz.delete(roomId);
        const oldTimer = roomTossUpAnswerTimers.get(roomId);
        if (oldTimer) clearTimeout(oldTimer);
        roomTossUpAnswerTimers.delete(roomId);
        const oldTick = roomTossUpTickTimers.get(roomId);
        if (oldTick) clearInterval(oldTick);
        roomTossUpTickTimers.delete(roomId);
        const oldFirst = roomTossUpFirstTimers.get(roomId);
        if (oldFirst) clearTimeout(oldFirst);
        roomTossUpFirstTimers.delete(roomId);
      }

      if (stage === "TOSS_UP_1" || stage === "TOSS_UP_2") {
        wheelState.sectors = generateMagicWheelSectors(1, stage, wheelState.edition);
        wheelState.phase = "TOSS_UP_READY";
        wheelState.lastActionMessage = generateFlexibleMCCommentary("TOSS_UP_START", {
          round: stage === "TOSS_UP_1" ? 1 : 2,
        });
      } else if (stage === "SPECIAL_FINAL") {
        const sortedByScore = [...teams].sort((a, b) => (b.score || 0) - (a.score || 0));
        const topScore = sortedByScore[0]?.score || 0;
        const tiedTopTeams = sortedByScore.filter((t) => (t.score || 0) === topScore && topScore > 0);

        if (tiedTopTeams.length > 1 && !wheelState.specialFinalTeamId) {
          // Có từ 2 hoặc 3 đội bằng điểm cao nhất -> Kích hoạt Ô Chữ Phụ (Tie-Breaker Toss-Up)
          wheelState.tieBreakerPending = true;
          wheelState.tiedTeamIds = tiedTopTeams.map((t) => t.id);
          const tiedNames = tiedTopTeams.map((t) => t.name).join(", ");
          wheelState.roundStage = "TOSS_UP_1";
          wheelState.phase = "TOSS_UP_READY";
          wheelState.currentPuzzle = {
            id: "mw-tie-breaker-aux",
            roundNumber: nextRound1Based,
            stage: "TOSS_UP_1",
            category: "Ô CHỮ PHỤ: PHÂN ĐỊNH VÀO VÒNG ĐẶC BIỆT",
            secretPhrase: "NGÔI SAO CHIẾN THẮNG",
            clue: "Ô chữ phụ phân định tấm vé duy nhất bước vào Vòng Đặc Biệt!",
            revealedIndices: [],
          };
          wheelState.sectors = generateMagicWheelSectors(1, "TOSS_UP_1", wheelState.edition);
          wheelState.lastActionMessage = `⚡ KỊCH TÍNH! Có ${tiedTopTeams.length} đội bằng điểm cao nhất (${topScore.toLocaleString("vi-VN")}đ): ${tiedNames}! Bắt đầu Ô CHỮ PHỤ để phân định đại diện duy nhất vào VÒNG ĐẶC BIỆT!`;
        } else {
          wheelState.tieBreakerPending = false;
          wheelState.tiedTeamIds = undefined;
          const finalist = (wheelState.specialFinalTeamId ? teams.find((t) => t.id === wheelState.specialFinalTeamId) : null) || sortedByScore[0] || teams[0];
          wheelState.specialFinalTeamId = finalist?.id || "";
          wheelState.specialFinalTeamName = finalist?.name || "";
          wheelState.currentTurnTeamId = finalist?.id || "";
          wheelState.currentTurnTeamName = finalist?.name || "";
          wheelState.sectors = generateMagicWheelSectors(99, "SPECIAL_FINAL", wheelState.edition);
          if (wheelState.edition === "ENGLISH") {
            const hasWildCard = (wheelState.wildCardsCount?.[finalist?.id || ""] || 0) > 0;
            wheelState.specialAllowedLettersCount = hasWildCard ? 5 : 4; // 4 consonants + 1 vowel with Wild Card, else 3 consonants + 1 vowel
          } else {
            wheelState.specialAllowedLettersCount = calculateSpecialRoundAllowedLetters(puzzle?.secretPhrase || "");
          }
          wheelState.specialPickedLetters = [];
          wheelState.specialBonusCompleted = false;
          wheelState.specialPuzzleCompleted = false;
          wheelState.specialBonusPoints = undefined;
          wheelState.specialAttemptLog = [];
          wheelState.freeSpinCount = {}; // Hủy bỏ toàn bộ Thẻ Thêm Lượt / Free Spin khi vào Vòng Đặc Biệt
          wheelState.phase = "SPECIAL_ORDER_CHOICE";
          wheelState.lastActionMessage = generateFlexibleMCCommentary("SPECIAL_INTRO", {
            teamName: finalist?.name || "Quán quân",
          });
        }
      } else {
        // MAIN round 1..N: rotate starter team based on round1StarterTeamId (winner of Toss-Up 2 starts Main Round 1, subsequent rounds rotate clockwise)
        const r1Idx = Math.max(
          0,
          teams.findIndex((t) => t.id === wheelState.round1StarterTeamId)
        );
        const starterTeam =
          teams.length > 0 ? teams[(r1Idx + (mainIdx - 1)) % teams.length] : undefined;
        wheelState.currentTurnTeamId = starterTeam?.id || teams[0]?.id || "";
        wheelState.currentTurnTeamName = starterTeam?.name || teams[0]?.name || "";
        if (!wheelState.mainRoundStarterTeamIds) wheelState.mainRoundStarterTeamIds = {};
        wheelState.mainRoundStarterTeamIds[mainIdx] = starterTeam?.id || teams[0]?.id || "";
        wheelState.sectors = generateMagicWheelSectors(mainIdx, "MAIN", wheelState.edition);
        wheelState.jackpotPool = mainIdx === 4 ? 1000 : undefined;
        wheelState.phase = "SPIN_WAITING";
        wheelState.lastActionMessage = `Bắt đầu Vòng Chính ${mainIdx}! Đội ${wheelState.currentTurnTeamName} được quyền mở màn vòng này!`;
      }
    };

    const completeMagicWheelRoundHelper = async (roomId: string, roomCode: string, winnerTeamId: string, customBonusPoints?: number) => {
      const wheelState = roomMagicWheels.get(roomId);
      if (!wheelState) return;
      const room = await prisma.room.findUnique({ where: { id: roomId }, include: { teams: { orderBy: { createdAt: "asc" } } } });
      if (!room) return;

      const stage = wheelState.roundStage || "MAIN";
      const winnerTeam = room.teams.find((t) => t.id === winnerTeamId);
      const winnerName = winnerTeam?.name || wheelState.currentTurnTeamName || "Đội chiến thắng";

      let wonPoints = 0;
      if (stage === "TOSS_UP_1") {
        wonPoints = 500;
      } else if (stage === "TOSS_UP_2") {
        wonPoints = 1000;
        wheelState.round1StarterTeamId = winnerTeamId;
      } else if (stage === "SPECIAL_FINAL") {
        wonPoints = customBonusPoints ?? ((wheelState.specialBonusPoints || 5000) + 3000);
      } else {
        wonPoints = Math.max(300, wheelState.roundScores[winnerTeamId] || 500);
      }

      if (wheelState.currentPuzzle) {
        if (wheelState.currentPuzzle.puzzleType === "CROSSWORD" && wheelState.currentPuzzle.crosswordWords) {
          const layout = validateCrosswordLayout(wheelState.currentPuzzle.crosswordWords);
          wheelState.currentPuzzle.revealedIndices = Array.from(layout.cellMap.keys());
        } else {
          wheelState.currentPuzzle.revealedIndices = Array.from(
            { length: wheelState.currentPuzzle.secretPhrase.length },
            (_, i) => i
          );
        }
      }

      const tRes = await applyScoreDeltaToTeam(winnerTeamId, wonPoints);

      // BUG-06 FIX: Apply permanentScores cho tất cả đội trong English edition
      // (Vietnamese edition dùng roundScores => won by winner, nhưng English có permanentScores riêng)
      const scoreUpdates: { teamId: string; score: number; delta: number }[] = [
        { teamId: winnerTeamId, score: tRes.newScore, delta: tRes.effectiveDelta },
      ];
      if (wheelState.edition === "ENGLISH" && wheelState.permanentScores) {
        for (const [permTeamId, permPts] of Object.entries(wheelState.permanentScores)) {
          if (permTeamId !== winnerTeamId && (permPts as number) > 0) {
            try {
              const permRes = await applyScoreDeltaToTeam(permTeamId, permPts as number);
              scoreUpdates.push({ teamId: permTeamId, score: permRes.newScore, delta: permRes.effectiveDelta });
            } catch (err) {
              console.error(`[BUG-06] Failed to apply permanentScore for team ${permTeamId}:`, err);
            }
          }
        }
      }

      io.to(`room:${roomCode}`).emit("game:score:update", scoreUpdates);

      wheelState.phase = "ROUND_RECAP";
      wheelState.lastAwardedPoints = wonPoints;
      wheelState.lastSolveFeedback = {
        teamId: winnerTeamId,
        teamName: winnerName,
        guess: wheelState.currentPuzzle?.secretPhrase || "",
        isCorrect: true,
        pointsAwarded: wonPoints,
        correctPhrase: wheelState.currentPuzzle?.secretPhrase || "",
        timestamp: Date.now(),
      };

      if (wheelState.tieBreakerPending) {
        wheelState.tieBreakerPending = false;
        wheelState.specialFinalTeamId = winnerTeamId;
        wheelState.specialFinalTeamName = winnerName;
        wheelState.lastActionMessage = `🏆 ĐỘI ${winnerName} ĐÃ GIẢI ĐÚNG Ô CHỮ PHỤ VÀ GIÀNH TẤM VÉ DUY NHẤT BƯỚC VÀO VÒNG ĐẶC BIỆT!`;
      } else if (stage === "TOSS_UP_1") {
        wheelState.lastActionMessage = `⚡ CHÍNH XÁC! Đội ${winnerName} giải đúng Vòng Đoán Nhanh 1 ("${wheelState.currentPuzzle?.secretPhrase}") và nhận +500 điểm!`;
      } else if (stage === "TOSS_UP_2") {
        wheelState.lastActionMessage = `⚡ CHÍNH XÁC! Đội ${winnerName} chiến thắng Vòng Đoán Nhanh 2 ("${wheelState.currentPuzzle?.secretPhrase}", +1.000 điểm) và giành quyền đi đầu ở Vòng Chính 1!`;
      } else if (stage === "SPECIAL_FINAL") {
        wheelState.lastActionMessage = `👑 CHÚC MỪNG QUÁN QUÂN ${winnerName}! Giải thành công Ô Chữ Đặc Biệt ("${wheelState.currentPuzzle?.secretPhrase}") và nhận thưởng +${wonPoints.toLocaleString("vi-VN")} điểm!`;
      } else {
        wheelState.lastActionMessage = generateFlexibleMCCommentary("SOLVE_WIN", {
          teamName: winnerName,
          points: wonPoints,
          round: wheelState.mainRoundNumber || wheelState.currentRound,
        });
      }

      io.to(`room:${roomCode}`).emit("game:magic_wheel:puzzle_solved", {
        teamId: winnerTeamId,
        teamName: winnerName,
        isCorrect: true,
        secretPhrase: wheelState.currentPuzzle?.secretPhrase || "",
        roundWonPoints: wonPoints,
      });
      io.to(`room:${roomCode}`).emit("game:magic_wheel:update", wheelState);

      const updatedRoomState = await buildRoomState(roomId);
      io.to(`room:${roomCode}`).emit("room:state", updatedRoomState);
    };

    // Helper to skip / abandon a Toss-Up puzzle when time expires or no one solves correctly
    const abandonTossUpPuzzle = async (rId: string, rCode: string) => {
      const cur = roomMagicWheels.get(rId);
      if (!cur || (cur.roundStage !== "TOSS_UP_1" && cur.roundStage !== "TOSS_UP_2")) return;

      const oldTick = roomTossUpTickTimers.get(rId);
      if (oldTick) clearInterval(oldTick);
      roomTossUpTickTimers.delete(rId);

      const oldFirst = roomTossUpFirstTimers.get(rId);
      if (oldFirst) clearTimeout(oldFirst);
      roomTossUpFirstTimers.delete(rId);

      roomTossUpBuzzLocks.delete(rId);
      roomTossUpPendingBuzz.delete(rId);

      const room = await prisma.room.findUnique({
        where: { id: rId },
        include: { teams: { orderBy: { createdAt: "asc" } } },
      });
      if (!room) return;

      const stage = cur.roundStage;
      const phrase = cur.currentPuzzle?.secretPhrase || "";

      // Reveal all letters on the board for recap
      if (cur.currentPuzzle) {
        cur.currentPuzzle.revealedIndices = Array.from(
          { length: cur.currentPuzzle.secretPhrase.length },
          (_, i) => i
        );
      }

      cur.phase = "ROUND_RECAP";
      cur.mustSolveWithTones = false;
      cur.tossUpBuzzedTeamId = undefined;
      cur.tossUpBuzzedTeamName = undefined;

      if (stage === "TOSS_UP_2") {
        // Yêu cầu: nếu ở vòng đoán nhanh 2 không ai đúng, quyền quay đầu tiên ở Vòng chính thức số 1 sẽ mặc định thuộc về người chơi ngồi ở vị trí đầu tiên (bên trái cùng)
        const firstTeam = room.teams[0];
        if (firstTeam) {
          cur.round1StarterTeamId = firstTeam.id;
          cur.currentTurnTeamId = firstTeam.id;
          cur.currentTurnTeamName = firstTeam.name;
        }
        cur.lastActionMessage = cur.edition === "ENGLISH"
          ? `⚡ Time expired! No team solved Toss-Up 2 ("${phrase}"). Puzzle skipped! Team 1 (${firstTeam?.name || "leftmost"}) gets first spin in Round 1!`
          : `⚡ Hết thời gian! Không có đội nào giải đúng Vòng Đoán Nhanh 2 ("${phrase}"). Ô chữ bị bỏ qua! Quyền quay đầu tiên ở Vòng 1 thuộc về Đội 1 (${firstTeam?.name || "bên trái cùng"})!`;
      } else {
        cur.lastActionMessage = cur.edition === "ENGLISH"
          ? `⚡ Time expired! No team solved Toss-Up 1 ("${phrase}"). Puzzle skipped!`
          : `⚡ Hết thời gian! Không có đội nào giải đúng Vòng Đoán Nhanh 1 ("${phrase}"). Ô chữ bị bỏ qua!`;
      }

      io.to(`room:${rCode}`).emit("game:magic_wheel:puzzle_solved", {
        teamId: "",
        teamName: "",
        isCorrect: false,
        secretPhrase: phrase,
        roundWonPoints: 0,
      });
      io.to(`room:${rCode}`).emit("game:magic_wheel:update", cur);
    };

    // Helper to run authoritative driver interval on server (750ms for VN, 1000ms for EN, immune to network lag)
    const startServerTossUpInterval = (rId: string, rCode: string) => {
      const oldTick = roomTossUpTickTimers.get(rId);
      if (oldTick) clearInterval(oldTick);
      roomTossUpTickTimers.delete(rId);

      const curInitial = roomMagicWheels.get(rId);
      const isEnglish = curInitial?.edition === "ENGLISH";
      const tickMs = isEnglish ? 1000 : 750;

      const tickInterval = setInterval(async () => {
        const cur = roomMagicWheels.get(rId);
        if (!cur || (cur.phase !== "TOSS_UP_RUNNING" && cur.phase !== "TOSS_UP_REVEALING") || !cur.currentPuzzle) {
          clearInterval(tickInterval);
          roomTossUpTickTimers.delete(rId);
          return;
        }
        const p = cur.currentPuzzle;
        const order = cur.tossUpRevealOrder || [];
        const nextIdx = order.find((idx: number) => !p.revealedIndices.includes(idx));
        if (nextIdx === undefined) {
          clearInterval(tickInterval);
          roomTossUpTickTimers.delete(rId);

          if (cur.edition === "ENGLISH") {
            // Luật Anh: 0 giây chờ! Ngay khi chữ cuối cùng lộ diện, nếu không có ai kịp bấm chuông, bỏ qua ô chữ ngay lập tức!
            await abandonTossUpPuzzle(rId, rCode);
          } else {
            // Luật VN: Không giới hạn thời gian chờ các đội bấm chuông gõ dấu thanh, hoặc MC bấm Bỏ qua ô chữ
            cur.mustSolveWithTones = true;
            cur.lastActionMessage = "⚡ Tất cả chữ cái gốc đã lộ diện! Đội nào bấm chuông và gõ đúng dấu thanh nhanh nhất sẽ chiến thắng!";
            io.to(`room:${rCode}`).emit("game:magic_wheel:update", cur);
          }
          return;
        }
        p.revealedIndices.push(nextIdx);
        if (isPuzzleFullyRevealed(p.secretPhrase, p.revealedIndices)) {
          if (cur.edition === "ENGLISH") {
            clearInterval(tickInterval);
            roomTossUpTickTimers.delete(rId);
            await abandonTossUpPuzzle(rId, rCode);
            return;
          } else {
            cur.mustSolveWithTones = true;
            cur.lastActionMessage = "⚡ Tất cả chữ cái gốc đã lộ diện! Đội nào bấm chuông và gõ đúng dấu thanh nhanh nhất sẽ chiến thắng!";
          }
        }
        io.to(`room:${rCode}`).emit("game:magic_wheel:update", cur);
      }, tickMs);
      roomTossUpTickTimers.set(rId, tickInterval);
    };

    // ── Toss-Up Round Handlers ───────────────────────────────────────────────
    socket.on("magic_wheel:toss_up_start", async () => {
      const { roomId, roomCode, isSandboxSocket, isAdmin } = await resolveMagicWheelSocketContext();
      if (!roomId || !roomCode) return;
      if (!isAdmin && !isSandboxSocket) return; // Only host/admin or sandbox can start toss-up
      const wheelState = roomMagicWheels.get(roomId);
      if (!wheelState || (wheelState.roundStage !== "TOSS_UP_1" && wheelState.roundStage !== "TOSS_UP_2")) return;

      // Clean locks and timeout timers
      roomTossUpBuzzLocks.delete(roomId);
      roomTossUpPendingBuzz.delete(roomId);
      const oldTimer = roomTossUpAnswerTimers.get(roomId);
      if (oldTimer) clearTimeout(oldTimer);
      roomTossUpAnswerTimers.delete(roomId);

      const oldTick = roomTossUpTickTimers.get(roomId);
      if (oldTick) clearInterval(oldTick);
      roomTossUpTickTimers.delete(roomId);
      const oldFirst = roomTossUpFirstTimers.get(roomId);
      if (oldFirst) clearTimeout(oldFirst);
      roomTossUpFirstTimers.delete(roomId);

      wheelState.phase = "TOSS_UP_RUNNING";
      wheelState.tossUpBuzzedTeamId = undefined;
      wheelState.tossUpBuzzedTeamName = undefined;
      wheelState.tossUpAnswerEndsAt = undefined;
      wheelState.tossUpWrongTeamIds = [];
      wheelState.tossUpStartTime = Date.now();
      if (wheelState.currentPuzzle) {
        const p = wheelState.currentPuzzle;
        const allIndices: number[] = [];
        for (let i = 0; i < p.secretPhrase.length; i++) {
          if (isVietnameseAlphabetLetter(p.secretPhrase[i]) && !p.revealedIndices.includes(i)) {
            allIndices.push(i);
          }
        }
        // First valid Vietnamese/Latin alphabet letter MUST ALWAYS be firstIdx!
        // Numbers (0-9) and special characters are pre-revealed and ignored here!
        const firstLetterIdx = allIndices.find((idx) => isVietnameseAlphabetLetter(p.secretPhrase[idx])) ?? allIndices[0];
        const restIndices = allIndices.filter((idx) => idx !== firstLetterIdx);
        for (let i = restIndices.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [restIndices[i], restIndices[j]] = [restIndices[j], restIndices[i]];
        }
        wheelState.tossUpRevealOrder = firstLetterIdx !== undefined ? [firstLetterIdx, ...restIndices] : restIndices;
      }
      const isEnglish = wheelState.edition === "ENGLISH";
      wheelState.lastActionMessage = isEnglish
        ? "Letters are appearing one by one (1.0s/letter)! Buzz in as soon as you know the answer!"
        : "Các chữ cái đang lần lượt xuất hiện (0.75s/chữ)! Hãy bấm chuông ngay khi đoán ra đáp án!";
      io.to(`room:${roomCode}`).emit("game:magic_wheel:update", wheelState);

      // 1. Authoritative delay for Tile 1 (Cyan Neon highlight + sound)
      const firstTimer = setTimeout(() => {
        const cur = roomMagicWheels.get(roomId);
        if (!cur || (cur.phase !== "TOSS_UP_RUNNING" && cur.phase !== "TOSS_UP_REVEALING") || !cur.currentPuzzle) return;
        const p = cur.currentPuzzle;
        const order = cur.tossUpRevealOrder || [];
        const firstIdx = order[0];
        if (firstIdx !== undefined && !p.revealedIndices.includes(firstIdx)) {
          p.revealedIndices.push(firstIdx);
        }
        io.to(`room:${roomCode}`).emit("game:magic_wheel:update", cur);

        // 2. Authoritative driver interval for all subsequent letters (900ms for VN, 1000ms for EN)
        // BUG FIX: Delay starting subsequent letter interval by 2200ms (VN) / 2500ms (EN) so that:
        // Hostess walks to Tile 1 (~900ms), touches and reveals it (~200ms), walks back (~750ms),
        // and Tile 1 is shown alone on the board for a clean dramatic pause before Letter 2 appears!
        const subsequentTimer = setTimeout(() => {
          const checkState = roomMagicWheels.get(roomId);
          if (!checkState || (checkState.phase !== "TOSS_UP_RUNNING" && checkState.phase !== "TOSS_UP_REVEALING") || !checkState.currentPuzzle) return;
          startServerTossUpInterval(roomId, roomCode);
        }, isEnglish ? 1000 : 750);
        roomTossUpFirstTimers.set(roomId, subsequentTimer);
      }, isEnglish ? 1000 : 750);
      roomTossUpFirstTimers.set(roomId, firstTimer);
    });

    socket.on("admin:magic_wheel:toss_up_skip", async () => {
      const room = await getAdminRoom(socket);
      if (!room || room.mode !== "MAGIC_WHEEL") return;
      await abandonTossUpPuzzle(room.id, room.code);
    });

    const handleTossUpTick = async (payload: any = {}) => {
      const { roomId, roomCode } = await resolveMagicWheelSocketContext();
      if (!roomId || !roomCode) return;
      const wheelState = roomMagicWheels.get(roomId);
      if (!wheelState || (wheelState.phase !== "TOSS_UP_RUNNING" && wheelState.phase !== "TOSS_UP_REVEALING") || !wheelState.currentPuzzle) return;

      const p = wheelState.currentPuzzle;
      const index = typeof payload === "number" ? payload : (payload?.index ?? payload?.targetIndex);
      if (typeof index === "number" && index >= 0 && index < p.secretPhrase.length) {
        if (!p.revealedIndices.includes(index)) {
          p.revealedIndices.push(index);
        }
      } else {
        const unrevealed: number[] = [];
        for (let i = 0; i < p.secretPhrase.length; i++) {
          if (/[A-ZÀ-Ỹa-zà-ỹ0-9]/.test(p.secretPhrase[i]) && !p.revealedIndices.includes(i)) {
            unrevealed.push(i);
          }
        }
        if (unrevealed.length > 0) {
          const randIdx = unrevealed[Math.floor(Math.random() * unrevealed.length)];
          p.revealedIndices.push(randIdx);
        }
      }
      io.to(`room:${roomCode}`).emit("game:magic_wheel:update", wheelState);
    };

    socket.on("magic_wheel:toss_up_reveal_tick", handleTossUpTick);
    socket.on("magic_wheel:toss_up_tick" as any, handleTossUpTick);

    socket.on("magic_wheel:toss_up_buzz", async (payload) => {
      const { roomId, roomCode, teamId, isSandboxSocket, isAdmin } = await resolveMagicWheelSocketContext();
      if (!roomId || !roomCode) return;
      const wheelState = roomMagicWheels.get(roomId);
      if (!wheelState || (wheelState.roundStage !== "TOSS_UP_1" && wheelState.roundStage !== "TOSS_UP_2")) return;
      if (wheelState.phase !== "TOSS_UP_RUNNING" && wheelState.phase !== "TOSS_UP_READY" && wheelState.phase !== "TOSS_UP_REVEALING") return;

      // BUG-01 FIX: Re-check lock NGAY sau await resolveMagicWheelSocketContext() để tránh race condition.
      // Vì resolveMagicWheelSocketContext() là async, 2 coroutines có thể cùng qua check và cùng set lock.
      // Double-check pattern đảm bảo chỉ 1 coroutine tiếp tục.

      // 0. VÒNG ĐOÁN NHANH: Chỉ được bấm chuông sau khi người mẫu đã tiết lộ chữ cái đầu tiên!
      const revealedCount = wheelState.currentPuzzle?.revealedIndices?.length || 0;
      if (revealedCount < 1 && wheelState.phase !== "TOSS_UP_REVEALING" && wheelState.phase !== "TOSS_UP_RUNNING") {
        socket.emit("error", "Chỉ được bấm chuông sau khi người mẫu tiết lộ chữ cái đầu tiên!");
        return;
      }

      // 1. Single first-buzz lock check to prevent socket flooding, spamming, or state thrashing
      // BUG-01 FIX: Set pending NGAY sau check (sync) để tránh race condition giữa 2 coroutines
      // (resolveMagicWheelSocketContext là async nên cần double-check sau khi resolve xong)
      if (roomTossUpBuzzLocks.has(roomId) || roomTossUpPendingBuzz.has(roomId) || Boolean(wheelState.tossUpBuzzedTeamId)) {
        return;
      }
      roomTossUpPendingBuzz.add(roomId);

      // 2. Prevent packet spoofing: non-admin sockets can only buzz for their authenticated team
      const buzzTeamId = isSandboxSocket
        ? (payload?.teamId || roomSandboxActiveTeam.get(roomId) || teamId)
        : (isAdmin ? (payload?.teamId || teamId) : teamId);

      if (!buzzTeamId) {
        roomTossUpPendingBuzz.delete(roomId);
        return;
      }

      let teams = roomTeamsCache.get(roomId);
      if (!teams || teams.length === 0) {
        const room = await prisma.room.findUnique({ where: { id: roomId }, include: { teams: { orderBy: { createdAt: "asc" } } } });
        if (!room) {
          roomTossUpPendingBuzz.delete(roomId);
          return;
        }
        teams = room.teams.map((t) => ({ id: t.id, name: t.name }));
        roomTeamsCache.set(roomId, teams);
        roomCodeCache.set(roomId, room.code);
      }

      const buzzTeam = teams.find((t) => t.id === buzzTeamId);
      if (!buzzTeam) {
        roomTossUpPendingBuzz.delete(roomId);
        return;
      }

      // 4. Synchronously claim first-buzz lock immediately in 0ms
      roomTossUpBuzzLocks.set(roomId, { teamId: buzzTeam.id, timestamp: Date.now() });
      roomTossUpPendingBuzz.delete(roomId);
      const oldTick = roomTossUpTickTimers.get(roomId);
      if (oldTick) clearInterval(oldTick);
      roomTossUpTickTimers.delete(roomId);
      const oldFirst = roomTossUpFirstTimers.get(roomId);
      if (oldFirst) clearTimeout(oldFirst);
      roomTossUpFirstTimers.delete(roomId);

      wheelState.phase = "TOSS_UP_BUZZED";
      wheelState.tossUpBuzzedTeamId = buzzTeam.id;
      wheelState.tossUpBuzzedTeamName = buzzTeam.name;
      wheelState.currentTurnTeamId = buzzTeam.id;
      wheelState.currentTurnTeamName = buzzTeam.name;
      wheelState.tossUpAnswerEndsAt = undefined; // Removed fixed 25s limit — MC controls judging across all rounds
      wheelState.lastActionMessage = generateFlexibleMCCommentary("TOSS_UP_BUZZ", { teamName: buzzTeam.name });

      // Clear any pending answer timer (no fixed auto-timeout)
      const existingTimer = roomTossUpAnswerTimers.get(roomId);
      if (existingTimer) clearTimeout(existingTimer);
      roomTossUpAnswerTimers.delete(roomId);

      io.to(`room:${roomCode}`).emit("game:magic_wheel:update", wheelState);
    });

    const executeMagicWheelSpin = async (roomId: string, roomCode: string, power?: number) => {
      const wheelState = roomMagicWheels.get(roomId);
      if (!wheelState || wheelState.isSpinning) return;
      if (wheelState.phase !== "SPIN_WAITING" && wheelState.phase !== "SPECIAL_SPIN_WAITING") return;
      if (wheelState.edition === "ENGLISH" && wheelState.noMoreConsonants) {
        socket.emit("error", "Không thể quay nón! Đã hết phụ âm trên bảng (No more consonants). Bạn chỉ có thể Mua nguyên âm (250đ) hoặc Đoán ô chữ!");
        return;
      }

      const room = await prisma.room.findUnique({
        where: { id: roomId },
        include: { teams: { orderBy: { createdAt: "asc" } } },
      });
      if (!room) return;

      const isSpecialSpin = wheelState.phase === "SPECIAL_SPIN_WAITING" || wheelState.roundStage === "SPECIAL_FINAL";
      const effPower = Math.max(10, Math.min(100, power || 50));
      const { targetDegrees, landingSectorIndex } = calculateSpinDestination(
        wheelState.targetRotationDegrees,
        effPower,
        wheelState.sectors.length
      );

      wheelState.isSpinning = true;
      wheelState.selectedSector = undefined;
      wheelState.mustSpinOnly = false;
      wheelState.spinPower = effPower;
      wheelState.targetRotationDegrees = targetDegrees;
      wheelState.selectedSectorIndex = landingSectorIndex;
      const spinDurationMs = 18000 + Math.round((effPower / 100) * 4000);
      wheelState.lastActionMessage = generateFlexibleMCCommentary("SPIN_START", {
        teamName: wheelState.currentTurnTeamName,
      });

      io.to(`room:${roomCode}`).emit("game:magic_wheel:spin_started", {
        teamId: wheelState.currentTurnTeamId,
        teamName: wheelState.currentTurnTeamName,
        power: effPower,
        targetDegrees,
        durationMs: spinDurationMs,
      });
      io.to(`room:${roomCode}`).emit("game:magic_wheel:update", wheelState);

      setTimeout(async () => {
        const cur = roomMagicWheels.get(roomId);
        if (!cur) return;
        cur.isSpinning = false;
        const sector = cur.sectors[landingSectorIndex] || cur.sectors[0];
        cur.selectedSector = sector;
        cur.selectedSectorIndex = landingSectorIndex;

        const teamName = cur.currentTurnTeamName;
        const tId = cur.currentTurnTeamId;

        if (isSpecialSpin) {
          cur.specialBonusPoints = sector?.value || 5000;
          cur.specialBonusCompleted = true;
          if (cur.specialPuzzleCompleted) {
            await completeMagicWheelRoundHelper(roomId, roomCode, tId, (cur.specialBonusPoints || 5000) + 3000);
            return;
          } else {
            cur.phase = "SPECIAL_PICK_LETTERS";
            if (cur.edition === "ENGLISH" && cur.currentPuzzle) {
              const res = applyBonusRoundGivenLetters(cur.currentPuzzle.secretPhrase, cur.currentPuzzle.revealedIndices || []);
              cur.currentPuzzle.revealedIndices = res.revealedIndices;
              cur.guessedLetters = Array.from(new Set([...(cur.guessedLetters || []), ...ENGLISH_BONUS_ROUND_GIVEN_LETTERS]));
              cur.lastActionMessage = `🎁 Đã xác định Phong Bì Đặc Biệt! ⭐ WHEEL OF FORTUNE BONUS ROUND: Đã mở sẵn ${res.count} chữ cái từ R, S, T, L, N, E! Mời Quán quân ${teamName} chọn 3 PHỤ ÂM + 1 NGUYÊN ÂM!`;
            } else {
              cur.lastActionMessage = `🎁 Đã xác định Phong Bì Giải Thưởng Đặc Biệt! Bây giờ mời ${teamName} chọn ${cur.specialAllowedLettersCount || 3} chữ cái trợ giúp trên bảng!`;
            }
            io.to(`room:${roomCode}`).emit("game:magic_wheel:update", cur);
            return;
          }
        }

        const eligibleTeams = room.teams.filter((t: any) => !(cur.disqualifiedTeamIdsInRound || []).includes(t.id));
        const isSoleSurvivor = eligibleTeams.length === 1 && room.teams.length > 1;

        if (sector.type === "LOSE_TURN") {
          cur.pendingSpecialAction = "NONE";
          if (cur.teamShields?.[tId]) {
            cur.teamShields[tId] = false;
            cur.phase = "SPIN_WAITING";
            cur.lastActionMessage = `Đội ${teamName} quay vào MẤT LƯỢT nhưng Khiên Bảo Hộ 🛡️ đã kích hoạt chặn phạt! Tiếp tục quay nón!`;
          } else if (isSoleSurvivor) {
            cur.phase = "SPIN_WAITING";
            cur.lastActionMessage = `Đội ${teamName} quay vào MẤT LƯỢT nhưng vì là đội duy nhất còn lại trong vòng nên được miễn phạt và tiếp tục quay!`;
          } else if ((cur.freeSpinCount[tId] || 0) > 0) {
            if (cur.edition === "ENGLISH") {
              cur.phase = "FREE_SPIN_CHOICE";
              cur.lastActionMessage = `Đội ${teamName} quay vào ô MẤT LƯỢT! Bạn đang có ${cur.freeSpinCount[tId]} Thẻ Free Spin. Bạn có muốn dùng 1 thẻ để quay tiếp không? (Bắt buộc phải quay nón ở lượt được thêm!)`;
            } else {
              cur.freeSpinCount[tId]--;
              cur.phase = "SPIN_WAITING";
              cur.mustSpinOnly = false;
              cur.lastActionMessage = `Đội ${teamName} quay vào MẤT LƯỢT nhưng đã dùng 1 Lượt Thêm để giữ quyền chơi! Bạn có thể tiếp tục Quay nón HOẶC Đoán ô chữ!`;
            }
          } else {
            advanceMagicWheelTurnHelper(cur, room.teams);
            cur.selectedSector = sector; // Giữ lại sector để hiển thị và phát âm thanh mất lượt
            if (cur.mainRoundNumber === 3) {
              if (!cur.round3FirstTurnAttempted) cur.round3FirstTurnAttempted = {};
              cur.round3FirstTurnAttempted[tId] = true;
            }
            cur.lastActionMessage = generateFlexibleMCCommentary("LOSE_TURN", { teamName });
          }
        } else if (sector.type === "BANKRUPT") {
          cur.pendingSpecialAction = "NONE";
          if (cur.mainRoundNumber === 3) {
            if (!cur.round3FirstTurnAttempted) cur.round3FirstTurnAttempted = {};
            cur.round3FirstTurnAttempted[tId] = true;
          }
          if (cur.wildCardsCount) cur.wildCardsCount[tId] = 0;
          if (cur.teamShields?.[tId]) {
            cur.teamShields[tId] = false;
            cur.phase = "SPIN_WAITING";
            cur.selectedSector = sector;
            cur.lastActionMessage = `Đội ${teamName} quay vào MẤT ĐIỂM nhưng Khiên Bảo Hộ 🛡️ đã kích hoạt chặn phạt! Điểm số an toàn và tiếp tục quay!`;
          } else {
            // V5 25k bonus clawback logic: mỗi lần quay trúng ô mất điểm sẽ bị trừ 1 lần 25.000đ đã nhận từ ô kẹp
            if (cur.held25kBonusTeams && (cur.held25kBonusTeams[tId] || 0) > 0) {
              cur.held25kBonusTeams[tId]--;
              const teamObj = room.teams.find((t) => t.id === tId);
              if (teamObj) {
                teamObj.score = Math.max(0, (teamObj.score || 0) - 25000);
              }
            }
            cur.roundScores[tId] = 0;
            if (isSoleSurvivor) {
              cur.phase = "SPIN_WAITING";
              cur.selectedSector = sector;
              cur.lastActionMessage = `Đội ${teamName} quay vào ô MẤT ĐIỂM (về 0đ)! Vì là đội duy nhất còn lại trong vòng nên vẫn được quay tiếp.`;
            } else if ((cur.freeSpinCount[tId] || 0) > 0) {
              if (cur.edition === "ENGLISH") {
                cur.phase = "FREE_SPIN_CHOICE";
                cur.selectedSector = sector;
                cur.lastActionMessage = `Đội ${teamName} quay vào ô BANKRUPT (Mất điểm)! Bạn đang có ${cur.freeSpinCount[tId]} Thẻ Free Spin. Bạn có muốn dùng 1 thẻ để quay tiếp không? (Bắt buộc phải quay nón ở lượt được thêm!)`;
              } else {
                cur.freeSpinCount[tId]--;
                cur.phase = "SPIN_WAITING";
                cur.mustSpinOnly = false;
                cur.selectedSector = sector;
                cur.lastActionMessage = `Đội ${teamName} quay vào ô MẤT ĐIỂM (về 0đ) nhưng đã dùng 1 Lượt Thêm để giữ quyền chơi! Bạn có thể tiếp tục Quay nón HOẶC Đoán ô chữ!`;
              }
            } else {
              advanceMagicWheelTurnHelper(cur, room.teams);
              cur.selectedSector = sector; // Giữ lại sector để hiển thị và phát âm thanh phá sản
              cur.lastActionMessage = generateFlexibleMCCommentary("BANKRUPT", { teamName });
            }
          }
        } else if (sector.type === "HALF") {
          cur.pendingSpecialAction = "HALF";
          cur.roundScores[tId] = Math.floor((cur.roundScores[tId] || 0) / 2);
          cur.phase = "ACTION_INPUT";
          cur.lastActionMessage = `Đội ${teamName} quay vào ô CHIA ĐÔI! Điểm vòng còn ${cur.roundScores[tId]}đ. Đoán đúng chữ cái để giữ lượt!`;
        } else if (sector.type === "DOUBLE") {
          cur.pendingSpecialAction = "DOUBLE";
          cur.phase = "ACTION_INPUT";
          const currentPts = cur.roundScores[tId] || 0;
          cur.lastActionMessage = currentPts > 0
            ? `Đội ${teamName} quay vào ô NHÂN ĐÔI! Đoán đúng chữ cái để x2 số điểm vòng (${currentPts}đ -> ${currentPts * 2}đ)!`
            : `Đội ${teamName} quay vào ô NHÂN ĐÔI! Mời chọn chữ cái!`;
        } else if (sector.type === "TRIPLE") {
          cur.pendingSpecialAction = "TRIPLE";
          cur.phase = "ACTION_INPUT";
          const currentPts = cur.roundScores[tId] || 0;
          cur.lastActionMessage = `🔥 Đội ${teamName} quay trúng Ô NHÂN BA (x3)! Đoán đúng chữ cái để nhân 3 điểm vòng (${currentPts}đ -> ${currentPts * 3}đ)!`;
        } else if (sector.type === "EXTRA_TURN") {
          cur.pendingSpecialAction = "EXTRA_TURN";
          cur.phase = "ACTION_INPUT";
          cur.lastActionMessage = `Đội ${teamName} quay vào ô THÊM LƯỢT 🎟️! Hãy đoán đúng 1 chữ cái để chính thức nhận thẻ!`;
        } else if (sector.type === "FREE_PLAY") {
          cur.pendingSpecialAction = "FREE_PLAY";
          cur.isFreePlayActive = true;
          cur.phase = "ACTION_INPUT";
          cur.lastActionMessage = `Đội ${teamName} quay vào ô FREE PLAY! Mời đoán bất kỳ chữ cái nào (kể cả nguyên âm) miễn phí 0đ, nếu đoán sai KHÔNG BỊ MẤT LƯỢT!`;
        } else if (sector.type === "WILD_CARD") {
          cur.pendingSpecialAction = "POINTS";
          cur.phase = "ACTION_INPUT";
          cur.lastActionMessage = `Đội ${teamName} quay vào ô WILD CARD! Mời đoán 1 phụ âm ($500/chữ). Nếu đoán đúng sẽ nhận thêm 1 Thẻ Wild Card quyền năng!`;
        } else if (sector.type === "LUCKY") {
          cur.pendingSpecialAction = "LUCKY";
          cur.phase = "LUCKY_PICK";
          cur.lastActionMessage = `Đội ${teamName} quay vào ô MAY MẮN 🍀! Mời chọn 1 ô chữ bất kỳ trên bảng để mở miễn phí!`;
        } else if (sector.type === "PRIZE") {
          cur.pendingSpecialAction = "POINTS";
          cur.phase = "REWARD_CHOICE";
          cur.lastActionMessage = `Đội ${teamName} quay vào ô PHẦN THƯỞNG 🎁! Mời rút 1 trong 20 lá thăm bí mật!`;
        } else if (sector.type === "MYSTERY") {
          cur.pendingSpecialAction = "MYSTERY";
          cur.phase = "MYSTERY_CHOICE";
          cur.lastActionMessage = `Đội ${teamName} quay vào ô BÍ MẬT 🔮! Quyết định lật mặt sau (3.000đ vĩnh viễn hoặc Mất điểm) hay nhận điểm an toàn?`;
        } else if (sector.type === "EXPRESS") {
          cur.pendingSpecialAction = "EXPRESS";
          cur.phase = "ACTION_INPUT";
          cur.lastActionMessage = `⚡ Đội ${teamName} quay trúng Ô TỐC ĐỘ (1.000đ/chữ)! Hãy đoán đúng 1 chữ cái đầu tiên để quyết định lên Tàu Tốc Độ!`;
        } else if (sector.type === "JACKPOT") {
          cur.pendingSpecialAction = "JACKPOT";
          cur.phase = "ACTION_INPUT";
          cur.lastActionMessage = `💎 Đội ${teamName} quay trúng HŨ KIM CƯƠNG (đang có ${(cur.jackpotPool || 1000).toLocaleString("vi-VN")}đ)! Đoán đúng chữ cái để ẵm trọn Hũ!`;
        } else if (sector.type === "STEAL_SWAP") {
          cur.pendingSpecialAction = "STEAL_SWAP";
          cur.phase = "ACTION_INPUT";
          cur.lastActionMessage = `⚔️ Đội ${teamName} quay trúng Ô ĐỐI ĐẦU / CHUYỂN NHƯỢNG! Đoán đúng chữ cái để kích hoạt quyền Cướp 50% hoặc Hoán Đổi Điểm!`;
        } else if (sector.type === "ONE_MILLION_SANDWICH") {
          cur.pendingSpecialAction = "ONE_MILLION_SANDWICH";
          cur.phase = "ACTION_INPUT";
          cur.lastActionMessage = `🌟 KỲ DIỆU! Đội ${teamName} quay trúng Ô 25.000 ĐIỂM kẹp giữa 2 ô Mất Điểm! Hãy đoán đúng ít nhất 1 chữ cái để rinh trọn 25.000đ thưởng nóng! (Nếu đoán sai sẽ không có điểm). Mời gọi chữ cái!`;
        } else {
          cur.pendingSpecialAction = "POINTS";
          cur.phase = "ACTION_INPUT";
          if (cur.mainRoundNumber === 4) {
            cur.jackpotPool = (cur.jackpotPool || 1000) + Math.round((sector.value || 200) * 0.5);
          }
          cur.lastActionMessage = generateFlexibleMCCommentary("SECTOR_POINTS", {
            teamName,
            points: sector.value || 300,
          });
        }

        io.to(`room:${roomCode}`).emit("game:magic_wheel:update", cur);
      }, spinDurationMs + 250);
    };

    socket.on("magic_wheel:spin", async (payload: { power: number; teamId?: string }) => {
      const power = payload?.power;
      const { roomId, roomCode, teamId: resolvedTeamId, isSandboxSocket, isAdmin } = await resolveMagicWheelSocketContext();
      if (!roomId || !roomCode) return;
      const wheelState = roomMagicWheels.get(roomId);
      if (!wheelState) return;
      if ((wheelState.roundEliminatedTeamIds || []).includes(wheelState.currentTurnTeamId)) return;
      const effectiveSpinTeamId = resolvedTeamId || payload?.teamId;
      if (!isAdmin && effectiveSpinTeamId && effectiveSpinTeamId !== wheelState.currentTurnTeamId) return;
      if (!isAdmin && !effectiveSpinTeamId && !isSandboxSocket) return;
      await executeMagicWheelSpin(roomId, roomCode, power);
    });

    socket.on("admin:magic_wheel:spin", async (payload) => {
      const room = await getAdminRoom(socket);
      if (!room || room.mode !== "MAGIC_WHEEL") return;
      await executeMagicWheelSpin(room.id, room.code, payload?.power);
    });

    const executeMagicWheelGuessLetter = async (roomId: string, roomCode: string, letter: string) => {
      const wheelState = roomMagicWheels.get(roomId);
      if (!wheelState || wheelState.phase !== "ACTION_INPUT") return;
      if (wheelState.mustSolveWithTones) return;

      const normLetter = normalizeVietnameseBaseLetter(letter);
      if (!normLetter || wheelState.guessedLetters.includes(normLetter)) return;

      const room = await prisma.room.findUnique({ where: { id: roomId }, include: { teams: { orderBy: { createdAt: "asc" } } } });
      if (!room) return;

      wheelState.guessedLetters.push(normLetter);
      const puzzle = wheelState.currentPuzzle;
      if (!puzzle) return;

      const check =
        puzzle.puzzleType === "CROSSWORD" && puzzle.crosswordWords && puzzle.crosswordWords.length > 0
          ? checkLetterInCrossword(puzzle.crosswordWords, normLetter, puzzle.revealedIndices)
          : checkLetterInSecretPhrase(puzzle.secretPhrase, normLetter, puzzle.revealedIndices);
      const tId = wheelState.currentTurnTeamId;
      const teamName = wheelState.currentTurnTeamName;

      if (check.found) {
        wheelState.consecutiveWrongGuesses[tId] = 0;
        wheelState.wrongGuessesCount[tId] = 0;
        puzzle.revealedIndices = check.newRevealedIndices;

        let earned = 0;
        const eligibleTeams = room.teams.filter(
          (t: any) =>
            !(wheelState.disqualifiedTeamIdsInRound || []).includes(t.id) &&
            !(wheelState.roundEliminatedTeamIds || []).includes(t.id)
        );
        const isSoleSurvivor = eligibleTeams.length === 1 && room.teams.length > 1;

        if (wheelState.speedUpBellActive) {
          earned = 1500 * check.count;
          wheelState.roundScores[tId] = (wheelState.roundScores[tId] || 0) + earned;
        } else if (wheelState.expressModeActive || wheelState.pendingSpecialAction === "EXPRESS") {
          earned = 1000 * check.count;
          wheelState.roundScores[tId] = (wheelState.roundScores[tId] || 0) + earned;
        } else if (wheelState.pendingSpecialAction === "JACKPOT") {
          const pool = wheelState.jackpotPool || 1000;
          earned = pool + 500 * check.count;
          wheelState.roundScores[tId] = (wheelState.roundScores[tId] || 0) + earned;
          wheelState.jackpotPool = 500;
        } else if (wheelState.pendingSpecialAction === "DOUBLE") {
          const prevScore = wheelState.roundScores[tId] || 0;
          // BUG-02 FIX: Khi prevScore = 0 (sau BANKRUPT), dùng sector value làm base thay vì trả về 0
          if (prevScore > 0) {
            wheelState.roundScores[tId] = prevScore * 2;
            earned = prevScore;
          } else {
            const sectorVal = wheelState.selectedSector?.value ?? 500;
            earned = sectorVal * check.count;
            wheelState.roundScores[tId] = earned;
          }
        } else if (wheelState.pendingSpecialAction === "TRIPLE") {
          const prevScore = wheelState.roundScores[tId] || 0;
          if (prevScore > 0) {
            wheelState.roundScores[tId] = prevScore * 3;
            earned = prevScore * 2;
          } else {
            // BUG-02 FIX: Dùng sector value thực tế thay vì hardcode 900
            const sectorVal = Math.max(wheelState.selectedSector?.value ?? 900, 900);
            earned = sectorVal * check.count;
            wheelState.roundScores[tId] = earned;
          }
        } else if (wheelState.pendingSpecialAction === "HALF") {
          earned = 0;
        } else if (wheelState.pendingSpecialAction === "EXTRA_TURN") {
          if (!isSoleSurvivor) {
            wheelState.freeSpinCount[tId] = (wheelState.freeSpinCount[tId] || 0) + 1;
          }
          earned = 0;
        } else if (wheelState.isFreePlayActive || wheelState.pendingSpecialAction === "FREE_PLAY") {
          earned = 0;
          wheelState.isFreePlayActive = false;
        } else if (wheelState.pendingSpecialAction === "ONE_MILLION_SANDWICH") {
          earned = 25000;
          wheelState.roundScores[tId] = (wheelState.roundScores[tId] || 0) + 25000;
          const teamObj = room.teams.find((t) => t.id === tId);
          if (teamObj) {
            teamObj.score = (teamObj.score || 0) + 25000;
          }
          if (!wheelState.held25kBonusTeams) wheelState.held25kBonusTeams = {};
          wheelState.held25kBonusTeams[tId] = (wheelState.held25kBonusTeams[tId] || 0) + 1;
        } else {
          const baseVal = wheelState.selectedSector?.value || 300;
          earned = baseVal * check.count;
          wheelState.roundScores[tId] = (wheelState.roundScores[tId] || 0) + earned;
          if (wheelState.selectedSector?.type === "WILD_CARD") {
            if (!wheelState.wildCardsCount) wheelState.wildCardsCount = {};
            wheelState.wildCardsCount[tId] = (wheelState.wildCardsCount[tId] || 0) + 1;
          }
          if (wheelState.selectedSector?.overlayType === "FREE_SPIN") {
            if (!wheelState.freeSpinCount) wheelState.freeSpinCount = {};
            wheelState.freeSpinCount[tId] = (wheelState.freeSpinCount[tId] || 0) + 1;
            wheelState.freeSpinTokenClaimed = true;
            wheelState.sectors = wheelState.sectors.map((s) => (s.id === 5 ? { ...s, overlayType: undefined } : s));
          }
        }

        // ── SAME LETTER SPECIAL RULE (+1000 điểm khi đoán ra chữ cái khởi đầu) ──
        let sameLetterBonus = 0;
        const isSameLetterCategory = /SAME[\s_-]*LETTER|CÙNG CHỮ CÁI ĐẦU/i.test(puzzle.category || "");
        if (isSameLetterCategory && !wheelState.sameLetterBonusAwarded) {
          const slCheck = validateSameLetterPhrase(puzzle.secretPhrase);
          if (slCheck.valid && slCheck.sameLetter && normLetter === slCheck.sameLetter) {
            sameLetterBonus = 1000;
            wheelState.sameLetterBonusAwarded = true;
            wheelState.sameLetterChar = slCheck.sameLetter;
            wheelState.sameLetterBonusEarnedTeamId = tId;
            earned += sameLetterBonus;
            wheelState.roundScores[tId] = (wheelState.roundScores[tId] || 0) + sameLetterBonus;
            if (wheelState.edition === "ENGLISH") {
              if (!wheelState.permanentScores) wheelState.permanentScores = {};
              wheelState.permanentScores[tId] = (wheelState.permanentScores[tId] || 0) + sameLetterBonus;
            }
          }
        }

        io.to(`room:${roomCode}`).emit("game:magic_wheel:letter_guessed", {
          letter: normLetter,
          found: true,
          count: check.count,
          teamId: tId,
          teamName,
          pointsAwarded: earned,
          isSameLetter: sameLetterBonus > 0,
          sameLetterBonus,
        } as any);

        // Check if Round 6+ Speed-Up Bell should activate (>= 50% letters revealed)
        if ((wheelState.mainRoundNumber || 0) >= 6 && !wheelState.speedUpBellActive) {
          let totalLetters = 0;
          for (let i = 0; i < puzzle.secretPhrase.length; i++) {
            if (/[A-ZÀ-Ỹa-zà-ỹ0-9]/.test(puzzle.secretPhrase[i])) totalLetters++;
          }
          if (totalLetters > 0 && puzzle.revealedIndices.length >= Math.ceil(totalLetters * 0.5)) {
            wheelState.speedUpBellActive = true;
          }
        }

        // IMPORTANT: In English edition, fully revealing the puzzle auto-wins the round! In Vietnamese edition, must solve with exact tone marks!
        if (isPuzzleFullyRevealed(puzzle.secretPhrase, puzzle.revealedIndices)) {
          if (wheelState.edition === "ENGLISH") {
            // BUG-14 FIX: Gọi completeMagicWheelRoundHelper để ghi DB thay vì chỉ update memory
            if (!wheelState.permanentScores) wheelState.permanentScores = {};
            wheelState.permanentScores[tId] = (wheelState.permanentScores[tId] || 0) + (wheelState.roundScores[tId] || 0);
            await completeMagicWheelRoundHelper(roomId, roomCode, tId);
            return;
          } else {
            wheelState.mustSolveWithTones = true;
            wheelState.phase = "ACTION_INPUT";
            wheelState.pendingSpecialAction = "NONE";
            wheelState.lastActionMessage = generateFlexibleMCCommentary("ALL_LETTERS_OPEN_NEED_TONES", {
              teamName,
            });
            io.to(`room:${roomCode}`).emit("game:magic_wheel:update", wheelState);
            return;
          }
        }

        // Special interactive choices after correct letter guess:
        if (wheelState.pendingSpecialAction === "EXPRESS" && !wheelState.expressModeActive) {
          wheelState.phase = "EXPRESS_CHOICE";
          wheelState.pendingSpecialAction = "NONE";
          wheelState.lastActionMessage = `⚡ Chính xác! Có ${check.count} chữ "${normLetter}" (+${earned}đ). Đội ${teamName} có muốn LÊN TÀU TỐC ĐỘ (gọi chữ liên hoàn 1.000đ/chữ không cần quay, nhưng sai 1 chữ là Mất Điểm) không?`;
          io.to(`room:${roomCode}`).emit("game:magic_wheel:update", wheelState);
          return;
        }

        if (wheelState.pendingSpecialAction === "STEAL_SWAP") {
          wheelState.phase = "STEAL_SWAP_CHOICE";
          wheelState.pendingSpecialAction = "NONE";
          wheelState.lastActionMessage = `⚔️ Chính xác! Có ${check.count} chữ "${normLetter}" (+${earned}đ). Đội ${teamName} hãy chọn: CƯỚP 50% điểm vòng của đối thủ hoặc HOÁN ĐỔI điểm vòng với đội dẫn đầu!`;
          io.to(`room:${roomCode}`).emit("game:magic_wheel:update", wheelState);
          return;
        }

        // VÒNG 3: Đổi hay Không Đổi
        if (wheelState.mainRoundNumber === 3) {
          if (!wheelState.round3FirstTurnAttempted) wheelState.round3FirstTurnAttempted = {};
          const isFirstValid = !wheelState.round3FirstTurnAttempted[tId];
          wheelState.round3FirstTurnAttempted[tId] = true;
          const hasTraded = (wheelState.round3TradedTeams || []).includes(tId);
          const hasForbidden = (wheelState.round3ForbiddenSolveTeams || []).includes(tId);
          if (isFirstValid && !hasTraded && !hasForbidden) {
            wheelState.phase = "TRADE_CHOICE";
            wheelState.lastActionMessage = `Đội ${teamName} đoán đúng chữ cái ở lượt đầu hợp lệ Vòng 3! Bạn có muốn ĐỔI HAY KHÔNG ĐỔI?`;
            io.to(`room:${roomCode}`).emit("game:magic_wheel:update", wheelState);
            return;
          }
        }

        if (wheelState.expressModeActive || wheelState.speedUpBellActive) {
          wheelState.phase = "ACTION_INPUT";
          wheelState.lastActionMessage = wheelState.expressModeActive
            ? `⚡ Tàu Tốc Độ: Có ${check.count} chữ "${normLetter}" (+${earned}đ)! Mời Đội ${teamName} gọi tiếp chữ cái (1.000đ/chữ) hoặc Giải Ô Chữ!`
            : `🔔 Chuông Tăng Tốc: Có ${check.count} chữ "${normLetter}" (+${earned}đ)! Mời Đội ${teamName} gọi tiếp hoặc Giải Ô Chữ ngay!`;
        } else {
          wheelState.phase = "SPIN_WAITING";
          if (sameLetterBonus > 0) {
            wheelState.lastActionMessage = wheelState.edition === "ENGLISH"
              ? `🎉 SAME LETTER BONUS! Team ${teamName} found the matching Same Letter "${normLetter}" (${check.count} letters, scored +$${earned.toLocaleString()} including +$1,000 bonus)! Spin again or solve!`
              : `🎉 THƯỞNG SAME LETTER! Đội ${teamName} đã đoán đúng chữ cái đầu đặc trưng "${normLetter}" (${check.count} chữ, nhận tổng +${earned.toLocaleString()}đ gồm THƯỞNG NÓNG +1.000đ)! Mời quay tiếp!`;
          } else if (wheelState.edition === "ENGLISH") {
            const noMore = checkNoMoreConsonants(puzzle.secretPhrase, puzzle.revealedIndices, "ENGLISH");
            wheelState.noMoreConsonants = noMore;
            if (noMore) {
              wheelState.lastActionMessage = `🔔 NO MORE CONSONANTS! (Không còn phụ âm nào trên bảng). Đội ${teamName} buộc phải chọn: Mua nguyên âm (250đ) hoặc Đoán ô chữ!`;
              io.to(`room:${roomCode}`).emit("game:magic_wheel:no_more_consonants", { teamId: tId, teamName });
            } else {
              wheelState.lastActionMessage = generateFlexibleMCCommentary("LETTER_HIT", {
                teamName,
                letter: normLetter,
                count: check.count,
                points: earned,
              });
            }
          } else {
            wheelState.lastActionMessage = generateFlexibleMCCommentary("LETTER_HIT", {
              teamName,
              letter: normLetter,
              count: check.count,
              points: earned,
            });
          }
        }
        wheelState.pendingSpecialAction = "NONE";
        io.to(`room:${roomCode}`).emit("game:magic_wheel:update", wheelState);
      } else {
        // Wrong letter guess
        if (wheelState.isFreePlayActive || wheelState.pendingSpecialAction === "FREE_PLAY") {
          wheelState.isFreePlayActive = false;
          wheelState.pendingSpecialAction = "NONE";
          wheelState.phase = "SPIN_WAITING";
          wheelState.lastActionMessage = `Không có chữ "${normLetter}"! Nhờ ô FREE PLAY, Đội ${teamName} KHÔNG BỊ MẤT LƯỢT và được quay nón tiếp!`;
          io.to(`room:${roomCode}`).emit("game:magic_wheel:letter_guessed", {
            letter: normLetter,
            found: false,
            count: 0,
            teamId: tId,
            teamName,
            pointsAwarded: 0,
          });
          io.to(`room:${roomCode}`).emit("game:magic_wheel:update", wheelState);
          return;
        }

        if (wheelState.mainRoundNumber === 3) {
          if (!wheelState.round3FirstTurnAttempted) wheelState.round3FirstTurnAttempted = {};
          wheelState.round3FirstTurnAttempted[tId] = true;
          if (!wheelState.round3ForbiddenSolveTeams) wheelState.round3ForbiddenSolveTeams = [];
          if (!wheelState.round3ForbiddenSolveTeams.includes(tId)) {
            wheelState.round3ForbiddenSolveTeams.push(tId);
          }
        }
        wheelState.consecutiveWrongGuesses[tId] = (wheelState.consecutiveWrongGuesses[tId] || 0) + 1;
        wheelState.wrongGuessesCount[tId] = wheelState.consecutiveWrongGuesses[tId];
        const strikeCount = wheelState.consecutiveWrongGuesses[tId];

        io.to(`room:${roomCode}`).emit("game:magic_wheel:letter_guessed", {
          letter: normLetter,
          found: false,
          count: 0,
          teamId: tId,
          teamName,
          pointsAwarded: 0,
        });

        if (wheelState.expressModeActive) {
          // Express derailment -> Bankrupt!
          wheelState.expressModeActive = false;
          wheelState.roundScores[tId] = 0;
          advanceMagicWheelTurnHelper(wheelState, room.teams);
          wheelState.lastActionMessage = `💥 TÀU TỐC ĐỘ TRẬT BÁNH! Không có chữ "${normLetter}" — Đội ${teamName} mất toàn bộ điểm vòng! Chuyển lượt sang ${wheelState.currentTurnTeamName}.`;
        } else if (wheelState.edition !== "ENGLISH" && strikeCount >= 3) {
          // Luật Việt: Đoán sai 3 lần liên tiếp bị loại khỏi vòng chơi
          if (!wheelState.disqualifiedTeamIdsInRound) wheelState.disqualifiedTeamIdsInRound = [];
          if (!wheelState.disqualifiedTeamIdsInRound.includes(tId)) {
            wheelState.disqualifiedTeamIdsInRound.push(tId);
          }
          wheelState.roundScores[tId] = 0;
          advanceMagicWheelTurnHelper(wheelState, room.teams);
          wheelState.lastActionMessage = `❌ Đội ${teamName} đã đoán sai 3 LẦN LIÊN TIẾP và bị loại khỏi vòng này! Chuyển lượt sang ${wheelState.currentTurnTeamName}.`;
        } else if ((wheelState.freeSpinCount[tId] || 0) > 0 && !wheelState.speedUpBellActive) {
          if (wheelState.edition === "ENGLISH") {
            // Bản Anh: Hệ thống hỏi người chơi có muốn dùng Thẻ Free Spin không
            wheelState.phase = "FREE_SPIN_CHOICE";
            wheelState.pendingSpecialAction = "NONE";
            wheelState.lastActionMessage = `❌ Không có chữ "${normLetter}"! Đội ${teamName} đang sở hữu ${wheelState.freeSpinCount[tId]} Thẻ Free Spin. Bạn có muốn dùng 1 thẻ để quay tiếp không? (Bắt buộc phải quay nón ở lượt được thêm!)`;
            io.to(`room:${roomCode}`).emit("game:magic_wheel:update", wheelState);
            return;
          } else {
            // Bản Việt: Ô Thêm Lượt, dùng 1 lượt thêm, vẫn được đoán ô chữ hoặc quay tiếp ở lượt thêm
            wheelState.freeSpinCount[tId]--;
            wheelState.phase = "SPIN_WAITING";
            wheelState.mustSpinOnly = false;
            wheelState.pendingSpecialAction = "NONE";
            wheelState.lastActionMessage = `Không có chữ "${normLetter}"! Đội ${teamName} đã dùng 1 Lượt Thêm để giữ quyền chơi (Lỗi liên tiếp: ${strikeCount}/3). Bạn có thể tiếp tục QUAY TIẾP hoặc ĐOÁN Ô CHỮ ngay!`;
          }
        } else {
          advanceMagicWheelTurnHelper(wheelState, room.teams);
          wheelState.lastActionMessage =
            wheelState.edition === "ENGLISH"
              ? `Không có chữ "${normLetter}"! Đội ${teamName} bị mất lượt. Chuyển lượt sang Đội ${wheelState.currentTurnTeamName}.`
              : generateFlexibleMCCommentary("LETTER_MISS", { teamName, letter: normLetter }) +
                ` Chuyển lượt sang Đội ${wheelState.currentTurnTeamName}.`;
        }
        io.to(`room:${roomCode}`).emit("game:magic_wheel:update", wheelState);
      }
    };

    socket.on("magic_wheel:guess_letter", async ({ letter }) => {
      const { roomId, roomCode, teamId, isSandboxSocket, isAdmin } = await resolveMagicWheelSocketContext();
      if (!roomId || !roomCode) return;
      const wheelState = roomMagicWheels.get(roomId);
      if (!wheelState) return;
      if ((wheelState.roundEliminatedTeamIds || []).includes(wheelState.currentTurnTeamId)) return;
      if (teamId && !isSandboxSocket && !isAdmin && teamId !== wheelState.currentTurnTeamId) return;
      if (!teamId && !isSandboxSocket && !isAdmin) return;
      await executeMagicWheelGuessLetter(roomId, roomCode, letter);
    });

    socket.on("admin:magic_wheel:guess_letter", async ({ letter }) => {
      const room = await getAdminRoom(socket);
      if (!room || room.mode !== "MAGIC_WHEEL") return;
      await executeMagicWheelGuessLetter(room.id, room.code, letter);
    });

    const executeMagicWheelBuyVowel = async (roomId: string, roomCode: string, vowel: string) => {
      const wheelState = roomMagicWheels.get(roomId);
      if (!wheelState) return;
      if (wheelState.phase !== "SPIN_WAITING" && wheelState.phase !== "VOWEL_BUY") return;
      if (wheelState.isSpinning) return;
      if (wheelState.edition === "ENGLISH" && wheelState.mustSpinOnly) {
        socket.emit("error", "Bắt buộc phải quay nón trước!");
        return;
      }
      const tId = wheelState.currentTurnTeamId;
      const teamName = wheelState.currentTurnTeamName;
      const currentScore = wheelState.roundScores[tId] || 0;
      if (currentScore < 250) return;

      const normVowel = vowel.trim().toUpperCase();
      if (!["A", "E", "I", "O", "U"].includes(normVowel) || wheelState.guessedLetters.includes(normVowel)) return;

      const room = await prisma.room.findUnique({ where: { id: roomId }, include: { teams: { orderBy: { createdAt: "asc" } } } });
      if (!room) return;

      // Deduct flat 250 points
      wheelState.roundScores[tId] = currentScore - 250;
      wheelState.guessedLetters.push(normVowel);

      const puzzle = wheelState.currentPuzzle;
      if (!puzzle) return;

      const check =
        puzzle.puzzleType === "CROSSWORD" && puzzle.crosswordWords && puzzle.crosswordWords.length > 0
          ? checkLetterInCrossword(puzzle.crosswordWords, normVowel, puzzle.revealedIndices)
          : checkLetterInSecretPhrase(puzzle.secretPhrase, normVowel, puzzle.revealedIndices);
      if (check.count > 0) {
        puzzle.revealedIndices = check.newRevealedIndices;
        io.to(`room:${roomCode}`).emit("game:magic_wheel:letter_guessed", {
          letter: normVowel,
          found: true,
          count: check.count,
          teamId: tId,
          teamName,
          pointsAwarded: -250,
        });

        // If English Edition and puzzle fully revealed -> Team auto-wins!
        if (isPuzzleFullyRevealed(puzzle.secretPhrase, puzzle.revealedIndices)) {
          // BUG-14 FIX: Gọi completeMagicWheelRoundHelper để ghi DB (vowel purchase case)
          if (!wheelState.permanentScores) wheelState.permanentScores = {};
          wheelState.permanentScores[tId] = (wheelState.permanentScores[tId] || 0) + (wheelState.roundScores[tId] || 0);
          await completeMagicWheelRoundHelper(roomId, roomCode, tId);
          return;
        }

        wheelState.phase = "SPIN_WAITING";
        const noMore = checkNoMoreConsonants(puzzle.secretPhrase, puzzle.revealedIndices, "ENGLISH");
        wheelState.noMoreConsonants = noMore;
        if (noMore) {
          wheelState.lastActionMessage = `🛒 Mua nguyên âm thành công! Có ${check.count} chữ "${normVowel}" (-250đ). (🔔 NO MORE CONSONANTS: Bạn chỉ có thể Mua tiếp nguyên âm hoặc Đoán ô chữ!)`;
        } else {
          wheelState.lastActionMessage = `🛒 Mua nguyên âm thành công! Có ${check.count} chữ "${normVowel}" (-250đ). Mời Đội ${teamName} tiếp tục quay nón, mua tiếp nguyên âm hoặc Giải ô chữ!`;
        }
        io.to(`room:${roomCode}`).emit("game:magic_wheel:update", wheelState);
      } else {
        // Miss vowel -> Turn passes!
        io.to(`room:${roomCode}`).emit("game:magic_wheel:letter_guessed", {
          letter: normVowel,
          found: false,
          count: 0,
          teamId: tId,
          teamName,
          pointsAwarded: -250,
        });
        advanceMagicWheelTurnHelper(wheelState, room.teams);
        wheelState.phase = "SPIN_WAITING";
        if (wheelState.edition === "ENGLISH" && wheelState.noMoreConsonants) {
          wheelState.lastActionMessage = `🛒 Không có nguyên âm "${normVowel}" (-250đ)! Quyền chơi chuyển sang ${wheelState.currentTurnTeamName}. (🔔 NO MORE CONSONANTS: Bạn chỉ có thể Mua nguyên âm hoặc Đoán ô chữ!)`;
        } else {
          wheelState.lastActionMessage = `🛒 Không có nguyên âm "${normVowel}" (-250đ)! Quyền chơi chuyển sang ${wheelState.currentTurnTeamName}.`;
        }
        io.to(`room:${roomCode}`).emit("game:magic_wheel:update", wheelState);
      }
    };

    socket.on("magic_wheel:buy_vowel", async (payload: { vowel: string; teamId?: string }) => {
      const { roomId, roomCode, teamId, isSandboxSocket, isAdmin } = await resolveMagicWheelSocketContext();
      if (!roomId || !roomCode) return;
      const wheelState = roomMagicWheels.get(roomId);
      if (!wheelState) return;
      const effectiveTeamId = isSandboxSocket
        ? (payload?.teamId || teamId)
        : (isAdmin ? (payload?.teamId || teamId) : teamId);
      if (effectiveTeamId && !isSandboxSocket && !isAdmin && effectiveTeamId !== wheelState.currentTurnTeamId) return;
      if (!effectiveTeamId && !isSandboxSocket && !isAdmin) return;
      await executeMagicWheelBuyVowel(roomId, roomCode, payload.vowel);
    });

    socket.on("admin:magic_wheel:buy_vowel", async (payload: { vowel: string }) => {
      const room = await getAdminRoom(socket);
      if (!room || room.mode !== "MAGIC_WHEEL") return;
      await executeMagicWheelBuyVowel(room.id, room.code, payload.vowel);
    });

    socket.on("magic_wheel:set_edition", async (payload: { edition: "VIETNAMESE" | "ENGLISH"; force?: boolean }) => {
      const { roomId, roomCode } = await resolveMagicWheelSocketContext();
      if (!roomId || !roomCode) return;
      const room = await prisma.room.findUnique({
        where: { id: roomId },
        include: { teams: { orderBy: { createdAt: "asc" } } },
      });
      if (!room) return;
      const isSandbox = room.code.startsWith("SANDBOX") || (room.config as any)?.isSandbox;
      if (room.status !== "LOBBY" && !isSandbox && !payload.force) {
        socket.emit("error", "Trận đấu đã bắt đầu, chỉ được đổi thể lệ/ngôn ngữ ở sảnh chờ trước khi bấm bắt đầu trận!");
        return;
      }
      const currentConfig = (typeof room.config === "object" && room.config !== null) ? (room.config as any) : {};
      const newConfig = { ...currentConfig, magicWheelEdition: payload.edition };
      await prisma.room.update({
        where: { id: roomId },
        data: { config: newConfig },
      });
      const cached = roomCache.get(roomId);
      if (cached) cached.config = newConfig;

      let wheelState = roomMagicWheels.get(roomId);
      const teamsCount = Math.max(3, room.teams?.length || 3);
      if (!wheelState) {
        const subMode = currentConfig?.magicWheelSubMode || "WORD_PUZZLE";
        const englishPreset = currentConfig?.magicWheelEnglishPreset || "RANDOM_MIX";
        const puzzles = buildMagicWheelMatchPuzzles(
          teamsCount,
          currentConfig?.magicWheelPuzzles,
          payload.edition,
          englishPreset
        );
        wheelState = {
          subMode,
          edition: payload.edition,
          englishPreset,
          blackoutGuessedLetters: currentConfig?.magicWheelBlackoutGuessedLetters !== false,
          operationMode: currentConfig?.magicWheelOperationMode === "HOST_ASSISTED" ? "HOST_ASSISTED" : "SELF_SERVICE",
          boardStage: "EMPTY_56",
          sectors: generateMagicWheelSectors(1, "TOSS_UP_1", payload.edition),
          currentTurnTeamId: room.teams[0]?.id || "",
          currentTurnTeamName: room.teams[0]?.name || "",
          currentRound: 1,
          maxRounds: puzzles.length,
          roundStage: "TOSS_UP_1",
          mainRoundNumber: 0,
          totalMainRounds: teamsCount,
          round1StarterTeamId: room.teams[0]?.id || "",
          puzzles,
          currentPuzzle: puzzles[0],
          isSpinning: false,
          spinPower: 50,
          targetRotationDegrees: 352.5,
          guessedLetters: [],
          wrongGuessesCount: {},
          freeSpinCount: {},
          roundScores: {},
          disqualifiedTeamIdsInRound: [],
          consecutiveWrongGuesses: {},
          pendingSpecialAction: "NONE",
          phase: "TOSS_UP_READY",
          lastActionMessage: payload.edition === "ENGLISH"
            ? "Welcome to Wheel of Fortune! Ready for Toss-Up 1."
            : "Chào mừng đến với Chiếc Nón Kỳ Diệu! Sẵn sàng cho Vòng Đoán Nhanh 1.",
        };
        roomMagicWheels.set(roomId, wheelState);
      } else {
        wheelState.edition = payload.edition;
        wheelState.sectors = generateMagicWheelSectors(wheelState.currentRound || 1, wheelState.roundStage, payload.edition);
        // Preserve active team if still valid, or fallback to first team in ascending order
        if (!wheelState.currentTurnTeamId || !room.teams.some((t) => t.id === wheelState!.currentTurnTeamId)) {
          wheelState.currentTurnTeamId = room.teams[0]?.id || "";
          wheelState.currentTurnTeamName = room.teams[0]?.name || "";
        }
        if (!wheelState.round1StarterTeamId || !room.teams.some((t) => t.id === wheelState!.round1StarterTeamId)) {
          wheelState.round1StarterTeamId = room.teams[0]?.id || "";
        }
        if (!currentConfig?.magicWheelPuzzles || currentConfig.magicWheelPuzzles.length === 0) {
          const newPuzzles = buildMagicWheelMatchPuzzles(
            teamsCount,
            undefined,
            payload.edition,
            wheelState.englishPreset || "RANDOM_MIX"
          );
          wheelState.puzzles = newPuzzles;
          wheelState.currentPuzzle = newPuzzles[0] || wheelState.currentPuzzle;
          wheelState.maxRounds = newPuzzles.length;
        }
      }
      io.to(`room:${roomCode}`).emit("game:magic_wheel:update", wheelState);
      const fullRoomState = await buildRoomState(roomId);
      if (fullRoomState) {
        io.to(`room:${roomCode}`).emit("room:state", fullRoomState);
      }
    });

    socket.on("admin:magic_wheel:set_edition", async (payload: { edition: "VIETNAMESE" | "ENGLISH"; force?: boolean }) => {
      const room = await getAdminRoom(socket);
      if (!room || room.mode !== "MAGIC_WHEEL") return;
      const isSandbox = room.code.startsWith("SANDBOX") || (room.config as any)?.isSandbox;
      if (room.status !== "LOBBY" && !isSandbox && !payload.force) {
        socket.emit("error", "Trận đấu đã bắt đầu, chỉ được đổi thể lệ/ngôn ngữ ở sảnh chờ trước khi bấm bắt đầu trận!");
        return;
      }
      const fullRoom = await prisma.room.findUnique({
        where: { id: room.id },
        include: { teams: { orderBy: { createdAt: "asc" } } },
      });
      if (!fullRoom) return;

      const currentConfig = (typeof fullRoom.config === "object" && fullRoom.config !== null) ? (fullRoom.config as any) : {};
      const newConfig = { ...currentConfig, magicWheelEdition: payload.edition };
      await prisma.room.update({
        where: { id: fullRoom.id },
        data: { config: newConfig },
      });
      const cached = roomCache.get(fullRoom.id);
      if (cached) cached.config = newConfig;

      let wheelState = roomMagicWheels.get(fullRoom.id);
      const teamsCount = Math.max(3, fullRoom.teams?.length || 3);
      if (!wheelState) {
        const subMode = currentConfig?.magicWheelSubMode || "WORD_PUZZLE";
        const englishPreset = currentConfig?.magicWheelEnglishPreset || "RANDOM_MIX";
        const puzzles = buildMagicWheelMatchPuzzles(
          teamsCount,
          currentConfig?.magicWheelPuzzles,
          payload.edition,
          englishPreset
        );
        wheelState = {
          subMode,
          edition: payload.edition,
          englishPreset,
          blackoutGuessedLetters: currentConfig?.magicWheelBlackoutGuessedLetters !== false,
          operationMode: currentConfig?.magicWheelOperationMode === "HOST_ASSISTED" ? "HOST_ASSISTED" : "SELF_SERVICE",
          boardStage: "EMPTY_56",
          sectors: generateMagicWheelSectors(1, "TOSS_UP_1", payload.edition),
          currentTurnTeamId: fullRoom.teams[0]?.id || "",
          currentTurnTeamName: fullRoom.teams[0]?.name || "",
          currentRound: 1,
          maxRounds: puzzles.length,
          roundStage: "TOSS_UP_1",
          mainRoundNumber: 0,
          totalMainRounds: teamsCount,
          round1StarterTeamId: fullRoom.teams[0]?.id || "",
          puzzles,
          currentPuzzle: puzzles[0],
          isSpinning: false,
          spinPower: 50,
          targetRotationDegrees: 352.5,
          guessedLetters: [],
          wrongGuessesCount: {},
          freeSpinCount: {},
          roundScores: {},
          disqualifiedTeamIdsInRound: [],
          consecutiveWrongGuesses: {},
          pendingSpecialAction: "NONE",
          phase: "TOSS_UP_READY",
          lastActionMessage: payload.edition === "ENGLISH"
            ? "Welcome to Wheel of Fortune! Ready for Toss-Up 1."
            : "Chào mừng đến với Chiếc Nón Kỳ Diệu! Sẵn sàng cho Vòng Đoán Nhanh 1.",
        };
        roomMagicWheels.set(fullRoom.id, wheelState);
      } else {
        wheelState.edition = payload.edition;
        wheelState.sectors = generateMagicWheelSectors(wheelState.currentRound || 1, wheelState.roundStage, payload.edition);
        // Preserve active team if still valid, or fallback to first team in ascending order
        if (!wheelState.currentTurnTeamId || !fullRoom.teams.some((t) => t.id === wheelState!.currentTurnTeamId)) {
          wheelState.currentTurnTeamId = fullRoom.teams[0]?.id || "";
          wheelState.currentTurnTeamName = fullRoom.teams[0]?.name || "";
        }
        if (!wheelState.round1StarterTeamId || !fullRoom.teams.some((t) => t.id === wheelState!.round1StarterTeamId)) {
          wheelState.round1StarterTeamId = fullRoom.teams[0]?.id || "";
        }
        if (!currentConfig?.magicWheelPuzzles || currentConfig.magicWheelPuzzles.length === 0) {
          const newPuzzles = buildMagicWheelMatchPuzzles(
            teamsCount,
            undefined,
            payload.edition,
            wheelState.englishPreset || "RANDOM_MIX"
          );
          wheelState.puzzles = newPuzzles;
          wheelState.currentPuzzle = newPuzzles[0] || wheelState.currentPuzzle;
          wheelState.maxRounds = newPuzzles.length;
        }
      }
      io.to(`room:${fullRoom.code}`).emit("game:magic_wheel:update", wheelState);
      const fullRoomState = await buildRoomState(fullRoom.id);
      if (fullRoomState) {
        io.to(`room:${fullRoom.code}`).emit("room:state", fullRoomState);
      }
    });

    socket.on("magic_wheel:set_english_preset", async (payload: { preset: "RANDOM_MIX" | "SET_1" | "SET_2" | "SET_3" }) => {
      const { roomId, roomCode } = await resolveMagicWheelSocketContext();
      if (!roomId || !roomCode) return;
      const room = await prisma.room.findUnique({
        where: { id: roomId },
        include: { teams: { orderBy: { createdAt: "asc" } } },
      });
      if (!room) return;
      if (room.status !== "LOBBY") {
        socket.emit("error", "Trận đấu đã bắt đầu, chỉ được đổi gói đề ở sảnh chờ trước khi bấm bắt đầu trận!");
        return;
      }
      const currentConfig = (typeof room.config === "object" && room.config !== null) ? (room.config as any) : {};
      const newConfig = { ...currentConfig, magicWheelEnglishPreset: payload.preset };
      await prisma.room.update({
        where: { id: roomId },
        data: { config: newConfig },
      });
      const cached = roomCache.get(roomId);
      if (cached) cached.config = newConfig;

      const wheelState = roomMagicWheels.get(roomId);
      const teamsCount = Math.max(3, room.teams?.length || 3);
      if (wheelState) {
        wheelState.englishPreset = payload.preset;
        if (!currentConfig?.magicWheelPuzzles || currentConfig.magicWheelPuzzles.length === 0) {
          const newPuzzles = buildMagicWheelMatchPuzzles(teamsCount, undefined, wheelState.edition || "ENGLISH", payload.preset);
          wheelState.puzzles = newPuzzles;
          wheelState.currentPuzzle = newPuzzles[0] || wheelState.currentPuzzle;
          wheelState.maxRounds = newPuzzles.length;
        }
        io.to(`room:${roomCode}`).emit("game:magic_wheel:update", wheelState);
      }
      const fullRoomState = await buildRoomState(roomId);
      if (fullRoomState) {
        io.to(`room:${roomCode}`).emit("room:state", fullRoomState);
      }
    });

    socket.on("admin:magic_wheel:set_english_preset", async (payload: { preset: "RANDOM_MIX" | "SET_1" | "SET_2" | "SET_3" }) => {
      const room = await getAdminRoom(socket);
      if (!room || room.mode !== "MAGIC_WHEEL") return;
      if (room.status !== "LOBBY") {
        socket.emit("error", "Trận đấu đã bắt đầu, chỉ được đổi gói đề ở sảnh chờ trước khi bấm bắt đầu trận!");
        return;
      }
      const fullRoom = await prisma.room.findUnique({
        where: { id: room.id },
        include: { teams: { orderBy: { createdAt: "asc" } } },
      });
      if (!fullRoom) return;

      const currentConfig = (typeof fullRoom.config === "object" && fullRoom.config !== null) ? (fullRoom.config as any) : {};
      const newConfig = { ...currentConfig, magicWheelEnglishPreset: payload.preset };
      await prisma.room.update({
        where: { id: fullRoom.id },
        data: { config: newConfig },
      });
      const cached = roomCache.get(fullRoom.id);
      if (cached) cached.config = newConfig;

      const wheelState = roomMagicWheels.get(fullRoom.id);
      const teamsCount = Math.max(3, fullRoom.teams?.length || 3);
      if (wheelState) {
        wheelState.englishPreset = payload.preset;
        if (!currentConfig?.magicWheelPuzzles || currentConfig.magicWheelPuzzles.length === 0) {
          const newPuzzles = buildMagicWheelMatchPuzzles(teamsCount, undefined, wheelState.edition || "ENGLISH", payload.preset);
          wheelState.puzzles = newPuzzles;
          wheelState.currentPuzzle = newPuzzles[0] || wheelState.currentPuzzle;
          wheelState.maxRounds = newPuzzles.length;
        }
        io.to(`room:${fullRoom.code}`).emit("game:magic_wheel:update", wheelState);
      }
      const fullRoomState = await buildRoomState(fullRoom.id);
      if (fullRoomState) {
        io.to(`room:${fullRoom.code}`).emit("room:state", fullRoomState);
      }
    });

    socket.on("admin:magic_wheel:emergency_change_bank", async (payload: { quizBankId: string; localBank?: any }) => {
      const room = await getAdminRoom(socket);
      if (!room || room.mode !== "MAGIC_WHEEL") return;
      if (!payload.quizBankId) return;

      // Seed preset vào DB nếu là preset mẫu
      await ensureQuizBankExists(payload.quizBankId);

      let bankTitle = payload.quizBankId;
      let candidateQuestions: any[] = [];
      let bankRecord: any = null;

      const bank = await prisma.quizBank.findUnique({
        where: { id: payload.quizBankId },
        include: { questions: { orderBy: { order: "asc" } } },
      });
      if (bank) {
        bankRecord = bank;
        bankTitle = bank.title;
        if (bank.questions && bank.questions.length > 0) {
          candidateQuestions = bank.questions;
        }
      }

      // Fallback 1: Preset banks (e.g. MAGIC_WHEEL_PRESET_BANKS)
      if (candidateQuestions.length === 0) {
        const allPresets = [DEFAULT_OFFLINE_BANK, ...MAGIC_WHEEL_PRESET_BANKS];
        const preset = allPresets.find((p) => p.id === payload.quizBankId);
        if (preset) {
          bankTitle = preset.title || bankTitle;
          if (preset.questions && preset.questions.length > 0) {
            candidateQuestions = preset.questions;
          }
        }
      }

      // Fallback 2: payload.localBank
      if (candidateQuestions.length === 0 && payload.localBank?.questions?.length) {
        bankTitle = payload.localBank.title || bankTitle;
        candidateQuestions = payload.localBank.questions;
      }

      // Fallback 3: room.config.customQuestions
      if (candidateQuestions.length === 0) {
        const cfg = (typeof room.config === "object" && room.config !== null) ? (room.config as any) : {};
        if (cfg.customQuestions && cfg.customQuestions.length > 0) {
          candidateQuestions = cfg.customQuestions;
          bankTitle = cfg.customBankTitle || bankTitle;
        }
      }

      const wordQuestions = candidateQuestions.filter((q) => q.type === "WORD_PUZZLE");
      const finalQuestions = wordQuestions.length > 0 ? wordQuestions : candidateQuestions;
      if (finalQuestions.length === 0) {
        socket.emit("error", "Bộ đề này không có câu hỏi Ô Chữ (WORD_PUZZLE)!");
        return;
      }

      const customPuzzles: MagicWheelPuzzle[] = finalQuestions.map((q, idx) => {
        const roundOpt = Array.isArray(q.options)
          ? (q.options as any[]).find((o) => o?.id === "round" || o?.id === "puzzleRound")
          : undefined;
        const clueModeOpt = Array.isArray(q.options)
          ? (q.options as any[]).find((o) => o?.id === "clueDisplayMode")
          : undefined;
        const puzzleTypeOpt = Array.isArray(q.options)
          ? (q.options as any[]).find((o) => o?.id === "puzzleType")
          : undefined;
        const crosswordWordsOpt = Array.isArray(q.options)
          ? (q.options as any[]).find((o) => o?.id === "crosswordWords")
          : undefined;

        const puzzleType = (q.puzzleType || puzzleTypeOpt?.text || "STANDARD") as MagicWheelPuzzleType;
        let crosswordWords: CrosswordWordItem[] | undefined = q.crosswordWords;
        if (!crosswordWords && crosswordWordsOpt?.text) {
          try {
            crosswordWords = JSON.parse(crosswordWordsOpt.text);
          } catch {}
        }

        const rawAns = q.answer || (Array.isArray(q.options) ? (q.options as any[]).find((o) => o?.isCorrect)?.text : "") || "";
        return {
          id: `puzzle-emergency-${idx + 1}`,
          roundNumber: roundOpt ? Number(roundOpt.text) || idx + 1 : idx + 1,
          category: q.hint || "TỔNG HỢP",
          secretPhrase: (rawAns || "").toUpperCase().trim(),
          clue: q.content || "",
          clueDisplayMode: (clueModeOpt?.text as any) || (puzzleType === "CROSSWORD" ? "CATEGORY" : "CLUE"),
          revealedIndices: [],
          puzzleType,
          crosswordWords,
        };
      }).filter((p) => p.secretPhrase.length > 0 || (p.crosswordWords && p.crosswordWords.length > 0));

      const currentConfig = (typeof room.config === "object" && room.config !== null) ? (room.config as any) : {};
      const detectedEd = detectQuizBankLanguage({ id: payload.quizBankId, title: bankTitle, questions: candidateQuestions });
      const newConfig = {
        ...currentConfig,
        magicWheelPuzzles: customPuzzles,
        magicWheelEdition: detectedEd,
        customQuestions: candidateQuestions,
        customBankTitle: bankTitle,
      };

      try {
        await prisma.room.update({
          where: { id: room.id },
          data: {
            quizBankId: bankRecord ? bankRecord.id : null,
            config: newConfig,
          },
        });
      } catch {
        await prisma.room.update({
          where: { id: room.id },
          data: { quizBankId: null, config: newConfig },
        }).catch(() => null);
      }

      const cached = roomCache.get(room.id);
      if (cached) {
        cached.config = newConfig;
        if (bankRecord) cached.quizBankId = bankRecord.id;
      }

      const wheelState = roomMagicWheels.get(room.id);
      if (wheelState) {
        const newMatchPuzzles = buildMagicWheelMatchPuzzles(
          room.teams.length,
          customPuzzles,
          detectedEd || wheelState.edition || "VIETNAMESE",
          wheelState.englishPreset || "RANDOM_MIX"
        );
        wheelState.puzzles = newMatchPuzzles;
        const curIdx = Math.max(0, wheelState.currentRound - 1);
        if (newMatchPuzzles[curIdx]) {
          wheelState.currentPuzzle = {
            ...newMatchPuzzles[curIdx],
            revealedIndices: wheelState.currentPuzzle?.revealedIndices || [],
          };
        }
        wheelState.edition = detectedEd || wheelState.edition;
        wheelState.sectors = generateMagicWheelSectors(wheelState.currentRound || 1, wheelState.roundStage || "MAIN", wheelState.edition);
        wheelState.lastActionMessage = `🚨 MC đã đổi khẩn cấp sang bộ đề [${bankTitle}] (${wheelState.edition === "ENGLISH" ? "Bản Tiếng Anh" : "Bản Tiếng Việt"})!`;
        io.to(`room:${room.code}`).emit("game:magic_wheel:update", wheelState);
      }

      const fullRoomState = await buildRoomState(room.id);
      if (fullRoomState) {
        io.to(`room:${room.code}`).emit("room:state", fullRoomState);
      }
    });

    socket.on("admin:room:change_quiz_bank", async (payload: { quizBankId: string | null; localBank?: any }) => {
      const room = await getAdminRoom(socket);
      if (!room) return;

      if (!payload.quizBankId) {
        await prisma.room.update({
          where: { id: room.id },
          data: { quizBankId: null },
        });
        roomQuestionsCache.delete(room.id);
        const cached = roomCache.get(room.id);
        if (cached) cached.quizBankId = null;
        const fullRoomState = await buildRoomState(room.id);
        if (fullRoomState) io.to(`room:${room.code}`).emit("room:state", fullRoomState);
        return;
      }

      const validBankId = await ensureQuizBankExists(payload.quizBankId);
      if (!validBankId) {
        // Nếu là bộ đề Local tự tạo trên trình duyệt (Zero-bloat):
        // Nhúng trực tiếp câu hỏi vào room.config và để quizBankId = null
        if (payload.localBank?.questions?.length) {
          const currentConfig = (typeof room.config === "object" && room.config !== null) ? (room.config as any) : {};
          const newConfig = {
            ...currentConfig,
            customQuestions: payload.localBank.questions,
            customBankTitle: payload.localBank.title,
          };
          await prisma.room.update({
            where: { id: room.id },
            data: { quizBankId: null, config: newConfig },
          });
          roomQuestionsCache.set(room.id, payload.localBank.questions);
          const cached = roomCache.get(room.id);
          if (cached) {
            cached.quizBankId = null;
            cached.config = newConfig;
          }
          const fullRoomState = await buildRoomState(room.id);
          if (fullRoomState) io.to(`room:${room.code}`).emit("room:state", fullRoomState);
          return;
        }

        socket.emit("error", "Không tìm thấy bộ đề yêu cầu!");
        return;
      }

      const bank = await prisma.quizBank.findUnique({
        where: { id: validBankId },
        include: { questions: { orderBy: { order: "asc" } } },
      });
      if (!bank) {
        socket.emit("error", "Không tìm thấy bộ đề trong cơ sở dữ liệu!");
        return;
      }

      // Validate bank compatibility BEFORE updating room in database
      let availableQuestions: any[] = bank.questions || [];
      if (availableQuestions.length === 0 && payload.localBank?.questions?.length) {
        availableQuestions = payload.localBank.questions;
      }
      if (availableQuestions.length === 0) {
        const allPresets = [DEFAULT_OFFLINE_BANK, ...MAGIC_WHEEL_PRESET_BANKS];
        const preset = allPresets.find((p) => p.id === validBankId);
        if (preset?.questions?.length) {
          availableQuestions = preset.questions;
        }
      }

      if (room.mode === "MAGIC_WHEEL") {
        const hasWp = availableQuestions.some((q: any) => q.type === "WORD_PUZZLE");
        if (!hasWp) {
          socket.emit("error", "Chế độ Chiếc Nón Kỳ Diệu chỉ chấp nhận bộ đề có câu hỏi Ô Chữ (WORD_PUZZLE)!");
          return;
        }
      } else {
        const isAllWp = availableQuestions.length > 0 && availableQuestions.every((q: any) => q.type === "WORD_PUZZLE");
        if (isAllWp) {
          socket.emit("error", "Bộ đề Ô Chữ chỉ dành riêng cho chế độ Chiếc Nón Kỳ Diệu!");
          return;
        }
      }

      await prisma.room.update({
        where: { id: room.id },
        data: { quizBankId: bank.id },
      });

      roomQuestionsCache.delete(room.id);

      if (availableQuestions.length > 0) {
        roomQuestionsCache.set(room.id, availableQuestions);
      }

      const cached = roomCache.get(room.id);
      if (cached) {
        cached.quizBankId = bank.id;
      }

      if (room.mode === "MAGIC_WHEEL") {
        const wordQuestions = availableQuestions.filter((q: any) => q.type === "WORD_PUZZLE");
        const candidateQuestions = wordQuestions.length > 0 ? wordQuestions : availableQuestions;
        const customPuzzles: MagicWheelPuzzle[] = candidateQuestions.map((q, idx) => {
          const roundOpt = Array.isArray(q.options)
            ? (q.options as any[]).find((o) => o?.id === "round")
            : undefined;
          const rawAns = q.answer || (Array.isArray(q.options) ? (q.options as any[]).find((o) => o?.isCorrect)?.text : "") || "";
          return {
            id: `puzzle-${validBankId}-${idx + 1}`,
            roundNumber: roundOpt ? Number(roundOpt.text) || idx + 1 : idx + 1,
            category: q.hint || "TỔNG HỢP",
            secretPhrase: (rawAns || "").toUpperCase().trim(),
            clue: q.content || "",
            revealedIndices: [],
          };
        }).filter((p) => p.secretPhrase.length > 0);

        const currentConfig = (typeof room.config === "object" && room.config !== null) ? (room.config as any) : {};
        const newConfig = { ...currentConfig, magicWheelPuzzles: customPuzzles };
        await prisma.room.update({
          where: { id: room.id },
          data: { config: newConfig },
        });
        if (cached) cached.config = newConfig;

        const wheelState = roomMagicWheels.get(room.id);
        if (wheelState) {
          const newMatchPuzzles = buildMagicWheelMatchPuzzles(
            room.teams.length,
            customPuzzles,
            wheelState.edition || "VIETNAMESE",
            wheelState.englishPreset || "RANDOM_MIX"
          );
          wheelState.puzzles = newMatchPuzzles;
          const curIdx = Math.max(0, wheelState.currentRound - 1);
          if (newMatchPuzzles[curIdx]) {
            wheelState.currentPuzzle = {
              ...newMatchPuzzles[curIdx],
              revealedIndices: [],
            };
            wheelState.guessedLetters = [];
          }
          wheelState.lastActionMessage = `Đã đổi sang bộ đề: [${bank.title}] (${bank.questions.length} câu)`;
          io.to(`room:${room.code}`).emit("game:magic_wheel:update", wheelState);
        }
      } else if (room.mode === "GRID_CARO") {
        const gridState = roomGridCaros.get(room.id);
        if (gridState) {
          gridState.lastActionMessage = `Đã đổi sang bộ đề: [${bank.title}] (${bank.questions.length} câu - tự động cân bằng 10đ/20đ/30đ)`;
          io.to(`room:${room.code}`).emit("game:grid:update", gridState);
        }
      }

      const fullRoomState = await buildRoomState(room.id);
      if (fullRoomState) {
        io.to(`room:${room.code}`).emit("room:state", fullRoomState);
      }
    });

    socket.on("magic_wheel:set_blackout_guessed", async (payload: { enabled: boolean }) => {
      const { roomId, roomCode } = await resolveMagicWheelSocketContext();
      if (!roomId || !roomCode) return;
      const wheelState = roomMagicWheels.get(roomId);
      if (!wheelState) return;
      wheelState.blackoutGuessedLetters = payload.enabled;
      io.to(`room:${roomCode}`).emit("game:magic_wheel:update", wheelState);
    });

    socket.on("admin:magic_wheel:set_blackout_guessed", async (payload: { enabled: boolean }) => {
      const room = await getAdminRoom(socket);
      if (!room || room.mode !== "MAGIC_WHEEL") return;
      const wheelState = roomMagicWheels.get(room.id);
      if (!wheelState) return;
      wheelState.blackoutGuessedLetters = payload.enabled;
      io.to(`room:${room.code}`).emit("game:magic_wheel:update", wheelState);
    });

    const executeMagicWheelSolvePuzzle = async (roomId: string, roomCode: string, answer: string, forcedVerdict?: boolean, overrideTeamId?: string) => {
      const wheelState = roomMagicWheels.get(roomId);
      if (!wheelState || !wheelState.currentPuzzle) return;

      const room = await prisma.room.findUnique({ where: { id: roomId }, include: { teams: { orderBy: { createdAt: "asc" } } } });
      if (!room) return;

      const stage = wheelState.roundStage || "MAIN";
      const resolvedTeam = overrideTeamId ? room.teams.find((t) => t.id === overrideTeamId) : undefined;
      const tId = overrideTeamId || wheelState.tossUpBuzzedTeamId || wheelState.currentTurnTeamId;
      const teamName = resolvedTeam?.name || wheelState.tossUpBuzzedTeamName || wheelState.currentTurnTeamName;

      // In Main Rounds, each team only has 1 solve attempt per round
      if (stage === "MAIN" && (wheelState.roundEliminatedTeamIds || []).includes(tId)) {
        socket.emit("error", `Đội ${teamName} đã sử dụng hết lượt Giải Ô Chữ trong vòng này!`);
        return;
      }

      // Bản Anh: Free Spin requires spinning first before solving!
      if (wheelState.edition === "ENGLISH" && wheelState.mustSpinOnly) {
        socket.emit("error", "Theo luật Free Spin: Bạn bắt buộc phải quay nón ở lượt được thêm, chưa được đoán ô chữ ngay!");
        return;
      }

      // Vòng 3 rule check
      if (stage === "MAIN" && wheelState.mainRoundNumber === 3 && (wheelState.round3ForbiddenSolveTeams || []).includes(tId)) {
        if (wheelState.edition === "ENGLISH") {
          // Luật Anh: Cho phép đoán ô chữ sau khi TẤT CẢ PHỤ ÂM đã lật mở (No more consonants)!
          const hasConsonants = hasRemainingConsonants(wheelState.currentPuzzle.secretPhrase, wheelState.currentPuzzle.revealedIndices);
          if (hasConsonants && forcedVerdict === undefined) {
            socket.emit("error", "Theo luật Wheel of Fortune Vòng 3: Bạn phải lật mở hết tất cả các phụ âm (No more consonants) trước khi được quyền Giải Ô Chữ!");
            return;
          }
        } else {
          // Luật Việt: Bắt buộc lật mở tất cả các chữ cái (kể cả nguyên âm) cho đến ô cuối cùng
          const isAllOpen = isPuzzleFullyRevealed(wheelState.currentPuzzle.secretPhrase, wheelState.currentPuzzle.revealedIndices);
          if (!isAllOpen && forcedVerdict === undefined) {
            socket.emit("error", "Theo luật Vòng 3 (Bản Tiếng Việt): Bạn phải lật mở từng chữ cái cho đến ô cuối cùng, không được đoán tắt cả ô chữ.");
            return;
          }
        }
      }

      let isCorrect: boolean;
      let solveReason: string | undefined;

      if (typeof forcedVerdict === "boolean") {
        isCorrect = forcedVerdict;
      } else if (wheelState.currentPuzzle.puzzleType === "CROSSWORD") {
        const cwRes = validateCrosswordSolve(wheelState.currentPuzzle, answer);
        isCorrect = cwRes.isCorrect;
        solveReason = cwRes.reason;
      } else {
        isCorrect = matchWholeSecretPhrase(wheelState.currentPuzzle.secretPhrase, answer);
      }

      // Case 1: Special Final Round continuous 40s solving
      if (stage === "SPECIAL_FINAL") {
        if (!wheelState.specialAttemptLog) wheelState.specialAttemptLog = [];
        if (answer?.trim()) {
          wheelState.specialAttemptLog.unshift(answer.trim().toUpperCase());
        }
        if (isCorrect) {
          wheelState.specialPuzzleCompleted = true;
          if (wheelState.currentPuzzle.puzzleType === "CROSSWORD" && wheelState.currentPuzzle.crosswordWords) {
            const layout = validateCrosswordLayout(wheelState.currentPuzzle.crosswordWords);
            wheelState.currentPuzzle.revealedIndices = Array.from(layout.cellMap.keys());
          } else {
            wheelState.currentPuzzle.revealedIndices = Array.from(
              { length: wheelState.currentPuzzle.secretPhrase.length },
              (_, i) => i
            );
          }
          if (wheelState.specialBonusCompleted) {
            await completeMagicWheelRoundHelper(roomId, roomCode, tId, (wheelState.specialBonusPoints || 5000) + 3000);
          } else {
            wheelState.phase = "SPECIAL_SPIN_WAITING";
            wheelState.lastSolveFeedback = {
              teamId: tId,
              teamName,
              guess: answer,
              isCorrect: true,
              correctPhrase: wheelState.currentPuzzle.secretPhrase,
              timestamp: Date.now(),
            };
            wheelState.lastActionMessage = `🎉 ĐÁP ÁN CHÍNH XÁC TUYỆT ĐỐI ("${wheelState.currentPuzzle.secretPhrase}")! Bây giờ mời Quán quân ${teamName} quay chiếc nón để nhận Phong Bì Giải Thưởng Đặc Biệt!`;
            io.to(`room:${roomCode}`).emit("game:magic_wheel:update", wheelState);
          }
        } else {
          // Do NOT lose turn in Special Final Round — allow unlimited retries within the 40s window!
          wheelState.lastSolveFeedback = {
            teamId: tId,
            teamName,
            guess: answer,
            isCorrect: false,
            timestamp: Date.now(),
          };
          wheelState.lastActionMessage = `⏳ Đáp án "${answer}" chưa khớp dấu thanh/ký tự! Hãy tiếp tục gõ thử lại ngay trong thời gian còn lại!`;
          io.to(`room:${roomCode}`).emit("game:magic_wheel:update", wheelState);
        }
        return;
      }

      // Case 2: Toss-Up 1 or Toss-Up 2
      if (stage === "TOSS_UP_1" || stage === "TOSS_UP_2") {
        // Clear first-buzz lock and auto-timeout timer
        roomTossUpBuzzLocks.delete(roomId);
        roomTossUpPendingBuzz.delete(roomId);
        const ansTimer = roomTossUpAnswerTimers.get(roomId);
        if (ansTimer) clearTimeout(ansTimer);
        roomTossUpAnswerTimers.delete(roomId);

        if (isCorrect) {
          const oldTick = roomTossUpTickTimers.get(roomId);
          if (oldTick) clearInterval(oldTick);
          roomTossUpTickTimers.delete(roomId);
          const oldFirst = roomTossUpFirstTimers.get(roomId);
          if (oldFirst) clearTimeout(oldFirst);
          roomTossUpFirstTimers.delete(roomId);

          if (wheelState.currentPuzzle.puzzleType === "CROSSWORD" && wheelState.currentPuzzle.crosswordWords) {
            const layout = validateCrosswordLayout(wheelState.currentPuzzle.crosswordWords);
            wheelState.currentPuzzle.revealedIndices = Array.from(layout.cellMap.keys());
          } else {
            wheelState.currentPuzzle.revealedIndices = Array.from(
              { length: wheelState.currentPuzzle.secretPhrase.length },
              (_, i) => i
            );
          }
          await completeMagicWheelRoundHelper(roomId, roomCode, tId);
        } else {
          wheelState.lastSolveFeedback = {
            teamId: tId,
            teamName,
            guess: answer,
            isCorrect: false,
            timestamp: Date.now(),
          };
          io.to(`room:${roomCode}`).emit("game:magic_wheel:puzzle_solved", {
            teamId: tId,
            teamName,
            isCorrect: false,
            secretPhrase: "",
            roundWonPoints: 0,
          });

          wheelState.phase = "TOSS_UP_RUNNING";
          wheelState.tossUpBuzzedTeamId = undefined;
          wheelState.tossUpBuzzedTeamName = undefined;
          wheelState.tossUpAnswerEndsAt = undefined;

          // Nếu theo Luật Anh và tất cả chữ đã mở hết mà đội bấm chuông giải sai -> Bỏ qua ô chữ ngay!
          const isAllRevealed = wheelState.currentPuzzle && isPuzzleFullyRevealed(wheelState.currentPuzzle.secretPhrase, wheelState.currentPuzzle.revealedIndices);
          if (isAllRevealed && wheelState.edition === "ENGLISH") {
            await abandonTossUpPuzzle(roomId, roomCode);
            return;
          }

          wheelState.lastActionMessage = `❌ Đáp án "${answer}" của Đội ${teamName} chưa chính xác! Các chữ cái tiếp tục mở và tất cả các đội đều có thể bấm chuông tiếp!`;
          // Resume authoritative driver interval directly on server!
          startServerTossUpInterval(roomId, roomCode);
          io.to(`room:${roomCode}`).emit("game:magic_wheel:update", wheelState);
        }
        return;
      }

      // Case 3: Main Rounds 1..N (Each team gets ONLY 1 puzzle solve attempt per round — wrong = eliminated from this round!)
      if (isCorrect) {
        wheelState.consecutiveWrongGuesses[tId] = 0;
        wheelState.wrongGuessesCount[tId] = 0;
        wheelState.mustSolveWithTones = false;
        if (wheelState.currentPuzzle.puzzleType === "CROSSWORD" && wheelState.currentPuzzle.crosswordWords) {
          const layout = validateCrosswordLayout(wheelState.currentPuzzle.crosswordWords);
          wheelState.currentPuzzle.revealedIndices = Array.from(layout.cellMap.keys());
        } else {
          wheelState.currentPuzzle.revealedIndices = Array.from(
            { length: wheelState.currentPuzzle.secretPhrase.length },
            (_, i) => i
          );
        }
        await completeMagicWheelRoundHelper(roomId, roomCode, tId);
      } else {
        wheelState.isSpinning = false;
        wheelState.pendingSpecialAction = "NONE";

        if (wheelState.edition === "ENGLISH") {
          // ── LUẬT ANH (US WHEEL OF FORTUNE): ĐOÁN/GIẢI SAI CHỈ MẤT LƯỢT, KHÔNG BỊ LOẠI, GIỮ NGUYÊN ĐIỂM VÒNG ──
          advanceMagicWheelTurnHelper(wheelState, room.teams);

          wheelState.lastSolveFeedback = {
            teamId: tId,
            teamName,
            guess: answer || "(Giải sai)",
            isCorrect: false,
            eliminatedFromRound: false,
            allTeamsEliminated: false,
            timestamp: Date.now(),
          };

          io.to(`room:${roomCode}`).emit("game:magic_wheel:puzzle_solved", {
            teamId: tId,
            teamName,
            isCorrect: false,
            secretPhrase: "",
            roundWonPoints: 0,
          });

          wheelState.lastActionMessage = `❌ Đáp án "${answer || "đoán sai"}" chưa chính xác! Theo luật Anh, Đội ${teamName} chỉ bị mất lượt (không bị loại và giữ nguyên điểm vòng). Chuyển lượt sang Đội ${wheelState.currentTurnTeamName}!`;
        } else if (forcedVerdict === false) {
          // MC pressed "✕ Phạt SAI" on the control bar or inside modal (Luật Việt):
          // Incur 1 strike, emit wrong sound feedback, and advance turn immediately so game continues playing!
          const strikes = (wheelState.consecutiveWrongGuesses[tId] || 0) + 1;
          wheelState.consecutiveWrongGuesses[tId] = strikes;
          wheelState.wrongGuessesCount[tId] = strikes;

          if (strikes >= 3) {
            if (!wheelState.disqualifiedTeamIdsInRound) wheelState.disqualifiedTeamIdsInRound = [];
            if (!wheelState.disqualifiedTeamIdsInRound.includes(tId)) {
              wheelState.disqualifiedTeamIdsInRound.push(tId);
            }
            wheelState.roundScores[tId] = 0;
          }

          advanceMagicWheelTurnHelper(wheelState, room.teams);
          const allEliminated = (wheelState.phase as string) === "ROUND_RECAP";

          wheelState.lastSolveFeedback = {
            teamId: tId,
            teamName,
            guess: answer || "(MC Phạt SAI)",
            isCorrect: false,
            eliminatedFromRound: strikes >= 3,
            allTeamsEliminated: allEliminated,
            correctPhrase: allEliminated ? wheelState.currentPuzzle.secretPhrase : undefined,
            timestamp: Date.now(),
          };

          io.to(`room:${roomCode}`).emit("game:magic_wheel:puzzle_solved", {
            teamId: tId,
            teamName,
            isCorrect: false,
            secretPhrase: allEliminated ? wheelState.currentPuzzle.secretPhrase : "",
            roundWonPoints: 0,
          });

          if (allEliminated) {
            wheelState.lastActionMessage = `❌ Cả ${room.teams.length} đội đều đã hết quyền thi đấu trong vòng này! Đáp án là: "${wheelState.currentPuzzle.secretPhrase}"!`;
          } else if (strikes >= 3) {
            wheelState.lastActionMessage = `❌ Đội ${teamName} đã phạm quy/đoán sai 3 lần liên tiếp và bị loại khỏi vòng này! Chuyển lượt sang ${wheelState.currentTurnTeamName}.`;
          } else {
            wheelState.lastActionMessage = `❌ MC phạt SAI Đội ${teamName} (${strikes}/3 lỗi). Chuyển lượt sang Đội ${wheelState.currentTurnTeamName}!`;
          }
        } else {
          // Luật Việt: Giải ô chữ sai bị loại khỏi vòng chơi ngay lập tức
          if (!wheelState.roundEliminatedTeamIds) wheelState.roundEliminatedTeamIds = [];
          if (!wheelState.roundEliminatedTeamIds.includes(tId)) {
            wheelState.roundEliminatedTeamIds.push(tId);
          }
          if (!wheelState.disqualifiedTeamIdsInRound) wheelState.disqualifiedTeamIdsInRound = [];
          if (!wheelState.disqualifiedTeamIdsInRound.includes(tId)) {
            wheelState.disqualifiedTeamIdsInRound.push(tId);
          }

          // Mark 3 strikes on the team's card to visually indicate elimination from this round
          wheelState.consecutiveWrongGuesses[tId] = 3;
          wheelState.wrongGuessesCount[tId] = 3;
          wheelState.roundScores[tId] = 0;

          advanceMagicWheelTurnHelper(wheelState, room.teams);
          const allEliminated = (wheelState.phase as string) === "ROUND_RECAP";

          wheelState.lastSolveFeedback = {
            teamId: tId,
            teamName,
            guess: answer,
            isCorrect: false,
            eliminatedFromRound: true,
            allTeamsEliminated: allEliminated,
            correctPhrase: allEliminated ? wheelState.currentPuzzle.secretPhrase : undefined,
            timestamp: Date.now(),
          };

          io.to(`room:${roomCode}`).emit("game:magic_wheel:puzzle_solved", {
            teamId: tId,
            teamName,
            isCorrect: false,
            secretPhrase: allEliminated ? wheelState.currentPuzzle.secretPhrase : "",
            roundWonPoints: 0,
          });

          if (allEliminated) {
            wheelState.lastActionMessage = `❌ Đáp án "${answer}" của Đội ${teamName} chưa chính xác! Cả ${room.teams.length} đội đều đã hết lượt Giải Ô Chữ trong vòng này. Đáp án đúng là: "${wheelState.currentPuzzle.secretPhrase}"!`;
          } else {
            wheelState.lastActionMessage = solveReason
              ? `❌ ${solveReason} Đội ${teamName} đã hết quyền thi đấu trong vòng này. Chuyển lượt sang Đội ${wheelState.currentTurnTeamName}!`
              : `❌ Đáp án "${answer}" chưa chính xác! Đội ${teamName} đã hết quyền thi đấu trong vòng này (mỗi đội chỉ có 1 lượt Giải Ô Chữ). Chuyển lượt sang Đội ${wheelState.currentTurnTeamName}!`;
          }
        }
        io.to(`room:${roomCode}`).emit("game:magic_wheel:update", wheelState);
      }
    };

    socket.on("magic_wheel:solve_puzzle", async (payload: { answer: string; teamId?: string }) => {
      const answer = payload?.answer;
      const { roomId, roomCode, teamId, isSandboxSocket, isAdmin } = await resolveMagicWheelSocketContext();
      if (!roomId || !roomCode) return;
      const wheelState = roomMagicWheels.get(roomId);
      if (!wheelState) return;

      // Contestants cannot spoof teamId
      const effectiveTeamId = isSandboxSocket
        ? (payload?.teamId || teamId)
        : (isAdmin ? (payload?.teamId || teamId) : teamId);

      const expectedTeamId = wheelState.tossUpBuzzedTeamId || wheelState.currentTurnTeamId;
      if (effectiveTeamId && !isSandboxSocket && !isAdmin && effectiveTeamId !== expectedTeamId) return;

      // Phase and time-window checks
      const stage = wheelState.roundStage || "MAIN";
      if (stage === "TOSS_UP_1" || stage === "TOSS_UP_2") {
        if (wheelState.phase !== "TOSS_UP_BUZZED") return;
      } else if (stage === "SPECIAL_FINAL") {
        if (wheelState.phase !== "SPECIAL_SOLVING" && wheelState.phase !== "SPECIAL_THINKING") return;
        if (wheelState.specialSolveEndsAt && Date.now() > wheelState.specialSolveEndsAt + 1500) return;
      } else {
        if (wheelState.phase !== "ACTION_INPUT" && wheelState.phase !== "SPIN_WAITING") return;
      }

      await executeMagicWheelSolvePuzzle(roomId, roomCode, answer, undefined, effectiveTeamId);
    });

    socket.on("admin:magic_wheel:solve_puzzle", async ({ answer }) => {
      const room = await getAdminRoom(socket);
      if (!room || room.mode !== "MAGIC_WHEEL") return;
      await executeMagicWheelSolvePuzzle(room.id, room.code, answer);
    });

    socket.on("admin:magic_wheel:judge_solve", async ({ isCorrect }) => {
      const room = await getAdminRoom(socket);
      if (!room || room.mode !== "MAGIC_WHEEL") return;
      const wheelState = roomMagicWheels.get(room.id);
      const phrase = wheelState?.currentPuzzle?.secretPhrase || "";
      await executeMagicWheelSolvePuzzle(room.id, room.code, isCorrect ? phrase : "(Chấm SAI)", isCorrect);
    });

    socket.on("admin:magic_wheel:set_mode", async ({ mode }) => {
      const room = await getAdminRoom(socket);
      if (!room || room.mode !== "MAGIC_WHEEL") return;
      if (room.status !== "LOBBY") {
        socket.emit("error", "Trận đấu đã bắt đầu, chỉ được đổi chế độ chơi ở sảnh chờ trước khi bấm bắt đầu trận!");
        return;
      }
      const wheelState = roomMagicWheels.get(room.id);
      if (!wheelState) return;
      wheelState.operationMode = mode;
      wheelState.lastActionMessage =
        mode === "HOST_ASSISTED"
          ? "🎙️ Đã chuyển sang Mode MC/Admin điều khiển hỗ trợ thí sinh!"
          : "💻 Đã chuyển sang Mode Tự thao tác trên máy tính!";
      io.to(`room:${room.code}`).emit("game:magic_wheel:update", wheelState);
    });

    socket.on("magic_wheel:express_decide", async ({ rideExpress }) => {
      const { roomId, roomCode, teamId, isSandboxSocket, isAdmin } = await resolveMagicWheelSocketContext();
      if (!roomId || !roomCode) return;
      const wheelState = roomMagicWheels.get(roomId);
      if (!wheelState || wheelState.phase !== "EXPRESS_CHOICE") return;
      if (teamId && !isSandboxSocket && !isAdmin && teamId !== wheelState.currentTurnTeamId) return;
      if (!teamId && !isSandboxSocket && !isAdmin) return;

      if (rideExpress) {
        wheelState.expressModeActive = true;
        wheelState.phase = "ACTION_INPUT";
        wheelState.lastActionMessage = `⚡ Đội ${wheelState.currentTurnTeamName} ĐÃ LÊN TÀU TỐC ĐỘ! Hãy gọi chữ cái liên tiếp (1.000đ/chữ, không cần quay nón, sai 1 chữ là Mất Điểm)!`;
      } else {
        wheelState.expressModeActive = false;
        wheelState.phase = "SPIN_WAITING";
        wheelState.lastActionMessage = `Đội ${wheelState.currentTurnTeamName} chọn dừng Tàu Tốc Độ an toàn và tiếp tục quay nón!`;
      }
      io.to(`room:${roomCode}`).emit("game:magic_wheel:update", wheelState);
    });

    socket.on("magic_wheel:steal_swap_decide", async ({ action, targetTeamId }) => {
      const { roomId, roomCode, teamId, isSandboxSocket, isAdmin } = await resolveMagicWheelSocketContext();
      if (!roomId || !roomCode) return;
      const wheelState = roomMagicWheels.get(roomId);
      if (!wheelState || wheelState.phase !== "STEAL_SWAP_CHOICE") return;
      if (teamId && !isSandboxSocket && !isAdmin && teamId !== wheelState.currentTurnTeamId) return;
      if (!teamId && !isSandboxSocket && !isAdmin) return;

      const room = await prisma.room.findUnique({ where: { id: roomId }, include: { teams: { orderBy: { createdAt: "asc" } } } });
      if (!room) return;

      const tId = wheelState.currentTurnTeamId;
      const teamName = wheelState.currentTurnTeamName;

      if (action === "STEAL_50") {
        const otherTeams = room.teams.filter((t) => t.id !== tId);
        const victim =
          (targetTeamId ? otherTeams.find((t) => t.id === targetTeamId) : undefined) ||
          otherTeams.sort((a, b) => (wheelState.roundScores[b.id] || 0) - (wheelState.roundScores[a.id] || 0))[0];
        if (victim) {
          const victimScore = Math.max(0, wheelState.roundScores[victim.id] || 0);
          // BUG-04 FIX: Không cướp nếu victim có 0đ (ngăn điểm âm và tiền từ không có gì)
          if (victimScore === 0) {
            wheelState.roundScores[tId] = (wheelState.roundScores[tId] || 0) + 200;
            wheelState.lastActionMessage = `⚔️ Đội ${victim.name} không có điểm vòng để cướp! Đội ${teamName} nhận bù +200đ.`;
          } else {
            const stealAmount = Math.min(Math.max(200, Math.floor(victimScore * 0.5)), victimScore);
            wheelState.roundScores[victim.id] = Math.max(0, victimScore - stealAmount);
            wheelState.roundScores[tId] = (wheelState.roundScores[tId] || 0) + stealAmount;
            wheelState.lastActionMessage = `⚔️ Đội ${teamName} đã CƯỚP +${stealAmount} điểm vòng từ Đội ${victim.name}! Mời quay tiếp!`;
          }
        }
      } else if (action === "SWAP_LEADER") {
        const otherTeams = room.teams.filter((t) => t.id !== tId);
        const leader = otherTeams.sort((a, b) => (wheelState.roundScores[b.id] || 0) - (wheelState.roundScores[a.id] || 0))[0];
        if (leader && (wheelState.roundScores[leader.id] || 0) > (wheelState.roundScores[tId] || 0)) {
          const myOld = wheelState.roundScores[tId] || 0;
          const leaderOld = wheelState.roundScores[leader.id] || 0;
          wheelState.roundScores[tId] = leaderOld;
          wheelState.roundScores[leader.id] = myOld;
          wheelState.lastActionMessage = `🔄 Đội ${teamName} đã HOÁN ĐỔI điểm vòng với Đội ${leader.name} (${myOld}đ ↔ ${leaderOld}đ)!`;
        } else {
          wheelState.roundScores[tId] = (wheelState.roundScores[tId] || 0) + 1000;
          wheelState.lastActionMessage = `⚡ Đội ${teamName} đang dẫn đầu nên nhận thưởng nóng +1.000 điểm vòng!`;
        }
      } else {
        // BUG-05: STEAL_HALF và SWAP_SCORE không có UI - fallback graceful nếu nhận action không hợp lệ
        console.warn(`[BUG-05] Unhandled steal_swap action: ${action}, falling back to STEAL_50 behavior`);
        wheelState.lastActionMessage = `⚠️ Hành động không hợp lệ. Đội ${teamName} tiếp tục quay.`;
      }
      wheelState.phase = "SPIN_WAITING";
      io.to(`room:${roomCode}`).emit("game:magic_wheel:update", wheelState);
    });

    socket.on("magic_wheel:special_choose_order", async ({ order }) => {
      const { roomId, roomCode, teamId, isSandboxSocket, isAdmin } = await resolveMagicWheelSocketContext();
      if (!roomId || !roomCode) return;
      const wheelState = roomMagicWheels.get(roomId);
      if (!wheelState || wheelState.roundStage !== "SPECIAL_FINAL") return;
      if (teamId && !isSandboxSocket && !isAdmin && teamId !== wheelState.currentTurnTeamId) return;
      if (!teamId && !isSandboxSocket && !isAdmin) return;

      wheelState.specialOrderMode = order;
      if (order === "SPIN_FIRST") {
        wheelState.phase = "SPECIAL_SPIN_WAITING";
        wheelState.lastActionMessage = `Quán quân ${wheelState.currentTurnTeamName} chọn QUAY PHẦN THƯỞNG TRƯỚC! Mời bấm quay chiếc nón Phong Bì Đặc Biệt!`;
      } else {
        wheelState.phase = "SPECIAL_PICK_LETTERS";
        if (wheelState.edition === "ENGLISH" && wheelState.currentPuzzle) {
          const res = applyBonusRoundGivenLetters(wheelState.currentPuzzle.secretPhrase, wheelState.currentPuzzle.revealedIndices || []);
          wheelState.currentPuzzle.revealedIndices = res.revealedIndices;
          wheelState.guessedLetters = Array.from(new Set([...(wheelState.guessedLetters || []), ...ENGLISH_BONUS_ROUND_GIVEN_LETTERS]));
          wheelState.lastActionMessage = `Quán quân ${wheelState.currentTurnTeamName} chọn GIẢI Ô CHỮ TRƯỚC! ⭐ WHEEL OF FORTUNE BONUS ROUND: Đã mở sẵn ${res.count} chữ cái từ R, S, T, L, N, E! Mời bạn chọn 3 PHỤ ÂM + 1 NGUYÊN ÂM!`;
        } else {
          wheelState.lastActionMessage = `Quán quân ${wheelState.currentTurnTeamName} chọn GIẢI Ô CHỮ TRƯỚC! Hãy chọn ${wheelState.specialAllowedLettersCount || 3} chữ cái trợ giúp!`;
        }
      }
      io.to(`room:${roomCode}`).emit("game:magic_wheel:update", wheelState);
    });

    socket.on("magic_wheel:special_pick_letters", async (payload: { letters: string[] }) => {
      const letters = payload?.letters || [];
      const { roomId, roomCode, teamId, isSandboxSocket, isAdmin } = await resolveMagicWheelSocketContext();
      if (!roomId || !roomCode) return;
      const wheelState = roomMagicWheels.get(roomId);
      if (!wheelState || wheelState.phase !== "SPECIAL_PICK_LETTERS" || !wheelState.currentPuzzle) return;
      if (teamId && !isSandboxSocket && !isAdmin && teamId !== wheelState.currentTurnTeamId) return;
      if (!teamId && !isSandboxSocket && !isAdmin) return;

      let cleanLetters: string[] = [];
      if (wheelState.edition === "ENGLISH") {
        // Luật Anh: 3 phụ âm + 1 nguyên âm bên cạnh R, S, T, L, N, E (tổng cộng 4 chữ cái)
        const given: readonly string[] = ENGLISH_BONUS_ROUND_GIVEN_LETTERS;
        const vowels: readonly string[] = ENGLISH_BONUS_ROUND_PICKABLE_VOWELS;
        const upperLetters = letters.map((l: string) => l.trim().toUpperCase()).filter(Boolean);
        const cons = upperLetters.filter((l) => !given.includes(l as any) && !vowels.includes(l as any) && /[A-Z]/.test(l));
        const vow = upperLetters.filter((l) => vowels.includes(l as any));
        cleanLetters = [...Array.from(new Set(cons)).slice(0, 3), ...Array.from(new Set(vow)).slice(0, 1)];
      } else {
        // Luật Việt: Giữ nguyên cơ chế cũ — chọn K chữ cái bất kỳ từ bảng chữ cái
        const maxK = wheelState.specialAllowedLettersCount || 3;
        cleanLetters = Array.from(
          new Set(letters.map((l: string) => normalizeVietnameseBaseLetter(l)).filter(Boolean))
        ).slice(0, maxK);
      }
      if (cleanLetters.length === 0) return;

      wheelState.specialPickedLetters = cleanLetters;
      wheelState.guessedLetters = Array.from(new Set([...(wheelState.guessedLetters || []), ...cleanLetters]));

      let curRevealed = [...(wheelState.currentPuzzle.revealedIndices || [])];
      let totalFound = 0;
      for (const ch of cleanLetters) {
        const res = checkLetterInSecretPhrase(wheelState.currentPuzzle.secretPhrase, ch, curRevealed);
        curRevealed = res.newRevealedIndices;
        totalFound += res.count;
      }
      wheelState.currentPuzzle.revealedIndices = curRevealed;
      wheelState.phase = "SPECIAL_SOLVING";
      wheelState.specialSolveEndsAt = Date.now() + 40000; // 30s suy nghĩ + 10s trả lời liên tục
      wheelState.lastActionMessage = `Đã mở ${totalFound} ô từ ${cleanLetters.length} chữ cái (${cleanLetters.join(", ")})! Bạn có 30s suy nghĩ + 10s trả lời (được gõ đáp án liên tục không giới hạn số lần)!`;

      // BUG-09 FIX: Server-side auto-expire timer — game không bị treo nếu player không submit
      {
        const capturedRoomId = roomId;
        const capturedRoomCode = roomCode;
        const specialTeamName = wheelState.specialFinalTeamName || wheelState.currentTurnTeamName;
        const existingSpecialTimer = roomTimers.get(`special_solve_${capturedRoomId}`);
        if (existingSpecialTimer) clearTimeout(existingSpecialTimer);
        const specialExpireTimer = setTimeout(async () => {
          const ws = roomMagicWheels.get(capturedRoomId);
          if (!ws || ws.phase !== "SPECIAL_SOLVING") return;
          ws.phase = "ROUND_RECAP";
          ws.lastSolveFeedback = {
            teamId: ws.specialFinalTeamId,
            teamName: specialTeamName,
            isCorrect: false,
            guess: "",
            pointsAwarded: 0,
            timestamp: Date.now(),
          };
          ws.lastActionMessage = `⏰ Hết 40 giây! Đội ${specialTeamName} không giải được Ô Chữ Đặc Biệt trong thời gian quy định.`;
          if (ws.currentPuzzle) {
            ws.currentPuzzle.revealedIndices = Array.from(
              { length: ws.currentPuzzle.secretPhrase.length },
              (_, i) => i
            );
          }
          io.to(`room:${capturedRoomCode}`).emit("game:magic_wheel:update", ws);
        }, 41500); // 40s + 1.5s buffer
        roomTimers.set(`special_solve_${capturedRoomId}`, specialExpireTimer as any);
      }

      io.to(`room:${roomCode}`).emit("game:magic_wheel:letter_guessed", {
        letter: cleanLetters.join(","),
        found: totalFound > 0,
        count: totalFound,
        teamId: wheelState.currentTurnTeamId,
        teamName: wheelState.currentTurnTeamName,
        pointsAwarded: 0,
      });
      io.to(`room:${roomCode}`).emit("game:magic_wheel:update", wheelState);
    });

    socket.on("magic_wheel:mystery_decide", async ({ openMystery }) => {
      const { roomId, roomCode, teamId, isSandboxSocket, isAdmin } = await resolveMagicWheelSocketContext();
      if (!roomId || !roomCode) return;
      const wheelState = roomMagicWheels.get(roomId);
      if (!wheelState || wheelState.phase !== "MYSTERY_CHOICE") return;
      if (teamId && !isSandboxSocket && !isAdmin && teamId !== wheelState.currentTurnTeamId) return;
      if (!teamId && !isSandboxSocket && !isAdmin) return;

      const room = await prisma.room.findUnique({ where: { id: roomId }, include: { teams: { orderBy: { createdAt: "asc" } } } });
      if (!room) return;

      const tId = wheelState.currentTurnTeamId;
      const teamName = wheelState.currentTurnTeamName;

      if (!wheelState.permanentScores) wheelState.permanentScores = {};

      const currentSector = wheelState.selectedSector || wheelState.sectors[wheelState.selectedSectorIndex ?? -1];
      const basePts = currentSector?.basePoints || (currentSector?.id === 13 ? 100 : 200);
      // BUG-03 FIX: Không bao giờ random lại — mysteryContent phải được gắn khi generate sectors.
      // Nếu undefined, default về BANKRUPT (safe fallback, không sinh 3M ngẫu nhiên mỗi lần handler chạy)
      const is3M = currentSector?.mysteryContent === "PRIZE_3M";

      if (openMystery) {
        if (currentSector) {
          const sIdx = wheelState.sectors.findIndex((s) => s.id === currentSector.id);
          if (sIdx !== -1) {
            const originalSector = BASE_24_SECTORS.find((b) => b.id === currentSector.id) || {
              id: currentSector.id,
              label: String(basePts),
              type: "POINTS" as const,
              value: basePts,
              color: basePts === 100 ? "#16a34a" : "#059669",
              textColor: "#ffffff",
            };
            wheelState.sectors[sIdx] = { ...originalSector };
          }
        }

        if (is3M) {
          if (!wheelState.prizeCash) wheelState.prizeCash = {};
          wheelState.prizeCash[tId] = (wheelState.prizeCash[tId] || 0) + 3000;
          wheelState.phase = "ACTION_INPUT";
          wheelState.pendingSpecialAction = "POINTS";
          wheelState.lastActionMessage = `🎉 CHÚC MỪNG! Mặt sau ô Bí Mật là 3.000.000 VNĐ tiền thưởng vĩnh viễn! (Không tính vào kết quả xét đội vào Vòng Đặc Biệt). Mời Đội ${teamName} gọi chữ cái!`;
          io.to(`room:${roomCode}`).emit("game:magic_wheel:mystery_result", {
            teamId: tId,
            outcome: "PRIZE_CASH",
            points: 3000,
          });
        } else {
          wheelState.roundScores[tId] = 0;
          advanceMagicWheelTurnHelper(wheelState, room.teams);
          wheelState.phase = "SPIN_WAITING";
          wheelState.lastActionMessage = `💥 ÔI KHÔNG! Mặt sau ô Bí Mật là MẤT ĐIỂM! Đội ${teamName} mất toàn bộ điểm vòng 2! Chuyển lượt sang ${wheelState.currentTurnTeamName}.`;
          io.to(`room:${roomCode}`).emit("game:magic_wheel:mystery_result", {
            teamId: tId,
            outcome: "BANKRUPT",
            points: 0,
          });
        }
      } else {
        if (currentSector) {
          currentSector.value = 1000;
        }
        wheelState.phase = "ACTION_INPUT";
        wheelState.pendingSpecialAction = "POINTS";
        wheelState.lastActionMessage = `Đội ${teamName} chọn AN TOÀN! Nhận 1.000đ x số chữ cái đoán đúng. Mời gọi chữ cái!`;
        io.to(`room:${roomCode}`).emit("game:magic_wheel:mystery_result", {
          teamId: tId,
          outcome: "SAFE_POINTS",
          points: 1000,
        });
      }
      io.to(`room:${roomCode}`).emit("game:magic_wheel:update", wheelState);
    });

    const handleLuckyPickInternal = async (index: number) => {
      const { roomId, roomCode, teamId, isSandboxSocket, isAdmin, isDisplay } = await resolveMagicWheelSocketContext();
      if (!roomId || !roomCode) return;
      const wheelState = roomMagicWheels.get(roomId);
      if (!wheelState || wheelState.phase !== "LUCKY_PICK" || !wheelState.currentPuzzle) return;
      if (!isAdmin && !isDisplay && !isSandboxSocket) {
        if (!teamId || teamId !== wheelState.currentTurnTeamId) return;
      }

      const p = wheelState.currentPuzzle;
      if (index >= 0 && index < p.secretPhrase.length && !p.revealedIndices.includes(index)) {
        p.revealedIndices.push(index);
        const char = p.secretPhrase[index];
        const baseChar = normalizeVietnameseBaseLetter(char);
        const tId = wheelState.currentTurnTeamId;

        // BUG-08 FIX: Thêm chữ vào guessedLetters để bàn phím hiển thị đúng (ô đã dùng)
        if (baseChar && !wheelState.guessedLetters.includes(baseChar)) {
          wheelState.guessedLetters.push(baseChar);
        }

        io.to(`room:${roomCode}`).emit("game:magic_wheel:lucky_picked", {
          teamId: tId,
          index,
          letter: baseChar,
        });

        if (isPuzzleFullyRevealed(p.secretPhrase, p.revealedIndices)) {
          wheelState.mustSolveWithTones = true;
          wheelState.phase = "ACTION_INPUT";
          wheelState.lastActionMessage = generateFlexibleMCCommentary("ALL_LETTERS_OPEN_NEED_TONES", {
            teamName: wheelState.currentTurnTeamName,
          });
          io.to(`room:${roomCode}`).emit("game:magic_wheel:update", wheelState);
        } else {
          wheelState.phase = "SPIN_WAITING";
          wheelState.lastActionMessage = `Ô May Mắn mở ra chữ "${baseChar}"! Mời Đội ${wheelState.currentTurnTeamName} quay tiếp.`;
          io.to(`room:${roomCode}`).emit("game:magic_wheel:update", wheelState);
        }
      }
    };

    socket.on("magic_wheel:lucky_pick", async ({ index }) => {
      await handleLuckyPickInternal(index);
    });

    socket.on("admin:magic_wheel:lucky_pick" as any, async ({ index }: any) => {
      await handleLuckyPickInternal(index);
    });

    socket.on("magic_wheel:reward_select", async (payload: {
      cardIndex?: number;
      rewardType?: "POINTS" | "FREE_SPIN" | "JACKPOT_LETTER";
      points?: number;
      cardType?: "POINTS_1500" | "FREE_SPIN" | "SHIELD";
    }) => {
      const { roomId, roomCode, teamId, isSandboxSocket, isAdmin } = await resolveMagicWheelSocketContext();
      if (!roomId || !roomCode) return;
      const wheelState = roomMagicWheels.get(roomId);
      if (!wheelState || wheelState.phase !== "REWARD_CHOICE") return;
      if (teamId && !isSandboxSocket && !isAdmin && teamId !== wheelState.currentTurnTeamId) return;
      if (!teamId && !isSandboxSocket && !isAdmin) return;

      const tId = wheelState.currentTurnTeamId;
      const teamName = wheelState.currentTurnTeamName;
      if (!wheelState.teamShields) wheelState.teamShields = {};

      const cardNum = (payload.cardIndex !== undefined ? payload.cardIndex + 1 : 1);

      if (payload.rewardType === "POINTS") {
        const pts = payload.points || 500;
        wheelState.roundScores[tId] = (wheelState.roundScores[tId] || 0) + pts;
        wheelState.lastActionMessage = `🎁 Đội ${teamName} bốc được lá thăm #${cardNum}: Nhận ngay +${pts} điểm!`;
      } else if (payload.rewardType === "FREE_SPIN") {
        wheelState.freeSpinCount[tId] = (wheelState.freeSpinCount[tId] || 0) + 1;
        wheelState.lastActionMessage = `🎟️ Đội ${teamName} bốc được lá thăm #${cardNum}: Nhận 1 Thẻ Thêm Lượt bảo lưu!`;
      } else if (payload.rewardType === "JACKPOT_LETTER") {
        const pts = payload.points || 3000;
        wheelState.roundScores[tId] = (wheelState.roundScores[tId] || 0) + pts;
        if (wheelState.currentPuzzle) {
          const p = wheelState.currentPuzzle;
          const unrevealed: number[] = [];
          for (let i = 0; i < p.secretPhrase.length; i++) {
            if (/[a-zA-Zà-ỹÀ-Ỹ]/.test(p.secretPhrase[i]) && !p.revealedIndices.includes(i)) {
              unrevealed.push(i);
            }
          }
          if (unrevealed.length > 0) {
            const luckyIdx = unrevealed[Math.floor(Math.random() * unrevealed.length)];
            p.revealedIndices.push(luckyIdx);
            const baseCh = normalizeVietnameseBaseLetter(p.secretPhrase[luckyIdx]);
            wheelState.lastActionMessage = `⭐ Đội ${teamName} bốc trúng SIÊU PHẦN THƯỞNG lá thăm #${cardNum}: +${pts} điểm VÀ mở chữ "${baseCh}"!`;
          } else {
            wheelState.lastActionMessage = `⭐ Đội ${teamName} bốc trúng SIÊU PHẦN THƯỞNG lá thăm #${cardNum}: +${pts} điểm!`;
          }
          if (isPuzzleFullyRevealed(p.secretPhrase, p.revealedIndices)) {
            wheelState.mustSolveWithTones = true;
            wheelState.phase = "ACTION_INPUT";
            io.to(`room:${roomCode}`).emit("game:magic_wheel:update", wheelState);
            return;
          }
        } else {
          wheelState.lastActionMessage = `⭐ Đội ${teamName} bốc trúng SIÊU PHẦN THƯỞNG lá thăm #${cardNum}: +${pts} điểm!`;
        }
      } else if (payload.cardType === "POINTS_1500") {
        wheelState.roundScores[tId] = (wheelState.roundScores[tId] || 0) + 1500;
        wheelState.lastActionMessage = `Đội ${teamName} chọn Thẻ Điểm Thưởng: Nhận ngay +1.500 điểm vòng 1!`;
      } else if (payload.cardType === "FREE_SPIN") {
        wheelState.freeSpinCount[tId] = (wheelState.freeSpinCount[tId] || 0) + 1;
        wheelState.lastActionMessage = `Đội ${teamName} chọn Thẻ Thêm Lượt: Nhận 1 Thẻ Bảo Lưu Lượt 🎟️!`;
      } else if (payload.cardType === "SHIELD") {
        wheelState.teamShields[tId] = true;
        wheelState.lastActionMessage = `Đội ${teamName} chọn Thẻ Khiên Bảo Hộ 🛡️: Miễn nhiễm 1 lần Mất Lượt/Mất Điểm!`;
      }

      wheelState.phase = "SPIN_WAITING";
      io.to(`room:${roomCode}`).emit("game:magic_wheel:update", wheelState);
    });

    socket.on("magic_wheel:trade_decide", async ({ trade, boxIndex }: { trade: boolean; boxIndex?: number }) => {
      const { roomId, roomCode, teamId, isSandboxSocket, isAdmin } = await resolveMagicWheelSocketContext();
      if (!roomId || !roomCode) return;
      const wheelState = roomMagicWheels.get(roomId);
      if (!wheelState || wheelState.phase !== "TRADE_CHOICE") return;
      if (teamId && !isSandboxSocket && !isAdmin && teamId !== wheelState.currentTurnTeamId) return;
      if (!teamId && !isSandboxSocket && !isAdmin) return;

      const room = await prisma.room.findUnique({ where: { id: roomId }, include: { teams: { orderBy: { createdAt: "asc" } } } });
      if (!room) return;

      const tId = wheelState.currentTurnTeamId;
      const teamName = wheelState.currentTurnTeamName;
      if (!wheelState.round3TradedTeams) wheelState.round3TradedTeams = [];
      if (!wheelState.round3ForbiddenSolveTeams) wheelState.round3ForbiddenSolveTeams = [];
      if (!wheelState.permanentScores) wheelState.permanentScores = {};

      if (trade) {
        wheelState.round3TradedTeams.push(tId);
        if (!wheelState.disqualifiedTeamIdsInRound) wheelState.disqualifiedTeamIdsInRound = [];
        if (!wheelState.disqualifiedTeamIdsInRound.includes(tId)) {
          wheelState.disqualifiedTeamIdsInRound.push(tId);
        }

        if (!wheelState.prizeCash) wheelState.prizeCash = {};
        if (!wheelState.physicalPrizes) wheelState.physicalPrizes = {};

        const bIdx = boxIndex !== undefined ? boxIndex : Math.floor(Math.random() * 4);
        let prizeText = "";
        if (bIdx === 0) {
          wheelState.prizeCash[tId] = (wheelState.prizeCash[tId] || 0) + 5000;
          prizeText = "Hộp Quà #1: 5.000.000 VNĐ tiền mặt (Không tính vào kết quả xét đội vào Vòng Đặc Biệt)";
        } else if (bIdx === 1) {
          wheelState.prizeCash[tId] = (wheelState.prizeCash[tId] || 0) + 3000;
          prizeText = "Hộp Quà #2: 3.000.000 VNĐ tiền mặt (Không tính vào kết quả xét đội vào Vòng Đặc Biệt)";
        } else if (bIdx === 2) {
          wheelState.physicalPrizes[tId] = [...(wheelState.physicalPrizes[tId] || []), "Nồi chiên không dầu cao cấp (trị giá 2.500.000đ)"];
          prizeText = "Hộp Quà #3: Nồi chiên không dầu cao cấp (trị giá 2.500.000 VNĐ)";
        } else {
          wheelState.physicalPrizes[tId] = [...(wheelState.physicalPrizes[tId] || []), "Bộ nồi Inox 5 đáy & Máy xay sinh tố đa năng (trị giá 2.000.000đ)"];
          prizeText = "Hộp Quà #4: Bộ nồi Inox 5 đáy & Máy xay sinh tố đa năng (trị giá 2.000.000 VNĐ)";
        }

        advanceMagicWheelTurnHelper(wheelState, room.teams);
        const updatedRoomState = await buildRoomState(roomId);
        io.to(`room:${roomCode}`).emit("room:state", updatedRoomState);

        if ((wheelState.phase as string) === "ROUND_RECAP") {
          const phrase = wheelState.currentPuzzle?.secretPhrase || "";
          if (wheelState.currentPuzzle) {
            wheelState.currentPuzzle.revealedIndices = Array.from({ length: phrase.length }, (_, i) => i);
          }
          wheelState.lastSolveFeedback = {
            teamId: tId,
            teamName,
            guess: phrase,
            isCorrect: true,
            pointsAwarded: 0,
            correctPhrase: phrase,
            allTeamsEliminated: true,
            timestamp: Date.now(),
          };
          wheelState.lastActionMessage = `🎁 Đội ${teamName} đã chọn ĐỔI (${prizeText})! Tất cả các đội đã dừng cuộc chơi ở Vòng 3 — Đáp án chính xác của chương trình là: "${phrase}"!`;
          io.to(`room:${roomCode}`).emit("game:magic_wheel:puzzle_solved", {
            teamId: tId,
            teamName,
            isCorrect: true,
            secretPhrase: phrase,
            roundWonPoints: 0,
          });
        } else {
          wheelState.lastActionMessage = `🎁 Đội ${teamName} đã chọn ĐỔI (${prizeText}) và dừng Vòng 3! Lượt quay chuyển sang ${wheelState.currentTurnTeamName}.`;
        }
      } else {
        if (!wheelState.round3ForbiddenSolveTeams.includes(tId)) {
          wheelState.round3ForbiddenSolveTeams.push(tId);
        }
        wheelState.phase = "SPIN_WAITING";
        wheelState.lastActionMessage = `Đội ${teamName} chọn KHÔNG ĐỔI! Tiếp tục quay và lật mở từng chữ cho đến ô cuối cùng (không được đoán tắt cả ô chữ).`;
      }
      io.to(`room:${roomCode}`).emit("game:magic_wheel:update", wheelState);
    });

    socket.on("magic_wheel:use_free_spin", async ({ use }: { use: boolean }) => {
      const { roomId, roomCode, teamId, isSandboxSocket, isAdmin } = await resolveMagicWheelSocketContext();
      if (!roomId || !roomCode) return;
      const wheelState = roomMagicWheels.get(roomId);
      if (!wheelState || wheelState.phase !== "FREE_SPIN_CHOICE") return;
      if (teamId && !isSandboxSocket && !isAdmin && teamId !== wheelState.currentTurnTeamId) return;
      if (!teamId && !isSandboxSocket && !isAdmin) return;

      const room = await prisma.room.findUnique({ where: { id: roomId }, include: { teams: { orderBy: { createdAt: "asc" } } } });
      if (!room) return;

      const tId = wheelState.currentTurnTeamId;
      const teamName = wheelState.currentTurnTeamName;

      if (use && (wheelState.freeSpinCount[tId] || 0) > 0) {
        wheelState.freeSpinCount[tId]--;
        wheelState.phase = "SPIN_WAITING";
        if (wheelState.edition === "ENGLISH") {
          wheelState.mustSpinOnly = true;
          wheelState.lastActionMessage = `🎟️ Đội ${teamName} đã dùng 1 Thẻ Free Spin! Ở bản Anh, bạn BẮT BUỘC PHẢI QUAY NÓN ở lượt được thêm này (chưa được đoán ô chữ ngay)!`;
        } else {
          wheelState.mustSpinOnly = false;
          wheelState.lastActionMessage = `🎟️ Đội ${teamName} đã dùng 1 Lượt Thêm! Bạn được giữ quyền chơi và có thể tiếp tục Quay nón HOẶC Đoán ô chữ!`;
        }
      } else {
        wheelState.mustSpinOnly = false;
        advanceMagicWheelTurnHelper(wheelState, room.teams);
        wheelState.phase = "SPIN_WAITING";
        wheelState.lastActionMessage = `Đội ${teamName} quyết định giữ lại Thẻ Free Spin. Quyền chơi chuyển sang Đội ${wheelState.currentTurnTeamName}.`;
      }
      io.to(`room:${roomCode}`).emit("game:magic_wheel:update", wheelState);
    });

    socket.on("admin:magic_wheel:use_free_spin", async ({ use }: { use: boolean }) => {
      const room = await getAdminRoom(socket);
      if (!room || room.mode !== "MAGIC_WHEEL") return;
      const wheelState = roomMagicWheels.get(room.id);
      if (!wheelState || wheelState.phase !== "FREE_SPIN_CHOICE") return;

      const tId = wheelState.currentTurnTeamId;
      const teamName = wheelState.currentTurnTeamName;

      if (use && (wheelState.freeSpinCount[tId] || 0) > 0) {
        wheelState.freeSpinCount[tId]--;
        wheelState.phase = "SPIN_WAITING";
        if (wheelState.edition === "ENGLISH") {
          wheelState.mustSpinOnly = true;
          wheelState.lastActionMessage = `🎟️ Đội ${teamName} đã dùng 1 Thẻ Free Spin! Ở bản Anh, bạn BẮT BUỘC PHẢI QUAY NÓN ở lượt được thêm này (chưa được đoán ô chữ ngay)!`;
        } else {
          wheelState.mustSpinOnly = false;
          wheelState.lastActionMessage = `🎟️ Đội ${teamName} đã dùng 1 Lượt Thêm! Bạn được giữ quyền chơi và có thể tiếp tục Quay nón HOẶC Đoán ô chữ!`;
        }
      } else {
        wheelState.mustSpinOnly = false;
        advanceMagicWheelTurnHelper(wheelState, room.teams);
        wheelState.phase = "SPIN_WAITING";
        wheelState.lastActionMessage = `Đội ${teamName} quyết định giữ lại Thẻ Free Spin. Quyền chơi chuyển sang Đội ${wheelState.currentTurnTeamName}.`;
      }
      io.to(`room:${room.code}`).emit("game:magic_wheel:update", wheelState);
    });

    socket.on("admin:magic_wheel:pass_turn", async () => {
      const room = await getAdminRoom(socket);
      if (!room || room.mode !== "MAGIC_WHEEL") return;
      const wheelState = roomMagicWheels.get(room.id);
      if (!wheelState) return;

      advanceMagicWheelTurnHelper(wheelState, room.teams);
      wheelState.lastActionMessage = `Quản trò đã đổi lượt sang Đội ${wheelState.currentTurnTeamName}!`;
      io.to(`room:${room.code}`).emit("game:magic_wheel:update", wheelState);
    });

    socket.on("admin:magic_wheel:quick_reveal_letter", async () => {
      const room = await getAdminRoom(socket);
      if (!room || room.mode !== "MAGIC_WHEEL") return;
      const wheelState = roomMagicWheels.get(room.id);
      if (!wheelState || !wheelState.currentPuzzle) return;

      const phrase = wheelState.currentPuzzle.secretPhrase;
      const revealed = new Set(wheelState.currentPuzzle.revealedIndices || []);
      for (let i = 0; i < phrase.length; i++) {
        const char = phrase[i];
        if (/[A-ZÀ-Ỹa-zà-ỹ]/i.test(char) && !revealed.has(i)) {
          const normLetter = normalizeVietnameseBaseLetter(char);
          const check = checkLetterInSecretPhrase(phrase, normLetter, wheelState.currentPuzzle.revealedIndices);
          wheelState.currentPuzzle.revealedIndices = check.newRevealedIndices;
          if (!wheelState.guessedLetters.includes(normLetter)) {
            wheelState.guessedLetters.push(normLetter);
          }
          wheelState.lastActionMessage = `Quản trò mở nhanh chữ cái "${normLetter}"!`;
          if (isPuzzleFullyRevealed(phrase, wheelState.currentPuzzle.revealedIndices)) {
            wheelState.mustSolveWithTones = true;
            wheelState.phase = "ACTION_INPUT";
            wheelState.lastActionMessage = generateFlexibleMCCommentary("ALL_LETTERS_OPEN_NEED_TONES", {
              teamName: wheelState.currentTurnTeamName,
            });
          }
          io.to(`room:${room.code}`).emit("game:magic_wheel:update", wheelState);
          break;
        }
      }
    });

    const handleRevealAllMagicWheelPuzzle = async (roomId: string, roomCode: string) => {
      const wheelState = roomMagicWheels.get(roomId);
      if (!wheelState || !wheelState.currentPuzzle) return;

      const phrase = wheelState.currentPuzzle.secretPhrase;
      wheelState.currentPuzzle.revealedIndices = Array.from({ length: phrase.length }, (_, i) => i);
      wheelState.phase = "ROUND_RECAP";
      wheelState.lastSolveFeedback = {
        teamId: wheelState.currentTurnTeamId,
        teamName: "Chương trình",
        guess: phrase,
        isCorrect: true,
        pointsAwarded: 0,
        correctPhrase: phrase,
        allTeamsEliminated: true,
        timestamp: Date.now(),
      };
      wheelState.lastActionMessage = `📢 CÔNG BỐ ĐÁP ÁN Ô CHỮ: "${phrase}"!`;
      io.to(`room:${roomCode}`).emit("game:magic_wheel:puzzle_solved", {
        teamId: wheelState.currentTurnTeamId,
        teamName: "Chương trình",
        isCorrect: true,
        secretPhrase: phrase,
        roundWonPoints: 0,
      });
      io.to(`room:${roomCode}`).emit("game:magic_wheel:update", wheelState);
    };

    socket.on("admin:magic_wheel:reveal_all", async () => {
      const room = await getAdminRoom(socket);
      if (!room || room.mode !== "MAGIC_WHEEL") return;
      await handleRevealAllMagicWheelPuzzle(room.id, room.code);
    });

    socket.on("magic_wheel:reveal_all", async () => {
      // BUG-11 FIX: Authorization check — chỉ admin/sandbox được reveal all
      const { roomId, roomCode, isAdmin, isSandboxSocket } = await resolveMagicWheelSocketContext();
      if (!roomId || !roomCode || (!isAdmin && !isSandboxSocket)) return;
      await handleRevealAllMagicWheelPuzzle(roomId, roomCode);
    });

    const handleAdvanceMagicWheelRound = async (roomId: string, roomCode: string) => {
      const now = Date.now();
      const lastAdvance = roomLastAdvanceTimestamps.get(roomId) || 0;
      if (now - lastAdvance < 800) {
        return;
      }
      roomLastAdvanceTimestamps.set(roomId, now);

      const wheelState = roomMagicWheels.get(roomId);
      if (!wheelState) return;
      const fullRoom = await prisma.room.findUnique({ where: { id: roomId }, include: { teams: { orderBy: { createdAt: "asc" } } } });
      const teams = fullRoom?.teams || [];
      if (wheelState.currentRound < wheelState.maxRounds) {
        wheelState.temporaryDisplayText = undefined;
        wheelState.temporaryDisplayActive = false;
        setupMagicWheelRoundStage(wheelState, wheelState.currentRound + 1, teams, roomId);
        io.to(`room:${roomCode}`).emit("game:magic_wheel:update", wheelState);
        persistGameStateSnapshot(roomId).catch(() => {});
      }
    };

    socket.on("admin:magic_wheel:advance_round", async () => {
      const room = await getAdminRoom(socket);
      if (!room || room.mode !== "MAGIC_WHEEL") return;
      await handleAdvanceMagicWheelRound(room.id, room.code);
    });

    socket.on("admin:magic_wheel:next_round", async () => {
      const room = await getAdminRoom(socket);
      if (!room || room.mode !== "MAGIC_WHEEL") return;
      await handleAdvanceMagicWheelRound(room.id, room.code);
    });

    socket.on("magic_wheel:next_round", async () => {
      // BUG-11 FIX: Authorization check — chỉ admin/sandbox được chuyển vòng
      const { roomId, roomCode, isAdmin, isSandboxSocket } = await resolveMagicWheelSocketContext();
      if (!roomId || !roomCode || (!isAdmin && !isSandboxSocket)) return;
      await handleAdvanceMagicWheelRound(roomId, roomCode);
    });

    socket.on("magic_wheel:advance_round", async () => {
      // BUG-11 FIX: Authorization check — chỉ admin/sandbox được advance round
      const { roomId, roomCode, isAdmin, isSandboxSocket } = await resolveMagicWheelSocketContext();
      if (!roomId || !roomCode || (!isAdmin && !isSandboxSocket)) return;
      await handleAdvanceMagicWheelRound(roomId, roomCode);
    });

    const handleOpenMagicWheelBoard = async (roomId: string, roomCode: string) => {
      const wheelState = roomMagicWheels.get(roomId);
      if (!wheelState) return;
      wheelState.temporaryDisplayText = undefined;
      wheelState.temporaryDisplayActive = false;

      const curPuzzle = wheelState.currentPuzzle;
      if (curPuzzle?.category && /SAME[\s_-]*LETTER|CÙNG CHỮ CÁI ĐẦU/i.test(curPuzzle.category)) {
        const slCheck = validateSameLetterPhrase(curPuzzle.secretPhrase);
        if (slCheck.valid && slCheck.sameLetter) {
          wheelState.sameLetterChar = slCheck.sameLetter;
        }
      }
      wheelState.boardStage = "BLANK_PHRASE";
      wheelState.lastActionMessage = "⭐ Quản trò mở ô chữ & chủ đề! Bảng ô chữ đang lật mở...";
      io.to(`room:${roomCode}`).emit("game:magic_wheel:update", wheelState);
      persistGameStateSnapshot(roomId).catch(() => {});

      const secretPhrase = wheelState.currentPuzzle?.secretPhrase || "";
      const nonSpaceCharsCount = secretPhrase.replace(/\s+/g, "").length;
      const cutDurationMs = Math.max(1600, nonSpaceCharsCount * 125 + 600);

      setTimeout(() => {
        const cur = roomMagicWheels.get(roomId);
        if (cur && cur.boardStage === "BLANK_PHRASE") {
          cur.boardStage = "READY_CLUE";
          cur.lastActionMessage = `⭐ CHỦ ĐỀ: ${cur.currentPuzzle?.category || "TỔNG HỢP"} — ${cur.currentPuzzle?.clue || ""}`;
          io.to(`room:${roomCode}`).emit("game:magic_wheel:update", cur);
          persistGameStateSnapshot(roomId).catch(() => {});
        }
      }, cutDurationMs);
    };

    const handleSetTemporaryText = async (roomId: string, roomCode: string, text: string) => {
      const wheelState = roomMagicWheels.get(roomId);
      if (!wheelState) return;
      // Cho phép thực hiện giữa 2 thời điểm: sau khi giải xong vòng hiện tại (ROUND_RECAP) và trước khi mở ô chữ vòng kế tiếp (boardStage === EMPTY_56)
      const isAllowed = wheelState.phase === "ROUND_RECAP" || wheelState.boardStage === "EMPTY_56";
      if (!isAllowed) return;

      const trimmed = (text || "").trim().slice(0, 56);
      if (!trimmed) return;

      wheelState.temporaryDisplayText = trimmed;
      wheelState.temporaryDisplayActive = true;
      wheelState.lastActionMessage = `📢 Bảng ô chữ đang hiển thị: "${trimmed}"`;
      io.to(`room:${roomCode}`).emit("game:magic_wheel:update", wheelState);
      persistGameStateSnapshot(roomId).catch(() => {});
    };

    const handleClearTemporaryText = async (roomId: string, roomCode: string) => {
      const wheelState = roomMagicWheels.get(roomId);
      if (!wheelState) return;
      wheelState.temporaryDisplayText = undefined;
      wheelState.temporaryDisplayActive = false;
      io.to(`room:${roomCode}`).emit("game:magic_wheel:update", wheelState);
      persistGameStateSnapshot(roomId).catch(() => {});
    };

    socket.on("admin:magic_wheel:set_temporary_text", async ({ text }: { text: string }) => {
      const room = await getAdminRoom(socket);
      if (!room || room.mode !== "MAGIC_WHEEL") return;
      await handleSetTemporaryText(room.id, room.code, text);
    });

    socket.on("admin:magic_wheel:clear_temporary_text", async () => {
      const room = await getAdminRoom(socket);
      if (!room || room.mode !== "MAGIC_WHEEL") return;
      await handleClearTemporaryText(room.id, room.code);
    });

    socket.on("magic_wheel:set_temporary_text", async ({ text }: { text: string }) => {
      const { roomId, roomCode, isAdmin, isSandboxSocket } = await resolveMagicWheelSocketContext();
      if (!roomId || !roomCode || (!isAdmin && !isSandboxSocket)) return;
      await handleSetTemporaryText(roomId, roomCode, text);
    });

    socket.on("magic_wheel:clear_temporary_text", async () => {
      const { roomId, roomCode, isAdmin, isSandboxSocket } = await resolveMagicWheelSocketContext();
      if (!roomId || !roomCode || (!isAdmin && !isSandboxSocket)) return;
      await handleClearTemporaryText(roomId, roomCode);
    });

    const handleSetDisplayLayout = async (roomId: string, roomCode: string, layout: "AUTO" | "STACKED" | "FOCUS_WHEEL" | "FOCUS_BOARD") => {
      const wheelState = roomMagicWheels.get(roomId);
      if (!wheelState) return;
      wheelState.displayLayoutMode = layout;
      io.to(`room:${roomCode}`).emit("game:magic_wheel:update", wheelState);
      persistGameStateSnapshot(roomId).catch(() => {});
    };

    socket.on("admin:magic_wheel:set_display_layout", async ({ layout }: { layout: "AUTO" | "STACKED" | "FOCUS_WHEEL" | "FOCUS_BOARD" }) => {
      const room = await getAdminRoom(socket);
      if (!room || room.mode !== "MAGIC_WHEEL") return;
      await handleSetDisplayLayout(room.id, room.code, layout);
    });

    socket.on("magic_wheel:set_display_layout" as any, async ({ layout }: any) => {
      const { roomId, roomCode, isAdmin, isSandboxSocket } = await resolveMagicWheelSocketContext();
      if (!roomId || !roomCode || (!isAdmin && !isSandboxSocket)) return;
      await handleSetDisplayLayout(roomId, roomCode, layout);
    });

    socket.on("admin:magic_wheel:open_board", async () => {
      const room = await getAdminRoom(socket);
      if (!room || room.mode !== "MAGIC_WHEEL") return;
      await handleOpenMagicWheelBoard(room.id, room.code);
    });

    socket.on("magic_wheel:open_board", async () => {
      const { roomId, roomCode } = await resolveMagicWheelSocketContext();
      if (!roomId || !roomCode) return;
      await handleOpenMagicWheelBoard(roomId, roomCode);
    });

    socket.on("magic_wheel:set_mode", async (payload: { mode: MagicWheelOperationMode }) => {
      const mode = payload?.mode;
      const { roomId, roomCode } = await resolveMagicWheelSocketContext();
      if (!roomId || !roomCode || !mode) return;
      const wheelState = roomMagicWheels.get(roomId);
      if (!wheelState) return;
      wheelState.operationMode = mode;
      wheelState.lastActionMessage =
        mode === "HOST_ASSISTED"
          ? "🎙️ Đã chuyển sang Mode MC/Admin điều khiển hỗ trợ thí sinh!"
          : "💻 Đã chuyển sang Mode Tự thao tác trên máy tính!";
      io.to(`room:${roomCode}`).emit("game:magic_wheel:update", wheelState);
    });

    socket.on("magic_wheel:set_operation_mode", async (payload: { mode: MagicWheelOperationMode }) => {
      const mode = payload?.mode;
      const { roomId, roomCode } = await resolveMagicWheelSocketContext();
      if (!roomId || !roomCode || !mode) return;
      const wheelState = roomMagicWheels.get(roomId);
      if (!wheelState) return;
      wheelState.operationMode = mode;
      wheelState.lastActionMessage =
        mode === "HOST_ASSISTED"
          ? "🎙️ Đã chuyển sang Mode MC/Admin điều khiển hỗ trợ thí sinh!"
          : "💻 Đã chuyển sang Mode Tự thao tác trên máy tính!";
      io.to(`room:${roomCode}`).emit("game:magic_wheel:update", wheelState);
    });

    socket.on("magic_wheel:judge_solve", async (payload: { isCorrect?: boolean; correct?: boolean }) => {
      const { roomId, roomCode } = await resolveMagicWheelSocketContext();
      if (!roomId || !roomCode) return;
      const wheelState = roomMagicWheels.get(roomId);
      const phrase = wheelState?.currentPuzzle?.secretPhrase || "";
      const verdict = typeof payload?.isCorrect === "boolean" ? payload.isCorrect : Boolean(payload?.correct);
      await executeMagicWheelSolvePuzzle(roomId, roomCode, verdict ? phrase : "(Chấm SAI)", verdict);
    });

    socket.on("magic_wheel:pass_turn", async () => {
      // BUG-11 FIX: Authorization check — chỉ admin/sandbox được pass turn
      const { roomId, roomCode, isAdmin, isSandboxSocket } = await resolveMagicWheelSocketContext();
      if (!roomId || !roomCode || (!isAdmin && !isSandboxSocket)) return;
      const wheelState = roomMagicWheels.get(roomId);
      if (!wheelState) return;
      const fullRoom = await prisma.room.findUnique({ where: { id: roomId }, include: { teams: { orderBy: { createdAt: "asc" } } } });
      if (!fullRoom) return;
      advanceMagicWheelTurnHelper(wheelState, fullRoom.teams);
      wheelState.lastActionMessage = `Quản trò đã đổi lượt sang Đội ${wheelState.currentTurnTeamName}!`;
      io.to(`room:${roomCode}`).emit("game:magic_wheel:update", wheelState);
    });

    socket.on("magic_wheel:quick_reveal", async () => {
      // BUG-11 FIX: Authorization check — chỉ admin/sandbox được quick_reveal
      const { roomId, roomCode, isAdmin, isSandboxSocket } = await resolveMagicWheelSocketContext();
      if (!roomId || !roomCode || (!isAdmin && !isSandboxSocket)) return;
      const wheelState = roomMagicWheels.get(roomId);
      if (!wheelState || !wheelState.currentPuzzle) return;
      const phrase = wheelState.currentPuzzle.secretPhrase;
      const revealed = new Set(wheelState.currentPuzzle.revealedIndices || []);
      for (let i = 0; i < phrase.length; i++) {
        const char = phrase[i];
        if (/[A-ZÀ-Ỹa-zà-ỹ]/i.test(char) && !revealed.has(i)) {
          const normLetter = normalizeVietnameseBaseLetter(char);
          const check = checkLetterInSecretPhrase(phrase, normLetter, wheelState.currentPuzzle.revealedIndices);
          wheelState.currentPuzzle.revealedIndices = check.newRevealedIndices;
          if (!wheelState.guessedLetters.includes(normLetter)) {
            wheelState.guessedLetters.push(normLetter);
          }
          wheelState.lastActionMessage = `Quản trò mở nhanh chữ cái "${normLetter}"!`;
          if (isPuzzleFullyRevealed(phrase, wheelState.currentPuzzle.revealedIndices)) {
            wheelState.mustSolveWithTones = true;
            wheelState.phase = "ACTION_INPUT";
            wheelState.lastActionMessage = generateFlexibleMCCommentary("ALL_LETTERS_OPEN_NEED_TONES", {
              teamName: wheelState.currentTurnTeamName,
            });
          }
          io.to(`room:${roomCode}`).emit("game:magic_wheel:update", wheelState);
          break;
        }
      }
    });

    socket.on("magic_wheel:override_turn", async (payload: { teamId: string }) => {
      const teamId = payload?.teamId;
      const { roomId, roomCode } = await resolveMagicWheelSocketContext();
      if (!roomId || !roomCode || !teamId) return;
      const wheelState = roomMagicWheels.get(roomId);
      if (!wheelState) return;
      const targetTeam = await prisma.team.findUnique({ where: { id: teamId } });
      if (targetTeam) {
        wheelState.currentTurnTeamId = targetTeam.id;
        wheelState.currentTurnTeamName = targetTeam.name;
        if (wheelState.roundStage === "MAIN") {
          wheelState.phase = wheelState.mustSolveWithTones ? "ACTION_INPUT" : "SPIN_WAITING";
        }
        wheelState.selectedSector = undefined;
        wheelState.lastActionMessage = `Admin đã trao lượt cho Đội ${targetTeam.name}!`;
        io.to(`room:${roomCode}`).emit("game:magic_wheel:update", wheelState);
      }
    });

    socket.on("admin:magic_wheel:override_turn", async ({ teamId }) => {
      const room = await getAdminRoom(socket);
      if (!room || room.mode !== "MAGIC_WHEEL") return;
      const wheelState = roomMagicWheels.get(room.id);
      if (!wheelState) return;

      const targetTeam = await prisma.team.findUnique({ where: { id: teamId } });
      if (targetTeam) {
        wheelState.currentTurnTeamId = targetTeam.id;
        wheelState.currentTurnTeamName = targetTeam.name;
        if (wheelState.roundStage === "MAIN") {
          wheelState.phase = wheelState.mustSolveWithTones ? "ACTION_INPUT" : "SPIN_WAITING";
        }
        wheelState.selectedSector = undefined;
        wheelState.lastActionMessage = `Admin đã trao lượt cho Đội ${targetTeam.name}!`;
        io.to(`room:${room.code}`).emit("game:magic_wheel:update", wheelState);
      }
    });

    socket.on("admin:wager:skip_timer", async () => {
      const room = await getAdminRoom(socket);
      if (!room || room.mode !== "WAGER") return;
      const wagerState = roomWagers.get(room.id);
      if (!wagerState || wagerState.phase !== "WAGER_PERIOD") return;

      const wTimer = roomWagerTimers.get(room.id);
      if (wTimer) {
        clearTimeout(wTimer);
        clearInterval(wTimer);
        roomWagerTimers.delete(room.id);
      }

      await assignDefaultWagerTeamIfNone(room.id, wagerState);
      wagerState.phase = "QUESTION_PERIOD";
      wagerState.questionReady = false;
      wagerState.wagerTimeRemaining = 0;
      io.to(`room:${room.code}`).emit("game:wager:update", wagerState);
      scheduleWagerAutoLaunch(io, room.id, room.code);
    });

    socket.on("admin:wager:launch_question", async () => {
      const room = await getAdminRoom(socket);
      if (!room || room.mode !== "WAGER" || room.status !== "PLAYING") return;
      await launchWagerQuestion(io, room.id, room.code);
    });

    socket.on("admin:wager:grant_bailout", async ({ teamId }) => {
      const room = await getAdminRoom(socket);
      if (!room || room.mode !== "WAGER") return;

      const wagerState = roomWagers.get(room.id);
      if (!wagerState) return;

      if (wagerState.currentQuestionBailoutUsed) {
        socket.emit("error", "Chỉ có thể kích hoạt trợ cấp cho 1 đội trong mỗi câu hỏi! Vui lòng đợi câu tiếp theo.");
        return;
      }

      if (!wagerState.bailoutQueue || wagerState.bailoutQueue.length === 0) {
        socket.emit("error", "Hiện không có đội nào trong hàng đợi trợ cấp!");
        return;
      }

      // Check priority: Must grant according to death order (head of queue: team that left earlier)
      const topQueueItem = wagerState.bailoutQueue[0];
      if (topQueueItem.teamId !== teamId) {
        socket.emit("error", `Phải ưu tiên trợ cấp theo thứ tự rời cuộc chơi sớm hơn: Đội ${topQueueItem.teamName} (rời cuộc chơi tại câu ${topQueueItem.questionIndex}) cần được cứu trước!`);
        return;
      }

      const team = await prisma.team.findUnique({ where: { id: teamId } });
      if (!team || team.score > 0) return;

      const config = (room.config as any) || {};
      const bailoutMax = config?.wagerBailoutLimit ?? 1;
      const bailoutInfo = wagerState.teamBailouts?.[teamId] ?? { remaining: bailoutMax, max: bailoutMax };
      if (bailoutInfo.remaining <= 0) {
        socket.emit("error", "Đội này đã hết lượt trợ cấp!");
        return;
      }

      // Quyền trợ cấp:
      // 1. Điểm trợ cấp = điểm đội thấp nhất trong các đội còn sống (score > 0)
      // 2. Còn ít nhất 2 đội còn sống (tính cả đội đã nhận trợ cấp trong câu hỏi hiện tại)
      const allTeams = await prisma.team.findMany({ where: { roomId: room.id } });
      const positiveScores = allTeams.filter((t) => t.score > 0).map((t) => t.score);
      // Đội nhận trợ cấp sau khi cấp sẽ có điểm > 0. Để còn ít nhất 2 đội sống (tính cả đội này),
      // số đội đang có điểm > 0 hiện tại phải >= 1
      if (positiveScores.length < 1) {
        socket.emit("error", "Điều kiện dùng trợ cấp không thỏa mãn: Cần còn ít nhất 2 đội còn sống (tính cả đội nhận trợ cấp)!");
        return;
      }

      const lowestPositiveScore = Math.min(...positiveScores);

      // Reset team's score to lowestPositiveScore (erasing negative, giving fresh start)
      await prisma.team.update({
        where: { id: teamId },
        data: { score: lowestPositiveScore },
      });

      bailoutInfo.remaining--;
      if (!wagerState.teamBailouts) wagerState.teamBailouts = {};
      wagerState.teamBailouts[teamId] = bailoutInfo;

      // Remove from bailout queue
      wagerState.bailoutQueue.shift();
      // Mark current question bailout used
      wagerState.currentQuestionBailoutUsed = true;

      io.to(`room:${room.code}`).emit("game:score:update", [
        { teamId, score: lowestPositiveScore, delta: lowestPositiveScore - team.score },
      ]);
      io.to(`room:${room.code}`).emit("game:wager:bailout_granted", {
        teamId,
        teamName: team.name,
        newScore: lowestPositiveScore,
        bailoutsRemaining: bailoutInfo.remaining,
      });
      io.to(`room:${room.code}`).emit("game:wager:update", wagerState);
    });

    socket.on("admin:wager:set_bailout_limit", async ({ limit }: { limit: number }) => {
      const room = await getAdminRoom(socket);
      if (!room || room.mode !== "WAGER") return;
      const newLimit = Math.max(1, Math.min(10, limit));
      const config = (room.config as any) || {};
      config.wagerBailoutLimit = newLimit;
      await prisma.room.update({
        where: { id: room.id },
        data: { config },
      });

      const wagerState = roomWagers.get(room.id);
      if (wagerState) {
        if (!wagerState.teamBailouts) wagerState.teamBailouts = {};
        const teams = await prisma.team.findMany({ where: { roomId: room.id } });
        teams.forEach((t) => {
          const cur = wagerState.teamBailouts![t.id];
          if (cur) {
            const used = Math.max(0, cur.max - cur.remaining);
            cur.max = newLimit;
            cur.remaining = Math.max(0, newLimit - used);
          } else {
            wagerState.teamBailouts![t.id] = { remaining: newLimit, max: newLimit };
          }
        });
        io.to(`room:${room.code}`).emit("game:wager:update", wagerState);
        const roomState = await buildRoomState(room.id);
        io.to(`room:${room.code}`).emit("room:state", roomState);
      }
    });

    socket.on("admin:room:update_config", async ({ key, value, code }: { key: string; value: any; code?: string }) => {
      const room = await getAdminRoom(socket, code);
      if (!room) return;
      const config = (room.config as any) || {};
      config[key] = value;
      if (key === "matchMaxQuestions") {
        const teams = await prisma.team.findMany({ where: { roomId: room.id } });
        const derived = calculateModeDerivedConfig(room.mode as any, Number(value) || 0, teams.length || 4);
        Object.assign(config, derived);
      }
      await prisma.room.update({
        where: { id: room.id },
        data: { config },
      });
      room.config = config;
      roomCache.set(room.id, room);

      if (key === "wagerMultiplierCap" && room.mode === "WAGER") {
        const wagerState = roomWagers.get(room.id);
        if (wagerState) {
          const rawMult = Number(value) || 2.5;
          const newMult = Math.max(1.0, Math.min(3.0, rawMult));
          const basePts = wagerState.baseQuestionPoints || 20;
          wagerState.wagerMultiplierCap = newMult;
          wagerState.maxBetCap = Math.floor(basePts * newMult);
          io.to(`room:${room.code}`).emit("game:wager:update", wagerState);
        }
      }

      const roomState = await buildRoomState(room.id);
      io.to(`room:${room.code}`).emit("room:state", roomState);
    });

    socket.on("admin:room:update_teams_and_questions", async (payload: any, callback?: any) => {
      try {
        const room = await getAdminRoom(socket, payload?.code);
        if (!room) {
          callback?.({ success: false, error: "Không tìm thấy phòng thi đấu" });
          return;
        }

        if (room.status !== "LOBBY") {
          callback?.({ success: false, error: "Chỉ có thể thay đổi số đội khi đang ở Sảnh chờ trước khi bắt đầu trận đấu" });
          return;
        }

        const newTeamsData = Array.isArray(payload?.teams) ? payload.teams : [];
        const T = newTeamsData.length;
        if (T < 1) {
          callback?.({ success: false, error: "Số đội tối thiểu là 1" });
          return;
        }

        if ((room.mode === "OLYMPIA" || room.mode === "MAGIC_WHEEL") && (T < 2 || T > 8)) {
          callback?.({ success: false, error: `Chế độ ${room.mode === "OLYMPIA" ? "Olympia" : "Vòng quay trí tuệ"} chỉ cho phép từ 2 đến 8 đội/thí sinh!` });
          return;
        }

        const questions = await getRoomQuestions(room.id);
        const bankTotal = questions.filter((q: any) => !q.isTieBreaker).length || questions.length || 1;
        const isTurnBased = ["MYSTERY_QUEST", "WAGER", "BOUNCEBACK", "DICE_RACE", "GRID_CARO"].includes(room.mode);

        if (isTurnBased && T > bankTotal) {
          callback?.({ success: false, error: `Số đội (${T}) không được vượt quá tổng số câu hỏi trong bộ đề (${bankTotal} câu)!` });
          return;
        }

        // Validate and snap question count Q
        let Q = Number(payload?.matchMaxQuestions) || bankTotal;
        if (isTurnBased) {
          const maxQ = Math.max(T, Math.floor(bankTotal / T) * T);
          const turns = Math.max(1, Math.round(Q / T));
          Q = Math.min(maxQ, turns * T);
        } else {
          Q = Math.max(1, Math.min(bankTotal, Q));
        }

        // Update Teams in Database
        const existingTeams = await prisma.team.findMany({
          where: { roomId: room.id },
          include: { players: true },
          orderBy: { createdAt: "asc" },
        });

        // 1. If decreasing teams: unassign players in removed teams and delete teams
        if (T < existingTeams.length) {
          const removedTeams = existingTeams.slice(T);
          const removedIds = removedTeams.map((t) => t.id);
          await prisma.player.updateMany({
            where: { teamId: { in: removedIds } },
            data: { teamId: null },
          });
          await prisma.team.deleteMany({
            where: { id: { in: removedIds } },
          });
        }

        // 2. Update retained teams
        for (let i = 0; i < Math.min(T, existingTeams.length); i++) {
          const tInfo = newTeamsData[i];
          const nameToUse = sanitizePlayerName(tInfo?.name || `Đội ${i + 1}`);
          const colorToUse = tInfo?.color || existingTeams[i].color || "#38bdf8";
          await prisma.team.update({
            where: { id: existingTeams[i].id },
            data: { name: nameToUse, color: colorToUse },
          });
        }

        // 3. If adding new teams
        if (T > existingTeams.length) {
          const initialScore = room.mode === "DICE_RACE" ? 1 : Math.max(0, Number((room.config as any)?.initialTeamScore) || 0);
          for (let i = existingTeams.length; i < T; i++) {
            const tInfo = newTeamsData[i];
            const nameToUse = sanitizePlayerName(tInfo?.name || `Đội ${i + 1}`);
            const colorToUse = tInfo?.color || "#38bdf8";
            await prisma.team.create({
              data: {
                roomId: room.id,
                name: nameToUse,
                color: colorToUse,
                score: initialScore,
              },
            });
          }
        }

        // 4. Update room config
        const config = (typeof room.config === "object" && room.config !== null) ? (room.config as any) : {};
        config.matchMaxQuestions = Q;
        if (payload?.allocationStrategy) {
          config.allocationStrategy = payload.allocationStrategy;
        }
        if (payload?.customDifficultyDistribution) {
          config.customDifficultyDistribution = payload.customDifficultyDistribution;
        }
        const derived = calculateModeDerivedConfig(room.mode as any, Q, T);
        Object.assign(config, derived);

        await prisma.room.update({
          where: { id: room.id },
          data: { config },
        });
        room.config = config;
        roomCache.set(room.id, room);

        const roomState = await buildRoomState(room.id);
        io.to(`room:${room.code}`).emit("room:state", roomState);
        callback?.({ success: true });
      } catch (err: any) {
        console.error("[admin:room:update_teams_and_questions]", err);
        callback?.({ success: false, error: err?.message || "Lỗi khi cập nhật danh sách đội và câu hỏi" });
      }
    });

    socket.on("admin:timer:set", async ({ seconds, code }: { seconds: number; code?: string }) => {
      const room = await getAdminRoom(socket, code);
      if (!room) return;
      const key = `${room.id}:timer`;
      if (roomRemainingTimes.has(key)) {
        const newRemaining = Math.max(1, seconds);
        roomRemainingTimes.set(key, newRemaining);
        const newEndsAt = Date.now() + newRemaining * 1000;
        roomTimerEndsAt.set(room.id, newEndsAt);
        io.to(`room:${room.code}`).emit("game:timer", {
          remaining: newRemaining,
          total: 30,
          endsAt: newEndsAt,
          serverTime: Date.now(),
        });
      }
    });

    socket.on("admin:timer:stop_early", async (payload?: { code?: string }) => {
      const room = await getAdminRoom(socket, payload?.code);
      if (!room || room.status !== "PLAYING") return;
      const activeQ = roomActiveQuestions.get(room.id);
      const questions = await getRoomQuestions(room.id);
      const q =
        (activeQ ? questions.find((item: any) => item.id === activeQ.question.id) || activeQ.question : null) ||
        questions[room.currentQuestion];
      if (q) {
        await finalizeQuestionOnTimeUp(io, room.id, room.code, q.id);
      }
    });

    socket.on("game:answer:stop_early", async ({ questionId, answer }) => {
      const playerId = playerSockets.get(socket.id);
      if (!playerId) return;
      const player = await prisma.player.findUnique({
        where: { id: playerId },
        include: { room: true },
      });
      if (!player?.room || player.room.status !== "PLAYING") return;
      // Normal contestants must NEVER be able to stop question timer early for everyone!
      if (!player.isHost) {
        return;
      }

      if (answer !== undefined) {
        await processAnswerSubmission({
          io,
          roomId: player.room.id,
          questionId,
          playerId,
          teamId: player.teamId ?? undefined,
          answer,
          isAdminOverride: false,
          socket,
        });
      }

      await finalizeQuestionOnTimeUp(io, player.room.id, player.room.code, questionId);
    });

    socket.on("game:answer:finalize", async ({ questionId, answer, teamId }: any) => {
      const playerId = playerSockets.get(socket.id);
      if (!playerId) return;
      const player = await prisma.player.findFirst({
        where: {
          OR: [
            { id: playerId },
            { socketId: socket.id },
          ],
        },
        include: { room: true, team: true },
      });
      if (!player?.room || player.room.status !== "PLAYING") return;

      const room = player.room;
      const qKey = `${room.id}:${questionId}`;

      const sess = socketPlayerSessions.get(socket.id) || playerSessions.get(playerId);
      let effectiveTeamId = teamId || sess?.teamId || player.teamId;
      if (!effectiveTeamId && (playerId.startsWith("p_sb_") || playerId.startsWith("sb_") || player.name.includes("Tester"))) {
        const activeSb = roomSandboxActiveTeam.get(room.id);
        effectiveTeamId = activeSb || null;
        if (!effectiveTeamId && isSandboxRoomEntity(room)) {
          const match = playerId.match(/_t(\d+)/);
          if (match) {
            const rawIdx = parseInt(match[1], 10);
            const teams = await prisma.team.findMany({ where: { roomId: room.id }, orderBy: { createdAt: "asc" } });
            effectiveTeamId = (rawIdx < teams.length ? teams[rawIdx]?.id : undefined) ||
                              (rawIdx >= 1 && rawIdx <= teams.length ? teams[rawIdx - 1]?.id : undefined) ||
                              null;
          }
        }
        if (!effectiveTeamId) {
          const firstTeam = await prisma.team.findFirst({ where: { roomId: room.id }, orderBy: { createdAt: "asc" } });
          effectiveTeamId = firstTeam?.id ?? null;
        }
        if (effectiveTeamId) {
          await prisma.player.update({
            where: { id: player.id },
            data: { teamId: effectiveTeamId },
          }).catch(() => {});
        }
      }

      const actorId = effectiveTeamId || player.id;

      // Turn ownership validation before allowing finalize
      if (room.mode === "BOUNCEBACK") {
        const stealInfo = roomStealBuzzed.get(qKey);
        const primary = roomPrimaryTeams.get(qKey);
        if (stealInfo) {
          if (effectiveTeamId !== stealInfo.teamId && actorId !== stealInfo.teamId && player.id !== stealInfo.playerId) {
            socket.emit("error", "Chỉ đội cướp chuông mới được chốt đáp án!");
            return;
          }
        } else if (primary) {
          if (effectiveTeamId !== primary.teamId && actorId !== primary.teamId) {
            socket.emit("error", "Hiện đang là lượt của đội chính!");
            return;
          }
        }
      } else if (room.mode === "BUZZ") {
        const buzz = roomBuzzFirst.get(qKey);
        if (!buzz || (effectiveTeamId !== buzz.teamId && actorId !== buzz.teamId && player.id !== buzz.playerId)) {
          socket.emit("error", "Chỉ đội bấm chuông đầu tiên mới được chốt đáp án!");
          return;
        }
      } else if (room.mode === "GRID_CARO") {
        const gridState = roomGridCaros.get(room.id);
        if (gridState && effectiveTeamId !== gridState.currentTurnTeamId && actorId !== gridState.currentTurnTeamId) {
          socket.emit("error", "Hiện đang là lượt của đội khác!");
          return;
        }
      } else if (room.mode === "DICE_RACE") {
        const diceState = roomDiceRaces.get(room.id);
        if (diceState && effectiveTeamId !== diceState.currentTurnTeamId && actorId !== diceState.currentTurnTeamId) {
          socket.emit("error", "Hiện đang là lượt của đội khác!");
          return;
        }
      } else if (room.mode === "MYSTERY_QUEST") {
        const questState = roomMysteryQuests.get(room.id);
        const turnTid = questState?.currentTurnTeamId;
        if (questState && (questState.phase !== "QUESTION_ACTIVE" || (effectiveTeamId !== turnTid && actorId !== turnTid))) {
          socket.emit("error", "Hiện đang là lượt thi đấu của đội khác!");
          return;
        }
      }

      if (answer !== undefined) {
        await processAnswerSubmission({
          io,
          roomId: player.room.id,
          questionId,
          playerId,
          teamId: effectiveTeamId ?? undefined,
          answer,
          isAdminOverride: false,
          socket,
        });
      } else {
        await waitForPendingSubmissions(room.id);
      }

      let finSet = roomFinalizedActors.get(qKey);
      if (!finSet) {
        finSet = new Set<string>();
        roomFinalizedActors.set(qKey, finSet);
      }
      finSet.add(actorId);
      if (effectiveTeamId) finSet.add(effectiveTeamId);
      if (playerId) finSet.add(playerId);

      const activeParticipants = await getActiveParticipantsForQuestion(room, questionId);
      const finalizedCount = activeParticipants.filter((id) => finSet?.has(id)).length;
      const totalParticipantsCount = activeParticipants.length;

      io.to(`room:${room.code}`).emit("game:answer:finalized", {
        questionId,
        actorId,
        actorName: player.team?.name || player.name,
        finalizedCount,
        totalParticipantsCount,
      });

      // Human-First Check: Early completion is STRICTLY FORBIDDEN if any human participant has not finalized!
      const hasPendingHumans = await hasUnfinalizedHumanParticipants(room, questionId, finSet);

      // Nếu tất cả người chơi/đội hợp lệ đã chốt đáp án VÀ không còn người chơi thật nào chưa chốt: Kết thúc vòng tính giờ sớm ngay!
      if (!hasPendingHumans && totalParticipantsCount > 0 && finalizedCount >= totalParticipantsCount) {
        const isMcMode = (room.config as any)?.answerMethod === "MC";
        if (isMcMode) {
          // Trong chế độ Trả lời qua MC: MC công bố đáp án hoàn toàn THỦ CÔNG!
          return;
        }

        stopQuestionTimer(room.id);
        const activeQ = roomActiveQuestions.get(room.id);
        io.to(`room:${room.code}`).emit("game:timer", { remaining: 0, total: activeQ?.timeLimit || 30, endsAt: Date.now(), serverTime: Date.now() });
        io.to(`room:${room.code}`).emit("game:timer:expired", { questionId });

        if (room.mode === "BOUNCEBACK") {
          const stealInfo = roomStealBuzzed.get(qKey);
          const primary = roomPrimaryTeams.get(qKey);
          const question = await prisma.question.findUnique({ where: { id: questionId } });

          io.to(`room:${room.code}`).emit("game:early_completed", {
            questionId,
            reason: "ALL_FINALIZED",
            message: "Đội thi đã chốt đáp án sớm!",
          });

          if (stealInfo && (actorId === stealInfo.teamId || actorId === stealInfo.playerId || player.id === stealInfo.playerId || effectiveTeamId === stealInfo.teamId)) {
            const existingAns = await prisma.answer.findFirst({
              where: {
                roomId: room.id,
                questionId,
                OR: [
                  { teamId: stealInfo.teamId },
                  { playerId: stealInfo.playerId },
                  { playerId: player.id },
                ],
              },
              orderBy: { submittedAt: "desc" },
            });
            const ansArr: string[] = existingAns?.answer ? (Array.isArray(existingAns.answer) ? (existingAns.answer as any[]).map(String) : [String(existingAns.answer)]) : [];
            const { isAutoCorrect, answerText } = evaluateAnswerCorrectness(question, ansArr);
            if (activeQ) {
              activeQ.bouncebackAwaitingJudgment = "STEAL";
              activeQ.bouncebackStealAnswer = ansArr;
              activeQ.bouncebackAutoCorrect = isAutoCorrect;
              activeQ.bouncebackAnswerText = answerText;
              io.to(`room:${room.code}`).emit("game:question", activeQ);
            }
            const stealPayload = {
              phase: "STEAL" as const,
              targetTeamId: stealInfo.teamId,
              targetTeamName: stealInfo.teamName,
              answer: ansArr,
              points: roomBouncebackSelectedPoints.get(qKey) ?? 20,
              isAutoCorrect,
              answerText,
            };
            io.to(`room:${room.code}`).emit("game:bounceback:awaiting_judgment", stealPayload);
            io.to(`room:${room.code}:admin`).emit("game:bounceback:awaiting_judgment", stealPayload);
            return;
          } else if (primary && (actorId === primary.teamId || player.id === primary.teamId || effectiveTeamId === primary.teamId || player.teamId === primary.teamId)) {
            const existingAns = await prisma.answer.findFirst({
              where: {
                roomId: room.id,
                questionId,
                OR: [
                  { teamId: primary.teamId },
                  { playerId: player.id },
                ],
              },
              orderBy: { submittedAt: "desc" },
            });
            const ansArr: string[] = existingAns?.answer ? (Array.isArray(existingAns.answer) ? (existingAns.answer as any[]).map(String) : [String(existingAns.answer)]) : [];
            const { isAutoCorrect, answerText } = evaluateAnswerCorrectness(question, ansArr);
            if (activeQ) {
              activeQ.bouncebackAwaitingJudgment = "PRIMARY";
              activeQ.bouncebackPrimaryAnswer = ansArr;
              activeQ.bouncebackAutoCorrect = isAutoCorrect;
              activeQ.bouncebackAnswerText = answerText;
              io.to(`room:${room.code}`).emit("game:question", activeQ);
            }
            const primaryPayload = {
              phase: "PRIMARY" as const,
              targetTeamId: primary.teamId,
              targetTeamName: primary.teamName,
              answer: ansArr,
              points: roomBouncebackSelectedPoints.get(qKey) ?? 20,
              isAutoCorrect,
              answerText,
            };
            io.to(`room:${room.code}`).emit("game:bounceback:awaiting_judgment", primaryPayload);
            io.to(`room:${room.code}:admin`).emit("game:bounceback:awaiting_judgment", primaryPayload);
            return;
          }
        }

        io.to(`room:${room.code}`).emit("game:early_completed", {
          questionId,
          reason: "ALL_FINALIZED",
          message: "Tất cả các đội đã chốt đáp án! Đang kiểm tra kết quả...",
        });
        setTimeout(async () => {
          await finalizeQuestionOnTimeUp(io, room.id, room.code, questionId, true);
        }, 2500);
      }
    });

    socket.on("admin:sandbox:grant:card", async ({ teamId, cardType }) => {
      const room = await getAdminRoom(socket);
      if (!room) return;
      if (room.mode === "MYSTERY_QUEST") {
        socket.emit("error", "Chế độ Hành Trình Bí Ẩn không hỗ trợ thẻ bổ trợ (Power-up)!");
        return;
      }
      if (!isPowerupAllowedForMode(room.mode as any, cardType as any)) {
        socket.emit("error", `Thẻ ${cardType} không được phép sử dụng trong chế độ ${room.mode}!`);
        return;
      }
      await prisma.powerupCard.create({
        data: {
          type: cardType as any,
          ownerType: "TEAM",
          roomId: room.id,
          teamId,
          used: false,
        },
      });
      const state = await buildRoomState(room.id);
      io.to(`room:${room.code}`).emit("room:state", state);
    });

    // ── Tie-Breaker Handlers ─────────────────────────────────────────────────
    socket.on("tie_breaker:buzz", async () => {
      let session = socketPlayerSessions.get(socket.id);
      if (!session) {
        const playerId = playerSockets.get(socket.id);
        if (playerId) {
          const player = await prisma.player.findUnique({
            where: { id: playerId },
            include: { room: true, team: true },
          });
          if (player && player.room && player.teamId) {
            session = {
              playerId: player.id,
              playerName: player.name,
              roomId: player.room.id,
              roomCode: player.room.code,
              teamId: player.teamId,
              teamName: player.team?.name ?? player.name,
              roomMode: player.room.mode as any,
              teamMode: player.room.teamMode as any,
            };
            socketPlayerSessions.set(socket.id, session);
            playerSessions.set(player.id, session);
          }
        }
      }
      if (!session || !session.teamId) return;

      const currentRoomId = session.roomId;
      handleTieBreakerBuzz({
        io,
        roomId: currentRoomId,
        teamId: session.teamId,
        teamName: session.teamName || "Thí sinh",
        playerName: session.playerName || "Thí sinh",
        onGameEnd: async () => {
          const room = await prisma.room.findUnique({ where: { id: currentRoomId } });
          if (!room) return;
          room.status = "FINISHED";
          roomCache.set(room.id, room);
          await prisma.room.update({ where: { id: room.id }, data: { status: "FINISHED", endedAt: new Date() } }).catch(console.error);
          const leaderboard = await buildLeaderboard(room.id);
          io.to(`room:${room.code}`).emit("game:ended", { leaderboard });
          setTimeout(() => cleanupRoomInMemory(currentRoomId), 5000);
        },
      });
    });

    socket.on("tie_breaker:answer", async ({ optionId }: { optionId: string }) => {
      let session = socketPlayerSessions.get(socket.id);
      if (!session || !session.teamId) return;

      const currentRoomId = session.roomId;
      handleTieBreakerAnswer({
        io,
        roomId: currentRoomId,
        teamId: session.teamId,
        optionId,
        onGameEnd: async () => {
          const room = await prisma.room.findUnique({ where: { id: currentRoomId } });
          if (!room) return;
          room.status = "FINISHED";
          roomCache.set(room.id, room);
          await prisma.room.update({ where: { id: room.id }, data: { status: "FINISHED", endedAt: new Date() } }).catch(console.error);
          const leaderboard = await buildLeaderboard(room.id);
          io.to(`room:${room.code}`).emit("game:ended", { leaderboard });
          setTimeout(() => cleanupRoomInMemory(currentRoomId), 5000);
        },
      });
    });

    socket.on("tie_breaker:lucky_pick", async ({ envelopeId }: { envelopeId: number }) => {
      let session = socketPlayerSessions.get(socket.id);
      if (!session || !session.teamId) return;

      const currentRoomId = session.roomId;
      handleTieBreakerLuckyPick({
        io,
        roomId: currentRoomId,
        teamId: session.teamId,
        envelopeId,
        onGameEnd: async () => {
          const room = await prisma.room.findUnique({ where: { id: currentRoomId } });
          if (!room) return;
          room.status = "FINISHED";
          roomCache.set(room.id, room);
          await prisma.room.update({ where: { id: room.id }, data: { status: "FINISHED", endedAt: new Date() } }).catch(console.error);
          const leaderboard = await buildLeaderboard(room.id);
          io.to(`room:${room.code}`).emit("game:ended", { leaderboard });
          setTimeout(() => cleanupRoomInMemory(currentRoomId), 5000);
        },
      });
    });

    socket.on("admin:tie_breaker:advance", async (payload?: { code?: string; action?: "NEXT_QUESTION" | "START_LUCKY_DRAW" | "FORCE_CHAMPION"; winnerTeamId?: string }) => {
      const room = await getAdminRoom(socket, payload?.code);
      if (!room) return;

      const tieState = roomTieBreakers.get(room.id);
      if (!tieState) return;

      const onGameEnd = async () => {
        room.status = "FINISHED";
        roomCache.set(room.id, room);
        await prisma.room.update({ where: { id: room.id }, data: { status: "FINISHED", endedAt: new Date() } }).catch(console.error);
        const leaderboard = await buildLeaderboard(room.id);
        io.to(`room:${room.code}`).emit("game:ended", { leaderboard });
        setTimeout(() => cleanupRoomInMemory(room.id), 5000);
      };

      if (payload?.action === "NEXT_QUESTION") {
        launchTieBreakerQuestion({ io, roomId: room.id, qIndex: tieState.questionIndex + 1, onGameEnd });
      } else if (payload?.action === "START_LUCKY_DRAW") {
        launchTieBreakerLuckyDraw({ io, roomId: room.id, onGameEnd });
      } else if (payload?.action === "FORCE_CHAMPION" && payload.winnerTeamId) {
        tieState.status = "COMPLETED";
        tieState.championTeamId = payload.winnerTeamId;
        const championTeam = tieState.tiedTeams.find((t) => t.id === payload.winnerTeamId);
        tieState.championTeamName = championTeam?.name;
        roomTieBreakers.set(room.id, tieState);
        io.to(`room:${room.code}`).emit("game:tie_breaker:state", tieState);
        setTimeout(async () => {
          await onGameEnd();
        }, 3000);
      }
    });

    socket.on("disconnect", async () => {
      adminSockets.delete(socket.id);
      displaySockets.delete(socket.id);
      const playerId = playerSockets.get(socket.id);
      if (!playerId) return;

      playerSockets.delete(socket.id);
      socketPlayerSessions.delete(socket.id);

      const player = await prisma.player.findUnique({
        where: { id: playerId },
        include: { room: true },
      });
      if (!player) return;

      // If player already reconnected with a newer socket, do NOT mark them offline!
      if (player.socketId && player.socketId !== socket.id) {
        return;
      }

      // Check if player has another active socket in playerSockets
      let activeSocketId: string | null = null;
      for (const [sockId, pId] of playerSockets.entries()) {
        if (pId === playerId && io.sockets.sockets.has(sockId)) {
          activeSocketId = sockId;
          break;
        }
      }

      if (activeSocketId) {
        await prisma.player.update({
          where: { id: playerId },
          data: { socketId: activeSocketId },
        }).catch(() => {});
        return;
      }

      // 30s grace period to allow seamless reconnect over shaky mobile/wifi network without turning offline
      const existingTimer = pendingDisconnects.get(playerId);
      if (existingTimer) clearTimeout(existingTimer);

      const timer = setTimeout(async () => {
        try {
          pendingDisconnects.delete(playerId);

          // Check if player reconnected during the grace period
          let reconnectedSocketId: string | null = null;
          for (const [sockId, pId] of playerSockets.entries()) {
            if (pId === playerId && io.sockets.sockets.has(sockId)) {
              reconnectedSocketId = sockId;
              break;
            }
          }

          if (reconnectedSocketId) {
            await prisma.player.update({
              where: { id: playerId },
              data: { socketId: reconnectedSocketId },
            }).catch(() => {});
            return;
          }

          // Truly disconnected/offline
          await prisma.player.update({
            where: { id: playerId },
            data: { socketId: null },
          }).catch(() => {});

          if (player.room) {
            const roomExists = await prisma.room.findUnique({ where: { id: player.room.id }, select: { id: true } });
            if (roomExists) {
              io.to(`room:${player.room.code}`).emit("player:left", playerId);
              const state = await buildRoomState(player.room.id);
              io.to(`room:${player.room.code}`).emit("room:state", state);
            }
          }
        } catch (err) {
          console.error(`[pendingDisconnects] Error in grace period callback for player ${playerId}:`, err);
        }
      }, 30000);

      pendingDisconnects.set(playerId, timer);
    });
  });
}

// ── Answer Processing (Unified for Device & MC Mode) ─────────────────────────

async function getActiveParticipantsForQuestion(room: any, questionId: string): Promise<string[]> {
  const qKey = `${room.id}:${questionId}`;
  if (room.mode === "BOUNCEBACK") {
    const steal = roomStealBuzzed.get(qKey);
    if (steal) {
      return [steal.teamId || steal.playerId];
    }
    const primary = roomPrimaryTeams.get(qKey);
    return primary ? [primary.teamId] : [];
  }
  if (room.mode === "BUZZ") {
    const buzz = roomBuzzFirst.get(qKey);
    return buzz ? [buzz.teamId || buzz.playerId] : [];
  }
  if (room.mode === "GRID_CARO") {
    const gridState = roomGridCaros.get(room.id);
    return gridState?.currentTurnTeamId ? [gridState.currentTurnTeamId] : [];
  }
  if (room.mode === "DICE_RACE") {
    const diceState = roomDiceRaces.get(room.id);
    return diceState?.currentTurnTeamId ? [diceState.currentTurnTeamId] : [];
  }
  if (room.mode === "MYSTERY_QUEST") {
    const questState = roomMysteryQuests.get(room.id);
    return questState?.currentTurnTeamId ? [questState.currentTurnTeamId] : [];
  }
  if (room.mode === "TOURNAMENT") {
    const tournament = roomTournaments.get(room.id);
    const currentMatch = tournament?.matches.find((m) => m.id === tournament.currentMatchId);
    return [currentMatch?.team1Id, currentMatch?.team2Id].filter(Boolean) as string[];
  }
  // CLASSIC, POWERUP, ELIMINATION, WAGER
  if (room.teamMode === "TEAM") {
    // In ELIMINATION mode, ghost teams (isEliminated: true) are active participants answering for revival stats!
    // They must NOT be excluded, otherwise the question terminates prematurely as soon as surviving teams answer.
    const whereClause: any = { roomId: room.id };
    if (room.mode !== "ELIMINATION") {
      whereClause.isEliminated = false;
    }
    const teams = await prisma.team.findMany({
      where: whereClause,
    });
    return teams.map((t) => t.id);
  } else {
    const players = await prisma.player.findMany({
      where: { roomId: room.id, isHost: false },
    });
    return players.map((p) => p.id);
  }
}

function isPlayerBot(p?: { id?: string | null; name?: string | null } | null): boolean {
  if (!p) return false;
  // Human testers and sandbox players are NEVER bots!
  if (p.id?.startsWith("p_sb_") || p.id?.startsWith("sb_") || p.name?.includes("Tester")) return false;
  if (p.id?.startsWith("bot_")) return true;
  if (p.name?.includes("🤖")) return true;
  if (p.name?.toLowerCase().startsWith("bot ")) return true;
  return false;
}

async function hasUnfinalizedHumanParticipants(
  room: any,
  questionId: string,
  finSet: Set<string>
): Promise<boolean> {
  const activeParticipants = await getActiveParticipantsForQuestion(room, questionId);
  if (activeParticipants.length === 0) return false;

  const players = await prisma.player.findMany({
    where: { roomId: room.id, isHost: false },
    include: { team: true },
  });

  const isSandbox = isSandboxRoomEntity(room);
  const sandboxActiveTeamId = isSandbox ? roomSandboxActiveTeam.get(room.id) : undefined;

  for (const partId of activeParticipants) {
    if (isSandbox && sandboxActiveTeamId && partId === sandboxActiveTeamId) {
      if (!finSet.has(partId)) {
        return true; // The sandbox human tester team has not finalized yet!
      }
      continue;
    }

    const teamPlayers = players.filter((p) => p.teamId === partId);
    if (teamPlayers.length > 0) {
      // It's a team
      const humanPlayers = teamPlayers.filter((p) => {
        if (isPlayerBot(p)) return false;
        if (isSandbox) {
          return (sandboxActiveTeamId === partId) || (!p.id.startsWith("bot_") && !p.name?.includes("🤖") && !!p.socketId);
        }
        return !p.id.startsWith("bot_") && !p.name?.includes("🤖") && !!p.socketId;
      });

      if (humanPlayers.length > 0) {
        // This is a human team
        const teamFinalized = finSet.has(partId);
        const anyHumanFinalized = humanPlayers.some((hp) => finSet.has(hp.id));
        if (!teamFinalized && !anyHumanFinalized) {
          return true; // An active human participant has not finalized!
        }
      }
    } else {
      // It's an individual player
      const p = players.find((pl) => pl.id === partId);
      if (p && !isPlayerBot(p) && (isSandbox || !!p.socketId)) {
        if (!finSet.has(partId)) {
          return true;
        }
      }
    }
  }

  return false;
}

async function processAnswerSubmission(params: {
  io: IO;
  roomId: string;
  questionId: string;
  playerId?: string;
  teamId?: string;
  answer: string | string[];
  clientAnsweredAt?: number;
  isAdminOverride?: boolean;
  socket?: Sock;
}) {
  let pendingSet = roomPendingSubmissions.get(params.roomId);
  if (!pendingSet) {
    pendingSet = new Set<Promise<void>>();
    roomPendingSubmissions.set(params.roomId, pendingSet);
  }
  let resolveTask!: () => void;
  const taskPromise = new Promise<void>((res) => {
    resolveTask = res;
  });
  pendingSet.add(taskPromise);
  try {
    await currentSubmissionStorage.run(taskPromise, async () => {
      await processAnswerSubmissionImpl(params);
    });
  } finally {
    pendingSet.delete(taskPromise);
    resolveTask();
  }
}

async function processAnswerSubmissionImpl({
  io,
  roomId,
  questionId,
  playerId,
  teamId,
  answer,
  clientAnsweredAt,
  isAdminOverride = false,
  socket,
}: {
  io: IO;
  roomId: string;
  questionId: string;
  playerId?: string;
  teamId?: string;
  answer: string | string[];
  clientAnsweredAt?: number;
  isAdminOverride?: boolean;
  socket?: Sock;
}) {
  const room = await prisma.room.findUnique({
    where: { id: roomId },
    include: { teams: true },
  });
  if (!room || room.status !== "PLAYING") return;

  const question = (await getResolvedQuestion(roomId, questionId)) || (await prisma.question.findUnique({ where: { id: questionId } }));
  if (!question) return;
  const qKey = `${room.id}:${questionId}`;

  // Security: Không nhận bài nộp nếu câu hỏi đã được chốt và công bố đáp án
  if (roomQuestionProcessed.has(qKey) && !isAdminOverride) {
    if (socket) {
      socket.emit("error", "Câu hỏi đã được công bố kết quả!");
      const reveal = roomRevealPayloads.get(room.id);
      if (reveal) {
        socket.emit("game:answer:reveal", reveal);
      } else {
        socket.emit("game:question:clear");
      }
    }
    return;
  }

  const activeQ = roomActiveQuestions.get(room.id);
  const isSandboxRoom = isSandboxRoomEntity(room) || socket?.handshake?.query?.sandbox === "1";

  if ((activeQ?.timerPending || !activeQ?.timerStarted) && !isAdminOverride) {
    if (socket) {
      socket.emit("error", "Chưa đến giờ trả lời! Hệ thống chỉ cho phép chọn khi đồng hồ bắt đầu đếm.");
      if (activeQ) socket.emit("game:question", activeQ);
    }
    return;
  }

  // Security: Kiểm tra thời gian hết giờ căn cứ Authoritative trên Server Time (bù trễ mạng 2500ms cho các cú click giây cuối)
  const nowArrival = Date.now();
  const endsAtAuthoritative = activeQ?.endsAt || (roomTimerEndsAt.get(room.id) ?? 0);
  if (endsAtAuthoritative > 0 && !isAdminOverride) {
    if (nowArrival > endsAtAuthoritative + 2500) {
      if (socket) {
        socket.emit("error", "Đã hết thời gian trả lời câu hỏi!");
        socket.emit("game:timer", {
          remaining: 0,
          total: activeQ?.question?.timeLimit ?? 15,
          endsAt: endsAtAuthoritative,
          serverTime: Date.now(),
        });
      }
      return;
    }
  }

  // Check if team is frozen
  if (teamId) {
    const frozenSet = roomFrozenTeams.get(qKey);
    if (frozenSet && frozenSet.has(teamId)) {
      if (socket) {
        socket.emit("error", "Đội của bạn đang bị đóng băng ở câu này nên không thể nộp đáp án!");
        if (activeQ) socket.emit("game:question", activeQ);
      }
      return;
    }
  }

  // Determine correctness via unified robust evaluator
  const evalResult = evaluateAnswerCorrectness(question, answer);
  const isCorrect = evalResult.isAutoCorrect;

  // Mode permissions check (supports both TEAM and INDIVIDUAL mode)
  let effectiveTeamId = teamId;

  if (!effectiveTeamId && playerId) {
    const pRecord = await prisma.player.findFirst({
      where: {
        roomId: room.id,
        OR: [
          { id: playerId },
          { socketId: socket?.id },
        ],
      },
      include: { team: true },
    });
    const activeSb = isSandboxRoom ? roomSandboxActiveTeam.get(room.id) : undefined;
    if (activeSb) {
      effectiveTeamId = activeSb;
      if (socket) {
        const sess = socketPlayerSessions.get(socket.id);
        if (sess) sess.teamId = activeSb;
      }
    } else if (pRecord?.teamId) {
      effectiveTeamId = pRecord.teamId;
      if (socket) {
        const sess = socketPlayerSessions.get(socket.id);
        if (sess) sess.teamId = pRecord.teamId;
      }
    } else if (pRecord?.name?.includes("Tester") || playerId.startsWith("p_sb_") || playerId.startsWith("sb_")) {
      const activeSb = isSandboxRoom ? roomSandboxActiveTeam.get(room.id) : undefined;
      let matchTeamId: string | undefined;
      const match = playerId?.match(/_t(\d+)/);
      if (match && room.teams.length > 0) {
        const rawIdx = parseInt(match[1], 10);
        matchTeamId = (rawIdx < room.teams.length ? room.teams[rawIdx]?.id : undefined) ||
                      (rawIdx >= 1 && rawIdx <= room.teams.length ? room.teams[rawIdx - 1]?.id : undefined);
      }
      effectiveTeamId = activeSb || matchTeamId || room.teams[0]?.id;
      if (effectiveTeamId && pRecord?.id) {
        await prisma.player.update({
          where: { id: pRecord.id },
          data: { teamId: effectiveTeamId },
        }).catch(() => {});
      }
    }
  }

  // Fallback for team modes if effectiveTeamId is still null
  if (!effectiveTeamId && room.teamMode === "TEAM" && room.teams.length > 0) {
    const pRecord = await prisma.player.findFirst({
      where: { roomId: room.id, OR: [{ id: playerId }, { socketId: socket?.id }] },
    });
    if (pRecord?.teamId) {
      effectiveTeamId = pRecord.teamId;
    } else if (isSandboxRoom) {
      const activeSb = roomSandboxActiveTeam.get(room.id);
      const match = playerId?.match(/_t(\d+)/);
      if (match) {
        const rawIdx = parseInt(match[1], 10);
        const teamBy0 = rawIdx < room.teams.length ? room.teams[rawIdx]?.id : undefined;
        const teamBy1 = (rawIdx >= 1 && rawIdx <= room.teams.length) ? room.teams[rawIdx - 1]?.id : undefined;
        effectiveTeamId = activeSb || teamBy0 || teamBy1 || room.teams[0]?.id;
      } else {
        effectiveTeamId = activeSb || room.teams[0]?.id;
      }
    }
  }

  const actorId = effectiveTeamId || playerId;

  if (room.mode === "BOUNCEBACK") {
    const stealInfo = roomStealBuzzed.get(qKey);
    const primary = roomPrimaryTeams.get(qKey);

    if (stealInfo) {
      const isStealActor = (effectiveTeamId && effectiveTeamId === stealInfo.teamId) ||
                           (actorId && actorId === stealInfo.teamId) ||
                           (playerId && (playerId === stealInfo.playerId || playerId === stealInfo.teamId));
      if (!isAdminOverride && !isStealActor) {
        if (socket) {
          socket.emit("error", "Chỉ đội cướp chuông mới được trả lời!");
          if (activeQ) socket.emit("game:question", activeQ);
        }
        return;
      }
    } else if (primary) {
      const isPrimaryActor = (effectiveTeamId && effectiveTeamId === primary.teamId) ||
                             (actorId && actorId === primary.teamId) ||
                             (playerId && playerId === primary.teamId);
      if (!isAdminOverride && !isPrimaryActor) {
        if (socket) {
          socket.emit("error", "Hiện đang là lượt của đội chính!");
          if (activeQ) socket.emit("game:question", activeQ);
        }
        return;
      }
    }
  } else if (room.mode === "BUZZ") {
    const buzz = roomBuzzFirst.get(qKey);
    if (!buzz && !isAdminOverride) {
      if (socket) {
        socket.emit("error", "Chưa có đội nào bấm chuông!");
        if (activeQ) socket.emit("game:question", activeQ);
      }
      return;
    }
    const isBuzzActor = buzz ? ((effectiveTeamId && effectiveTeamId === buzz.teamId) ||
                        (actorId && actorId === buzz.teamId) ||
                        (playerId && (playerId === buzz.playerId || playerId === buzz.teamId))) : false;
    if (!isAdminOverride && !isBuzzActor) {
      if (socket) {
        socket.emit("error", "Chỉ đội bấm chuông đầu tiên mới được trả lời!");
        if (activeQ) socket.emit("game:question", activeQ);
      }
      return;
    }
    if (!isAdminOverride && activeQ?.buzzGraceActive) {
      if (socket) {
        socket.emit("error", "Đang trong 1s đệm chuẩn bị sau khi bấm chuông, vui lòng chờ đồng hồ trả lời bắt đầu!");
      }
      return;
    }
    if (!isAdminOverride && activeQ?.buzzAwaitingReveal) {
      if (socket) {
        socket.emit("error", "Chuông Nhanh chỉ ghi nhận đáp án đầu tiên là đáp án duy nhất!");
        socket.emit("game:question", activeQ);
      }
      return;
    }
  } else if (room.mode === "TOURNAMENT") {
    // Trong TOURNAMENT mode: 2 đội đối đầu 1v1 trả lời tính điểm trận đấu chính thức.
    // Các đội khán giả/chờ lượt/bị loại được phép trả lời thử để tích lũy +10 Điểm Tiên Tri (Oracle Points)!
  } else if (room.mode === "GRID_CARO") {
    const gridState = roomGridCaros.get(room.id);
    const isGridActor = gridState && (actorId === gridState.currentTurnTeamId || effectiveTeamId === gridState.currentTurnTeamId);
    if (gridState && !isGridActor && !isAdminOverride) {
      if (socket) {
        socket.emit("error", "Hiện đang là lượt của đội khác!");
        socket.emit("game:grid:update", gridState);
      }
      return;
    }
  } else if (room.mode === "DICE_RACE") {
    const diceState = roomDiceRaces.get(room.id);
    const isDiceActor = diceState && (actorId === diceState.currentTurnTeamId || effectiveTeamId === diceState.currentTurnTeamId);
    if (diceState && !isDiceActor && !isAdminOverride) {
      if (socket) {
        socket.emit("error", "Hiện đang là lượt của đội khác!");
        socket.emit("game:dice:update", diceState);
      }
      return;
    }
  } else if (room.mode === "MYSTERY_QUEST") {
    const questState = roomMysteryQuests.get(room.id);
    if (questState && questState.phase !== "QUESTION_ACTIVE" && !isAdminOverride) {
      if (socket) {
        socket.emit("error", "Trò chơi đang ở giai đoạn Lật bài bí ẩn, không nhận đáp án câu hỏi!");
        socket.emit("game:mystery:update", questState);
      }
      return;
    }
    const isMysteryActor = questState && (actorId === questState.currentTurnTeamId || effectiveTeamId === questState.currentTurnTeamId);
    if (questState && !isMysteryActor && !isAdminOverride) {
      if (socket) {
        socket.emit("error", `Hiện đang là lượt thi đấu của ${questState.currentTurnTeamName}! Đội bạn vui lòng chú ý theo dõi.`);
        socket.emit("game:mystery:update", questState);
      }
      return;
    }
  } else if (room.mode === "ELIMINATION" && !isAdminOverride) {
    // Eliminated teams act as Ghost teams: they can answer to build Revival momentum!
  }

  const now = Date.now();
  let qStartedAt = roomQuestionStartedAt.get(room.id);
  if (!qStartedAt) {
    if (activeQ?.startedAt) {
      qStartedAt = activeQ.startedAt;
    } else if (roomTimerEndsAt.has(room.id) && activeQ?.timeLimit) {
      qStartedAt = roomTimerEndsAt.get(room.id)! - (activeQ.timeLimit * 1000);
    } else {
      qStartedAt = now;
    }
  }

  let timeSpent = Math.max(300, now - qStartedAt);
  if (
    typeof clientAnsweredAt === "number" &&
    clientAnsweredAt >= qStartedAt &&
    clientAnsweredAt <= now + 200
  ) {
    const claimedTime = clientAnsweredAt - qStartedAt;
    // Chỉ chấp nhận clientAnsweredAt nếu hợp lý (tối thiểu 300ms và không lệch quá 2000ms so với server arrival)
    if (claimedTime >= 300 && (now - clientAnsweredAt) <= 2000) {
      timeSpent = claimedTime;
    }
  }
  const maxAllowedLimitMs = ((activeQ?.timeLimit || question?.timeLimit || 30) * 1000);
  timeSpent = Math.min(timeSpent, maxAllowedLimitMs);

  // Upsert Answer in database: Allows continuous answer switching while timer is running!
  const targetTeamId = effectiveTeamId;
  const targetPlayerId = playerId;

  const isTeamMode = room.teamMode === "TEAM" ||
    room.mode === "BOUNCEBACK" ||
    room.mode === "BUZZ" ||
    room.mode === "GRID_CARO" ||
    room.mode === "DICE_RACE" ||
    room.mode === "MYSTERY_QUEST" ||
    room.mode === "TOURNAMENT" ||
    room.mode === "WAGER";

  // Check if incoming submission is from a human tester/player
  const isTesterPlayer = Boolean(
    playerId?.startsWith("p_sb_") ||
    playerId?.startsWith("sb_") ||
    (socket?.handshake?.query?.sandbox === "1" && !playerId?.startsWith("bot_")) ||
    (isSandboxRoom && !playerId?.startsWith("bot_"))
  );

  // Check if incoming submission is from a bot
  const isBotSender = !isTesterPlayer && (
    isPlayerBot({ id: playerId }) ||
    Boolean(socket?.handshake?.query?.sandbox === "1" && playerId?.startsWith("bot_"))
  );

  // Anti-collision: If a human player is in this team, Bot must NEVER submit or overwrite!
  if (targetTeamId && isBotSender) {
    if (isSandboxRoom && roomSandboxActiveTeam.get(room.id) === targetTeamId) {
      console.log(`[processAnswerSubmission] Ignored bot answer for active sandbox human team ${targetTeamId}`);
      return;
    }
    const teamMembers = await prisma.player.findMany({
      where: { roomId: room.id, teamId: targetTeamId },
    });
    const hasHumanMember = teamMembers.some((m) =>
      !isPlayerBot(m) && (m.socketId || m.name?.includes("Tester") || m.id?.startsWith("p_sb_") || m.id?.startsWith("sb_"))
    );
    if (hasHumanMember) {
      console.log(`[processAnswerSubmission] Ignored bot answer for human-controlled team ${targetTeamId}`);
      return;
    }
  }

  let existingAnswer: any = null;
  if (isTeamMode && targetTeamId) {
    existingAnswer = await prisma.answer.findFirst({
      where: { roomId: room.id, questionId, teamId: targetTeamId },
      orderBy: { submittedAt: "desc" },
    });
  } else if (targetPlayerId) {
    existingAnswer = await prisma.answer.findFirst({
      where: { roomId: room.id, questionId, playerId: targetPlayerId },
      orderBy: { submittedAt: "desc" },
    });
  }

  // If existing answer was submitted by a human, and incoming is a bot, reject bot!
  if (existingAnswer && targetTeamId && isBotSender) {
    const prevSubWasHuman = existingAnswer.playerId && !isPlayerBot({ id: existingAnswer.playerId });
    if (prevSubWasHuman) {
      console.log(`[processAnswerSubmission] Prevented bot from overwriting human answer for team ${targetTeamId}`);
      return;
    }
  }

  // Check if existing answer was submitted by a bot:
  let existingWasBot = false;
  if (existingAnswer?.playerId) {
    if (isPlayerBot({ id: existingAnswer.playerId }) || existingAnswer.playerId.startsWith("bot_")) {
      existingWasBot = true;
    } else {
      const prevPlayer = await prisma.player.findUnique({
        where: { id: existingAnswer.playerId },
        select: { id: true, name: true },
      }).catch(() => null);
      if (prevPlayer && isPlayerBot(prevPlayer)) {
        existingWasBot = true;
      }
    }
  }

  // If a bot submitted earlier, but now a human player/tester is submitting,
  // or if in Sandbox a tester is submitting for a team whose answer was from a bot or another actor,
  // the human MUST override the bot answer (do not block human by bot placeholder submission)!
  const isHumanOverridingBot = !isBotSender && (
    existingWasBot ||
    (isSandboxRoom && (
      existingAnswer?.playerId !== targetPlayerId ||
      roomSandboxActiveTeam.get(room.id) === targetTeamId
    ))
  );

  if (isHumanOverridingBot) {
    console.log(`[processAnswerSubmission] Human player/tester overriding prior bot/placeholder answer for team ${targetTeamId || playerId}`);
  }

  const isUpdate = Boolean(existingAnswer);
  const normalizedAnswer = Array.isArray(answer) ? answer : [answer];

  // 1. BOUNCEBACK Steal Team & BUZZ Mode: Đội bấm chuông chỉ tính MỘT LẦN TRẢ LỜI DUY NHẤT (Admin không thể chỉnh điều đó)!
  const isBouncebackSteal = room.mode === "BOUNCEBACK" && roomStealBuzzed.has(qKey);
  const isBuzzActor = room.mode === "BUZZ" && roomBuzzFirst.has(qKey);
  if ((isBouncebackSteal || isBuzzActor) && existingAnswer && !isAdminOverride && !isHumanOverridingBot) {
    if (socket) socket.emit("error", "Đội bấm chuông chỉ được chọn 1 đáp án duy nhất!");
    return;
  }

  // 2. Chế độ cấu hình tuỳ chỉnh SINGLE_SUBMIT ở các mode khác:
  const config = room.config as any;
  const isSingleSubmitMode = config?.answerSubmissionMode === "SINGLE_SUBMIT";
  if (!isBouncebackSteal && isSingleSubmitMode && existingAnswer && !isAdminOverride && !isHumanOverridingBot) {
    const existingVal = Array.isArray(existingAnswer.answer) ? existingAnswer.answer : [existingAnswer.answer];
    const isSameAnswer = JSON.stringify(existingVal) === JSON.stringify(normalizedAnswer);
    if (!isSameAnswer) {
      if (socket) socket.emit("error", "Chế độ này chỉ cho phép chọn 1 lần duy nhất, bạn đã hoàn thành câu hỏi!");
      return;
    }
  }

  // Verify foreign key integrity before persisting to avoid unhandled database constraint exceptions
  let safePlayerId: string | null = null;
  if (targetPlayerId) {
    const pExists = await prisma.player.findUnique({
      where: { id: targetPlayerId },
      select: { id: true },
    }).catch(() => null);
    if (pExists) {
      safePlayerId = pExists.id;
    } else if (socket?.id) {
      const sockPlayer = await prisma.player.findFirst({
        where: { roomId: room.id, socketId: socket.id },
        select: { id: true },
      }).catch(() => null);
      if (sockPlayer) {
        safePlayerId = sockPlayer.id;
      }
    }
  }

  let safeTeamId: string | null = null;
  if (targetTeamId) {
    const tExists = await prisma.team.findUnique({
      where: { id: targetTeamId },
      select: { id: true },
    }).catch(() => null);
    if (tExists) {
      safeTeamId = tExists.id;
    }
  }

  const subLockKey = `${room.id}:${questionId}:${safeTeamId || safePlayerId || "unknown"}`;
  while (submissionLocks.has(subLockKey)) {
    try {
      await submissionLocks.get(subLockKey);
    } catch {}
  }
  let resolveSubLock!: () => void;
  const subLockPromise = new Promise<void>((res) => { resolveSubLock = res; });
  submissionLocks.set(subLockKey, subLockPromise);

  try {
    // Re-verify if an answer was created by a concurrent teammate while waiting for the lock
    if (!existingAnswer) {
      if (isTeamMode && safeTeamId) {
        existingAnswer = await prisma.answer.findFirst({
          where: { roomId: room.id, questionId, teamId: safeTeamId },
          orderBy: { submittedAt: "desc" },
        });
      } else if (safePlayerId) {
        existingAnswer = await prisma.answer.findFirst({
          where: { roomId: room.id, questionId, playerId: safePlayerId },
          orderBy: { submittedAt: "desc" },
        });
      }
    }

    if (existingAnswer) {
      await prisma.answer.update({
        where: { id: existingAnswer.id },
        data: {
          answer: normalizedAnswer,
          isCorrect: question.type === "ESSAY" ? null : isCorrect,
          timeSpent: isAdminOverride ? 0 : timeSpent,
          submittedAt: new Date(),
          teamId: safeTeamId ?? existingAnswer.teamId,
          playerId: safePlayerId ?? existingAnswer.playerId,
        },
      });
      if (safeTeamId) {
        await prisma.answer.deleteMany({
          where: {
            roomId: room.id,
            questionId,
            teamId: safeTeamId,
            id: { not: existingAnswer.id },
          },
        }).catch(() => {});
      }
    } else {
      await prisma.answer.create({
        data: {
          roomId: room.id,
          questionId,
          playerId: safePlayerId,
          teamId: safeTeamId,
          answer: normalizedAnswer,
          isCorrect: question.type === "ESSAY" ? null : isCorrect,
          pointsAwarded: 0,
          timeSpent: isAdminOverride ? 0 : timeSpent,
        },
      });
    }
  } catch (err: any) {
    console.error("[processAnswerSubmission] Error persisting answer:", err?.message);
    if (err?.code === "P2003" || err?.message?.includes("foreign key")) {
      try {
        await prisma.answer.create({
          data: {
            roomId: room.id,
            questionId,
            playerId: null,
            teamId: safeTeamId,
            answer: normalizedAnswer,
            isCorrect: question.type === "ESSAY" ? null : isCorrect,
            pointsAwarded: 0,
            timeSpent: isAdminOverride ? 0 : timeSpent,
          },
        });
      } catch (innerErr) {
        console.error("[processAnswerSubmission] Fallback create failed:", innerErr);
      }
    }
  } finally {
    submissionLocks.delete(subLockKey);
    resolveSubLock();
  }

  // 1. Send positive acknowledgment (Ack) to the submitting player
  if (socket) {
    socket.emit("game:answer:ack", {
      questionId,
      answer: normalizedAnswer,
      isUpdate,
      success: true,
    });
  }

  // 2. Broadcast live answer notification to Admin Host dashboard and room
  const cachedRoom = roomCache.get(room.id);
  const playerObj = playerId
    ? (cachedRoom?.players?.find((p: any) => p.id === playerId) || (await prisma.player.findUnique({ where: { id: playerId } }).catch(() => null)))
    : null;
  const teamObj = effectiveTeamId
    ? (cachedRoom?.teams?.find((t: any) => t.id === effectiveTeamId) || (await prisma.team.findUnique({ where: { id: effectiveTeamId } }).catch(() => null)))
    : null;

  const answerReceivedPayload = {
    teamId: effectiveTeamId,
    playerId,
    playerName: playerObj?.name || "Thí sinh",
    teamName: teamObj?.name,
    questionId,
    answer: normalizedAnswer,
    isUpdate,
  };
  io.to(`room:${room.code}:admin`).emit("game:answer:received", answerReceivedPayload);
  if (isAdminOverride) {
    io.to(`room:${room.code}`).emit("game:answer:applied", {
      teamId: effectiveTeamId,
      playerId,
      questionId,
      answer: normalizedAnswer,
    });
  }
  // Note: do NOT broadcast game:answer:received to the full room (player clients).
  // Only admins need to see live answer notifications. Broadcasting to players can
  // cause unintended cross-device state contamination.

  // 3. Nếu là Đội cướp chuông Bounceback: Chốt ngay lập tức và chuyển sang MC phán quyết
  if (isBouncebackSteal && !isAdminOverride) {
    stopQuestionTimer(room.id);
    const stealInfo = roomStealBuzzed.get(qKey);
    const activeQ = roomActiveQuestions.get(room.id);
    const { isAutoCorrect, answerText } = evaluateAnswerCorrectness(question, normalizedAnswer);

    io.to(`room:${room.code}`).emit("game:early_completed", {
      questionId,
      reason: "ALL_SUBMITTED",
      message: "Đội cướp chuông đã chốt đáp án duy nhất!",
    });
    io.to(`room:${room.code}`).emit("game:timer", { remaining: 0, total: activeQ?.timeLimit || 30, endsAt: Date.now(), serverTime: Date.now() });
    io.to(`room:${room.code}`).emit("game:timer:expired", { questionId });

    if (activeQ) {
      activeQ.bouncebackAwaitingJudgment = "STEAL";
      activeQ.bouncebackStealAnswer = normalizedAnswer;
      activeQ.bouncebackAutoCorrect = isAutoCorrect;
      activeQ.bouncebackAnswerText = answerText;
      io.to(`room:${room.code}`).emit("game:question", activeQ);
    }
    io.to(`room:${room.code}`).emit("game:bounceback:awaiting_judgment", {
      phase: "STEAL",
      targetTeamId: stealInfo?.teamId || "",
      targetTeamName: stealInfo?.teamName || "",
      answer: normalizedAnswer,
      points: roomBouncebackSelectedPoints.get(qKey) ?? 20,
      isAutoCorrect,
      answerText,
    });
    return;
  }

  // 3b. Nếu là Đội chính Bounceback trong chế độ bấm 1 lần: Chốt đáp án và chuyển sang MC phán quyết
  if (room.mode === "BOUNCEBACK" && !isBouncebackSteal && isSingleSubmitMode && !isAdminOverride) {
    stopQuestionTimer(room.id);
    const primary = roomPrimaryTeams.get(qKey);
    const activeQ = roomActiveQuestions.get(room.id);
    const { isAutoCorrect, answerText } = evaluateAnswerCorrectness(question, normalizedAnswer);

    io.to(`room:${room.code}`).emit("game:early_completed", {
      questionId,
      reason: "ALL_SUBMITTED",
      message: "Đội chính đã chốt đáp án (1 lần duy nhất)!",
    });
    io.to(`room:${room.code}`).emit("game:timer", { remaining: 0, total: activeQ?.timeLimit || 30, endsAt: Date.now(), serverTime: Date.now() });
    io.to(`room:${room.code}`).emit("game:timer:expired", { questionId });

    if (activeQ) {
      activeQ.bouncebackAwaitingJudgment = "PRIMARY";
      activeQ.bouncebackPrimaryAnswer = normalizedAnswer;
      activeQ.bouncebackAutoCorrect = isAutoCorrect;
      activeQ.bouncebackAnswerText = answerText;
      io.to(`room:${room.code}`).emit("game:question", activeQ);
    }
    io.to(`room:${room.code}`).emit("game:bounceback:awaiting_judgment", {
      phase: "PRIMARY",
      targetTeamId: primary?.teamId || "",
      targetTeamName: primary?.teamName || "",
      answer: normalizedAnswer,
      points: roomBouncebackSelectedPoints.get(qKey) ?? 20,
      isAutoCorrect,
      answerText,
    });
    return;
  }

  // 3c. Nếu là BUZZ mode: khi đội bấm chuông nộp đáp án trên thiết bị
  if (room.mode === "BUZZ" && !isAdminOverride) {
    stopQuestionTimer(room.id);
    const { isAutoCorrect } = evaluateAnswerCorrectness(question, normalizedAnswer);
    if (question.type !== "ESSAY") {
      if (activeQ) {
        activeQ.buzzAwaitingReveal = true;
        io.to(`room:${room.code}`).emit("game:question", activeQ);
      }
      io.to(`room:${room.code}`).emit("game:buzz:answered", {
        teamId: targetTeamId || playerId,
        answer: normalizedAnswer,
      });

      if (roomBuzzAutoRevealTimers.has(qKey)) {
        clearTimeout(roomBuzzAutoRevealTimers.get(qKey)!);
        roomBuzzAutoRevealTimers.delete(qKey);
      }

      // Tự động công bố đáp án sau 2s (hoặc MC có thể bấm thủ công ngay lập tức)
      const autoRevTimer = setTimeout(async () => {
        roomBuzzAutoRevealTimers.delete(qKey);
        await finalizeBuzzAnswer(io, room.id, room.code, questionId, isAutoCorrect);
      }, 2000);
      roomBuzzAutoRevealTimers.set(qKey, autoRevTimer);
      return;
    }
  }

  // 4. Ghi nhận actor này đã nộp ít nhất 1 lần
  const actorKey = targetTeamId || targetPlayerId;
  if (actorKey) {
    let subSet = roomSubmittedActors.get(qKey);
    if (!subSet) {
      subSet = new Set<string>();
      roomSubmittedActors.set(qKey, subSet);
    }
    subSet.add(actorKey);
  }

  // 5. Smart Auto-Complete: Kiểm tra nếu tất cả thí sinh/đội hợp lệ đã nộp bài đầy đủ
  if (!isAdminOverride) {
    const isMcMode = (room.config as any)?.answerMethod === "MC";
    const subBehavior = (room.config as any)?.answerSubmissionMode || (room.config as any)?.submissionBehavior || "ALLOW_CHANGE";

    // Khi chọn chế độ MC trả lời: MC chọn đáp án và công bố đáp án hoàn toàn thủ công, không tự động kết thúc!
    if (!isMcMode && subBehavior === "SINGLE_SUBMIT") {
      const activeParticipants = await getActiveParticipantsForQuestion(room, questionId);
      const subSet = roomSubmittedActors.get(qKey) || new Set<string>();
      const hasPendingHumans = await hasUnfinalizedHumanParticipants(room, questionId, subSet);
      if (!hasPendingHumans && activeParticipants.length > 0 && activeParticipants.every((id) => subSet.has(id))) {
        stopQuestionTimer(room.id);
        const activeQ = roomActiveQuestions.get(room.id);
        io.to(`room:${room.code}`).emit("game:timer", { remaining: 0, total: activeQ?.timeLimit || 30, endsAt: Date.now(), serverTime: Date.now() });
        io.to(`room:${room.code}`).emit("game:timer:expired", { questionId });
        io.to(`room:${room.code}`).emit("game:early_completed", {
          questionId,
          reason: "ALL_SUBMITTED",
          message: "Tất cả các đội đã hoàn thành chọn đáp án! Đang chuẩn bị công bố đáp án...",
        });
        setTimeout(async () => {
          await finalizeQuestionOnTimeUp(io, room.id, room.code, questionId, true);
        }, 2500);
      }
    }
  }
}

// ── BUZZ Mode Helpers ─────────────────────────────────────────────────────────

async function openBuzzWindow(io: IO, roomId: string, roomCode: string, questionId: string, customDurationMs?: number) {
  const qKey = `${roomId}:${questionId}`;
  if (roomBuzzWindowTimers.has(qKey)) {
    clearTimeout(roomBuzzWindowTimers.get(qKey)!);
    roomBuzzWindowTimers.delete(qKey);
  }

  let remainingMs = customDurationMs ?? roomBuzzWindowRemaining.get(qKey);
  if (remainingMs === undefined || remainingMs <= 100) {
    remainingMs = 5000;
  }
  roomBuzzWindowRemaining.set(qKey, remainingMs);

  const attempts = roomBuzzAttemptOrder.get(qKey) || [];
  let totalActors = roomTotalActorsCache.get(roomId);
  if (totalActors === undefined) {
    const room = await prisma.room.findUnique({ where: { id: roomId }, select: { teamMode: true } });
    const isTeamMode = room?.teamMode === "TEAM";
    totalActors = isTeamMode
      ? await prisma.team.count({ where: { roomId } })
      : await prisma.player.count({ where: { roomId } });
    roomTotalActorsCache.set(roomId, totalActors);
  }
  const disqSet = roomBuzzDisqualified.get(qKey) || new Set<string>();
  const maxAttempts = totalActors <= 2 ? 2 : 3;
  const eligibleCount = Math.max(0, totalActors - disqSet.size);

  if (attempts.length >= maxAttempts || eligibleCount === 0) {
    roomBuzzUnlocked.set(qKey, false);
    const currQ = roomActiveQuestions.get(roomId);
    if (currQ) {
      currQ.buzzUnlocked = false;
      currQ.buzzWindowActive = false;
      io.to(`room:${roomCode}`).emit("game:question", currQ);
    }
    io.to(`room:${roomCode}`).emit("game:buzz:closed");
    await revealCurrentAnswer(io, roomId, roomCode, questionId);
    return;
  }

  const nextAttemptNum = attempts.length + 1;
  const nextMultiplier = nextAttemptNum === 1 ? 1.5 : nextAttemptNum === 2 ? 1.0 : 0.5;

  roomBuzzUnlocked.set(qKey, true);
  roomBuzzWindowOpenedAt.set(qKey, Date.now());
  const endsAt = Date.now() + remainingMs;
  roomBuzzWindowEndsAt.set(qKey, endsAt);

  const activeQ = roomActiveQuestions.get(roomId);
  if (activeQ) {
    activeQ.buzzUnlocked = true;
    activeQ.buzzWindowActive = true;
    activeQ.buzzWindowEndsAt = endsAt;
    activeQ.buzzAttemptNumber = nextAttemptNum;
    activeQ.buzzMaxAttempts = maxAttempts;
    activeQ.buzzMultiplier = nextMultiplier;
    activeQ.buzzDisqualifiedTeamIds = Array.from(disqSet);
    activeQ.buzzedTeamId = undefined;
    activeQ.buzzedTeamName = undefined;
    activeQ.buzzedBy = undefined;
    activeQ.buzzGraceActive = false;
    activeQ.buzzAwaitingReveal = false;
    activeQ.buzzAnsweringActive = false;
    io.to(`room:${roomCode}`).emit("game:question", activeQ);
  }

  io.to(`room:${roomCode}`).emit("game:buzz:unlocked", {
    remainingSeconds: Math.ceil(remainingMs / 1000),
    attemptNumber: nextAttemptNum,
    maxAttempts,
    multiplier: nextMultiplier,
    endsAt,
  });

  const timer = setTimeout(async () => {
    roomBuzzWindowTimers.delete(qKey);
    roomBuzzUnlocked.set(qKey, false);
    roomBuzzWindowRemaining.set(qKey, 0);

    const currQ = roomActiveQuestions.get(roomId);
    if (currQ) {
      currQ.buzzUnlocked = false;
      currQ.buzzWindowActive = false;
      io.to(`room:${roomCode}`).emit("game:question", currQ);
    }
    io.to(`room:${roomCode}`).emit("game:buzz:closed");
    await revealCurrentAnswer(io, roomId, roomCode, questionId);
  }, remainingMs + 350);

  roomBuzzWindowTimers.set(qKey, timer);
}

async function finalizeBuzzAnswer(
  io: IO,
  roomId: string,
  roomCode: string,
  questionId: string,
  overrideIsCorrect?: boolean
) {
  const qKey = `${roomId}:${questionId}`;
  stopQuestionTimer(roomId);
  await waitForPendingSubmissions(roomId);

  const room = await prisma.room.findUnique({ where: { id: roomId }, include: { teams: true } });
  const dbQuestion = await prisma.question.findUnique({ where: { id: questionId } });
  const question = await getResolvedQuestion(roomId, questionId, dbQuestion);
  if (!room || !question) return;

  const buzz = roomBuzzFirst.get(qKey);
  const effTeamId = buzz?.teamId;
  if (!effTeamId) {
    await revealCurrentAnswer(io, roomId, roomCode, questionId);
    return;
  }

  const existingAns = await prisma.answer.findFirst({
    where: { roomId, questionId, teamId: effTeamId },
  });

  let isCorrect = false;
  if (typeof overrideIsCorrect === "boolean") {
    isCorrect = overrideIsCorrect;
  } else if (existingAns && typeof existingAns.isCorrect === "boolean") {
    isCorrect = existingAns.isCorrect;
  }

  const attemptNum = buzz.attemptNumber || 1;
  const buzzMultiplier = buzz.multiplier || (attemptNum === 1 ? 1.5 : attemptNum === 2 ? 1.0 : 0.5);

  const teamCardsMap = roomQuestionTeamCards.get(qKey);
  const activeCards = teamCardsMap?.get(effTeamId) || [];
  let cardMultiplier = 1;
  if (activeCards.some((c) => c.type === "DOUBLE" || c.type === "SCORE_X2")) cardMultiplier = 2;

  let points = 0;
  if (isCorrect) {
    points = Math.round(question.points * buzzMultiplier * cardMultiplier);
  } else {
    // Trả lời sai bị trừ 50% điểm câu hỏi (-5đ, -10đ, -15đ)
    points = -Math.floor(question.points * 0.5);
  }

  if (existingAns) {
    await prisma.answer.update({
      where: { id: existingAns.id },
      data: { pointsAwarded: points, isCorrect },
    });
  } else {
    await prisma.answer.create({
      data: {
        roomId,
        questionId,
        teamId: effTeamId,
        playerId: buzz.playerId,
        answer: [],
        isCorrect,
        pointsAwarded: points,
        timeSpent: 0,
      },
    });
  }

  if (isCorrect) {
    roomQuestionProcessed.add(qKey);
    roomBuzzUnlocked.set(qKey, false);

    if (points > 0) {
      // BUG-G1-01 FIX: Hỗ trợ cả cá nhân (Player) và Đội (Team) khi trả lời đúng ở mode BUZZ
      const pPlayer = await prisma.player.findUnique({ where: { id: effTeamId } }).catch(() => null);
      if (pPlayer) {
        const pRes = await applyScoreDeltaToPlayer(effTeamId, points);
        io.to(`room:${roomCode}`).emit("game:score:update", [
          { playerId: effTeamId, score: pRes.newScore, delta: pRes.effectiveDelta },
        ]);
      } else {
        const tRes = await applyScoreDeltaToTeam(effTeamId, points);
        io.to(`room:${roomCode}`).emit("game:score:update", [
          { teamId: effTeamId, score: tRes.newScore, delta: tRes.effectiveDelta },
        ]);
      }
    }

    await revealCurrentAnswer(io, roomId, roomCode, questionId);
  } else {
    // Đội sai: Bị trừ 50% điểm câu hỏi và bị loại khỏi câu hỏi này
    if (points !== 0) {
      const pPlayer = await prisma.player.findUnique({ where: { id: effTeamId } }).catch(() => null);
      if (pPlayer) {
        const pRes = await applyScoreDeltaToPlayer(effTeamId, points);
        io.to(`room:${roomCode}`).emit("game:score:update", [
          { playerId: effTeamId, score: pRes.newScore, delta: pRes.effectiveDelta },
        ]);
      } else {
        const tRes = await applyScoreDeltaToTeam(effTeamId, points);
        io.to(`room:${roomCode}`).emit("game:score:update", [
          { teamId: effTeamId, score: tRes.newScore, delta: tRes.effectiveDelta },
        ]);
      }
    }

    let disqSet = roomBuzzDisqualified.get(qKey);
    if (!disqSet) {
      disqSet = new Set<string>();
      roomBuzzDisqualified.set(qKey, disqSet);
    }
    disqSet.add(effTeamId);

    // Giải phóng lượt buzz hiện tại
    roomBuzzFirst.delete(qKey);
    const activeQ = roomActiveQuestions.get(roomId);
    if (activeQ) {
      activeQ.buzzGraceActive = false;
      activeQ.buzzAwaitingReveal = false;
      activeQ.buzzAnsweringActive = false;
    }

    const attempts = roomBuzzAttemptOrder.get(qKey) || [];
    const isTeamMode = room.teamMode === "TEAM";
    const totalActors = isTeamMode
      ? await prisma.team.count({ where: { roomId } })
      : await prisma.player.count({ where: { roomId } });
    const maxAttempts = totalActors <= 2 ? 2 : 3;
    const eligibleCount = Math.max(0, totalActors - disqSet.size);

    // Theo yêu cầu người dùng: Mỗi lần mở chuông lại cho lượt mới (lần 2, lần 3) đều được cấp một cửa sổ chuông 5 giây mới (5s)!
    const freshWindowMs = 5000;
    roomBuzzWindowRemaining.set(qKey, freshWindowMs);

    if (attempts.length < maxAttempts && eligibleCount > 0) {
      io.to(`room:${roomCode}`).emit("game:buzz:wrong_attempt", {
        teamId: effTeamId,
        teamName: buzz.teamName,
        attemptNumber: attemptNum,
        maxAttempts,
        remainingSeconds: 5,
        canRetry: true,
        disqualifiedTeamIds: Array.from(disqSet),
      });

      // User requirement: nếu sai sẽ chờ thêm 1s rồi mới mở lại chuông cho các đội khác bấm
      setTimeout(async () => {
        await openBuzzWindow(io, roomId, roomCode, questionId, freshWindowMs);
      }, 1000);
    } else {
      // Hết số lần bấm tối đa hoặc hết đội -> Chốt kết thúc câu và hiện đáp án
      roomQuestionProcessed.add(qKey);
      roomBuzzUnlocked.set(qKey, false);
      io.to(`room:${roomCode}`).emit("game:buzz:closed");
      await revealCurrentAnswer(io, roomId, roomCode, questionId);
    }
  }
}

async function finalizeTournamentQuestion(io: IO, roomId: string, roomCode: string, questionId: string) {
  await waitForPendingSubmissions(roomId);
  const qKey = `${roomId}:${questionId}`;
  if (roomQuestionProcessed.has(qKey)) return;
  roomQuestionProcessed.add(qKey);

  const tournament = roomTournaments.get(roomId);
  const room = await prisma.room.findUnique({
    where: { id: roomId },
    include: { teams: { include: { players: true } } },
  });
  const dbQuestion = await prisma.question.findUnique({ where: { id: questionId } });
  const question = await getResolvedQuestion(roomId, questionId, dbQuestion);
  if (!tournament || !room || !question) return;

  const currentMatch = tournament.matches.find((m) => m.id === tournament.currentMatchId);
  if (!currentMatch) return;

  const isSandboxRoom = isSandboxRoomEntity(room);

  const t1Ans = currentMatch.team1Id
    ? await prisma.answer.findFirst({
        where: { roomId, questionId, teamId: currentMatch.team1Id },
        orderBy: { submittedAt: "desc" },
      })
    : null;
  const t2Ans = currentMatch.team2Id
    ? await prisma.answer.findFirst({
        where: { roomId, questionId, teamId: currentMatch.team2Id },
        orderBy: { submittedAt: "desc" },
      })
    : null;

  const scoreUpdates: ScoreUpdate[] = [];

  const team1Obj = room.teams.find((t) => t.id === currentMatch.team1Id);
  const team2Obj = room.teams.find((t) => t.id === currentMatch.team2Id);
  const team1HasHuman = team1Obj?.players?.some((p) => !isPlayerBot(p)) ?? true;
  const team2HasHuman = team2Obj?.players?.some((p) => !isPlayerBot(p)) ?? true;

  const timeLimitSec = question.timeLimit || 20;
  const qStartedAt = roomQuestionStartedAt.get(roomId) || Date.now();

  // 1. Tính điểm % thời gian cho Đội 1 (Time-decay Speed Scoring: 50% - 100%)
  if (t1Ans && t1Ans.isCorrect && currentMatch.team1Id && (isSandboxRoom || team1HasHuman)) {
    const spentMs = t1Ans.timeSpent || (t1Ans.submittedAt ? t1Ans.submittedAt.getTime() - qStartedAt : 2000);
    const remainingSec = Math.max(0, (timeLimitSec * 1000 - spentMs) / 1000);
    const speedFactor = 0.5 + 0.5 * (remainingSec / timeLimitSec);

    const activeCards1 = roomQuestionTeamCards.get(qKey)?.get(currentMatch.team1Id) || [];
    const mult1 = activeCards1.some((c) => c.type === "SCORE_X2" || c.type === "DOUBLE") ? 2 : 1;

    const earnedPoints = Math.round(question.points * Math.min(1, Math.max(0.5, speedFactor)) * mult1);
    currentMatch.team1Score += earnedPoints;
    const tRes = await applyScoreDeltaToTeam(currentMatch.team1Id, earnedPoints);
    scoreUpdates.push({ teamId: currentMatch.team1Id, score: tRes.newScore, delta: tRes.effectiveDelta });
  }

  // 2. Tính điểm % thời gian cho Đội 2 (Time-decay Speed Scoring: 50% - 100%)
  if (t2Ans && t2Ans.isCorrect && currentMatch.team2Id && (isSandboxRoom || team2HasHuman)) {
    const spentMs = t2Ans.timeSpent || (t2Ans.submittedAt ? t2Ans.submittedAt.getTime() - qStartedAt : 2000);
    const remainingSec = Math.max(0, (timeLimitSec * 1000 - spentMs) / 1000);
    const speedFactor = 0.5 + 0.5 * (remainingSec / timeLimitSec);

    const activeCards2 = roomQuestionTeamCards.get(qKey)?.get(currentMatch.team2Id) || [];
    const mult2 = activeCards2.some((c) => c.type === "SCORE_X2" || c.type === "DOUBLE") ? 2 : 1;

    const earnedPoints = Math.round(question.points * Math.min(1, Math.max(0.5, speedFactor)) * mult2);
    currentMatch.team2Score += earnedPoints;
    const tRes = await applyScoreDeltaToTeam(currentMatch.team2Id, earnedPoints);
    scoreUpdates.push({ teamId: currentMatch.team2Id, score: tRes.newScore, delta: tRes.effectiveDelta });
  }

  // 3. Chấm điểm Trả Lời Thử cho Khán Giả (+10 Điểm Tiên Tri cho mỗi câu đúng)
  const spectatorAnswers = await prisma.answer.findMany({
    where: {
      roomId,
      questionId,
      teamId: { notIn: [currentMatch.team1Id, currentMatch.team2Id].filter(Boolean) as string[] },
    },
    orderBy: { submittedAt: "desc" },
  });

  let oracleUpdated = false;
  tournament.oracleScores = tournament.oracleScores || {};
  for (const sAns of spectatorAnswers) {
    if (sAns.isCorrect && sAns.teamId) {
      tournament.oracleScores[sAns.teamId] = (tournament.oracleScores[sAns.teamId] || 0) + 10;
      oracleUpdated = true;
    }
  }

  currentMatch.currentQuestionInMatch++;

  // 4. Kiểm tra hoàn thành trận đấu hoặc Sudden Death
  if (currentMatch.currentQuestionInMatch >= currentMatch.totalQuestionsInMatch) {
    if (currentMatch.team1Score === currentMatch.team2Score && currentMatch.team1Id && currentMatch.team2Id) {
      // Sudden Death: Hai đội hòa điểm ở vòng knockout -> tự động thêm 1 câu hỏi phụ 1v1
      currentMatch.totalQuestionsInMatch += 1;
      currentMatch.isTieBreaker = true;
    } else {
      currentMatch.status = "COMPLETED";
      currentMatch.isTieBreaker = false;
      const winnerId = currentMatch.team1Score > currentMatch.team2Score ? currentMatch.team1Id : currentMatch.team2Id;
      const winnerName = currentMatch.team1Score > currentMatch.team2Score ? currentMatch.team1Name : currentMatch.team2Name;
      currentMatch.winnerTeamId = winnerId;

      currentMatch.recap = {
        team1Score: currentMatch.team1Score,
        team2Score: currentMatch.team2Score,
        winnerId,
        winnerName: winnerName || "?",
      };
      tournament.activeRecapMatchId = currentMatch.id;
      tournament.recapCountdownSeconds = 8;

      if (currentMatch.id === "FINAL") {
        tournament.championTeamId = winnerId;
        tournament.championTeamName = winnerName;
      } else {
        const nextMatch = tournament.matches.find(
          (m) => m.roundIndex === currentMatch.roundIndex + 1 && (!m.team1Id || !m.team2Id)
        );
        if (nextMatch) {
          if (!nextMatch.team1Id) {
            nextMatch.team1Id = winnerId;
            nextMatch.team1Name = winnerName;
            nextMatch.team1Color = winnerId === currentMatch.team1Id ? currentMatch.team1Color : currentMatch.team2Color;
          } else if (!nextMatch.team2Id) {
            nextMatch.team2Id = winnerId;
            nextMatch.team2Name = winnerName;
            nextMatch.team2Color = winnerId === currentMatch.team1Id ? currentMatch.team1Color : currentMatch.team2Color;
          }
        }
      }

      // Trao +15 Điểm Tiên Tri cho Khán Giả dự đoán đúng Đội Vô Địch/Thắng Trận
      if (currentMatch.predictions && winnerId) {
        for (const [predTeamId, predWinnerId] of Object.entries(currentMatch.predictions)) {
          if (predWinnerId === winnerId) {
            tournament.oracleScores[predTeamId] = (tournament.oracleScores[predTeamId] || 0) + 15;
            oracleUpdated = true;
          }
        }
      }
    }
  }

  if (oracleUpdated) {
    io.to(`room:${roomCode}`).emit("tournament:oracle:update", { oracleScores: tournament.oracleScores });
  }

  if (scoreUpdates.length > 0) {
    io.to(`room:${roomCode}`).emit("game:score:update", scoreUpdates);
  }
  io.to(`room:${roomCode}`).emit("game:tournament:update", tournament);
  await persistGameStateSnapshot(roomId);
  await revealCurrentAnswer(io, roomId, roomCode, questionId);
}

async function advanceGridToBoard(io: IO, roomId: string, roomCode: string) {
  const autoAdvanceKey = `${roomId}:auto_advance`;
  if (roomGridTimers.has(autoAdvanceKey)) {
    clearInterval(roomGridTimers.get(autoAdvanceKey)!);
    roomGridTimers.delete(autoAdvanceKey);
  }

  const gridState = roomGridCaros.get(roomId);
  const room = await prisma.room.findUnique({
    where: { id: roomId },
    include: { teams: { orderBy: { createdAt: "asc" } } },
  });
  if (!gridState || !room) return;

  gridState.autoAdvanceSeconds = undefined;
  gridState.selectedCellId = undefined;
  gridState.selectedCellAnimation = false;
  gridState.selectedCellInfo = undefined;
  gridState.questionReady = false;
  stopQuestionTimer(roomId);
  roomActiveQuestions.delete(roomId);
  roomRevealPayloads.delete(roomId);

  gridState.turnsCompleted = (gridState.turnsCompleted || 0) + 1;
  const numTeams = Math.max(1, room.teams.length);
  gridState.currentRound = Math.min(gridState.maxRounds, Math.floor(gridState.turnsCompleted / numTeams) + 1);

  if (room.teams.length > 0) {
    const curIdx = room.teams.findIndex((t) => t.id === gridState.currentTurnTeamId);
    const nextIdx = (curIdx + 1) % room.teams.length;
    gridState.currentTurnTeamId = room.teams[nextIdx].id;
    gridState.currentTurnTeamName = room.teams[nextIdx].name;
  }

  const isRoundComplete = gridState.turnsCompleted % numTeams === 0;
  const isTimeLimitReached = gridState.turnsCompleted >= gridState.maxTurns;
  const allCellsDone = gridState.cells.every((c) => c.isCompleted);

  if (allCellsDone || isTimeLimitReached || gridState.caroAchievedTeams.length > 0) {
    (gridState as any).matchFinishing = true;
  }

  const isMatchOver = (gridState as any).matchFinishing && isRoundComplete;

  if (isMatchOver) {
    const ended = await safelyFinishGame({ io, room });
    if (!ended) return;
  } else {
    io.to(`room:${roomCode}`).emit("game:question:clear");
    io.to(`room:${roomCode}`).emit("game:grid:update", gridState);
  }
}

async function finalizeGridCaroQuestion(io: IO, roomId: string, roomCode: string, questionId: string) {
  await waitForPendingSubmissions(roomId);
  const qKey = `${roomId}:${questionId}`;
  if (roomQuestionProcessed.has(qKey)) return;
  roomQuestionProcessed.add(qKey);

  const gridState = roomGridCaros.get(roomId);
  const room = await prisma.room.findUnique({
    where: { id: roomId },
    include: { teams: { include: { players: true } } },
  });
  const question = await prisma.question.findUnique({ where: { id: questionId } });
  if (!gridState || !room || !question) return;

  const isSandboxRoom = isSandboxRoomEntity(room);

  const currentTeamId = gridState.currentTurnTeamId;
  const currentTeam = room.teams.find((t) => t.id === currentTeamId);
  const cell = gridState.selectedCellId ? gridState.cells.find((c) => c.id === gridState.selectedCellId) : null;
  const hasHuman = currentTeam?.players?.some((p) => !isPlayerBot(p)) ?? true;

  const scoreUpdates: ScoreUpdate[] = [];

  if (currentTeam && cell && (isSandboxRoom || hasHuman)) {
    const ans = await prisma.answer.findFirst({
      where: { roomId, questionId, teamId: currentTeam.id },
      orderBy: { submittedAt: "desc" },
    });

    if (ans && ans.isCorrect) {
      cell.isCompleted = true;
      cell.claimedByTeamId = currentTeam.id;
      cell.claimedByTeamName = currentTeam.name;
      cell.claimedByTeamColor = currentTeam.color;

      let awardedPoints = cell.points;

      if (gridState.caroEnabled) {
        const winningStreak = checkGridCaroStreak(
          gridState.cells,
          gridState.rows,
          gridState.cols,
          currentTeam.id,
          gridState.streakTargetK
        );

        if (winningStreak && winningStreak.length > 0 && !gridState.caroAchievedTeams.includes(currentTeam.name)) {
          const streakPtsSum = winningStreak.reduce((acc, c) => acc + c.points, 0);
          const avgPts = streakPtsSum / winningStreak.length;
          // Tính bằng trung bình cộng điểm số của K ô tạo nên chuỗi (làm tròn về số chia hết cho 5 gần nhất, tối thiểu 10)
          const dynamicBonus = Math.max(10, Math.round(avgPts / 5) * 5);

          gridState.caroAchievedTeams.push(currentTeam.name);
          awardedPoints += dynamicBonus;
          io.to(`room:${roomCode}`).emit("game:grid:caro:celebrate", {
            teamId: currentTeam.id,
            teamName: currentTeam.name,
            bonusPoints: dynamicBonus,
          });
        }
      }

      if (ans) {
        await prisma.answer.update({
          where: { id: ans.id },
          data: { pointsAwarded: awardedPoints },
        }).catch(console.error);
      }

      const tRes = await applyScoreDeltaToTeam(currentTeam.id, awardedPoints);
      scoreUpdates.push({ teamId: currentTeam.id, score: tRes.newScore, delta: tRes.effectiveDelta });
    } else {
      cell.isCompleted = false;
      cell.claimedByTeamId = undefined;
      cell.claimedByTeamName = undefined;
      cell.claimedByTeamColor = undefined;
      cell.attemptCount = (cell.attemptCount || 0) + 1;
      cell.questionId = undefined; // Cleared so next selection gets fresh unused question with same points
    }
  }

  gridState.autoAdvanceSeconds = undefined;

  if (scoreUpdates.length > 0) {
    io.to(`room:${roomCode}`).emit("game:score:update", scoreUpdates);
  }
  io.to(`room:${roomCode}`).emit("game:grid:update", gridState);
  await persistGameStateSnapshot(roomId);
  await revealCurrentAnswer(io, roomId, roomCode, questionId);
}

async function finalizeDiceRaceQuestion(io: IO, roomId: string, roomCode: string, questionId: string) {
  await waitForPendingSubmissions(roomId);
  const qKey = `${roomId}:${questionId}`;
  if (roomQuestionProcessed.has(qKey)) return;
  roomQuestionProcessed.add(qKey);

  const diceState = roomDiceRaces.get(roomId);
  const room = await prisma.room.findUnique({
    where: { id: roomId },
    include: { teams: { include: { players: true } } },
  });
  const question = await prisma.question.findUnique({ where: { id: questionId } });
  if (!diceState || !room || !question) return;

  const isSandboxRoom = isSandboxRoomEntity(room);

  const currentTeamId = diceState.currentTurnTeamId;
  const currentTeam = room.teams.find((t) => t.id === currentTeamId);
  const hasHuman = currentTeam?.players?.some((p) => !isPlayerBot(p)) ?? true;

  const ans = await prisma.answer.findFirst({
    where: { roomId, questionId, teamId: currentTeamId },
    orderBy: { submittedAt: "desc" },
  });

  const isCorrect = ans?.isCorrect === true && (isSandboxRoom || hasHuman);

  if (isCorrect && currentTeamId) {
    // Trả lời đúng: ĐƯỢC QUYỀN GIEO XÚC XẮC! (Xếp hạng theo vị trí ô đua cờ, không cộng điểm độc lập)
    diceState.canRollDice = true;
    diceState.dicePendingAnswer = false;
  } else {
    // Trả lời sai hoặc không trả lời: chuyển lượt cho đội tiếp theo
    diceState.dicePendingAnswer = false;
    if (room.teams.length > 0) {
      const curIdx = room.teams.findIndex((t) => t.id === currentTeamId);
      const nextIdx = (curIdx + 1) % room.teams.length;
      diceState.currentTurnTeamId = room.teams[nextIdx].id;
      diceState.currentTurnTeamName = room.teams[nextIdx].name;
    }
    diceState.canRollDice = false;
  }

  io.to(`room:${roomCode}`).emit("game:dice:update", diceState);
  await persistGameStateSnapshot(roomId);
  await revealCurrentAnswer(io, roomId, roomCode, questionId);
}

async function finalizeWagerQuestion(io: IO, roomId: string, roomCode: string, questionId: string) {
  await waitForPendingSubmissions(roomId);
  const qKey = `${roomId}:${questionId}`;
  if (roomQuestionProcessed.has(qKey)) return;
  roomQuestionProcessed.add(qKey);

  const wagerState = roomWagers.get(roomId);
  const room = await prisma.room.findUnique({
    where: { id: roomId },
    include: { teams: { include: { players: true } } },
  });
  const dbQuestion = await prisma.question.findUnique({ where: { id: questionId } });
  const question = await getResolvedQuestion(roomId, questionId, dbQuestion);
  if (!wagerState || !room || !question) return;

  wagerState.phase = "REVEAL_PERIOD";
  const scoreUpdates: ScoreUpdate[] = [];
  const teamSummaries: TeamRevealSummary[] = [];

  const lastWagerTeamId = wagerState.lastWagerTeamId;
  const wagerAmount = wagerState.currentHighestWager || 10;
  const basePoints = normalizeToThreeLevels(question.points || 10);

  // 1. Điểm cho các đội không cược khi đúng: cố định 1/2 điểm gốc câu hỏi (5đ / 10đ / 15đ), sai = 0đ
  const nonWagerCorrectPoints = Math.max(5, Math.floor(basePoints / 2));

  // 2. Thu thập câu trả lời mới nhất của tất cả các đội cho câu hỏi này
  const teamAnswers = await prisma.answer.findMany({
    where: { roomId, questionId },
    orderBy: { submittedAt: "desc" },
  });
  const answerMap = new Map<string, any>();
  for (const ans of teamAnswers) {
    if (ans.teamId && !answerMap.has(ans.teamId)) {
      answerMap.set(ans.teamId, ans);
    }
  }

  const isSandboxRoom = isSandboxRoomEntity(room);

  // 3. Đếm số đội KHÁC (không phải đội cược) trả lời ĐÚNG
  let otherCorrectCount = 0;
  for (const team of room.teams) {
    if (team.id !== lastWagerTeamId) {
      const hasHuman = team.players?.some((p: any) => !isPlayerBot(p)) ?? true;
      if (!isSandboxRoom && !hasHuman) continue;
      const ans = answerMap.get(team.id);
      if (ans?.isCorrect === true) {
        otherCorrectCount++;
      }
    }
  }

  // 4. Tính điểm phạt cho Đội cược nếu trả lời SAI:
  // Đơn vị phạt U = Round(Mức cược / 2), làm tròn về số chia hết cho 5 gần nhất
  const unitPenalty = Math.max(5, Math.round((wagerAmount / 2) / 5) * 5);

  // Quy tắc phạt theo điểm gốc câu hỏi:
  // - Cả 4 đội đều sai (otherCorrectCount = 0): phạt 0 điểm
  // - Câu 10đ: có ít nhất 1 đội khác đúng -> phạt 1 * unitPenalty
  // - Câu 20đ: mỗi đội khác đúng phạt 1 * unitPenalty (tối đa 2 đội)
  // - Câu 30đ: mỗi đội khác đúng phạt 1 * unitPenalty (tối đa 3 đội)
  let wagerPenalty = 0;
  if (otherCorrectCount > 0) {
    const maxPenaltyTeams = basePoints <= 10 ? 1 : (basePoints <= 20 ? 2 : 3);
    const effectiveTeams = Math.min(otherCorrectCount, maxPenaltyTeams);
    wagerPenalty = effectiveTeams * unitPenalty;
  }

  for (const team of room.teams) {
    const hasHuman = team.players?.some((p: any) => !isPlayerBot(p)) ?? true;
    if (!isSandboxRoom && !hasHuman) {
      scoreUpdates.push({ teamId: team.id, score: team.score, delta: 0 });
      teamSummaries.push({
        teamId: team.id,
        teamName: team.name,
        teamColor: team.color,
        totalOnlineMembers: 0,
        correctMembers: 0,
        pointsAwarded: 0,
        speedBonus: 0,
        multiplier: 1,
      });
      continue;
    }

    const isCorrect = Boolean(answerMap.get(team.id)?.isCorrect === true);
    let delta = 0;

    if (team.id === lastWagerTeamId) {
      // Đội cược: Đúng = nhận điểm cược, Sai = trừ điểm phạt đã tính
      delta = isCorrect ? wagerAmount : -wagerPenalty;
    } else {
      // Các đội còn lại: Đúng = 1/2 điểm gốc cố định (5đ, 10đ, 15đ), Sai = 0đ (không mất gì)
      delta = isCorrect ? nonWagerCorrectPoints : 0;
    }

    await prisma.answer.updateMany({
      where: { roomId, questionId, teamId: team.id },
      data: { pointsAwarded: delta },
    }).catch(console.error);

    const tRes = await applyScoreDeltaToTeam(team.id, delta);
    scoreUpdates.push({ teamId: team.id, score: tRes.newScore, delta: tRes.effectiveDelta });

    teamSummaries.push({
      teamId: team.id,
      teamName: team.name,
      teamColor: team.color,
      totalOnlineMembers: 1,
      correctMembers: isCorrect ? 1 : 0,
      pointsAwarded: delta,
      speedBonus: 0,
      multiplier: team.id === lastWagerTeamId ? Number((wagerAmount / basePoints).toFixed(1)) : 1,
    });

    if (!wagerState.bailoutQueue) wagerState.bailoutQueue = [];
    const bailoutsRem = wagerState.teamBailouts?.[team.id]?.remaining ?? 1;

    if (tRes.newScore <= 0) {
      if (bailoutsRem > 0 && !wagerState.bailoutQueue.some((item) => item.teamId === team.id)) {
        wagerState.bailoutQueue.push({
          teamId: team.id,
          teamName: team.name,
          teamColor: team.color,
          score: tRes.newScore,
          questionIndex: room.currentQuestion + 1,
          eliminatedAt: Date.now(),
        });
      }
    } else {
      wagerState.bailoutQueue = wagerState.bailoutQueue.filter((item) => item.teamId !== team.id);
    }
  }

  // Ưu tiên đội đã rời cuộc chơi sớm hơn (questionIndex nhỏ hơn, eliminatedAt sớm hơn)
  if (wagerState.bailoutQueue) {
    wagerState.bailoutQueue.sort(
      (a, b) => a.questionIndex - b.questionIndex || (a.eliminatedAt || 0) - (b.eliminatedAt || 0) || a.score - b.score
    );
  }

  if (scoreUpdates.length > 0) {
    io.to(`room:${roomCode}`).emit("game:score:update", scoreUpdates);
  }
  io.to(`room:${roomCode}`).emit("game:wager:update", wagerState);
  await persistGameStateSnapshot(roomId);
  await revealCurrentAnswer(io, roomId, roomCode, questionId, teamSummaries);

  // Check Sudden Victory (Knockout Win):
  // Ở bất kỳ câu nào mà chỉ còn 1 đội còn sống, đội duy nhất nghiễm nhiên thắng, quyền trợ cấp bị huỷ hoàn toàn!
  const updatedTeams = await prisma.team.findMany({ where: { roomId } });
  if (updatedTeams.length > 1) {
    const positiveTeams = updatedTeams.filter((t) => t.score > 0);

    if (positiveTeams.length === 1) {
      // Huỷ hoàn toàn quyền trợ cấp
      wagerState.bailoutQueue = [];
      wagerState.teamBailouts = {};
      io.to(`room:${roomCode}`).emit("game:wager:update", wagerState);

      await prisma.room.update({
        where: { id: roomId },
        data: { status: "FINISHED", endedAt: new Date() },
      });
      const leaderboard = await buildLeaderboard(roomId);
      io.to(`room:${roomCode}`).emit("game:ended", { leaderboard });
      setTimeout(() => cleanupRoomInMemory(roomId), 5000);
    }
  }
}

async function openBouncebackStealWindow(io: IO, roomId: string, roomCode: string, questionId: string) {
  const qKey = `${roomId}:${questionId}`;
  if (roomQuestionProcessed.has(qKey)) return;

  if (roomStealTimer.has(qKey)) {
    clearTimeout(roomStealTimer.get(qKey)!);
    roomStealTimer.delete(qKey);
  }

  roomStealPhase.set(qKey, true);
  roomStealOpenedAt.set(qKey, Date.now());
  roomStealEndsAt.set(qKey, Date.now() + 5000);
  const activeQ = roomActiveQuestions.get(roomId);
  if (activeQ) {
    activeQ.isStealPhase = true;
    activeQ.stealBuzzedTeamId = undefined;
    activeQ.stealBuzzedTeamName = undefined;
    activeQ.bouncebackAwaitingJudgment = null;
    io.to(`room:${roomCode}`).emit("game:question", activeQ);
  }

  const timeLimit = 5;
  io.to(`room:${roomCode}`).emit("game:bounceback:open_steal", {
    questionId,
    timeLimit,
  });

  const timer = setTimeout(async () => {
    roomStealPhase.set(qKey, false);
    roomStealTimer.delete(qKey);
    io.to(`room:${roomCode}`).emit("game:buzz:closed");
    if (activeQ) {
      activeQ.isStealPhase = false;
      io.to(`room:${roomCode}`).emit("game:question", activeQ);
    }
    // Hết 5s không ai cướp chuông: Đội chính KHÔNG BỊ TRỪ ĐIỂM (0đ)! Reveal đáp án, kết thúc câu hỏi!
    if (!roomStealBuzzed.has(qKey) && !roomQuestionProcessed.has(qKey)) {
      roomQuestionProcessed.add(qKey);
      await revealCurrentAnswer(io, roomId, roomCode, questionId);
    }
  }, 5350);
  roomStealTimer.set(qKey, timer);
}

async function finalizeBouncebackPrimary(
  io: IO,
  roomId: string,
  roomCode: string,
  questionId: string,
  forceCorrect?: boolean
): Promise<boolean> {
  await waitForPendingSubmissions(roomId);
  const qKey = `${roomId}:${questionId}`;
  if (roomQuestionProcessed.has(qKey)) return false;

  stopQuestionTimer(roomId);

  const room = await prisma.room.findUnique({ where: { id: roomId }, include: { teams: true } });
  const question = await prisma.question.findUnique({ where: { id: questionId } });
  if (!room || !question) return false;

  const primary = roomPrimaryTeams.get(qKey);
  if (!primary) return false;

  const existingAns = await prisma.answer.findFirst({
    where: { roomId, questionId, teamId: primary.teamId },
  });

  const isCorrect = forceCorrect !== undefined ? forceCorrect : (existingAns?.isCorrect === true);
  const activeQ = roomActiveQuestions.get(roomId);
  if (activeQ) {
    activeQ.bouncebackAwaitingJudgment = null;
  }

  const chosenPoints = roomBouncebackSelectedPoints.get(qKey) ?? 20;

  if (isCorrect) {
    roomQuestionProcessed.add(qKey);

    const teamCardsMap = roomQuestionTeamCards.get(qKey);
    const activeCards = teamCardsMap?.get(primary.teamId) || [];
    let multiplier = 1;
    if (activeCards.some((c) => c.type === "DOUBLE" || c.type === "SCORE_X2")) {
      multiplier = 2;
    }
    const points = Math.floor(chosenPoints * multiplier);

    if (existingAns) {
      await prisma.answer.update({
        where: { id: existingAns.id },
        data: { pointsAwarded: points, isCorrect: true },
      });
    } else {
      await prisma.answer.create({
        data: {
          roomId,
          questionId,
          teamId: primary.teamId,
          answer: [],
          isCorrect: true,
          pointsAwarded: points,
          timeSpent: 0,
        },
      });
    }

    const playerToUpdate = await prisma.player.findUnique({ where: { id: primary.teamId } }).catch(() => null);
    if (playerToUpdate) {
      const pRes = await applyScoreDeltaToPlayer(primary.teamId, points);
      io.to(`room:${roomCode}`).emit("game:score:update", [
        { playerId: primary.teamId, score: pRes.newScore, delta: pRes.effectiveDelta },
      ]);
    } else {
      const tRes = await applyScoreDeltaToTeam(primary.teamId, points);
      io.to(`room:${roomCode}`).emit("game:score:update", [
        { teamId: primary.teamId, score: tRes.newScore, delta: tRes.effectiveDelta },
      ]);
    }

    await revealCurrentAnswer(io, roomId, roomCode, questionId);
    return true;
  } else {
    // Đội chính trả lời sai:
    const teamCardsMap = roomQuestionTeamCards.get(qKey);
    const activeCards = teamCardsMap?.get(primary.teamId) || [];
    let hopeStarPenalty = 0;
    if (activeCards.some((c) => c.type === "SHIELD")) {
      // Khiên bảo vệ: Miễn trừ trừ điểm khi sai!
      hopeStarPenalty = 0;
    } else if (activeCards.some((c) => c.type === "DOUBLE" || c.type === "SCORE_X2")) {
      // Ngôi sao hy vọng (x2 điểm): Đúng x2, Sai bị trừ 100% điểm câu hỏi!
      hopeStarPenalty = chosenPoints;
    }

    if (existingAns) {
      await prisma.answer.update({
        where: { id: existingAns.id },
        data: { pointsAwarded: -hopeStarPenalty, isCorrect: false },
      });
    } else {
      await prisma.answer.create({
        data: {
          roomId,
          questionId,
          teamId: primary.teamId,
          answer: [],
          isCorrect: false,
          pointsAwarded: -hopeStarPenalty,
          timeSpent: 0,
        },
      });
    }

    if (hopeStarPenalty > 0) {
      const primaryPlayer = await prisma.player.findUnique({ where: { id: primary.teamId } }).catch(() => null);
      if (primaryPlayer) {
        const pRes = await applyScoreDeltaToPlayer(primary.teamId, -hopeStarPenalty);
        io.to(`room:${roomCode}`).emit("game:score:update", [
          { playerId: primary.teamId, score: pRes.newScore, delta: pRes.effectiveDelta },
        ]);
      } else {
        const tRes = await applyScoreDeltaToTeam(primary.teamId, -hopeStarPenalty);
        io.to(`room:${roomCode}`).emit("game:score:update", [
          { teamId: primary.teamId, score: tRes.newScore, delta: tRes.effectiveDelta },
        ]);
      }
    }

    io.to(`room:${roomCode}`).emit("game:timer", { remaining: 0, total: question.timeLimit });
    // Tự động mở chuông 5s cho các đội khác giành quyền cướp điểm!
    await openBouncebackStealWindow(io, roomId, roomCode, questionId);
    return false;
  }
}

async function finalizeBouncebackSteal(
  io: IO,
  roomId: string,
  roomCode: string,
  questionId: string,
  forceCorrect?: boolean
) {
  await waitForPendingSubmissions(roomId);
  const qKey = `${roomId}:${questionId}`;
  if (roomQuestionProcessed.has(qKey)) return;
  roomQuestionProcessed.add(qKey);

  stopQuestionTimer(roomId);

  const room = await prisma.room.findUnique({ where: { id: roomId }, include: { teams: true } });
  const question = await prisma.question.findUnique({ where: { id: questionId } });
  if (!room || !question) return;

  const stealInfo = roomStealBuzzed.get(qKey);
  if (!stealInfo) {
    await revealCurrentAnswer(io, roomId, roomCode, questionId);
    return;
  }

  const existingAns = await prisma.answer.findFirst({
    where: { roomId, questionId, teamId: stealInfo.teamId },
  });

  const teamCardsMap = roomQuestionTeamCards.get(qKey);
  const activeCards = teamCardsMap?.get(stealInfo.teamId) || [];
  let multiplier = 1;
  const currentTeamObj = room.teams.find((t) => t.id === stealInfo.teamId);
  let shielded = currentTeamObj ? currentTeamObj.shieldCount > 0 : false;
  if (activeCards.some((c) => c.type === "DOUBLE" || c.type === "SCORE_X2")) multiplier = 2;
  if (activeCards.some((c) => c.type === "SHIELD")) shielded = true;

  const isCorrect = forceCorrect !== undefined ? forceCorrect : (existingAns?.isCorrect === true);
  const chosenPoints = roomBouncebackSelectedPoints.get(qKey) ?? 20;

  let points = 0;
  if (isCorrect) {
    points = Math.floor(chosenPoints * multiplier);
  } else {
    points = shielded ? 0 : -Math.floor(chosenPoints * 0.5);
  }

  if (existingAns) {
    await prisma.answer.update({
      where: { id: existingAns.id },
      data: { pointsAwarded: points, isCorrect },
    });
  } else {
    await prisma.answer.create({
      data: {
        roomId,
        questionId,
        teamId: stealInfo.teamId,
        playerId: stealInfo.playerId,
        answer: [],
        isCorrect,
        pointsAwarded: points,
        timeSpent: 0,
      },
    });
  }

  const scoreUpdates: ScoreUpdate[] = [];

  if (points !== 0) {
    const stealPlayer = await prisma.player.findUnique({ where: { id: stealInfo.teamId } }).catch(() => null);
    if (stealPlayer) {
      const pRes = await applyScoreDeltaToPlayer(stealInfo.teamId, points);
      scoreUpdates.push({ playerId: stealInfo.teamId, score: pRes.newScore, delta: pRes.effectiveDelta });
    } else {
      const tRes = await applyScoreDeltaToTeam(stealInfo.teamId, points);
      scoreUpdates.push({ teamId: stealInfo.teamId, score: tRes.newScore, delta: tRes.effectiveDelta });
    }
  }

  // Olympia Steal:
  // Nếu đội cướp đúng -> đội cướp ăn trọn điểm (+chosenPoints), đội chính bị trừ 100% điểm (-chosenPoints)!
  // Lưu ý: Nếu đội chính đã đặt Ngôi sao hy vọng thì đã bị trừ 100% lúc làm sai, không trừ lần 2!
  // Nếu đội cướp sai -> đội cướp bị trừ 50% điểm (-chosenPoints * 0.5), đội chính giữ nguyên điểm (0đ)!
  const primary = roomPrimaryTeams.get(qKey);
  const primaryHadDouble = (teamCardsMap?.get(primary?.teamId ?? "") ?? []).some((c) => c.type === "DOUBLE");
  if (isCorrect && primary && primary.teamId !== stealInfo.teamId && !primaryHadDouble) {
    const deductPoints = -chosenPoints;
    const primaryPlayer = await prisma.player.findUnique({ where: { id: primary.teamId } }).catch(() => null);
    if (primaryPlayer) {
      const pRes = await applyScoreDeltaToPlayer(primary.teamId, deductPoints);
      scoreUpdates.push({ playerId: primary.teamId, score: pRes.newScore, delta: pRes.effectiveDelta });
    } else {
      const tRes = await applyScoreDeltaToTeam(primary.teamId, deductPoints);
      scoreUpdates.push({ teamId: primary.teamId, score: tRes.newScore, delta: tRes.effectiveDelta });
    }
  }

  if (scoreUpdates.length > 0) {
    io.to(`room:${roomCode}`).emit("game:score:update", scoreUpdates);
  }

  const activeQ = roomActiveQuestions.get(roomId);
  if (activeQ) {
    activeQ.bouncebackAwaitingJudgment = null;
    activeQ.isStealPhase = false;
  }

  await revealCurrentAnswer(io, roomId, roomCode, questionId);
}

async function finalizeIndividualScores(io: IO, roomId: string, roomCode: string, questionId: string) {
  await waitForPendingSubmissions(roomId);
  const qKey = `${roomId}:${questionId}`;
  if (roomQuestionProcessed.has(qKey)) return;
  roomQuestionProcessed.add(qKey);

  const room = await prisma.room.findUnique({ where: { id: roomId } });
  const dbQuestion = await prisma.question.findUnique({ where: { id: questionId } });
  const question = await getResolvedQuestion(roomId, questionId, dbQuestion);
  if (!room || !question) return;

  const answers = await prisma.answer.findMany({
    where: { roomId, questionId },
  });

  const config = room.config as any;
  const effectiveConfig = {
    ...config,
    timeBonusEnabled: room.mode === "CLASSIC" || room.mode === "ELIMINATION" ? Boolean(config?.timeBonusEnabled !== false) : false,
  };

  const totalAnswers = answers.length;
  const correctAnswersTotal = answers.filter((a) => a.isCorrect === true).length;
  const roomAccuracy = totalAnswers > 0 ? correctAnswersTotal / totalAnswers : 1.0;

  const allPlayers = await prisma.player.findMany({
    where: { roomId },
    orderBy: { score: "desc" },
  });
  const midPoint = Math.max(1, Math.floor(allPlayers.length / 2));
  const topHalfPlayerIds = new Set(allPlayers.slice(0, midPoint).map((p) => p.id));
  const bottomHalfPlayerIds = new Set(allPlayers.slice(midPoint).map((p) => p.id));

  let topHalfCorrect = 0;
  let topHalfTotal = 0;
  let bottomHalfCorrect = 0;
  let bottomHalfTotal = 0;

  for (const a of answers) {
    if (a.playerId && topHalfPlayerIds.has(a.playerId)) {
      topHalfTotal++;
      if (a.isCorrect) topHalfCorrect++;
    } else if (a.playerId && bottomHalfPlayerIds.has(a.playerId)) {
      bottomHalfTotal++;
      if (a.isCorrect) bottomHalfCorrect++;
    }
  }

  const scoreUpdates: ScoreUpdate[] = [];

  for (const ans of answers) {
    if (!ans.playerId) continue;

    const isCorrect = ans.isCorrect ?? false;
    let pStreak = playerStreakMap.get(ans.playerId) || 0;
    if (isCorrect) {
      pStreak += 1;
      playerStreakMap.set(ans.playerId, pStreak);
    } else {
      pStreak = 0;
      playerStreakMap.set(ans.playerId, 0);
    }

    const isGold = room.mode === "CLASSIC" && Boolean(roomGoldQuestions.get(room.id)?.has(question.id));
    const effectiveBasePoints = isGold ? question.points * 2 : question.points;

    const qKey = `${room.id}:${question.id}`;
    const teamCardsMap = roomQuestionTeamCards.get(qKey);
    const activeCards = (ans.teamId && teamCardsMap?.get(ans.teamId)) || [];
    let penaltyMultiplier = 1;
    let isTargetedWithRiskCard = false;
    if (teamCardsMap && ans.teamId) {
      for (const [, otherCards] of teamCardsMap) {
        if (otherCards.some((c) => (c.type === "PENALTY" || c.type === "ATTACK") && c.targetTeamId === ans.teamId)) {
          penaltyMultiplier = 2;
          isTargetedWithRiskCard = true;
        }
      }
    }
    const hasDoubleCard = activeCards.some((c) => c.type === "DOUBLE");
    const hasRiskPowerup = hasDoubleCard || isTargetedWithRiskCard;
    const shielded = activeCards.some((c) => c.type === "SHIELD");

    const points = computePointsAwarded({
      basePoints: effectiveBasePoints,
      timeSpent: ans.timeSpent,
      timeLimit: question.timeLimit,
      isCorrect,
      config: effectiveConfig,
      streak: pStreak,
      roomAccuracy,
      topHalfCorrect,
      topHalfTotal,
      bottomHalfCorrect,
      bottomHalfTotal,
      totalParticipants: totalAnswers || allPlayers.length,
      mode: room.mode as any,
      hasRiskPowerup,
      shielded,
      penaltyMultiplier,
    });

    await prisma.answer.update({
      where: { id: ans.id },
      data: { pointsAwarded: points },
    });

    if (points !== 0) {
      const pRes = await applyScoreDeltaToPlayer(ans.playerId, points);
      scoreUpdates.push({
        playerId: ans.playerId,
        teamId: ans.teamId ?? undefined,
        score: pRes.newScore,
        delta: pRes.effectiveDelta,
      });
    }
  }

  if (scoreUpdates.length > 0) {
    io.to(`room:${roomCode}`).emit("game:score:update", scoreUpdates);
  }
}

// ── Helpers ────────────────────────────────────────────────────────────────────

async function getRoomQuestions(roomId: string) {
  if (roomQuestionsCache.has(roomId)) {
    return roomQuestionsCache.get(roomId)!;
  }
  const room = await prisma.room.findUnique({
    where: { id: roomId },
    include: { quizBank: { include: { questions: { orderBy: { order: "asc" } } } } },
  });
  let questions = room?.quizBank?.questions ?? [];
  if (questions.length === 0 && room?.config) {
    const cfg = room.config as any;
    if (cfg?.customQuestions && Array.isArray(cfg.customQuestions)) {
      questions = cfg.customQuestions;
    }
  }
  if (questions.length > 0) {
    roomQuestionsCache.set(roomId, questions);
  }
  return questions;
}

async function getResolvedQuestion(roomId: string, questionId: string, dbQuestion?: any) {
  const cachedQuestions = await getRoomQuestions(roomId);
  const cachedQ = cachedQuestions.find((item: any) => item.id === questionId);
  const originalQ = roomOriginalQuestions.get(`${roomId}:${questionId}`);
  const fullQ = cachedQ || originalQ || dbQuestion || (await prisma.question.findUnique({ where: { id: questionId } }));
  const activeQState = roomActiveQuestions.get(roomId);
  if (!fullQ && activeQState?.question?.id === questionId) {
    return activeQState.question;
  }
  if (!fullQ) return null;

  const activeQ = activeQState?.question?.id === questionId ? activeQState.question : null;
  const res: any = {
    ...fullQ,
    ...(activeQ
      ? {
          points: activeQ.points ?? fullQ.points,
          timeLimit: activeQ.timeLimit ?? fullQ.timeLimit,
          order: activeQ.order ?? fullQ.order,
        }
      : {}),
    options: fullQ.options ?? activeQ?.options,
    answer: fullQ.answer ?? (activeQ as any)?.answer,
    pairs: (fullQ as any).pairs ?? activeQ?.pairs,
  };
  if (res && res.points) {
    res.points = normalizeToThreeLevels(res.points);
  }
  return res;
}

async function revealCurrentAnswer(io: IO, roomId: string, roomCode: string, questionId: string, customTeamSummaries?: TeamRevealSummary[]) {
  stopQuestionTimer(roomId);
  await waitForPendingSubmissions(roomId);

  const room = await prisma.room.findUnique({ where: { id: roomId } });
  const dbQ = await prisma.question.findUnique({ where: { id: questionId } });
  const q = await getResolvedQuestion(roomId, questionId, dbQ);
  if (!room || !q) return;

  const config = room.config as any;
  let teamScoresUpdates: ScoreUpdate[] = [];
  let teamSummaries: TeamRevealSummary[] = customTeamSummaries || [];
  let roomAccuracy: number | undefined;
  let rarityBonusPercent: number | undefined;
  let effectiveDifficulty: number | undefined;
  let itemDiscrimination: number | undefined;

  // Collective team scoring in CLASSIC and ELIMINATION mode
  if ((room.mode === "CLASSIC" || room.mode === "ELIMINATION") && room.teamMode === "TEAM") {
    const res = await resolveQuestionTeamScores(io, room.id, q.id);
    teamScoresUpdates = res.teamScoresUpdates;
    teamSummaries = res.teamSummaries;
    roomAccuracy = res.roomAccuracy;
    rarityBonusPercent = res.rarityBonusPercent;
    effectiveDifficulty = res.effectiveDifficulty;
    itemDiscrimination = res.itemDiscrimination;
    if (teamScoresUpdates.length > 0) {
      io.to(`room:${roomCode}`).emit("game:score:update", teamScoresUpdates);
    }
  }

  // Elimination check: sau mỗi interval câu, loại đội có thành tích thấp nhất theo đa tiêu chí
  if (room.mode === "ELIMINATION") {
    const interval = Math.max(1, config?.eliminationIntervalQuestions || 3);
    if ((room.currentQuestion + 1) % interval === 0) {
      let roomGhosts = roomEliminationGhostStats.get(room.id);
      if (roomGhosts) {
        // 1. Evaluate round performance for each ghost team (100% correct in at least 1 round qualifies for revival)
        for (const [, ghostStat] of roomGhosts.entries()) {
          if (ghostStat.currentRoundCorrect >= interval) {
            ghostStat.ghostRoundAllCorrect = true;
          }
          ghostStat.currentRoundCorrect = 0; // reset for next round
        }
      }

      if (room.teamMode === "TEAM") {
        const activeTeams = await prisma.team.findMany({
          where: { roomId: room.id, isEliminated: false },
          include: { answers: { where: { roomId: room.id } } },
        });

        if (activeTeams.length > 1) {
          // Tiêu chí phụ phân định hoà (Tie-breakers):
          // 1. Điểm tổng thấp nhất
          // 2. Tỷ lệ câu trả lời đúng (Accuracy) thấp nhất
          // 3. Thời gian phản xạ trung bình chậm nhất
          activeTeams.sort((a, b) => {
            if (a.score !== b.score) return a.score - b.score;

            const totalA = a.answers.length || 0;
            const corrA = a.answers.filter((x) => x.isCorrect === true).length;
            const accA = totalA > 0 ? corrA / totalA : 0;

            const totalB = b.answers.length || 0;
            const corrB = b.answers.filter((x) => x.isCorrect === true).length;
            const accB = totalB > 0 ? corrB / totalB : 0;

            if (accA !== accB) return accA - accB;

            const timeA = totalA > 0 ? a.answers.reduce((acc, curr) => acc + curr.timeSpent, 0) / totalA : 999999;
            const timeB = totalB > 0 ? b.answers.reduce((acc, curr) => acc + curr.timeSpent, 0) / totalB : 999999;

            return timeB - timeA; // Sắp xếp thời gian lớn hơn (chậm hơn) lên đầu để loại
          });

          // Xác định số đội bị loại theo setting (mặc định 1, cho phép chọn 1 - 3 đội):
          // Lưu ý quy tắc an toàn: Không loại toàn bộ các đội còn sống!
          const configuredTeamsPerStage = Math.max(1, Math.min(3, config?.eliminationTeamsPerStage || 1));
          const numToEliminate = Math.min(configuredTeamsPerStage, activeTeams.length - 1);
          const teamsToEliminate = activeTeams.slice(0, numToEliminate);

          const currentStageNumber = Math.floor((room.currentQuestion + 1) / interval);
          if (!roomGhosts) {
            roomGhosts = new Map();
            roomEliminationGhostStats.set(room.id, roomGhosts);
          }

          for (const toElim of teamsToEliminate) {
            await prisma.team.update({
              where: { id: toElim.id },
              data: { isEliminated: true },
            });

            let elimGhostStat = roomGhosts.get(toElim.id);
            if (!elimGhostStat) {
              elimGhostStat = {
                ghostStreak: 0,
                ghostTotalCorrect: 0,
                ghostTotalAnswered: 0,
                ghostTotalTimeSpent: 0,
                ghostRoundAllCorrect: false,
                currentRoundCorrect: 0,
                eliminatedAtStage: currentStageNumber,
                eliminatedAtQuestion: room.currentQuestion,
                firstGhostStage: currentStageNumber + 1,
              };
              roomGhosts.set(toElim.id, elimGhostStat);
            } else {
              elimGhostStat.eliminatedAtStage = currentStageNumber;
              elimGhostStat.eliminatedAtQuestion = room.currentQuestion;
              elimGhostStat.firstGhostStage = currentStageNumber + 1;
            }
          }

          io.to(`room:${roomCode}`).emit("game:elimination:round", {
            eliminatedTeamId: teamsToEliminate.map((t) => t.id).join(","),
            eliminatedTeamName: teamsToEliminate.map((t) => t.name).join(", "),
            eliminatedTeams: teamsToEliminate.map((t) => ({ id: t.id, name: t.name })),
            reason: `Điểm số thấp nhất sau vòng sinh tồn ${currentStageNumber} (${teamsToEliminate.length} đội bị loại)`,
          });

          // 2. Ghost Revival Check at Penultimate Stage (Chặng áp chót)
          // Áp dụng khi trận đấu có từ 4 chặng trở lên (totalStages >= 4) và hiện đang ở chặng áp chót
          const allQuestions = await getRoomQuestions(room.id);
          const totalStages = Math.floor(allQuestions.length / interval);
          const currentStage = Math.floor((room.currentQuestion + 1) / interval);

          if (totalStages >= 4 && currentStage === totalStages - 1) {
            const eliminatedTeams = await prisma.team.findMany({
              where: { roomId: room.id, isEliminated: true },
            });
            // 100% là điều kiện lý tưởng, nhưng nếu không ai đạt 100% thì lấy các đội có thành tích cao nhất:
            const activeGhostCandidates = eliminatedTeams.filter((t) => {
              const stat = roomGhosts?.get(t.id);
              return Boolean(stat && stat.ghostTotalAnswered > 0);
            });
            const ghostCandidates = activeGhostCandidates.length > 0 ? activeGhostCandidates : eliminatedTeams;

            if (ghostCandidates.length > 0) {
              ghostCandidates.sort((a, b) => {
                const statA = roomGhosts?.get(a.id);
                const statB = roomGhosts?.get(b.id);

                // Tiêu chuẩn lý tưởng: Đội từng đạt 100% trong ít nhất 1 chặng được ưu tiên cao nhất
                const isPerfectA = Boolean(statA?.ghostRoundAllCorrect);
                const isPerfectB = Boolean(statB?.ghostRoundAllCorrect);
                if (isPerfectA !== isPerfectB) {
                  return isPerfectA ? -1 : 1; // Đội đạt 100% đứng trước
                }

                // Nếu cùng đạt 100% HOẶC cùng KHÔNG đạt 100% (khi không ai đạt 100%):
                // Ưu tiên 1 (Quy tắc người dùng): Đội có tỷ lệ % chính xác câu bóng ma cao hơn
                const accA = (statA && statA.ghostTotalAnswered > 0) ? statA.ghostTotalCorrect / statA.ghostTotalAnswered : 0;
                const accB = (statB && statB.ghostTotalAnswered > 0) ? statB.ghostTotalCorrect / statB.ghostTotalAnswered : 0;
                if (accA !== accB) return accB - accA; // tỷ lệ cao hơn đứng trước (lấy cao nhất)

                // Ưu tiên 2 (Quy tắc người dùng): Đội bị loại sớm hơn
                const elimA = statA?.eliminatedAtQuestion ?? (999999 - (statA?.ghostTotalAnswered || 0));
                const elimB = statB?.eliminatedAtQuestion ?? (999999 - (statB?.ghostTotalAnswered || 0));
                if (elimA !== elimB) {
                  return elimA - elimB; // chỉ số câu bị loại nhỏ hơn = bị loại sớm hơn
                }

                // Ưu tiên 3 (Quy tắc người dùng): Đội có tổng thời gian trả lời câu bóng ma ít hơn
                const timeA = statA?.ghostTotalTimeSpent ?? 999999;
                const timeB = statB?.ghostTotalTimeSpent ?? 999999;
                if (timeA !== timeB) {
                  return timeA - timeB; // ít thời gian hơn = nhanh hơn đứng trước
                }

                // Tiêu chí phụ 4 (dự phòng): Tổng số câu đúng
                const corrA = statA?.ghostTotalCorrect || 0;
                const corrB = statB?.ghostTotalCorrect || 0;
                return corrB - corrA;
              });

              // Cài đặt số đội được duyệt hồi sinh tại chặng áp chót (1 - 3 đội, mặc định 1):
              const revivalLimit = Math.max(1, Math.min(3, config?.eliminationRevivalCount || 1));
              const toRevive = ghostCandidates.slice(0, revivalLimit);

              const survivingRemaining = activeTeams.filter((t) => !teamsToEliminate.some((elim) => elim.id === t.id));
              const minSurvivingScore = survivingRemaining.length > 0
                ? Math.min(...survivingRemaining.map((t) => t.score))
                : 0;

              for (const revived of toRevive) {
                await prisma.team.update({
                  where: { id: revived.id },
                  data: { isEliminated: false, score: minSurvivingScore },
                });

                const statRevived = roomGhosts?.get(revived.id);
                if (statRevived) {
                  statRevived.ghostRoundAllCorrect = false;
                }
              }

              if (toRevive.length > 0) {
                const revivedPayloadList = toRevive.map((r) => ({
                  id: r.id,
                  name: r.name,
                  score: minSurvivingScore,
                  eliminatedAtStage: roomGhosts?.get(r.id)?.eliminatedAtStage,
                }));

                io.to(`room:${roomCode}`).emit("elimination:revival", {
                  round: currentStage,
                  revivedTeamId: toRevive[0].id,
                  revivedTeamName: toRevive.map((r) => r.name).join(", "),
                  revivedScore: minSurvivingScore,
                  eliminatedAtStage: roomGhosts?.get(toRevive[0].id)?.eliminatedAtStage,
                  revivedTeams: revivedPayloadList,
                });
              }
            }
          }

          const refreshedState = await buildRoomState(room.id);
          io.to(`room:${roomCode}`).emit("room:state", refreshedState);

          // Nếu chỉ còn duy nhất 1 đội sống sót sau khi tính cả hồi sinh, đội đó nghiễm nhiên chiến thắng!
          const finalSurviving = await prisma.team.findMany({
            where: { roomId: room.id, isEliminated: false },
          });
          if (finalSurviving.length === 1) {
            await prisma.room.update({ where: { id: room.id }, data: { status: "FINISHED", endedAt: new Date() } });
            const leaderboard = await buildLeaderboard(room.id);
            io.to(`room:${roomCode}`).emit("game:ended", { leaderboard });
            setTimeout(() => cleanupRoomInMemory(room.id), 5000);
            return;
          }
        }
      }
    }
  }

  const answers = await prisma.answer.findMany({
    where: { roomId: room.id, questionId: q.id },
    include: { player: true, team: true },
  });

  const options = q.options as any[] | null;
  const correctOptions = options && Array.isArray(options) ? options.filter((o: any) => o.isCorrect) : [];
  let correctAnswer: string[] = [];
  let correctAnswerText = "";

  if (correctOptions.length > 0) {
    correctAnswer = correctOptions.map((o: any) => o.id);
    const labels = ["A", "B", "C", "D", "E", "F"];
    correctAnswerText = correctOptions.map((o: any) => {
      const idx = (options || []).findIndex((opt: any) => opt.id === o.id);
      const prefix = idx >= 0 && idx < labels.length ? `${labels[idx]}. ` : "";
      return `${prefix}${o.text}`;
    }).join(" | ");
  } else if (q.answer) {
    correctAnswer = [q.answer];
    correctAnswerText = q.answer;
  }

  const revealPayload = {
    questionId: q.id,
    correctAnswer: Array.isArray(correctAnswer) ? correctAnswer : [correctAnswer as string],
    correctAnswerText: correctAnswerText || undefined,
    explanation: q.hint || undefined,
    answers: answers.map((a) => ({
      teamId: a.teamId ?? undefined,
      playerId: a.playerId ?? undefined,
      name: a.player?.name ?? a.team?.name ?? "?",
      answer: a.answer as string[],
      isCorrect: a.isCorrect ?? false,
      pointsAwarded: a.pointsAwarded,
      timeSpent: a.timeSpent,
    })),
    teamSummaries: teamSummaries.length > 0 ? teamSummaries : undefined,
    roomAccuracy,
    rarityBonusPercent,
    bloomLevel: getBloomLevelFromPoints(q.points),
    effectiveDifficulty,
    itemDiscrimination,
  };

  roomRevealPayloads.set(roomId, revealPayload);
  io.to(`room:${roomCode}`).emit("game:answer:reveal", revealPayload);

  if (room.mode === "MYSTERY_QUEST") {
    const questState = roomMysteryQuests.get(room.id);
    if (questState) {
      const activeAns = answers.find((a) => a.teamId === questState.currentTurnTeamId);
      const isCorrect = Boolean(activeAns?.isCorrect);
      const basePts = normalizeToThreeLevels(q.points || 10);

      if (activeAns) {
        await prisma.answer.update({
          where: { id: activeAns.id },
          data: { pointsAwarded: isCorrect ? basePts : 0 },
        }).catch(() => {});
      }

      if (isCorrect) {
        questState.phase = "DECISION_CHOICE";
        questState.survivalDilemmaPending = false;
        questState.isPenaltySurvivalMode = false;
        questState.baseQuestionPoints = basePts;
        questState.potPoints = basePts;
        questState.potMultiplier = 1;
        questState.turnFinishedReason = undefined;
        questState.storyResult = undefined;

        // Đồng bộ toàn bộ tiles và minigame theo đúng thang điểm câu hỏi vừa trả lời
        const allTeams = await prisma.team.findMany({ where: { roomId: room.id } });
        synchronizeMysteryStageWithQuestionPoints({
          state: questState,
          questionPoints: basePts,
          theme: questState.theme,
          teams: allTeams,
        });

        roomMysteryQuests.set(room.id, questState);
        io.to(`room:${roomCode}`).emit("game:mystery:update", questState);
      } else {
        // Mode Hành Trình Bí Ẩn: Lượt thi độc quyền từng đội khi trả lời SAI
        const currentTeam = await prisma.team.findUnique({ where: { id: questState.currentTurnTeamId } });
        const teamHearts = questState.teamHearts ? { ...questState.teamHearts } : {};
        const currentHearts = teamHearts[questState.currentTurnTeamId] ?? questState.initialHeartsPerTeam ?? 0;
        const currentScore = currentTeam?.score || 0;
        const allTeams = await prisma.team.findMany({ where: { roomId: room.id } });

        questState.baseQuestionPoints = basePts;
        questState.potPoints = 0;
        questState.potMultiplier = 1;
        questState.turnFinishedReason = undefined;

        // KHI TRẢ LỜI SAI:
        // Đội có quyền bảo toàn điểm không giới hạn số lần khi trả lời sai, nhưng phải đảm bảo còn giữ được TỐI ĐA số tim (currentHearts >= maxHearts). Khi chọn bảo toàn điểm tức là sẽ mất hết tim về 0.
        // Nếu không đủ tối đa tim hoặc đã hết tim (currentHearts < maxHearts): Bắt buộc vào thẳng Minigame Sinh Tử!
        const maxHearts = questState.teamMaxHearts?.[questState.currentTurnTeamId] ?? questState.initialHeartsPerTeam ?? 3;
        if (currentHearts >= maxHearts) {
          questState.phase = "DECISION_CHOICE";
          questState.survivalDilemmaPending = true;
          questState.survivalDilemmaChoice = undefined;
          questState.isPenaltySurvivalMode = false;
        } else {
          questState.survivalDilemmaPending = false;
          startSurvivalPenaltyMinigame({
            state: questState,
            team: currentTeam!,
            allTeams,
          });
        }

        roomMysteryQuests.set(room.id, questState);
        io.to(`room:${roomCode}`).emit("game:mystery:update", questState);

        if (questState.phase !== "QUESTION_ACTIVE") {
          stopQuestionTimer(room.id);
          roomActiveQuestions.delete(room.id);
          roomRevealPayloads.delete(room.id);
          io.to(`room:${roomCode}`).emit("game:question:clear");
        }
      }
      const refreshedState = await buildRoomState(room.id);
      io.to(`room:${roomCode}`).emit("room:state", refreshedState);
    }
  }
}

function stopQuestionTimer(roomId: string) {
  const key = `${roomId}:timer`;
  if (roomTimers.has(key)) {
    clearInterval(roomTimers.get(key)!);
    roomTimers.delete(key);
    roomRemainingTimes.delete(key);
  }
  roomTimerEndsAt.delete(roomId);
}

async function buildRoomState(roomId: string): Promise<RoomState> {
  const room = await prisma.room.findUnique({
    where: { id: roomId },
    include: {
      teams: {
        orderBy: { createdAt: "asc" },
        include: { players: true, powerupCards: true },
      },
      players: true,
      powerupCards: { where: { ownerType: "SHARED" } },
      quizBank: { select: { questions: { select: { id: true } } } },
    },
  });
  if (!room) throw new Error("Room not found");

  const config = room.config as any;

  // Filter out any ghost host/admin dummy players and deduplicate sandbox tester clones
  const rawValidPlayers = room.players.filter((p) => !p.isHost && p.name !== "Host" && p.name !== "Admin Host");
  const isSandboxRoom = isSandboxRoomEntity(room);

  let validPlayers = rawValidPlayers;
  if (isSandboxRoom) {
    const hasPrimaryTester = rawValidPlayers.some((p) => p.id === `sb_${room.code}_t0` || p.name === "Bạn (Tester)");
    validPlayers = rawValidPlayers.filter((p) => {
      // If primary tester exists, remove redundant temporary tester clones
      if (hasPrimaryTester && p.id !== `sb_${room.code}_t0` && (p.name.includes("(Tester)") || p.id.startsWith(`sb_${room.code}_t`))) {
        return false;
      }
      return true;
    });
  }
  validPlayers = validPlayers.filter((p, idx, arr) => arr.findIndex((x) => x.id === p.id) === idx);

  const teams: TeamState[] = room.teams.map((t) => {
    const teamPlayers = validPlayers.filter((p) => p.teamId === t.id);
    const ghostStat = roomEliminationGhostStats.get(room.id)?.get(t.id);
    return {
      id: t.id,
      name: t.name,
      color: t.color,
      avatar: t.avatar ?? undefined,
      score: t.score,
      isEliminated: t.isEliminated,
      frozenRounds: t.frozenRounds,
      shieldCount: t.shieldCount,
      cards: t.powerupCards.map((c) => ({
        id: c.id,
        type: c.type as any,
        ownerType: c.ownerType as any,
        teamId: c.teamId ?? undefined,
        used: c.used,
      })),
      playerCount: teamPlayers.length,
      bailoutsRemaining: roomWagers.get(room.id)?.teamBailouts?.[t.id]?.remaining,
      streak: teamStreakMap.get(t.id) || 0,
      isSpectator: t.isEliminated,
      isGhost: room.mode === "ELIMINATION" && t.isEliminated,
      ghostStreak: ghostStat?.ghostStreak || 0,
      ghostRoundAllCorrect: ghostStat?.ghostRoundAllCorrect || false,
      ghostTotalCorrect: ghostStat?.ghostTotalCorrect || 0,
      ghostTotalAnswered: ghostStat?.ghostTotalAnswered || 0,
      ghostCurrentRoundCorrect: ghostStat?.currentRoundCorrect || 0,
      eliminationInterval: (config?.eliminationIntervalQuestions || 3),
      eliminatedAtStage: ghostStat?.eliminatedAtStage,
      firstGhostStage: ghostStat?.firstGhostStage,
      hearts: room.mode === "MYSTERY_QUEST"
        ? (roomMysteryQuests.get(room.id)?.teamHearts?.[t.id] ?? roomMysteryQuests.get(room.id)?.initialHeartsPerTeam ?? 0)
        : undefined,
    };
  });

  const players: PlayerState[] = validPlayers.map((p) => {
    let isConnected = false;
    if (p.socketId && globalIO?.sockets.sockets.has(p.socketId)) {
      isConnected = true;
    } else if (p.socketId && !globalIO) {
      isConnected = true;
    } else {
      // Check if player has any other active socket in playerSockets
      for (const [sockId, pId] of playerSockets.entries()) {
        if (pId === p.id && globalIO?.sockets.sockets.has(sockId)) {
          isConnected = true;
          break;
        }
      }
    }
    const isOnline = isConnected || pendingDisconnects.has(p.id);
    const myTeam = p.teamId ? room.teams.find((t) => t.id === p.teamId) : null;
    const isSpectator = Boolean(myTeam?.isEliminated) || Boolean((p as any).isSpectator);

    return {
      id: p.id,
      name: p.name,
      avatar: p.avatar ?? undefined,
      score: p.score,
      teamId: p.teamId ?? undefined,
      isHost: false,
      isOnline,
      streak: playerStreakMap.get(p.id) || 0,
      isSpectator,
    };
  });

  const sharedCards = room.powerupCards.map((c) => ({
    id: c.id,
    type: c.type as any,
    ownerType: c.ownerType as any,
    teamId: undefined,
    used: c.used,
  }));

  const cachedRoom = roomCache.get(roomId);
  const effectiveStatus = (cachedRoom?.status ?? room.status) as any;
  const effectiveCurrentQuestion = cachedRoom?.currentQuestion ?? room.currentQuestion;

  // Auto-restore snapshots if server restarted while room was PLAYING
  if (effectiveStatus === "PLAYING") {
    restoreGameStateSnapshot(room);
  }

  // Đảm bảo Magic Wheel luôn có state đầy đủ, đọc đúng edition (kể cả LOBBY hoặc PLAYING)
  if (room.mode === "MAGIC_WHEEL" && !roomMagicWheels.has(room.id)) {
    const edition = config?.magicWheelEdition || "VIETNAMESE";
    const englishPreset = config?.magicWheelEnglishPreset || "RANDOM_MIX";
    const totalRounds = Math.min(8, Math.max(3, teams.length || 3));
    const puzzles = buildMagicWheelMatchPuzzles(teams.length, config?.magicWheelPuzzles, edition, englishPreset);
    const firstTeam = teams[0];
    const initialWheelState: MagicWheelState = {
      subMode: config?.magicWheelSubMode || "WORD_PUZZLE",
      edition,
      englishPreset,
      blackoutGuessedLetters: config?.magicWheelBlackoutGuessedLetters !== false,
      operationMode: config?.magicWheelOperationMode === "HOST_ASSISTED" ? "HOST_ASSISTED" : "SELF_SERVICE",
      roundStage: "TOSS_UP_1",
      mainRoundNumber: 0,
      totalMainRounds: totalRounds,
      sectors: generateMagicWheelSectors(1, "TOSS_UP_1", edition),
      currentTurnTeamId: firstTeam?.id || "",
      currentTurnTeamName: firstTeam?.name || "Đội 1",
      currentRound: 1,
      maxRounds: puzzles.length,
      puzzles,
      currentPuzzle: puzzles[0],
      isSpinning: false,
      spinPower: 50,
      targetRotationDegrees: 352.5,
      boardStage: "EMPTY_56",
      guessedLetters: [],
      wrongGuessesCount: {},
      freeSpinCount: {},
      roundScores: {},
      disqualifiedTeamIdsInRound: [],
      consecutiveWrongGuesses: {},
      pendingSpecialAction: "NONE",
      phase: "TOSS_UP_READY",
      lastActionMessage: edition === "ENGLISH"
        ? "Welcome to Wheel of Fortune! Ready for Toss-Up 1."
        : "Chào mừng bạn đến với Vòng Quay Tri Thức! Hãy chuẩn bị cho Vòng Đoán Nhanh 1.",
    };
    roomMagicWheels.set(room.id, initialWheelState);
    if (effectiveStatus === "PLAYING") {
      persistGameStateSnapshot(room.id).catch(() => {});
    }
  }

  const mysteryState = roomMysteryQuests.get(room.id);
  const effectiveQuestionIndex =
    room.mode === "MYSTERY_QUEST" && mysteryState
      ? mysteryState.currentTurnIndex
      : effectiveCurrentQuestion;

  return {
    id: room.id,
    code: room.code,
    name: room.name,
    mode: room.mode as any,
    teamMode: room.teamMode as any,
    status: effectiveStatus,
    currentQuestionIndex: effectiveQuestionIndex,
    totalQuestions: getTargetTotalQuestions(
      room.mode as any,
      config,
      teams.length,
      (roomQuestionsCache.get(roomId) || room.quizBank?.questions)?.length || 0
    ),
    teams,
    players,
    sharedCards,
    config: config,
    tournamentState: roomTournaments.get(room.id),
    magicWheelState: roomMagicWheels.get(room.id),
    gridCaroState: roomGridCaros.get(room.id),
    diceRaceState: roomDiceRaces.get(room.id),
    wagerState: roomWagers.get(room.id),
    mysteryQuestState: roomMysteryQuests.get(room.id),
    teamsLocked: Boolean(cachedRoom?.teamsLocked),
  };
}

function buildQuestionState(
  q: any,
  extra?: {
    order?: number;
    primaryTeamId?: string;
    primaryTeamName?: string;
    bloomLevel?: BloomLevel;
    isStealPhase?: boolean;
    stealBuzzedTeamId?: string;
    stealBuzzedTeamName?: string;
    stealAnsweringActive?: boolean;
    buzzAnsweringActive?: boolean;
    buzzedTeamId?: string;
    buzzedTeamName?: string;
    answerMethod?: "DEVICE" | "MC";
    tournamentMatchId?: string;
    tournamentTeam1Id?: string;
    tournamentTeam2Id?: string;
    gridCellId?: number;
    diceRollValue?: number;
    wagerPhase?: "WAGER_PERIOD" | "QUESTION_PERIOD" | "REVEAL_PERIOD";
    buzzUnlocked?: boolean;
    buzzUnlockMode?: "AUTO" | "MANUAL";
    buzzAutoDelaySeconds?: number;
    canRollDice?: boolean;
    bouncebackSelectPhase?: boolean;
    selectedPointLevel?: 10 | 20 | 30;
    streakCount?: number;
    speedBonusPercent?: number;
    rarityBonusPercent?: number;
    endsAt?: number;
    serverTime?: number;
    timerPending?: boolean;
    timerStarted?: boolean;
    answerSubmissionMode?: "SINGLE_SUBMIT" | "ALLOW_CHANGE";
    hasSharedPowerupUsed?: boolean;
  }
): QuestionState {
  const options = q.options as any[] | null;
  const bloomLevel = extra?.bloomLevel ?? getBloomLevelFromPoints(q.points);
  return {
    question: {
      id: q.id,
      type: q.type,
      content: q.content,
      options: options?.map(({ id, text }: any) => ({ id, text })),
      pairs: (q as any).pairs || (q as any).pairsLeft || undefined,
      timeLimit: q.timeLimit,
      mediaUrl: q.mediaUrl,
      mediaType: q.mediaType,
      hint: q.hint,
      order: extra?.order ?? q.order,
      points: q.points,
      bloomLevel,
    },
    timeLimit: q.timeLimit,
    startedAt: Date.now(),
    endsAt: extra?.endsAt,
    serverTime: extra?.serverTime ?? Date.now(),
    timerPending: extra?.timerPending ?? true,
    timerStarted: extra?.timerStarted ?? false,
    activeBoosts: [],
    bloomLevel,
    primaryTeamId: extra?.primaryTeamId,
    primaryTeamName: extra?.primaryTeamName,
    isStealPhase: extra?.isStealPhase,
    stealBuzzedTeamId: extra?.stealBuzzedTeamId,
    stealBuzzedTeamName: extra?.stealBuzzedTeamName,
    stealAnsweringActive: extra?.stealAnsweringActive,
    buzzAnsweringActive: extra?.buzzAnsweringActive,
    buzzedTeamId: extra?.buzzedTeamId,
    buzzedTeamName: extra?.buzzedTeamName,
    answerMethod: extra?.answerMethod,
    tournamentMatchId: extra?.tournamentMatchId,
    tournamentTeam1Id: extra?.tournamentTeam1Id,
    tournamentTeam2Id: extra?.tournamentTeam2Id,
    gridCellId: extra?.gridCellId,
    diceRollValue: extra?.diceRollValue,
    wagerPhase: extra?.wagerPhase,
    buzzUnlocked: extra?.buzzUnlocked,
    buzzUnlockMode: extra?.buzzUnlockMode,
    buzzAutoDelaySeconds: extra?.buzzAutoDelaySeconds,
    canRollDice: extra?.canRollDice,
    bouncebackSelectPhase: extra?.bouncebackSelectPhase,
    selectedPointLevel: extra?.selectedPointLevel,
    streakCount: extra?.streakCount,
    speedBonusPercent: extra?.speedBonusPercent,
    rarityBonusPercent: extra?.rarityBonusPercent,
    answerSubmissionMode: extra?.answerSubmissionMode,
    hasSharedPowerupUsed: extra?.hasSharedPowerupUsed ?? false,
  };
}

async function resolveQuestionTeamScores(
  io: IO,
  roomId: string,
  questionId: string
): Promise<{
  teamScoresUpdates: ScoreUpdate[];
  teamSummaries: TeamRevealSummary[];
  roomAccuracy: number;
  rarityBonusPercent: number;
  effectiveDifficulty?: number;
  itemDiscrimination?: number;
}> {
  await waitForPendingSubmissions(roomId);
  const qKey = `${roomId}:${questionId}`;
  if (roomQuestionScoresCache.has(qKey)) {
    return roomQuestionScoresCache.get(qKey)!;
  }
  if (roomQuestionProcessed.has(qKey)) {
    return { teamScoresUpdates: [], teamSummaries: [], roomAccuracy: 1, rarityBonusPercent: 0 };
  }
  roomQuestionProcessed.add(qKey);

  const room = await prisma.room.findUnique({
    where: { id: roomId },
    include: {
      teams: {
        orderBy: { createdAt: "asc" },
        include: { players: true },
      },
    },
  });
  if (!room || room.teamMode !== "TEAM" || (room.mode !== "CLASSIC" && room.mode !== "ELIMINATION")) {
    return { teamScoresUpdates: [], teamSummaries: [], roomAccuracy: 1, rarityBonusPercent: 0 };
  }

  const dbQuestion = await prisma.question.findUnique({ where: { id: questionId } });
  const question = await getResolvedQuestion(roomId, questionId, dbQuestion);
  if (!question) {
    return { teamScoresUpdates: [], teamSummaries: [], roomAccuracy: 1, rarityBonusPercent: 0 };
  }

  const answers = await prisma.answer.findMany({
    where: { roomId, questionId },
    include: { player: true, team: true },
  });

  const totalAnswers = answers.length;
  const correctAnswersTotal = answers.filter((a) => a.isCorrect === true).length;
  const roomAccuracy = totalAnswers > 0 ? correctAnswersTotal / totalAnswers : 1.0;

  const sortedTeams = [...room.teams].sort((a, b) => b.score - a.score);
  const midPoint = Math.max(1, Math.floor(sortedTeams.length / 2));
  const topHalfTeamIds = new Set(sortedTeams.slice(0, midPoint).map((t) => t.id));
  const bottomHalfTeamIds = new Set(sortedTeams.slice(midPoint).map((t) => t.id));

  let topHalfCorrect = 0;
  let topHalfTotal = 0;
  let bottomHalfCorrect = 0;
  let bottomHalfTotal = 0;

  for (const a of answers) {
    if (a.teamId && topHalfTeamIds.has(a.teamId)) {
      topHalfTotal++;
      if (a.isCorrect) topHalfCorrect++;
    } else if (a.teamId && bottomHalfTeamIds.has(a.teamId)) {
      bottomHalfTotal++;
      if (a.isCorrect) bottomHalfCorrect++;
    }
  }

  const irtMetrics = calculateItemIRTMetrics({
    rawPoints: question.points || 10,
    roomAccuracy,
    totalParticipants: totalAnswers || room.teams.length,
    topHalfCorrect,
    topHalfTotal,
    bottomHalfCorrect,
    bottomHalfTotal,
  });

  const rarityBonusPercent =
    room.mode === "CLASSIC" || room.mode === "ELIMINATION"
      ? Math.round(irtMetrics.bonusRate * 100)
      : roomAccuracy < 0.30
      ? Math.round((0.30 - roomAccuracy) * 1.5 * 100)
      : 0;

  const teamCardsMap = roomQuestionTeamCards.get(qKey);
  const teamScoresUpdates: ScoreUpdate[] = [];
  const teamSummaries: TeamRevealSummary[] = [];

  const isSandboxRoom = isSandboxRoomEntity(room);

  for (const team of room.teams) {
    const teamAnswers = answers
      .filter((a) => a.teamId === team.id)
      .sort((a, b) => new Date(b.submittedAt).getTime() - new Date(a.submittedAt).getTime());

    const humanMembers = team.players.filter((p) =>
      !isPlayerBot(p) && !p.id?.startsWith("bot_") && !p.name?.includes("🤖")
    );
    const hasHuman = humanMembers.length > 0 || team.players.some((p) =>
      p.name?.includes("Tester") || p.id?.startsWith("p_sb_") || p.id?.startsWith("sb_")
    );

    let totalOnline = 1;
    let correctAnswers: any[] = [];
    let correctTimes: number[] = [];

    if (!isSandboxRoom) {
      // ── REAL ROOM RULES ─────────────────────────────────────────────
      // "đối với bot, hệ thống không tính điểm, tức nghĩa đội không thể chỉ toàn bot"
      if (!hasHuman) {
        // Team has only bots or no human players -> cannot score in real room!
        teamScoresUpdates.push({ teamId: team.id, score: team.score, delta: 0 });
        teamSummaries.push({
          teamId: team.id,
          teamName: team.name,
          teamColor: team.color,
          totalOnlineMembers: 0,
          correctMembers: 0,
          pointsAwarded: 0,
          speedBonus: 0,
          multiplier: 1,
          streak: 0,
          avgTimeSpent: 0,
          basePoints: 0,
          speedPoints: 0,
          streakPoints: 0,
          rarityPoints: 0,
        });
        continue;
      }

      // Filter answers to ONLY include human members of this team
      const humanAnswers = teamAnswers.filter((a) =>
        !a.playerId || !isPlayerBot({ id: a.playerId })
      );

      // Average mechanism: Điểm trung bình cộng các thành viên
      const onlineHumans = humanMembers.filter((hm) => !!hm.socketId);
      totalOnline = Math.max(1, humanAnswers.length > 0 ? humanAnswers.length : (onlineHumans.length > 0 ? onlineHumans.length : humanMembers.length));

      correctAnswers = humanAnswers.filter((a) => a.isCorrect === true);
      correctTimes = correctAnswers
        .map((a) => a.timeSpent)
        .filter((t) => typeof t === "number" && t > 0);
    } else {
      // ── SANDBOX ROOM RULES ──────────────────────────────────────────
      // In sandbox mode, virtual bots can score to simulate 4-team leaderboards!
      const activeSbTeamId = roomSandboxActiveTeam.get(room.id);
      const isTesterTeam = (activeSbTeamId && activeSbTeamId === team.id) || hasHuman;

      if (isTesterTeam) {
        const testerAnswers = teamAnswers.filter((a) =>
          !a.playerId || !isPlayerBot({ id: a.playerId }) || a.playerId.startsWith("sb_") || a.playerId.startsWith("p_sb_")
        );
        const repAnswer = testerAnswers.find((a) => a.isCorrect === true) ||
                          teamAnswers.find((a) => a.isCorrect === true) ||
                          testerAnswers[0] ||
                          teamAnswers[0];
        const isRepCorrect = repAnswer?.isCorrect === true;
        totalOnline = 1;
        correctAnswers = isRepCorrect && repAnswer ? [repAnswer] : [];
        correctTimes = isRepCorrect && typeof repAnswer?.timeSpent === "number" ? [repAnswer.timeSpent] : [];
      } else {
        // Bot team: allow bot answer to score for leaderboard testing
        const repAnswer = teamAnswers.find((a) => a.isCorrect === true) || teamAnswers[0];
        const isRepCorrect = repAnswer?.isCorrect === true;
        totalOnline = 1;
        correctAnswers = isRepCorrect && repAnswer ? [repAnswer] : [];
        correctTimes = isRepCorrect && typeof repAnswer?.timeSpent === "number" ? [repAnswer.timeSpent] : [1500];
      }
    }

    let teamStreak = teamStreakMap.get(team.id) || 0;
    if (correctAnswers.length > 0) {
      teamStreak += 1;
      teamStreakMap.set(team.id, teamStreak);
    } else {
      teamStreak = 0;
      teamStreakMap.set(team.id, 0);
    }

    const activeCards = teamCardsMap?.get(team.id) || [];
    let multiplier = 1;
    let shielded = team.shieldCount > 0;
    if (activeCards.some((c) => c.type === "DOUBLE" || c.type === "SCORE_X2")) {
      multiplier = 2;
    }
    if (activeCards.some((c) => c.type === "SHIELD")) {
      shielded = true;
    }

    // Classic Gold Rush Question (x2 Points)
    const isGold = room.mode === "CLASSIC" && Boolean(roomGoldQuestions.get(room.id)?.has(question.id));
    if (isGold) {
      multiplier *= 2;
    }

    // In ELIMINATION mode: Ghost teams accumulate revival statistics instead of live board points
    if (room.mode === "ELIMINATION" && team.isEliminated) {
      let roomGhosts = roomEliminationGhostStats.get(room.id);
      if (!roomGhosts) {
        roomGhosts = new Map();
        roomEliminationGhostStats.set(room.id, roomGhosts);
      }
      let ghostStat = roomGhosts.get(team.id);
      if (!ghostStat) {
        ghostStat = { ghostStreak: 0, ghostTotalCorrect: 0, ghostTotalAnswered: 0, ghostTotalTimeSpent: 0, ghostRoundAllCorrect: false, currentRoundCorrect: 0 };
        roomGhosts.set(team.id, ghostStat);
      }
      if (teamAnswers.length > 0) {
        ghostStat.ghostTotalAnswered++;
        const timeSpentThisQ = teamAnswers[0]?.timeSpent || 0;
        ghostStat.ghostTotalTimeSpent = (ghostStat.ghostTotalTimeSpent || 0) + timeSpentThisQ;
        if (correctAnswers.length > 0) {
          ghostStat.ghostTotalCorrect++;
          ghostStat.ghostStreak++;
          ghostStat.currentRoundCorrect++;
        } else {
          ghostStat.ghostStreak = 0;
        }
      }
    }

    let penaltyMultiplier = 1;
    let isTargetedWithRiskCard = false;
    if (teamCardsMap) {
      for (const [, otherCards] of teamCardsMap) {
        if (otherCards.some((c) => (c.type === "PENALTY" || c.type === "ATTACK") && c.targetTeamId === team.id)) {
          penaltyMultiplier = 2;
          isTargetedWithRiskCard = true;
        }
      }
    }

    const hasDoubleCard = activeCards.some((c) => c.type === "DOUBLE");
    const hasRiskPowerup = hasDoubleCard || isTargetedWithRiskCard;

    const effectiveTeamConfig = {
      ...(room.config as any),
      timeBonusEnabled: room.mode === "CLASSIC" || room.mode === "ELIMINATION" ? Boolean((room.config as any)?.timeBonusEnabled !== false) : false,
    };

    const teamScoreRes = computeTeamQuestionScore({
      basePoints: question.points,
      timeLimit: question.timeLimit,
      totalOnlineMembers: totalOnline,
      correctMembers: correctAnswers.length,
      correctTimes,
      config: effectiveTeamConfig,
      multiplier,
      shielded,
      penaltyMultiplier,
      hasRiskPowerup,
      roomAccuracy,
      topHalfCorrect,
      topHalfTotal,
      bottomHalfCorrect,
      bottomHalfTotal,
      streak: teamStreak,
      mode: room.mode as any,
    });
    const teamPoints = teamScoreRes.points;
    const speedBonus = teamScoreRes.speedBonus;
    const empiricalMultiplier = teamScoreRes.empiricalMultiplier;

    if (room.mode === "ELIMINATION" && team.isEliminated) {
      // Eliminated ghost team does not gain live score on main board
      teamSummaries.push({
        teamId: team.id,
        teamName: team.name,
        teamColor: team.color,
        totalOnlineMembers: totalOnline,
        correctMembers: correctAnswers.length,
        pointsAwarded: 0,
        speedBonus: Math.round(speedBonus * 100),
        multiplier,
        activeCard: activeCards[0]?.type,
        empiricalMultiplier,
        basePoints: teamScoreRes.basePoints,
        speedPoints: teamScoreRes.speedPoints,
        streakPoints: teamScoreRes.streakPoints,
        rarityPoints: teamScoreRes.rarityPoints,
        streak: teamStreak,
        avgTimeSpent: teamScoreRes.avgTimeSpent,
        isEliminated: true,
        effectiveDifficulty: teamScoreRes.effectiveDifficulty,
        discrimination: teamScoreRes.discrimination,
      });
      continue;
    }

    const tRes = await applyScoreDeltaToTeam(team.id, teamPoints);

    if (teamAnswers.length > 0) {
      await prisma.answer.updateMany({
        where: { roomId, questionId, teamId: team.id },
        data: { pointsAwarded: teamPoints },
      }).catch(console.error);
    }

    teamScoresUpdates.push({
      teamId: team.id,
      score: tRes.newScore,
      delta: tRes.effectiveDelta,
    });

    teamSummaries.push({
      teamId: team.id,
      teamName: team.name,
      teamColor: team.color,
      totalOnlineMembers: totalOnline,
      correctMembers: correctAnswers.length,
      pointsAwarded: teamPoints,
      speedBonus: Math.round(speedBonus * 100),
      multiplier,
      activeCard: activeCards[0]?.type,
      empiricalMultiplier,
      basePoints: teamScoreRes.basePoints,
      speedPoints: teamScoreRes.speedPoints,
      streakPoints: teamScoreRes.streakPoints,
      rarityPoints: teamScoreRes.rarityPoints,
      streak: teamStreak,
      avgTimeSpent: teamScoreRes.avgTimeSpent,
      isEliminated: false,
      effectiveDifficulty: teamScoreRes.effectiveDifficulty,
      discrimination: teamScoreRes.discrimination,
    });
  }

  const scoreResult = {
    teamScoresUpdates,
    teamSummaries,
    roomAccuracy,
    rarityBonusPercent,
    effectiveDifficulty: irtMetrics.bEffective,
    itemDiscrimination: irtMetrics.discrimination,
  };
  roomQuestionScoresCache.set(qKey, scoreResult);
  return scoreResult;
}

async function finalizeQuestionOnTimeUp(io: IO, roomId: string, roomCode: string, questionId: string, skipTimerExpiredEmit: boolean = false) {
  const activeQ = roomActiveQuestions.get(roomId);
  if (activeQ?.question?.id && activeQ.question.id !== questionId) {
    return;
  }
  stopQuestionTimer(roomId);
  await waitForPendingSubmissions(roomId);

  const key = `${roomId}:timer`;
  roomRemainingTimes.set(key, 0);
  roomTimerEndsAt.delete(roomId);
  io.to(`room:${roomCode}`).emit("game:timer", { remaining: 0, total: 30, endsAt: Date.now(), serverTime: Date.now() });
  if (!skipTimerExpiredEmit) {
    io.to(`room:${roomCode}`).emit("game:timer:expired", { questionId });
  }

  const room = await prisma.room.findUnique({ where: { id: roomId } });
  if (!room) return;
  const qKey = `${roomId}:${questionId}`;

  const isMcMode = (room.config as any)?.answerMethod === "MC";
  if (isMcMode) {
    // Trong chế độ MC/Admin proxy: MC chọn đáp án và công bố đáp án hoàn toàn THỦ CÔNG!
    // Hết giờ thì timer dừng và thông báo hết giờ, nhưng tuyệt đối không tự động reveal!
    return;
  }

  if (room.mode === "BOUNCEBACK") {
    const stealInfo = roomStealBuzzed.get(qKey);
    const primary = roomPrimaryTeams.get(qKey);
    const activeQ = roomActiveQuestions.get(roomId);
    const question = await prisma.question.findUnique({ where: { id: questionId } });

    if (stealInfo) {
      const existingAns = await prisma.answer.findFirst({
        where: {
          roomId,
          questionId,
          OR: [
            { teamId: stealInfo.teamId },
            { playerId: stealInfo.playerId },
          ],
        },
        orderBy: { submittedAt: "desc" },
      });
      const ansArr: string[] = existingAns?.answer ? (Array.isArray(existingAns.answer) ? (existingAns.answer as any[]).map(String) : [String(existingAns.answer)]) : [];
      const { isAutoCorrect, answerText } = evaluateAnswerCorrectness(question, ansArr);
      if (activeQ) {
        activeQ.bouncebackAwaitingJudgment = "STEAL";
        activeQ.bouncebackStealAnswer = ansArr;
        activeQ.bouncebackAutoCorrect = isAutoCorrect;
        activeQ.bouncebackAnswerText = answerText;
        io.to(`room:${roomCode}`).emit("game:question", activeQ);
      }
      const stealTimeoutPayload = {
        phase: "STEAL" as const,
        targetTeamId: stealInfo.teamId,
        targetTeamName: stealInfo.teamName,
        answer: ansArr,
        points: roomBouncebackSelectedPoints.get(qKey) ?? 20,
        isAutoCorrect,
        answerText,
      };
      io.to(`room:${roomCode}`).emit("game:bounceback:awaiting_judgment", stealTimeoutPayload);
      io.to(`room:${roomCode}:admin`).emit("game:bounceback:awaiting_judgment", stealTimeoutPayload);
      return;
    } else if (primary) {
      const teamPlayers = await prisma.player.findMany({ where: { roomId, teamId: primary.teamId }, select: { id: true } });
      const teamPlayerIds = teamPlayers.map((p) => p.id);
      const existingAns = await prisma.answer.findFirst({
        where: {
          roomId,
          questionId,
          OR: [
            { teamId: primary.teamId },
            ...(teamPlayerIds.length > 0 ? [{ playerId: { in: teamPlayerIds } }] : []),
          ],
        },
        orderBy: { submittedAt: "desc" },
      });
      const ansArr: string[] = existingAns?.answer ? (Array.isArray(existingAns.answer) ? (existingAns.answer as any[]).map(String) : [String(existingAns.answer)]) : [];
      const { isAutoCorrect, answerText } = evaluateAnswerCorrectness(question, ansArr);
      if (activeQ) {
        activeQ.bouncebackAwaitingJudgment = "PRIMARY";
        activeQ.bouncebackPrimaryAnswer = ansArr;
        activeQ.bouncebackAutoCorrect = isAutoCorrect;
        activeQ.bouncebackAnswerText = answerText;
        io.to(`room:${roomCode}`).emit("game:question", activeQ);
      }
      const primaryTimeoutPayload = {
        phase: "PRIMARY" as const,
        targetTeamId: primary.teamId,
        targetTeamName: primary.teamName,
        answer: ansArr,
        points: roomBouncebackSelectedPoints.get(qKey) ?? 20,
        isAutoCorrect,
        answerText,
      };
      io.to(`room:${roomCode}`).emit("game:bounceback:awaiting_judgment", primaryTimeoutPayload);
      io.to(`room:${roomCode}:admin`).emit("game:bounceback:awaiting_judgment", primaryTimeoutPayload);
      return;
    }
  } else if (room.mode === "BUZZ") {
    if (roomBuzzFirst.has(qKey)) {
      await finalizeBuzzAnswer(io, roomId, roomCode, questionId);
    }
  } else if (room.mode === "TOURNAMENT") {
    await finalizeTournamentQuestion(io, roomId, roomCode, questionId);
  } else if (room.mode === "GRID_CARO") {
    await finalizeGridCaroQuestion(io, roomId, roomCode, questionId);
  } else if (room.mode === "WAGER") {
    await finalizeWagerQuestion(io, roomId, roomCode, questionId);
  } else if (room.mode === "DICE_RACE") {
    await finalizeDiceRaceQuestion(io, roomId, roomCode, questionId);
  } else if (room.mode === "CLASSIC" || room.mode === "ELIMINATION") {
    if (room.teamMode !== "TEAM") {
      await finalizeIndividualScores(io, roomId, roomCode, questionId);
    }
    await revealCurrentAnswer(io, roomId, roomCode, questionId);
  } else {
    // Catch-all fallback: never leave any mode hanging when countdown reaches 0
    if (room.teamMode !== "TEAM") {
      await finalizeIndividualScores(io, roomId, roomCode, questionId);
    }
    await revealCurrentAnswer(io, roomId, roomCode, questionId);
  }
}

function startQuestionTimer(io: IO, roomCode: string, roomId: string, questionId: string, timeLimit: number) {
  stopQuestionTimer(roomId);

  const key = `${roomId}:timer`;
  const endsAt = Date.now() + timeLimit * 1000;
  roomQuestionStartedAt.set(roomId, Date.now());
  roomTimerEndsAt.set(roomId, endsAt);
  roomRemainingTimes.set(key, timeLimit);

  const activeQ = roomActiveQuestions.get(roomId);
  if (activeQ && activeQ.question?.id === questionId) {
    activeQ.timerPending = false;
    activeQ.timerStarted = true;
    activeQ.endsAt = endsAt;
    activeQ.serverTime = Date.now();
  }

  // Broadcast immediate sync tick with authoritative endsAt and server timestamp
  io.to(`room:${roomCode}`).emit("game:timer", {
    remaining: timeLimit,
    total: timeLimit,
    endsAt,
    serverTime: Date.now(),
  });

  roomTimers.set(key, setInterval(async () => {
    const cur = roomRemainingTimes.get(key) ?? timeLimit;
    const remaining = cur - 1;
    roomRemainingTimes.set(key, remaining);
    io.to(`room:${roomCode}`).emit("game:timer", {
      remaining: Math.max(0, remaining),
      total: timeLimit,
      endsAt,
      serverTime: Date.now(),
    });
    if (remaining <= 0) {
      stopQuestionTimer(roomId);
      // 350ms network grace window so packets clicked in the last fraction of a second arrive before time-up finalization
      await new Promise((r) => setTimeout(r, 350));
      await waitForPendingSubmissions(roomId);
      await finalizeQuestionOnTimeUp(io, roomId, roomCode, questionId);
    }
  }, 1000) as unknown as NodeJS.Timeout);
}

async function buildLeaderboard(roomId: string) {
  const room = await prisma.room.findUnique({
    where: { id: roomId },
    include: {
      teams: true,
      players: true,
      answers: true,
    },
  });
  if (!room) return [];

  const championId = roomTieBreakers.get(roomId)?.championTeamId;

  if (room.mode === "DICE_RACE") {
    const diceState = roomDiceRaces.get(roomId);
    if (diceState) {
      return room.teams
        .slice()
        .sort((a, b) => {
          if (championId) {
            if (a.id === championId) return -1;
            if (b.id === championId) return 1;
          }
          const progA = diceState.teamPositions[a.id];
          const progB = diceState.teamPositions[b.id];
          if (progA?.hasFinished && progB?.hasFinished) {
            return (progA.finishRank || 999) - (progB.finishRank || 999);
          }
          if (progA?.hasFinished) return -1;
          if (progB?.hasFinished) return 1;
          const posA = progA?.position ?? 0;
          const posB = progB?.position ?? 0;
          if (posB !== posA) return posB - posA;
          const corrA = room.answers.filter((ans) => ans.teamId === a.id && ans.isCorrect).length;
          const corrB = room.answers.filter((ans) => ans.teamId === b.id && ans.isCorrect).length;
          return corrB - corrA;
        })
        .map((t, i) => {
          const prog = diceState.teamPositions[t.id];
          const pos = prog?.position ?? 0;
          return {
            rank: i + 1,
            teamId: t.id,
            name: t.name,
            score: pos + 1,
            correctAnswers: room.answers.filter((a) => a.teamId === t.id && a.isCorrect).length,
            totalAnswers: room.answers.filter((a) => a.teamId === t.id).length,
          };
        });
    }
  }

  if (room.teamMode === "TEAM") {
    return room.teams
      .slice()
      .sort((a, b) => {
        if (championId) {
          if (a.id === championId && a.score === b.score) return -1;
          if (b.id === championId && a.score === b.score) return 1;
        }
        return b.score - a.score;
      })
      .map((t, i) => ({
        rank: i + 1,
        teamId: t.id,
        name: t.name,
        score: t.score,
        correctAnswers: room.answers.filter((a) => a.teamId === t.id && a.isCorrect).length,
        totalAnswers: room.answers.filter((a) => a.teamId === t.id).length,
      }));
  } else {
    const validPlayers = room.players.filter((p) => !p.isHost && p.name !== "Host" && p.name !== "Admin Host");
    return validPlayers
      .slice()
      .sort((a, b) => {
        if (championId) {
          if (a.id === championId && a.score === b.score) return -1;
          if (b.id === championId && a.score === b.score) return 1;
        }
        return b.score - a.score;
      })
      .map((p, i) => ({
        rank: i + 1,
        playerId: p.id,
        name: p.name,
        score: p.score,
        correctAnswers: room.answers.filter((a) => a.playerId === p.id && a.isCorrect).length,
        totalAnswers: room.answers.filter((a) => a.playerId === p.id).length,
      }));
  }
}

async function safelyFinishGame({
  io,
  room,
  questions,
}: {
  io: IO;
  room: any;
  questions?: any[];
}): Promise<boolean> {
  const leaderboard = await buildLeaderboard(room.id);
  const shouldEnd = await checkAndTriggerTieBreakerIfTied({
    io,
    room,
    leaderboard,
    roomQuestions: questions,
    onGameEnd: async () => {
      room.status = "FINISHED";
      roomCache.set(room.id, room);
      await prisma.room.update({
        where: { id: room.id },
        data: { status: "FINISHED", endedAt: new Date() },
      }).catch(console.error);
      const finalLb = await buildLeaderboard(room.id);
      io.to(`room:${room.code}`).emit("game:ended", { leaderboard: finalLb });
      setTimeout(() => cleanupRoomInMemory(room.id), 5000);
    },
  });

  if (!shouldEnd) {
    return false;
  }

  room.status = "FINISHED";
  roomCache.set(room.id, room);
  await prisma.room.update({
    where: { id: room.id },
    data: { status: "FINISHED", endedAt: new Date() },
  }).catch(console.error);
  io.to(`room:${room.code}`).emit("game:ended", { leaderboard });
  setTimeout(() => cleanupRoomInMemory(room.id), 5000);
  return true;
}
