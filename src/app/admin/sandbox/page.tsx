"use client";

import { useEffect, useRef, useState, useCallback, useMemo, memo, type MutableRefObject } from "react";
import { io, Socket } from "socket.io-client";
import type {
  ServerToClientEvents,
  ClientToServerEvents,
  RoomState,
  TeamState,
  QuestionState,
  GameMode,
  CardType,
  DiceRaceState,
  WagerState,
  TeamWager,
  GamePreparePayload,
  GameIntermissionPayload,
  TournamentState,
  MysteryQuestState,
  GridCaroState,
  TieBreakerState,
  TieBreakerTeam,
} from "@/types";
import { CARD_METADATA, quantizeOlympiaTimeLimit } from "@/types";
import Link from "next/link";
import GameModeRulesModal from "@/components/ui/GameModeRulesModal";
import RoomQRCodeModal from "@/components/room/RoomQRCodeModal";
import FloatingLegalButton from "@/components/ui/FloatingLegalButton";
import GlobalSettingsModal from "@/components/ui/GlobalSettingsModal";
import GameModeIcon from "@/components/ui/GameModeIcon";
import ArenaModeLaunchTransition from "@/components/ui/ArenaModeLaunchTransition";
import { MODE_DISPLAY_NAMES, getLocalizedModeMeta } from "@/lib/game-engine/game-modes-meta";
import { useTranslation, type Language } from "@/lib/i18n";
import MysteryQuestBoard from "@/components/modes/MysteryQuestBoard";
import MagicWheelBoard from "@/components/modes/MagicWheelBoard";
import OlympiaSandboxStudio from "@/components/olympia/OlympiaSandboxStudio";
import { TtsManagerModal } from "@/components/olympia/TtsManagerModal";
import HostConsole from "@/components/olympia/HostConsole";
import PlayerPad from "@/components/olympia/PlayerPad";
import OlympiaBotConfigModal from "@/components/olympia/OlympiaBotConfigModal";
import {
  useOlympiaSandboxBots,
  type BotSpeechAnnouncement,
} from "@/components/olympia/useOlympiaSandboxBots";
import {
  BOT_MOOD_META,
  BOT_TIER_PRESETS,
  type BotMentalState,
  type OlympiaBotProfile,
} from "@/lib/olympia/bot-engine";
import { ROUND_LABELS, type ChpQuestionLimit, type OlympiaState, type RulesetId } from "@/lib/olympia/types";
import { getOlympiaBanks, getPresetOlympiaBanks } from "@/lib/olympia/olympia-storage";
import { RULESET_YEAR_BUTTONS, RULESETS } from "@/lib/olympia/rulesets";
import {
  unlockOlympiaTTS,
  isTtsEnabled,
  setTtsEnabled,
  speakTTS,
  cancelTTS,
  resetOlympiaTtsSession,
  playTestMCVoices,
} from "@/lib/olympia/tts";

const CANONICAL_RULESET_MAP: Record<string, string> = {
  O27: "O26",
  O25: "O24",
  O19: "O15",
  O18: "O15",
  O17: "O15",
  O16: "O15",
};
import {
  generateMagicWheelSectors,
  generateSpecialRoundWheelSectors,
  DEFAULT_MAGIC_WHEEL_PUZZLES,
  buildMagicWheelMatchPuzzles,
  calculateSpinDestination,
  normalizeVietnameseBaseLetter,
  checkLetterInSecretPhrase,
  isPuzzleFullyRevealed,
  matchWholeSecretPhrase,
  calculateSpecialRoundAllowedLetters,
  generateFlexibleMCCommentary,
  VIETNAMESE_ALPHABET,
  BASE_24_SECTORS,
  isVietnameseAlphabetLetter,
  hasRemainingConsonants,
  checkNoMoreConsonants,
  detectQuizBankLanguage,
} from "@/lib/game-engine/magic-wheel";
import TieBreakerOverlay from "@/components/modes/TieBreakerOverlay";
import type { MagicWheelState, MagicWheelPuzzle } from "@/types";
import { soundManager } from "@/lib/sound-manager";
import {
  generateMysteryStageForTurn,
  handleFlipCard as handleMysteryFlipCard,
  handleCashOut as handleMysteryCashOut,
  handleChooseStealTarget as handleMysteryChooseStealTarget,
  generateMysteryPromoPerk,
  shuffleMemoryPairsTiles,
  handleMemoryPairsSecondChanceDecision,
  handleOneShotDoorsDecision as handleMysteryDoorsDecision,
  handleTarotRedraw as handleMysteryTarotRedraw,
  handleTarotConfirmKeep as handleMysteryTarotConfirmKeep,
  handlePushYourLuckUsePeek as handleMysteryPushYourLuckUsePeek,
  handleTarotProphecyDecision as handleMysteryTarotProphecyDecision,
  synchronizeMysteryStageWithQuestionPoints,
  handleAncientTarotDraw,
  handleAncientTarotSpinWheel,
  handleAncientTarotGambleDecision,
  roundToMultipleOfFive,
  startSurvivalPenaltyMinigame,
  getInitialMemoryPairsState,
} from "@/lib/game-engine/mystery-quest";
import { allocateQuestionsForMatch, calculateModeDerivedConfig } from "@/lib/game-engine/question-allocator";
import { offlineStorage, DEFAULT_OFFLINE_BANK } from "@/lib/offline-storage";
import { generateBalancedDiceTiles, handleDiceRaceLanding } from "@/lib/game-engine/dice-race";
import { getDefaultAllowedPowerupsForMode, isSharedPowerup, SHARED_POWERUP_TYPES, distributeCategorizedCardsToTeams, DEFAULT_SHARED_POWERUP_PROBABILITY } from "@/lib/game-engine/powerups";
import { getTargetTotalQuestions } from "@/lib/utils";
import { normalizeToThreeLevels, getBasePointsForMode, calculateItemIRTMetrics } from "@/lib/game-engine/scoring";
import { evaluateAnswerCorrectness } from "@/lib/game-engine/evaluator";
import { getBroadTopic } from "@/lib/topics";
import ScaledDisplayFrame from "@/components/olympia/ScaledDisplayFrame";
import { getBloomLevelFromPoints } from "@/types";
import {
  syncClockWithServer,
  calculateAuthoritativeTimer,
  calibrateClockFromPacket,
} from "@/lib/clock-sync";

function checkOfflineCanAnyTeamBet(
  teams: TeamState[],
  wagerState: WagerState,
  nextMinOption: number
): boolean {
  if (wagerState.maxBetCap && nextMinOption > wagerState.maxBetCap) {
    return false;
  }
  return teams.some((t) => {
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

const ONLINE_ONLY_MODES = new Set<GameMode>(["OLYMPIA", "BUZZ", "BOUNCEBACK", "MAGIC_WHEEL"]);

const BASE_AVAILABLE_MODES: Array<{
  mode: GameMode;
  emoji: string;
  gradient: string;
  accentColor: string;
  glowClass: string;
}> = [
  {
    mode: "GRID_CARO",
    emoji: "🏁",
    gradient: "from-cyan-600 via-blue-600 to-indigo-700",
    accentColor: "#06b6d4",
    glowClass: "glow-neon-cyan",
  },
  {
    mode: "MYSTERY_QUEST",
    emoji: "🗝️",
    gradient: "from-violet-600 via-purple-600 to-pink-600",
    accentColor: "#a855f7",
    glowClass: "glow-neon-purple",
  },
  {
    mode: "WAGER",
    emoji: "💰",
    gradient: "from-amber-500 via-yellow-600 to-orange-600",
    accentColor: "#f59e0b",
    glowClass: "glow-neon-amber",
  },
  {
    mode: "DICE_RACE",
    emoji: "🎲",
    gradient: "from-orange-500 via-amber-600 to-yellow-600",
    accentColor: "#f97316",
    glowClass: "glow-neon-amber",
  },
  {
    mode: "BOUNCEBACK",
    emoji: "🔄",
    gradient: "from-emerald-600 via-teal-600 to-cyan-600",
    accentColor: "#10b981",
    glowClass: "glow-neon-emerald",
  },
  {
    mode: "BUZZ",
    emoji: "🛎️",
    gradient: "from-rose-600 via-red-600 to-amber-600",
    accentColor: "#ef4444",
    glowClass: "glow-neon-rose",
  },
  {
    mode: "MAGIC_WHEEL",
    emoji: "🎡",
    gradient: "from-amber-600 via-orange-600 to-yellow-600",
    accentColor: "#f59e0b",
    glowClass: "glow-neon-amber",
  },
  {
    mode: "TOURNAMENT",
    emoji: "🏆",
    gradient: "from-indigo-600 via-purple-600 to-blue-700",
    accentColor: "#6366f1",
    glowClass: "glow-neon-purple",
  },
  {
    mode: "ELIMINATION",
    emoji: "💀",
    gradient: "from-purple-700 via-pink-700 to-rose-700",
    accentColor: "#d946ef",
    glowClass: "glow-neon-rose",
  },
  {
    mode: "CLASSIC",
    emoji: "⚡",
    gradient: "from-blue-600 via-indigo-600 to-cyan-500",
    accentColor: "#3b82f6",
    glowClass: "glow-neon-cyan",
  },
  {
    mode: "OLYMPIA",
    emoji: "🏔️",
    gradient: "from-sky-600 via-blue-600 to-indigo-700",
    accentColor: "#38bdf8",
    glowClass: "glow-neon-cyan",
  },
];

export interface AvailableModeItem {
  mode: GameMode;
  name: string;
  emoji: string;
  tagline: string;
  badge: string;
  gradient: string;
  accentColor: string;
  glowClass: string;
  perks: string[];
}

function getAvailableModes(lang: Language = "vi"): AvailableModeItem[] {
  // Mode TOURNAMENT tạm thời được ẩn khỏi danh sách lựa chọn trên UI
  return BASE_AVAILABLE_MODES.filter((m) => m.mode !== "TOURNAMENT").map((m) => {
    const loc = getLocalizedModeMeta(m.mode, lang);
    return {
      ...m,
      name: loc.name,
      tagline: loc.tagline,
      badge: loc.badge,
      perks: loc.perks,
    };
  });
}

function countOlympiaQuestions(s: any): number {
  if (!s) return 0;
  const kdShared = s.khoiDong?.shared?.length || 0;
  const kdSolo = Object.values(s.khoiDong?.solo || {}).reduce((sum: number, arr: any) => sum + (arr?.length || 0), 0);
  const vcnv = (s.vcnv?.rows?.length || 0) + (s.vcnv?.centerQuestion ? 1 : 0);
  const tt = s.tangToc?.length || 0;
  const vd = Object.values(s.veDich || {}).reduce((sum: number, arr: any) => sum + (arr?.length || 0), 0);
  return kdShared + kdSolo + vcnv + tt + vd;
}

export default function AdminSandboxPage() {
  const { language } = useTranslation();
  const AVAILABLE_MODES = useMemo(() => getAvailableModes(language), [language]);
  const [olympiaSandboxActive, setOlympiaSandboxActive] = useState<boolean>(false);
  const [olympiaAutoTurnSignal, setOlympiaAutoTurnSignal] = useState<{ key: string; seat: number } | null>(null);
  const [ttsVer, setTtsVer] = useState<number>(0);
  const olympiaAutoTurnKeyRef = useRef<string>("");
  const [code, setCode] = useState<string>("");
  const [inputCode, setInputCode] = useState<string>("");
  const [selectedMode, setSelectedMode] = useState<GameMode>("GRID_CARO");
  const [selectedBankId, setSelectedBankId] = useState<string>("");
const [olympiaRulesetId, setOlympiaRulesetId] = useState<string>("O26");
  const [olympiaO22Quarter, setOlympiaO22Quarter] = useState<1 | 2 | 3>(1);
  const [olympiaChpLimit, setOlympiaChpLimit] = useState<ChpQuestionLimit>(3);
  const [sandboxPlayIntroOnCreate, setSandboxPlayIntroOnCreate] = useState<boolean>(true);
  const [quizBanks, setQuizBanks] = useState<{ id: string; title: string; isWordPuzzle?: boolean; _count?: { questions: number } }[]>([]);
  const lastUserEditionChangeTimestampRef = useRef<number>(0);

  const isWordPuzzleBank = useCallback((bank: any) => {
    if (!bank) return false;
    if (bank.isMixed === true) return false;
    if (bank.id?.startsWith("bank_mw_preset")) return true;
    if (bank.isPureWordPuzzle === true) return true;
    if (bank.isWordPuzzle === true && !bank.isMixed) return true;
    return /chiếc nón kỳ diệu|vòng quay tri thức|ô chữ|magic wheel/i.test(bank.title || "");
  }, []);

  const [creating, setCreating] = useState(false);
  const [isLaunchingAnim, setIsLaunchingAnim] = useState(false);
  const [isLaunchReady, setIsLaunchReady] = useState(false);
  const [launchSourceRect, setLaunchSourceRect] = useState<{ top: number; left: number; width: number; height: number } | null>(null);
  const [launchingMeta, setLaunchingMeta] = useState<AvailableModeItem | null>(null);
  const [roomState, setRoomState] = useState<RoomState | null>(null);

  const effectiveActiveMode = roomState?.mode || selectedMode;

  const formatCleanBankTitle = useCallback((bank: any) => {
    if (bank.isOlympia || effectiveActiveMode === "OLYMPIA") {
      const cleanTitle = (bank.title || bank.name || "")
        .replace(/^\[(?:Olympia|Đề\s*thi|Ô\s*chữ|Trắc\s*nghiệm)\]\s*/gi, "")
        .replace(/^\((?:Olympia|Đề\s*thi|Ô\s*chữ|Trắc\s*nghiệm)\)\s*/gi, "")
        .trim();
      const count = bank._count?.questions ?? countOlympiaQuestions(bank.set);
      return `🏔️ ${cleanTitle}${count > 0 ? ` (${count} câu)` : ""}`;
    }
    const isWp = isWordPuzzleBank(bank);
    const icon = isWp ? "🔤 " : "🎯 ";
    const cleanTitle = (bank.title || "")
      .replace(/^\[(?:Ô\s*Chữ|Trắc\s*Nghiệm|MCQ|VTV3|Ô\s*chữ\s*VTV3)\]\s*/gi, "")
      .replace(/^\((?:Ô\s*Chữ|Trắc\s*Nghiệm|MCQ|VTV3|Ô\s*chữ\s*VTV3)\)\s*/gi, "")
      .replace(/\(VTV3\)/gi, "(Tiếng Việt)")
      .replace(/VTV3 Huyền Thoại/gi, "Văn Hóa & Lịch Sử")
      .replace(/VTV3/gi, "")
      .trim();
    const count = bank._count?.questions ?? (isWp ? 11 : 25);
    return `${icon}${cleanTitle} (${count} ${isWp ? "vòng" : "câu"})`;
  }, [isWordPuzzleBank, effectiveActiveMode]);


  const compatibleBanks = useMemo(() => {
    if (effectiveActiveMode === "OLYMPIA") {
      const olyBanks = getOlympiaBanks();
      return olyBanks.map((b) => ({
        id: b.id,
        title: b.name,
        name: b.name,
        description: b.description,
        isOlympia: true,
        set: b.set,
        _count: {
          questions: countOlympiaQuestions(b.set),
        },
      }));
    }
    const isMw = effectiveActiveMode === "MAGIC_WHEEL";
    if (isMw) {
      // chế độ Vòng Quay Trí Tuệ: CHỈ hiển thị bộ đề Ô Chữ (Word Puzzle)! Chặn tuyệt đối đề trắc nghiệm và Olympia!
      return quizBanks.filter((b: any) => isWordPuzzleBank(b) && !b.isOlympia);
    }
    // Các chế độ trắc nghiệm thông thường: CHỈ hiển thị đề trắc nghiệm! Chặn tuyệt đối đề Ô Chữ và Olympia!
    return quizBanks.filter((b: any) => !isWordPuzzleBank(b) && !b.isOlympia);
  }, [quizBanks, effectiveActiveMode, isWordPuzzleBank]);

  useEffect(() => {
    if (compatibleBanks.length > 0) {
      if (!selectedBankId || !compatibleBanks.some((b) => b.id === selectedBankId)) {
        setSelectedBankId(compatibleBanks[0].id);
      }
    } else if (selectedBankId && !compatibleBanks.some((b) => b.id === selectedBankId)) {
      setSelectedBankId("");
    }
  }, [effectiveActiveMode, compatibleBanks, selectedBankId]);

  const [currentQuestion, setCurrentQuestion] = useState<QuestionState | null>(null);
  const [timer, setTimer] = useState<{ remaining: number; total: number; endsAt?: number } | null>(null);
  const [adminQuestionData, setAdminQuestionData] = useState<{
    questionId: string;
    options: any[];
    answer?: string;
    type?: string;
    explanation?: string;
  } | null>(null);
  const [showMcCheatSheet, setShowMcCheatSheet] = useState(true);
  const [sandboxTieBreaker, setSandboxTieBreaker] = useState<TieBreakerState | null>(null);
  const adminQuestionDataRef = useRef<{
    questionId: string;
    options: any[];
    answer?: string;
    type?: string;
    explanation?: string;
  } | null>(null);
  const offlineTeamMultiplierRef = useRef<Map<string, number>>(new Map());

  // Offline Sandbox Simulator State & Iframe Refs
  const [isOfflineSandbox, setIsOfflineSandbox] = useState(false);
  const displayIframeRef = useRef<HTMLIFrameElement | null>(null);
  const playerIframeRef = useRef<HTMLIFrameElement | null>(null);
  const sandboxChannelRef = useRef<BroadcastChannel | null>(null);
  const offlineQuestionsRef = useRef<any[]>([]);
  const offlineQIndexRef = useRef<number>(-1);
  const offlineTimerRef = useRef<NodeJS.Timeout | null>(null);
  const offlineRemainingRef = useRef<number>(0);
  const offlineAnswersRef = useRef<Map<string, { answer: any; isCorrect: boolean; points: number; timeSpent?: number }>>(new Map());
  const offlineUsedQuestionIdsRef = useRef<Set<string>>(new Set());
  const offlineFinalizedActorsRef = useRef<Set<string>>(new Set());
  const offlineSharedPowerupUsedThisQuestionRef = useRef<boolean>(false);
  const magicWheelTossUpIntervalRef = useRef<NodeJS.Timeout | null>(null);
  const magicWheelTossUpFirstTimerRef = useRef<NodeJS.Timeout | null>(null);

  // Active Team Switcher in Mobile Device Viewport
  const [activeTeamIndex, setActiveTeamIndex] = useState<number>(0);
  const activeTeamIdRef = useRef<string>("");
  const initialTeamOrderRef = useRef<string[]>([]);
  // Customizable Sandbox Teams (2 to 8 teams)
  const [sandboxCustomTeams, setSandboxCustomTeams] = useState<Array<{ name: string; color: string; gender?: "male" | "female" }>>(() => {
    try {
      if (typeof window !== "undefined") {
        const saved = localStorage.getItem("sandbox_custom_teams");
        if (saved) {
          const parsed = JSON.parse(saved);
          if (Array.isArray(parsed) && parsed.length >= 2) return parsed;
        }
      }
    } catch {}
    return [
      { name: "Thí sinh 1", color: "#38bdf8", gender: "female" },
      { name: "Thí sinh 2", color: "#38bdf8", gender: "male" },
      { name: "Thí sinh 3", color: "#38bdf8", gender: "female" },
      { name: "Thí sinh 4", color: "#38bdf8", gender: "male" },
    ];
  });

  const handleSetSandboxTeamCount = (count: number) => {
    const clamped = Math.max(2, Math.min(8, count));
    const palette = ["#38bdf8", "#38bdf8", "#38bdf8", "#38bdf8", "#38bdf8", "#38bdf8", "#38bdf8", "#38bdf8"];
    let updated = [...sandboxCustomTeams];
    if (clamped > updated.length) {
      for (let i = updated.length; i < clamped; i++) {
        updated.push({
          name: `Thí sinh ${i + 1}`,
          color: palette[i % palette.length],
          gender: i % 2 === 0 ? "female" : "male",
        });
      }
    } else if (clamped < updated.length) {
      updated = updated.slice(0, clamped);
    }
    setSandboxCustomTeams(updated);

    try {
      localStorage.setItem("sandbox_custom_teams", JSON.stringify(updated));
    } catch {}
  };

  const handleUpdateSandboxTeamName = (index: number, newName: string) => {
    const updated = [...sandboxCustomTeams];
    if (updated[index]) {
      updated[index] = { ...updated[index], name: newName };
      setSandboxCustomTeams(updated);
      try {
        localStorage.setItem("sandbox_custom_teams", JSON.stringify(updated));
      } catch {}
    }
  };

  const handleToggleSandboxTeamGender = (index: number) => {
    const updated = [...sandboxCustomTeams];
    if (updated[index]) {
      const curGender = updated[index].gender ?? (index % 2 === 0 ? "female" : "male");
      updated[index] = { ...updated[index], gender: curGender === "female" ? "male" : "female" };
      setSandboxCustomTeams(updated);
      try {
        localStorage.setItem("sandbox_custom_teams", JSON.stringify(updated));
      } catch {}
    }
  };

  // Stable team ordering: keeps teams in deterministic positions (index 0, 1, 2, ...) across questions & score updates
  const stableTeams = useMemo<TeamState[]>(() => {
    if (!roomState?.teams || roomState.teams.length === 0) return [];
    if (initialTeamOrderRef.current.length === 0 && roomState.teams.length > 0) {
      initialTeamOrderRef.current = roomState.teams.map((t) => t.id);
    }
    return [...roomState.teams].sort((a, b) => {
      const idxA = initialTeamOrderRef.current.indexOf(a.id);
      const idxB = initialTeamOrderRef.current.indexOf(b.id);
      if (idxA !== -1 && idxB !== -1) return idxA - idxB;
      if (idxA !== -1) return -1;
      if (idxB !== -1) return 1;
      return (a.name || "").localeCompare(b.name || "");
    });
  }, [roomState?.teams]);

  const currentTeam = stableTeams[activeTeamIndex] || stableTeams[0];

  useEffect(() => {
    // Trong Sandbox: Display iframe là nguồn phát âm thanh TV Studio chính duy nhất.
    // Cửa sổ Admin Host tắt âm thanh mặc định để tránh vọng âm / lặp tiếng đúp 2x-3x.
    soundManager.setMuted(true);
  }, []);

  useEffect(() => {
    if (currentTeam?.id) {
      activeTeamIdRef.current = currentTeam.id;
    }
  }, [currentTeam?.id]);

  // Bot automation state (default: OFF, manual on-demand control)
  const [botAutoEnabled, setBotAutoEnabled] = useState(false);
  const botAutoEnabledRef = useRef(false);
  botAutoEnabledRef.current = botAutoEnabled;
  const [botLogs, setBotLogs] = useState<string[]>([]);

  // Debug card grant modal
  const [showCardModal, setShowCardModal] = useState(false);
  const [grantCardType, setGrantCardType] = useState<CardType>("DOUBLE");
  const [grantTargetTeamId, setGrantTargetTeamId] = useState<string>("");

  // Rule modal
  const [showRulesModal, setShowRulesModal] = useState(false);
  const [showLogsModal, setShowLogsModal] = useState(false);
  const [showQRModal, setShowQRModal] = useState(false);
  const [showCheatDropdown, setShowCheatDropdown] = useState(false);
  const [cheatMenuPos, setCheatMenuPos] = useState({ top: 0, right: 0 });
  const [showSettingsDropdown, setShowSettingsDropdown] = useState(false);
  const [showOlympiaSeasonModal, setShowOlympiaSeasonModal] = useState(false);
  const [showTtsManagerModal, setShowTtsManagerModal] = useState(false);
  const [showUtilitiesDropdown, setShowUtilitiesDropdown] = useState(false);
  const [showMagicWheelMCDropdown, setShowMagicWheelMCDropdown] = useState(false);
  const [revealPayload, setRevealPayload] = useState<any>(null);
  const [mobileTab, setMobileTab] = useState<"PLAYER" | "DISPLAY" | "HOST">("DISPLAY");
  const [showDesktopHostPanel, setShowDesktopHostPanel] = useState(false);
  const [showGlobalSettingsModal, setShowGlobalSettingsModal] = useState(false);

  // Sockets
  const adminSocketRef = useRef<Socket<ServerToClientEvents, ClientToServerEvents> | null>(null);
  const botSocketsRef = useRef<Map<string, Socket<ServerToClientEvents, ClientToServerEvents>>>(new Map());
  const pendingBotGridTimerRef = useRef<NodeJS.Timeout | null>(null);
  const pendingBotDiceTimerRef = useRef<NodeJS.Timeout | null>(null);
  const offlineIntermissionTimerRef = useRef<NodeJS.Timeout | null>(null);
  const lastLoggedGridSelectionRef = useRef<string>("");

  // Admin Features States & Tickers
  const [matchStarting, setMatchStarting] = useState<{ seconds: number; endsAt?: number; total?: number } | null>(null);
  const [questionPrepare, setQuestionPrepare] = useState<GamePreparePayload | null>(null);
  const [intermission, setIntermission] = useState<GameIntermissionPayload | null>(null);
  const [cardsLocked, setCardsLocked] = useState(false);
  const [showEssayModal, setShowEssayModal] = useState(false);
  const [essayGradingScores, setEssayGradingScores] = useState<Record<string, number>>({});
  const [showDirectAnswerModal, setShowDirectAnswerModal] = useState(false);
  const [directAnswerTargetTeamId, setDirectAnswerTargetTeamId] = useState<string>("");
  const [teamSelectedAnswers, setTeamSelectedAnswers] = useState<Record<string, string>>({});
  const [initialTeamScoreInput, setInitialTeamScoreInput] = useState<number>(0);
  const [customMaxQuestionsInput, setCustomMaxQuestionsInput] = useState<string>("");
  const [sandboxViewMode, setSandboxViewMode] = useState<"BALANCED" | "PHONE_FOCUS" | "DISPLAY_FOCUS">("BALANCED");

  useEffect(() => {
    if (roomState?.config?.matchMaxQuestions !== undefined) {
      setCustomMaxQuestionsInput(roomState.config.matchMaxQuestions === 0 ? "" : String(roomState.config.matchMaxQuestions));
    }
  }, [roomState?.config?.matchMaxQuestions]);

  const lastLogMsgRef = useRef<string>("");
  const addLog = useCallback((msg: string) => {
    if (lastLogMsgRef.current === msg) return;
    lastLogMsgRef.current = msg;
    setBotLogs((prev) => [
      `[${new Date().toLocaleTimeString()}] ${msg}`,
      ...prev.slice(0, 49),
    ]);
  }, []);

  // Floating animated score popups for Sandbox feedback (+20đ, -10đ) & Live Ticker score updates
  const [scorePopups, setScorePopups] = useState<{ id: string; teamId: string; delta: number; text: string }[]>([]);
  const prevScoresRef = useRef<Map<string, number>>(new Map());
  const prevPlayerScoresRef = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    if (!roomState?.teams || roomState.teams.length === 0) return;
    const newPopups: { id: string; teamId: string; delta: number; text: string }[] = [];
    const scoreChanges: string[] = [];

    roomState.teams.forEach((t) => {
      const prev = prevScoresRef.current.get(t.id);
      if (prev !== undefined && prev !== t.score) {
        const delta = t.score - prev;
        if (delta !== 0) {
          const sign = delta > 0 ? `+${delta}` : `${delta}`;
          scoreChanges.push(`[${t.name}]: ${sign}đ (Tổng: ${t.score}đ)`);
          const id = `${t.id}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
          newPopups.push({
            id,
            teamId: t.id,
            delta,
            text: delta > 0 ? `+${delta}đ` : `${delta}đ`,
          });
        }
      }
      prevScoresRef.current.set(t.id, t.score);
    });

    // Also track individual players if in INDIVIDUAL mode
    if (roomState.teamMode === "INDIVIDUAL" && roomState.players && roomState.players.length > 0) {
      roomState.players.forEach((p) => {
        const prev = prevPlayerScoresRef.current.get(p.id);
        if (prev !== undefined && prev !== p.score) {
          const delta = p.score - prev;
          if (delta !== 0) {
            const sign = delta > 0 ? `+${delta}` : `${delta}`;
            scoreChanges.push(`[${p.name}]: ${sign}đ (Tổng: ${p.score}đ)`);
          }
        }
        prevPlayerScoresRef.current.set(p.id, p.score);
      });
    }

    if (scoreChanges.length > 0) {
      addLog(`📊 Cập nhật điểm: ${scoreChanges.join(" · ")}`);
    }

    if (newPopups.length > 0) {
      setScorePopups((curr) => [...curr, ...newPopups]);
      const timer = setTimeout(() => {
        const idsToRemove = new Set(newPopups.map((p) => p.id));
        setScorePopups((curr) => curr.filter((p) => !idsToRemove.has(p.id)));
      }, 1300);
      return () => clearTimeout(timer);
    }
  }, [roomState?.teams, roomState?.players, roomState?.teamMode, addLog]);


  const offlinePrepIntervalRef = useRef<NodeJS.Timeout | null>(null);
  const offlineWarmupIntervalRef = useRef<NodeJS.Timeout | null>(null);
  const pendingOfflineLaunchRef = useRef<(() => void) | null>(null);
  const handleWagerLaunchQuestionRef = useRef<() => void>(() => {});
  const handleAdminNextRef = useRef<() => void>(() => {});
  const launchOfflineQuestionRef = useRef<(idx: number) => void>(() => {});

  const olympiaSocketRef = useRef<Socket | null>(null);
  const [olympiaSocketVersion, setOlympiaSocketVersion] = useState<number>(0);
  const [olympiaState, setOlympiaState] = useState<OlympiaState | null>(null);

  const olympiaHostKey = useMemo(() => {
    return typeof window !== "undefined" ? localStorage.getItem(`host_key_${code}`) || "sandbox" : "sandbox";
  }, [code]);

  useEffect(() => {
    if (effectiveActiveMode !== "OLYMPIA" || !code) return;
    const sock = io("/olympia", { transports: ["websocket", "polling"], reconnection: true });
    olympiaSocketRef.current = sock;
    setOlympiaSocketVersion((v) => v + 1);
    sock.on("connect", () => {
      sock.emit("join", { code, role: "host", key: olympiaHostKey });
    });
    sock.on("state", (s: OlympiaState) => {
      setOlympiaState((prev) => {
        if (
          prev &&
          prev.stage === s.stage &&
          prev.currentRound === s.currentRound &&
          prev.rulesetId === s.rulesetId &&
          prev.o22Quarter === s.o22Quarter &&
          Boolean(prev.introTimer) === Boolean(s.introTimer) &&
          prev.banner === s.banner &&
          prev.bannerSeq === s.bannerSeq &&
          prev.overlayMode === s.overlayMode &&
          prev.roundIntroDoneAt === s.roundIntroDoneAt &&
          prev.themeMode === s.themeMode &&
          prev.showScoreboard === s.showScoreboard
        ) {
          return prev;
        }
        return s;
      });
      // Tự động chuyển tab thí sinh CHỈ KHI bắt đầu một lượt chơi đơn mới (không snapback khi admin tự chọn tab)
      let curTurnKey = "";
      let newActiveSeat: number | null = null;
      if (s.currentRound === "khoiDong" && s.khoiDong) {
        const seg = s.khoiDong.segments[s.khoiDong.segIdx];
        if (seg?.kind === "solo" && seg.seat != null) {
          curTurnKey = `kd_${s.khoiDong.segIdx}_${seg.seat}`;
          newActiveSeat = seg.seat;
        }
      } else if (s.currentRound === "veDich" && s.veDich) {
        const targetSeat = s.veDich.order[s.veDich.turnIdx];
        if (targetSeat != null) {
          curTurnKey = `vd_${s.veDich.turnIdx}_${targetSeat}`;
          newActiveSeat = targetSeat;
        }
      }
      if (curTurnKey) {
        if (curTurnKey !== olympiaAutoTurnKeyRef.current) {
          olympiaAutoTurnKeyRef.current = curTurnKey;
          if (newActiveSeat != null) {
            setOlympiaAutoTurnSignal({ key: curTurnKey, seat: newActiveSeat });
          }
        }
      }
    });
    return () => {
      sock.disconnect();
      olympiaSocketRef.current = null;
      setOlympiaState(null);
    };
  }, [effectiveActiveMode, code, olympiaHostKey]);

  const sendOlympiaAction = useCallback((type: string, extra: Record<string, unknown> = {}) => {
    if (olympiaSocketRef.current) {
      olympiaSocketRef.current.emit("action", { type, ...extra });
    }
  }, []);

  const [showOlympiaBotModal, setShowOlympiaBotModal] = useState(false);
  const olympiaBots = useOlympiaSandboxBots({
    active: effectiveActiveMode === "OLYMPIA" && Boolean(code),
    code: code || "",
    olympiaState,
    olympiaSocketRef,
    olympiaSocketVersion,
    sendOlympiaAction,
    addLog,
  });



  const handleSelectOlympiaRuleset = useCallback((newRulesetId: string) => {
    setOlympiaRulesetId(newRulesetId);
    sendOlympiaAction("system:setRuleset", { ruleset: newRulesetId, rulesetId: newRulesetId });
    if (newRulesetId === "O22") {
      sendOlympiaAction("system:setO22Quarter", { quarter: olympiaO22Quarter });
    } else {
      setShowOlympiaSeasonModal(false);
    }
  }, [olympiaO22Quarter, sendOlympiaAction]);

  const handleSelectOlympiaO22Quarter = useCallback((q: 1 | 2 | 3, closeModal = false) => {
    setOlympiaO22Quarter(q);
    sendOlympiaAction("system:setO22Quarter", { quarter: q });
    if (closeModal) setShowOlympiaSeasonModal(false);
  }, [sendOlympiaAction]);

  // Authoritative ticker for match warmup countdown (5s)
  useEffect(() => {
    if (!matchStarting?.endsAt) return;
    const interval = setInterval(() => {
      const endsAt = matchStarting.endsAt!;
      const total = matchStarting.total || 5;
      const rawRem = Math.max(0, Math.ceil((endsAt - Date.now()) / 1000));
      const remaining = Math.min(total, rawRem);
      setMatchStarting((prev) => {
        if (!prev) return null;
        const rem = Math.min(prev.seconds, remaining);
        if (rem <= 0) {
          if (effectiveActiveMode === "OLYMPIA") {
            sendOlympiaAction("game:start");
          }
          if (pendingOfflineLaunchRef.current) {
            const cb = pendingOfflineLaunchRef.current;
            pendingOfflineLaunchRef.current = null;
            setTimeout(() => cb(), 0);
          }
          syncToIframes({ matchStarting: null, questionPrepare: null });
          return null;
        }
        if (prev.seconds === rem && prev.endsAt === endsAt) return prev;
        return { ...prev, seconds: rem, endsAt, total };
      });
    }, 100);
    return () => clearInterval(interval);
  }, [matchStarting?.endsAt]);

  // Authoritative ticker for question preparation countdown (3s)
  useEffect(() => {
    if (!questionPrepare?.endsAt) return;
    const interval = setInterval(() => {
      const endsAt = questionPrepare.endsAt!;
      const total = questionPrepare.total || 3;
      const rawRem = Math.max(0, Math.ceil((endsAt - Date.now()) / 1000));
      const remaining = Math.min(total, rawRem);
      setQuestionPrepare((prev) => {
        if (!prev) return null;
        const rem = Math.min(prev.seconds, remaining);
        if (rem <= 0) return null;
        if (prev.seconds === rem && prev.endsAt === endsAt) return prev;
        return { ...prev, seconds: rem, endsAt, total };
      });
    }, 100);
    return () => clearInterval(interval);
  }, [questionPrepare?.endsAt]);

  // Fetch quiz banks on mount (with offline storage fallback)
  useEffect(() => {
    fetch("/api/quiz-bank?ownerId=demo-host-id")
      .then((res) => res.json())
      .then((data) => {
        const banksList = data.banks || data.quizBanks || [];
        const localOnly = offlineStorage.getLocalBanks().filter((b) => b.isLocalOnly);
        const mwPresets = offlineStorage.getMagicWheelPresetBanks();
        const combined = [...localOnly, ...mwPresets, ...banksList];
        // Deduplicate by ID & clean normalized title
        const seen = new Set<string>();
        const seenTitles = new Set<string>();
        const unique = combined.filter((b) => {
          const normTitle = (b.title || "")
            .replace(/^\[(?:Ô\s*Chữ|Trắc\s*Nghiệm|MCQ|VTV3|Ô\s*chữ\s*VTV3)\]\s*/gi, "")
      .replace(/^\((?:Ô\s*Chữ|Trắc\s*Nghiệm|MCQ|VTV3|Ô\s*chữ\s*VTV3)\)\s*/gi, "")
            .replace(/\(VTV3\)/gi, "")
            .replace(/VTV3/gi, "")
            .replace(/Chiếc Nón Kỳ Diệu/gi, "Vòng Quay Trí Tuệ")
            .trim()
            .toLowerCase();
          if (seen.has(b.id) || (normTitle && seenTitles.has(normTitle))) return false;
          seen.add(b.id);
          if (normTitle) seenTitles.add(normTitle);
          return true;
        });
        if (unique.length > 0) {
          setQuizBanks(unique);
        } else {
          const local = [...offlineStorage.getLocalBanks(), ...offlineStorage.getMagicWheelPresetBanks()];
          setQuizBanks(local);
        }
      })
      .catch(() => {
        const local = [...offlineStorage.getLocalBanks(), ...offlineStorage.getMagicWheelPresetBanks()];
        setQuizBanks(local);
      });
  }, []);

  // ── Bot Socket Manager ──────────────────────────────────────────────────────
  const initBotSockets = useCallback((roomCode: string, teams: { id: string; name: string }[]) => {
    botSocketsRef.current.forEach((sock) => sock.disconnect());
    botSocketsRef.current.clear();
    if (pendingBotGridTimerRef.current) {
      clearTimeout(pendingBotGridTimerRef.current);
      pendingBotGridTimerRef.current = null;
    }
    if (pendingBotDiceTimerRef.current) {
      clearTimeout(pendingBotDiceTimerRef.current);
      pendingBotDiceTimerRef.current = null;
    }

    // Spawn bot sockets for bot-controlled teams only (teams 1, 2, 3). Team 0 is the Human Tester!
    teams.forEach((team, botIdx) => {
      if (botIdx === 0) return;
      const sock: Socket<ServerToClientEvents, ClientToServerEvents> = io({
        transports: ["websocket"],
        query: { sandbox: "1" },
      });

      sock.on("connect", () => {
        sock.emit(
          "room:join",
          {
            code: roomCode,
            playerName: `${team.name} 🤖`,
            playerId: `bot_${roomCode}_t${botIdx + 1}`,
            teamId: team.id,
          },
          (result) => {
            if (result.success) {
              addLog(`Bot [${team.name}] đã kết nối thành công`);
            }
          }
        );
      });

      let pendingBotAnswerQ: QuestionState | null = null;

      const triggerBotAnswer = (qState: QuestionState) => {
        if (!botAutoEnabledRef.current) return;
        // If human tester is controlling this team, do not answer for this bot!
        if (team.id === activeTeamIdRef.current) return;

        const qData = qState.question;
        const rawOpts = (adminQuestionDataRef.current?.questionId === qData.id
          ? adminQuestionDataRef.current.options
          : null) || (qData.options as any[]) || [];
        if (rawOpts.length === 0) return;

        // If turn-based mode, only answer if it is this bot's turn:
        if (qState.primaryTeamId && qState.primaryTeamId !== team.id) {
          return;
        }

        const delay = 2000 + Math.random() * 2000;
        setTimeout(() => {
          if (!botAutoEnabledRef.current) return;
          if (team.id === activeTeamIdRef.current) return;
          if (currentQuestionRef.current?.question?.id !== qData.id) return;
          const correctOpt = rawOpts.find((o: any) => o.isCorrect) || rawOpts[0];
          const wrongOpts = rawOpts.filter((o: any) => !o.isCorrect);
          const wrongOpt = wrongOpts.length > 0
            ? wrongOpts[Math.floor(Math.random() * wrongOpts.length)]
            : (rawOpts.find((o: any) => o.id !== correctOpt.id) || rawOpts[rawOpts.length - 1]);
          const isBotCorrect = Math.random() < 0.70;
          const chosenOpt = isBotCorrect ? correctOpt : wrongOpt;
          const botPlayerId = `bot_${roomCode}_t${botIdx + 1}`;
          sock.emit("game:answer:submit", {
            questionId: qData.id,
            answer: chosenOpt.id,
            teamId: team.id,
            playerId: botPlayerId,
          });
          sock.emit("game:answer:finalize", {
            questionId: qData.id,
            answer: chosenOpt.id,
            teamId: team.id,
          });
          addLog(`Bot [${team.name}] nộp đáp án: ${chosenOpt.text || chosenOpt.id}`);
        }, delay);
      };

      sock.on("game:question", (q) => {
        if (team.id === activeTeamIdRef.current) return;
        if (q.bouncebackSelectPhase) {
          pendingBotAnswerQ = q;
          if (botAutoEnabled && q.primaryTeamId === team.id) {
            const levels: (10 | 20 | 30)[] = [10, 20, 30];
            const picked = levels[Math.floor(Math.random() * levels.length)];
            setTimeout(() => {
              if (team.id === activeTeamIdRef.current) return;
              sock.emit("game:bounceback:select_points", { points: picked });
              addLog(`Bot [${team.name}] tự động chọn gói ${picked} điểm (Về đích Olympia)`);
            }, 1200);
          }
          return;
        }
        if (q.timerPending) {
          pendingBotAnswerQ = q;
          return;
        }
        triggerBotAnswer(q);
      });

      sock.on("game:bounceback:points_selected", (payload) => {
        if (team.id === activeTeamIdRef.current) return;
        if (pendingBotAnswerQ) {
          const q = {
            ...pendingBotAnswerQ,
            bouncebackSelectPhase: false,
            selectedPointLevel: payload.points,
            question: { ...pendingBotAnswerQ.question, points: payload.points },
          };
          pendingBotAnswerQ = null;
          triggerBotAnswer(q);
        }
      });

      sock.on("game:timer:started", () => {
        if (team.id === activeTeamIdRef.current) return;
        if (pendingBotAnswerQ) {
          const q = pendingBotAnswerQ;
          pendingBotAnswerQ = null;
          triggerBotAnswer(q);
        }
      });

      // Handle Bounceback open steal buzz & answer
      sock.on("game:bounceback:open_steal", () => {
        if (!botAutoEnabled) return;
        if (team.id === activeTeamIdRef.current) return;
        if (Math.random() > 0.4) {
          const delay = 1000 + Math.random() * 2000;
          setTimeout(() => {
            if (team.id === activeTeamIdRef.current) return;
            sock.emit("game:buzz");
            addLog(`Bot [${team.name}] bấm chuông CƯỚP LƯỢT!`);
          }, delay);
        }
      });

      sock.on("game:bounceback:steal_answering", (payload) => {
        if (!botAutoEnabled) return;
        if (team.id === activeTeamIdRef.current) return;
        if (payload.teamId === team.id) {
          const delay = 1200 + Math.random() * 1500;
          setTimeout(() => {
            if (team.id === activeTeamIdRef.current) return;
            const curQ = currentQuestionRef.current;
            if (!curQ) return;
            const rawOpts = (adminQuestionDataRef.current?.questionId === curQ.question.id
              ? adminQuestionDataRef.current.options
              : null) || (curQ.question.options as any[]) || [];
            if (rawOpts.length === 0) return;
            const correctOpt = rawOpts.find((o: any) => o.isCorrect) || rawOpts[0];
            const wrongOpts = rawOpts.filter((o: any) => !o.isCorrect);
            const wrongOpt = wrongOpts.length > 0 ? wrongOpts[0] : correctOpt;
            const isBotCorrect = Math.random() < 0.70;
            const chosenOpt = isBotCorrect ? correctOpt : wrongOpt;
            const botPlayerId = `bot_${roomCode}_t${botIdx + 1}`;
            sock.emit("game:answer:submit", {
              questionId: curQ.question.id,
              answer: chosenOpt.id,
              teamId: team.id,
              playerId: botPlayerId,
            });
            addLog(`Bot [${team.name}] trả lời cướp điểm: ${chosenOpt.text || chosenOpt.id}`);
          }, delay);
        }
      });

      // Handle Buzz mode auto buzz when unlocked & answer
      sock.on("game:buzz:unlocked", () => {
        if (!botAutoEnabled) return;
        if (team.id === activeTeamIdRef.current) return;
        if (Math.random() > 0.3) {
          const delay = 800 + Math.random() * 2000;
          setTimeout(() => {
            if (team.id === activeTeamIdRef.current) return;
            sock.emit("game:buzz");
            addLog(`Bot [${team.name}] bấm chuông BUZZ!`);
          }, delay);
        }
      });

      sock.on("game:buzz:answering", (payload) => {
        if (!botAutoEnabled) return;
        if (team.id === activeTeamIdRef.current) return;
        if (payload.teamId === team.id) {
          const delay = 1200 + Math.random() * 1500;
          setTimeout(() => {
            if (team.id === activeTeamIdRef.current) return;
            const curQ = currentQuestionRef.current;
            if (!curQ) return;
            const rawOpts = (adminQuestionDataRef.current?.questionId === curQ.question.id
              ? adminQuestionDataRef.current.options
              : null) || (curQ.question.options as any[]) || [];
            if (rawOpts.length === 0) return;
            const correctOpt = rawOpts.find((o: any) => o.isCorrect) || rawOpts[0];
            const wrongOpts = rawOpts.filter((o: any) => !o.isCorrect);
            const wrongOpt = wrongOpts.length > 0 ? wrongOpts[0] : correctOpt;
            const isBotCorrect = Math.random() < 0.75;
            const chosenOpt = isBotCorrect ? correctOpt : wrongOpt;
            const botPlayerId = `bot_${roomCode}_t${botIdx + 1}`;
            sock.emit("game:answer:submit", {
              questionId: curQ.question.id,
              answer: chosenOpt.id,
              teamId: team.id,
              playerId: botPlayerId,
            });
            addLog(`Bot [${team.name}] trả lời chuông: ${chosenOpt.text || chosenOpt.id}`);
          }, delay);
        }
      });

      botSocketsRef.current.set(team.id, sock);
    });
  }, [botAutoEnabled, addLog]);

  // ── Local Storage & Session Storage Sync Helpers ───────────────────────────
  const [localSandboxRooms, setLocalSandboxRooms] = useState<
    { code: string; name: string; mode: GameMode; isOffline?: boolean; createdAt: string; hostKey?: string }[]
  >([]);

  const syncLocalSandboxRoomsState = useCallback(() => {
    if (typeof window === "undefined") return;
    try {
      const raw = localStorage.getItem("sandbox_local_rooms");
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          setLocalSandboxRooms(parsed);
          return;
        }
      }
      setLocalSandboxRooms([]);
    } catch {
      setLocalSandboxRooms([]);
    }
  }, []);

  const saveSandboxSession = useCallback(
    (codeStr: string, isOffline: boolean, mode?: GameMode, bankId?: string, hostKey?: string, roomName?: string) => {
      if (typeof window === "undefined") return;
      try {
        sessionStorage.setItem("sandbox_current_code", codeStr);
        localStorage.setItem("sandbox_current_code", codeStr);
        if (hostKey) {
          localStorage.setItem(`host_key_${codeStr}`, hostKey);
        }
        if (isOffline) {
          sessionStorage.setItem("sandbox_is_offline", "1");
          localStorage.setItem("sandbox_is_offline", "1");
          if (mode) {
            sessionStorage.setItem("sandbox_offline_mode", mode);
            localStorage.setItem("sandbox_offline_mode", mode);
          }
          if (bankId) {
            sessionStorage.setItem("sandbox_offline_bank", bankId);
            localStorage.setItem("sandbox_offline_bank", bankId);
          }
        } else {
          sessionStorage.removeItem("sandbox_is_offline");
          sessionStorage.removeItem("sandbox_offline_mode");
          sessionStorage.removeItem("sandbox_offline_bank");
          localStorage.removeItem("sandbox_is_offline");
          localStorage.removeItem("sandbox_offline_mode");
          localStorage.removeItem("sandbox_offline_bank");
        }

        // Persist room entry in localStorage sandbox_local_rooms
        const rawList = localStorage.getItem("sandbox_local_rooms");
        const existingList: any[] = rawList ? JSON.parse(rawList) : [];
        const safeList = Array.isArray(existingList) ? existingList : [];
        const effectiveMode = mode || "CLASSIC";
        const cleanName = MODE_DISPLAY_NAMES[effectiveMode] || effectiveMode;
        const entry = {
          code: codeStr,
          name: roomName || `Sandbox: ${cleanName} (4 Đội)`,
          mode: effectiveMode,
          isOffline,
          createdAt: new Date().toISOString(),
          hostKey: hostKey || localStorage.getItem(`host_key_${codeStr}`) || "",
        };
        const updatedList = [entry, ...safeList.filter((item) => item?.code !== codeStr)].slice(0, 20);
        localStorage.setItem("sandbox_local_rooms", JSON.stringify(updatedList));
        setLocalSandboxRooms(updatedList);

        const url = new URL(window.location.href);
        url.searchParams.set("code", codeStr);
        if (isOffline) {
          url.searchParams.set("offline", "1");
          if (mode) url.searchParams.set("mode", mode);
        } else {
          url.searchParams.delete("offline");
          url.searchParams.delete("mode");
        }
        window.history.replaceState(null, "", url.toString());
      } catch {}
    },
    []
  );

  const removeSandboxRoomFromLocal = useCallback((targetCode: string) => {
    if (typeof window === "undefined" || !targetCode) return;
    try {
      localStorage.removeItem(`host_key_${targetCode}`);
      if (sessionStorage.getItem("sandbox_current_code") === targetCode) {
        sessionStorage.removeItem("sandbox_current_code");
        sessionStorage.removeItem("sandbox_is_offline");
        sessionStorage.removeItem("sandbox_offline_mode");
        sessionStorage.removeItem("sandbox_offline_bank");
      }
      if (localStorage.getItem("sandbox_current_code") === targetCode) {
        localStorage.removeItem("sandbox_current_code");
        localStorage.removeItem("sandbox_is_offline");
        localStorage.removeItem("sandbox_offline_mode");
        localStorage.removeItem("sandbox_offline_bank");
      }
      const rawList = localStorage.getItem("sandbox_local_rooms");
      if (rawList) {
        const parsed = JSON.parse(rawList);
        if (Array.isArray(parsed)) {
          const next = parsed.filter((item) => item?.code !== targetCode);
          localStorage.setItem("sandbox_local_rooms", JSON.stringify(next));
          setLocalSandboxRooms(next);
        }
      }
    } catch {}
  }, []);

  const clearSandboxSession = useCallback(() => {
    if (typeof window === "undefined") return;
    try {
      sessionStorage.removeItem("sandbox_current_code");
      sessionStorage.removeItem("sandbox_is_offline");
      sessionStorage.removeItem("sandbox_offline_mode");
      sessionStorage.removeItem("sandbox_offline_bank");
      localStorage.removeItem("sandbox_current_code");
      localStorage.removeItem("sandbox_is_offline");
      localStorage.removeItem("sandbox_offline_mode");
      localStorage.removeItem("sandbox_offline_bank");
      const url = new URL(window.location.href);
      url.searchParams.delete("code");
      url.searchParams.delete("offline");
      url.searchParams.delete("mode");
      url.searchParams.delete("key");
      window.history.replaceState(null, "", url.pathname);
    } catch {}
  }, []);

  // ── Admin Socket Connection ─────────────────────────────────────────────────
  const connectAdminSocket = useCallback((roomCode: string) => {
    // Trong chế độ Olympia, HostConsole kết nối trực tiếp vào namespace /olympia.
    // Chặn mở socket namespace / và bot socket để tránh xung đột và nhân đôi kết nối.
    if (selectedMode === "OLYMPIA" || olympiaSandboxActive) {
      if (adminSocketRef.current) {
        adminSocketRef.current.disconnect();
        adminSocketRef.current = null;
      }
      botSocketsRef.current.forEach((s) => s.disconnect());
      botSocketsRef.current.clear();
      return;
    }

    initialTeamOrderRef.current = [];
    setActiveTeamIndex(0);
    setCurrentQuestion(null);
    setRevealPayload(null);
    setTimer(null);
    setMatchStarting(null);
    setQuestionPrepare(null);
    setIntermission(null);
    setAdminQuestionData(null);
    adminQuestionDataRef.current = null;

    if (adminSocketRef.current) {
      adminSocketRef.current.disconnect();
      adminSocketRef.current = null;
    }
    botSocketsRef.current.forEach((s) => s.disconnect());
    botSocketsRef.current.clear();

    const adminToken = typeof window !== "undefined"
      ? (localStorage.getItem("admin_token") || sessionStorage.getItem("admin_token"))
      : null;
    const storedHostKey = typeof window !== "undefined"
      ? (new URLSearchParams(window.location.search).get("key") || localStorage.getItem(`host_key_${roomCode}`) || "")
      : "";

    const sock: Socket<ServerToClientEvents, ClientToServerEvents> = io({
      transports: ["websocket"],
      query: { sandbox: "1" },
      auth: { token: adminToken },
    });
    adminSocketRef.current = sock;

    sock.on("connect", () => {
      syncClockWithServer(sock);
      sock.emit("admin:join", { code: roomCode, hostKey: storedHostKey } as any, (res: any) => {
        if (res?.success && res.roomState) {
          setRoomState(res.roomState);
          setSelectedMode(res.roomState.mode);
          if (res.roomState.status === "LOBBY") {
            setCurrentQuestion(null);
            setRevealPayload(null);
            setTimer(null);
            setMatchStarting(null);
            setQuestionPrepare(null);
            setIntermission(null);
            setAdminQuestionData(null);
            adminQuestionDataRef.current = null;
          }
          if (res.hostKey) {
            localStorage.setItem(`host_key_${roomCode}`, res.hostKey);
          }
          saveSandboxSession(
            roomCode,
            false,
            res.roomState.mode,
            undefined,
            res.hostKey || storedHostKey,
            res.roomState.name
          );
          addLog(`Admin Socket đã gắn vào phòng: ${roomCode}`);
          initBotSockets(roomCode, res.roomState.teams);
          if (res.roomState.status === "PLAYING") {
            sock.emit("admin:question:get_data", { code: roomCode });
          }
        } else {
          addLog(`⚠️ Không thể gắn vào phòng ${roomCode}: ${res?.error || "Lỗi tham gia"}`);
          if (res?.error && typeof res.error === "string" && res.error.includes("không tồn tại")) {
            removeSandboxRoomFromLocal(roomCode);
            clearSandboxSession();
            setCode("");
            setRoomState(null);
          }
        }
      });
    });

    sock.io.on("reconnect", () => {
      syncClockWithServer(sock);
      sock.emit("admin:join", { code: roomCode, hostKey: storedHostKey } as any, (res: any) => {
        if (res?.success && res.roomState) {
          setRoomState(res.roomState);
          if (res.roomState.status === "PLAYING") {
            sock.emit("admin:question:get_data", { code: roomCode });
          }
        }
      });
    });

    sock.on("room:state", (state) => {
      // Cooldown protection: If user changed edition recently (< 4s), don't allow lagging state to overwrite edition
      if (Date.now() - lastUserEditionChangeTimestampRef.current < 4000) {
        const localEd = roomStateRef.current?.magicWheelState?.edition || (roomStateRef.current?.config as any)?.magicWheelEdition;
        if (localEd && state?.magicWheelState && state.magicWheelState.edition !== localEd) {
          state.magicWheelState.edition = localEd;
          if (state.config) (state.config as any).magicWheelEdition = localEd;
        }
      }
      setRoomState(state);
      roomStateRef.current = state;
      syncToIframes({ roomState: state, magicWheelState: state?.magicWheelState });
      if (state?.status === "LOBBY") {
        setCurrentQuestion(null);
        setRevealPayload(null);
        setTimer(null);
        setMatchStarting(null);
        setQuestionPrepare(null);
        setIntermission(null);
      }
    });
    sock.on("error" as any, (err: any) => {
      const msg = typeof err === "string" ? err : err?.message || JSON.stringify(err);
      addLog(`❌ Lỗi từ máy chủ: ${msg}`);
    });
    sock.on("game:prepare:clear" as any, () => {
      setMatchStarting(null);
      setQuestionPrepare(null);
      syncToIframes({ matchStarting: null, questionPrepare: null });
    });
    sock.on("game:magic_wheel:update" as any, (wheelState: any) => {
      if (Date.now() - lastUserEditionChangeTimestampRef.current < 4000) {
        const localEd = roomStateRef.current?.magicWheelState?.edition || (roomStateRef.current?.config as any)?.magicWheelEdition;
        if (localEd && wheelState && wheelState.edition !== localEd) {
          wheelState.edition = localEd;
        }
      }
      setRoomState((prev) => {
        if (!prev) return prev;
        const next = { ...prev, magicWheelState: wheelState };
        roomStateRef.current = next;
        syncToIframes({ roomState: next, magicWheelState: wheelState });
        return next;
      });
    });
    sock.on("admin:question:data", (data: any) => {
      setAdminQuestionData(data);
      adminQuestionDataRef.current = data;
    });
    sock.on("game:question", (q) => {
      if (roomStateRef.current?.mode === "MAGIC_WHEEL") return;
      if (q.serverTime) calibrateClockFromPacket(q.serverTime);
      sock.emit("admin:question:get_data", { code: roomCode });
      setCurrentQuestion(q);
      setRevealPayload(null);
      setTeamSelectedAnswers({});
      offlineAnswersRef.current.clear();
      offlineFinalizedActorsRef.current.clear();
      const curTeamId = activeTeamIdRef.current || stableTeams[activeTeamIndex]?.id;
      if (curTeamId) {
        sock.emit("admin:sandbox:set_active_team", {
          teamId: curTeamId,
          teamIndex: activeTeamIndex,
          code: roomCode,
        });
      }
      if (pendingBotGridTimerRef.current) {
        clearTimeout(pendingBotGridTimerRef.current);
        pendingBotGridTimerRef.current = null;
      }
      if (pendingBotDiceTimerRef.current) {
        clearTimeout(pendingBotDiceTimerRef.current);
        pendingBotDiceTimerRef.current = null;
      }
      addLog(`Câu hỏi mới: "${q.question.content.slice(0, 30)}..."`);
    });
    sock.on("game:timer:started", (payload) => {
      if (payload?.serverTime) calibrateClockFromPacket(payload.serverTime);
      const tLimit = payload?.timeLimit ?? 30;
      setCurrentQuestion((prev) =>
        prev
          ? {
              ...prev,
              timerPending: false,
              timerStarted: true,
              startedAt: Date.now(),
              endsAt: payload?.endsAt,
              timeLimit: tLimit,
            }
          : prev
      );
      if (payload?.endsAt) {
        const auth = calculateAuthoritativeTimer(payload.endsAt, tLimit, tLimit);
        setTimer({ remaining: auth.remaining, total: tLimit, endsAt: payload.endsAt });
      }
      addLog(`⏱️ Bắt đầu tính giờ: ${tLimit}s`);
    });
    sock.on("game:timer", (t) => {
      if (t.serverTime) calibrateClockFromPacket(t.serverTime);
      setTimer((prev) => {
        const effectiveEndsAt = t.endsAt || prev?.endsAt;
        if (effectiveEndsAt) {
          const auth = calculateAuthoritativeTimer(effectiveEndsAt, t.total, t.remaining);
          return { remaining: auth.remaining, total: t.total, endsAt: effectiveEndsAt };
        }
        return { remaining: t.remaining, total: t.total, endsAt: t.endsAt };
      });
    });
    sock.on("game:timer:expired", () => {
      setTimer((prev) => (prev ? { ...prev, remaining: 0 } : { remaining: 0, total: 30 }));
      addLog("⏰ Hết thời gian câu hỏi!");
    });
    sock.on("game:buzz", (p) => {
      setCurrentQuestion((prev) => prev ? { ...prev, buzzedTeamId: p.teamId, buzzedTeamName: p.teamName, buzzedBy: p.playerName } : prev);
      addLog(`🔔 Đội ${p.teamName || p.playerName} đã bấm chuông!`);
    });
    sock.on("game:buzz:wrong_attempt", (p) => {
      setCurrentQuestion((prev) => prev ? {
        ...prev,
        buzzDisqualifiedTeamIds: p?.disqualifiedTeamIds ?? prev.buzzDisqualifiedTeamIds,
        buzzMaxAttempts: p?.maxAttempts ?? prev.buzzMaxAttempts,
        buzzedTeamId: undefined,
        buzzedTeamName: undefined,
        buzzedBy: undefined,
        buzzAnsweringActive: false,
      } : prev);
      addLog(`❌ Đội ${p.teamName} trả lời sai chuông lượt ${p.attemptNumber}/${p.maxAttempts}`);
    });
    sock.on("game:buzz:closed", () => {
      setCurrentQuestion((prev) => prev ? { ...prev, buzzUnlocked: false, buzzWindowActive: false } : prev);
      addLog("🔒 Chuông đã đóng!");
    });
    sock.on("game:bounceback:open_steal", () => {
      setCurrentQuestion((prev) => prev ? { ...prev, isStealPhase: true, stealBuzzedTeamId: undefined, stealBuzzedTeamName: undefined } : prev);
      addLog("🔔 Cửa sổ cướp điểm 5s đã mở cho các đội!");
    });
    sock.on("game:bounceback:steal_buzzed", (p) => {
      setCurrentQuestion((prev) => prev ? { ...prev, isStealPhase: false, stealBuzzedTeamId: p.teamId, stealBuzzedTeamName: p.teamName } : prev);
      addLog(`🔔 Đội [${p.teamName}] đã bấm chuông cướp lượt!`);
    });
    sock.on("game:intermission", (p) => {
      setIntermission(p);
      setMatchStarting(null);
      setQuestionPrepare(null);
      setCurrentQuestion(null);
      setRevealPayload(null);
      setTimer(null);
      const afterQ = (p?.previousQuestionIndex !== undefined)
        ? (p.previousQuestionIndex + 1)
        : (p?.nextQuestionIndex !== undefined ? p.nextQuestionIndex : (roomStateRef.current?.currentQuestionIndex !== undefined ? roomStateRef.current.currentQuestionIndex + 1 : 1));
      const totalQ = p?.totalQuestions ? ` / ${p.totalQuestions}` : "";
      addLog(`📊 Bảng xếp hạng giữa hiệp (Sau câu #${afterQ}${totalQ})`);
    });
    sock.on("elimination:revival", (payload) => {
      addLog(`✨ [Hồi sinh] Đội ${payload.revivedTeamName} đã được HỒI SINH ngoạn mục với ${payload.revivedScore}đ!`);
    });
    sock.on("game:paused", () => {
      setRoomState((s) => s ? { ...s, status: "PAUSED" } : s);
      addLog("⏸️ Trận đấu tạm dừng");
    });
    sock.on("game:resumed", () => {
      setRoomState((s) => s ? { ...s, status: "PLAYING" } : s);
      addLog("▶️ Trận đấu tiếp tục");
    });
    sock.on("game:powerup:used", (payload: any) => {
      addLog(`🃏 Đội [${payload.usedByName || payload.teamName || "Thí sinh"}] đã kích hoạt thẻ [${payload.type || payload.cardType}]!`);
    });
    sock.on("game:powerup:shared_locked", (payload: any) => {
      addLog(`🔒 Thẻ dùng chung [${payload.cardType}] đã được kích hoạt bởi [${payload.usedByTeamName}]! Thẻ dùng chung của các đội khác bị khóa trong câu này.`);
    });
    sock.on("game:buzz:unlocked", () => {
      setCurrentQuestion((prev) => prev ? { ...prev, buzzUnlocked: true } : prev);
      addLog("🔔 Chuông đã MỞ KHÓA cho tất cả các đội!");
    });
    sock.on("game:bounceback:points_selected", (payload) => {
      const pts = payload.points as (10 | 20 | 30);
      const ptsTimeLimit = payload.timeLimit ?? (pts === 10 ? 15 : pts === 20 ? 20 : 30);
      const effectiveEndsAt = payload.endsAt ?? (Date.now() + ptsTimeLimit * 1000);
      setCurrentQuestion((prev) =>
        prev
          ? {
              ...prev,
              bouncebackSelectPhase: false,
              selectedPointLevel: pts,
              timeLimit: ptsTimeLimit,
              startedAt: Date.now(),
              endsAt: effectiveEndsAt,
              timerPending: false,
              timerStarted: true,
              question: { ...prev.question, points: pts, timeLimit: ptsTimeLimit },
            }
          : prev
      );
      setTimer({ remaining: ptsTimeLimit, total: ptsTimeLimit, endsAt: effectiveEndsAt });
      addLog(`🎯 Đã chọn mức điểm: ${pts}đ (${ptsTimeLimit}s) (Về đích Olympia)`);
    });
    sock.on("game:elimination:round", (payload) => {
      addLog(`💀 Vòng loại #${payload.round}: Đội ${payload.eliminatedTeamName} bị loại! (Còn ${payload.survivingTeamsCount} đội)`);
    });
    sock.on("game:grid:update", (grid) => {
      setRoomState((prev) => prev ? { ...prev, gridCaroState: grid } : prev);

      if (grid.selectedCellId && grid.selectedCellInfo) {
        const selKey = `${grid.turnsCompleted ?? 0}:${grid.selectedCellId}:${grid.selectedCellInfo.teamId}`;
        if (lastLoggedGridSelectionRef.current !== selKey) {
          lastLoggedGridSelectionRef.current = selKey;
          addLog(
            `🎯 [${grid.selectedCellInfo.teamName}] đã chọn ô #${grid.selectedCellInfo.cellId} (${grid.selectedCellInfo.difficulty} · ${grid.selectedCellInfo.points}đ)`
          );
        }
      } else if (!grid.selectedCellId) {
        lastLoggedGridSelectionRef.current = "";
      }

      if (grid.selectedCellId || grid.previewActive) {
        if (pendingBotGridTimerRef.current) {
          clearTimeout(pendingBotGridTimerRef.current);
          pendingBotGridTimerRef.current = null;
        }
        return;
      }

      if (botAutoEnabled && grid.currentTurnTeamId && !grid.previewActive && !grid.selectedCellId) {
        if (pendingBotGridTimerRef.current) {
          clearTimeout(pendingBotGridTimerRef.current);
        }
        const botSock = botSocketsRef.current.get(grid.currentTurnTeamId);
        if (botSock) {
          const unclaimed = grid.cells.filter((c) => !c.isCompleted);
          if (unclaimed.length > 0) {
            pendingBotGridTimerRef.current = setTimeout(() => {
              const target = unclaimed[Math.floor(Math.random() * unclaimed.length)];
              botSock.emit("game:grid:select", { cellId: target.id });
              pendingBotGridTimerRef.current = null;
            }, 2000);
          }
        }
      }
    });

    sock.on("game:dice:update", (dice) => {
      setRoomState((prev) => prev ? { ...prev, diceRaceState: dice } : prev);
      // If current turn is a bot and allowed to roll (after answering correctly), auto roll
      if (botAutoEnabled && dice.currentTurnTeamId && dice.canRollDice) {
        if (pendingBotDiceTimerRef.current) {
          clearTimeout(pendingBotDiceTimerRef.current);
        }
        const botSock = botSocketsRef.current.get(dice.currentTurnTeamId);
        if (botSock) {
          pendingBotDiceTimerRef.current = setTimeout(() => {
            botSock.emit("game:dice:roll");
            addLog(`Bot [${dice.currentTurnTeamName}] đã đổ xúc xắc!`);
            pendingBotDiceTimerRef.current = null;
          }, 1500);
        }
      }
    });

    sock.on("game:wager:update", (wager) => {
      setRoomState((prev) => prev ? { ...prev, wagerState: wager } : prev);
      // Strictly multiples of 5 within valid steps
      if (botAutoEnabled && wager.phase === "WAGER_PERIOD") {
        botSocketsRef.current.forEach((bSock) => {
          setTimeout(() => {
            const currentHighest = wager.currentHighestWager || 0;
            const maxCap = wager.maxBetCap || 999;
            const allSteps = [10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75, 80, 85, 90];
            const validSteps = allSteps.filter(
              (amt) => amt > currentHighest && amt <= maxCap
            );
            if (validSteps.length > 0 && Math.random() > 0.4) {
              const bet = validSteps[Math.floor(Math.random() * Math.min(2, validSteps.length))];
              bSock.emit("game:wager:submit", { amount: bet });
              addLog(`Bot đã cược ${bet}đ (trần cược: ${maxCap}đ)`);
            }
          }, 1500 + Math.random() * 2000);
        });
      }
    });

    sock.on("game:answer:reveal", (rev) => {
      setRevealPayload(rev);
      const qNum = ((rev as any)?.questionIndex ?? roomStateRef.current?.currentQuestionIndex ?? (currentQuestionRef.current as any)?.index ?? 0) + 1;
      addLog(`Đáp án đã công bố! (Câu hỏi số #${qNum})`);
    });

    sock.on("game:question:clear", () => {
      setCurrentQuestion(null);
      setRevealPayload(null);
      setTimer(null);
      setTeamSelectedAnswers({});
      offlineAnswersRef.current.clear();
      offlineFinalizedActorsRef.current.clear();
      if (roomStateRef.current?.status === "PLAYING") {
        const mode = roomStateRef.current?.mode;
        if (mode === "OLYMPIA") {
          addLog("Trở về màn hình trường quay");
        } else if (mode === "DICE_RACE") {
          addLog("Chuyển về đường đua 30 ô");
        } else if (mode === "GRID_CARO") {
          addLog("Chuyển về ma trận Caro");
        } else if (mode === "MAGIC_WHEEL") {
          addLog("Chuyển về Vòng quay trí tuệ");
        } else if (mode === "MYSTERY_QUEST") {
          addLog("Chuyển về bản đồ kho báu");
        } else if (mode === "BOUNCEBACK") {
          addLog("Chuyển về đấu trường tiếp sức");
        } else {
          addLog("Chuyển về bàn đấu");
        }
      }
    });

    sock.on("game:bounceback:awaiting_judgment", (p) => {
      const normalizedAns = Array.isArray(p.answer) ? p.answer : (p.answer ? [p.answer] : undefined);
      setCurrentQuestion((prev) =>
        prev
          ? {
              ...prev,
              bouncebackAwaitingJudgment: p.phase,
              bouncebackAutoCorrect: p.isAutoCorrect,
              bouncebackAnswerText: p.answerText,
              bouncebackPrimaryAnswer: p.phase === "PRIMARY" ? normalizedAns : prev.bouncebackPrimaryAnswer,
              bouncebackStealAnswer: p.phase === "STEAL" ? normalizedAns : prev.bouncebackStealAnswer,
            }
          : prev
      );
      setTimer((prev) => (prev ? { ...prev, remaining: 0, endsAt: undefined } : { remaining: 0, total: 30 }));
      addLog(`⚖️ [Phán quyết] Đội ${p.targetTeamName} đã chốt: ${p.answerText} (${p.isAutoCorrect ? "✓ Đúng" : "✗ Sai"})`);
    });

    sock.on("game:early_completed", (p) => {
      setTimer((prev) => (prev ? { ...prev, remaining: 0, endsAt: undefined } : { remaining: 0, total: 30 }));
      addLog(`⏹️ Vòng trả lời đã chốt sớm! (${p.message || ""})`);
    });

    sock.on("game:answer:finalized", (payload) => {
      addLog(`🔒 [${payload.actorName}] đã chốt đáp án! (${payload.finalizedCount}/${payload.totalParticipantsCount})`);
    });

    sock.on("game:answer:received", (payload: any) => {
      if (payload.teamName || payload.playerName) {
        const ans = Array.isArray(payload.answer) ? payload.answer.join(", ") : payload.answer;
        if (payload.teamId && payload.answer) {
          const singleAns = Array.isArray(payload.answer) ? payload.answer[0] : payload.answer;
          setTeamSelectedAnswers((prev) => ({ ...prev, [payload.teamId]: singleAns }));
        }
        addLog(`📝 [${payload.teamName || payload.playerName}] đã chọn: ${ans}`);
      }
    });

    sock.on("game:buzz:locked", () => {
      setCurrentQuestion((prev) => (prev ? { ...prev, buzzUnlocked: false } : prev));
      addLog("🔒 Chuông đã KHÓA!");
    });

    sock.on("game:starting", (p) => {
      setMatchStarting({ seconds: p.seconds, endsAt: p.endsAt, total: p.total || p.seconds });
      setQuestionPrepare(null);
      setCurrentQuestion(null);
      setRevealPayload(null);
      addLog(`⚡ Chuẩn bị trận đấu: ${p.seconds}s`);
    });

    sock.on("game:prepare", (p) => {
      setMatchStarting(null);
      setQuestionPrepare(p);
      setCurrentQuestion(null);
      setRevealPayload(null);
      addLog(`📖 Chuẩn bị câu ${p.questionIndex + 1}: ${p.seconds}s`);
    });

    sock.on("game:tournament:update", (tState) => {
      setRoomState((prev) => (prev ? { ...prev, tournamentState: tState } : prev));
      addLog(`🏆 Cập nhật giải đấu 1v1 (Trận ${tState.currentMatchId})`);
    });

    sock.on("game:mystery:update", (mState: any) => {
      setRoomState((prev) => (prev ? { ...prev, mysteryQuestState: mState } : prev));
    });

    sock.on("game:mystery:cashed_out", (payload: any) => {
      setRoomState((prev) => {
        if (!prev) return prev;
        const updatedTeams = prev.teams.map((t) => t.id === payload.teamId ? { ...t, score: payload.newScore } : t);
        const updatedMystery = prev.mysteryQuestState ? { ...prev.mysteryQuestState, potPoints: 0, phase: "TURN_SUMMARY" as const } : prev.mysteryQuestState;
        return { ...prev, teams: updatedTeams, mysteryQuestState: updatedMystery };
      });
      addLog(`💰 [${payload.teamName}] đã bảo toàn quỹ điểm: +${payload.totalGained}đ (Tổng: ${payload.newScore}đ)`);
    });

    sock.on("game:score:update", (scores) => {
      setRoomState((prev) => {
        if (!prev) return prev;
        const updatedTeams = prev.teams.map((t) => {
          const upd = scores.find((s) => s.teamId === t.id);
          return upd ? { ...t, score: upd.score } : t;
        });
        const nextState = { ...prev, teams: updatedTeams };
        syncToIframes({ roomState: nextState });
        return nextState;
      });
    });

    sock.on("game:ended", () => {
      addLog(`Trận đấu kết thúc!`);
    });

    sock.on("game:tie_breaker:state" as any, (tbState: TieBreakerState | null) => {
      setSandboxTieBreaker(tbState);
      if (tbState) {
        addLog(`⚔️ [Tie-Breaker] Cập nhật trạng thái: ${tbState.status}`);
      }
    });
  }, [botAutoEnabled, initBotSockets, addLog, saveSandboxSession, clearSandboxSession]);

  useEffect(() => {
    return () => {
      if (adminSocketRef.current) adminSocketRef.current.disconnect();
      botSocketsRef.current.forEach((s) => s.disconnect());
      if (offlineTimerRef.current) clearInterval(offlineTimerRef.current);
      if (offlinePrepIntervalRef.current) clearInterval(offlinePrepIntervalRef.current);
      if (offlineWarmupIntervalRef.current) clearInterval(offlineWarmupIntervalRef.current);
      if (offlineIntermissionTimerRef.current) clearTimeout(offlineIntermissionTimerRef.current);
    };
  }, []);

  const roomStateRef = useRef(roomState);
  roomStateRef.current = roomState;
  const currentQuestionRef = useRef(currentQuestion);
  currentQuestionRef.current = currentQuestion;
  const timerRef = useRef(timer);
  timerRef.current = timer;
  const revealPayloadRef = useRef(revealPayload);
  revealPayloadRef.current = revealPayload;
  const intermissionRef = useRef(intermission);
  intermissionRef.current = intermission;
  const matchStartingRef = useRef(matchStarting);
  matchStartingRef.current = matchStarting;
  const questionPrepareRef = useRef(questionPrepare);
  questionPrepareRef.current = questionPrepare;

  const lastExplicitSyncTimeRef = useRef<number>(0);

  const syncToIframes = useCallback((overrides?: Record<string, any>) => {
    if (overrides) {
      lastExplicitSyncTimeRef.current = Date.now();
    }
    const rState = overrides?.roomState ?? roomStateRef.current;
    const curQ = overrides?.currentQuestion ?? currentQuestionRef.current;
    const payload = {
      roomState: rState,
      currentQuestion: curQ,
      timer: overrides?.timer !== undefined ? overrides.timer : timerRef.current,
      revealPayload: overrides?.revealPayload !== undefined ? overrides.revealPayload : revealPayloadRef.current,
      buzzed: null,
      lastPowerup: null,
      matchStarting: overrides?.matchStarting !== undefined ? overrides.matchStarting : matchStartingRef.current,
      questionPrepare: overrides?.questionPrepare !== undefined ? overrides.questionPrepare : questionPrepareRef.current,
      intermission: intermissionRef.current,
      mysteryQuestState: rState?.mysteryQuestState,
      magicWheelState: rState?.magicWheelState,
      ...overrides,
    };
    displayIframeRef.current?.contentWindow?.postMessage({ type: "OFFLINE_SYNC", payload }, "*");
    playerIframeRef.current?.contentWindow?.postMessage({ type: "OFFLINE_SYNC", payload }, "*");
    try { sandboxChannelRef.current?.postMessage({ type: "OFFLINE_SYNC", payload }); } catch {}
  }, [isOfflineSandbox]);

  useEffect(() => {
    if (typeof window === "undefined" || !code || typeof BroadcastChannel === "undefined") return;
    let ch: BroadcastChannel | null = null;
    try {
      ch = new BroadcastChannel(`quizorra_sandbox_${code}`);
      sandboxChannelRef.current = ch;
      ch.onmessage = (e: MessageEvent) => {
        if (e.data?.type === "REQUEST_CURRENT_STATE" && isOfflineSandbox) {
          syncToIframes();
        }
      };
    } catch {}
    const onWinReq = (e: MessageEvent) => {
      if (e.data?.type === "REQUEST_CURRENT_STATE" && isOfflineSandbox) {
        syncToIframes();
      }
    };
    window.addEventListener("message", onWinReq);
    return () => {
      window.removeEventListener("message", onWinReq);
      if (sandboxChannelRef.current === ch) {
        sandboxChannelRef.current = null;
      }
      try { ch?.close(); } catch {}
    };
  }, [code, isOfflineSandbox, syncToIframes]);

  const syncTimerToIframes = useCallback((timerPayload: { remaining: number; total: number; endsAt?: number } | null) => {
    setTimer(timerPayload);
    displayIframeRef.current?.contentWindow?.postMessage({ type: "OFFLINE_TIMER_TICK", payload: timerPayload }, "*");
    playerIframeRef.current?.contentWindow?.postMessage({ type: "OFFLINE_TIMER_TICK", payload: timerPayload }, "*");
    try { sandboxChannelRef.current?.postMessage({ type: "OFFLINE_TIMER_TICK", payload: timerPayload }); } catch {}
  }, []);

  useEffect(() => {
    // Tránh gửi lặp 2 lần liên tiếp trong cùng một khung hình khi vừa mới sync trực tiếp từ handler
    if (Date.now() - lastExplicitSyncTimeRef.current < 50) return;
    syncToIframes();
  }, [roomState, currentQuestion, revealPayload, syncToIframes]);

  // Immediately recalibrate timers and resync iframes when switching back to this tab
  useEffect(() => {
    const handleVisibility = () => {
      if (typeof document !== "undefined" && document.visibilityState === "visible") {
        if (isOfflineSandbox) {
          const curQ = currentQuestionRef.current;
          if (curQ?.endsAt && curQ.timeLimit) {
            const now = Date.now();
            if (now >= curQ.endsAt) {
              if (offlineTimerRef.current) {
                clearInterval(offlineTimerRef.current);
                offlineTimerRef.current = null;
              }
              offlineRemainingRef.current = 0;
              setTimer({ remaining: 0, total: curQ.timeLimit, endsAt: 0 });
              syncToIframes({ timer: { remaining: 0, total: curQ.timeLimit, endsAt: 0 } });
            } else {
              const rawRem = Math.max(0, Math.ceil((curQ.endsAt - now) / 1000));
              const rem = Math.min(offlineRemainingRef.current, Math.min(curQ.timeLimit, rawRem));
              offlineRemainingRef.current = rem;
              setTimer({ remaining: rem, total: curQ.timeLimit, endsAt: curQ.endsAt });
              syncToIframes({ timer: { remaining: rem, total: curQ.timeLimit, endsAt: curQ.endsAt } });
            }
          } else {
            syncToIframes();
          }
        }
      }
    };
    document.addEventListener("visibilitychange", handleVisibility);
    return () => document.removeEventListener("visibilitychange", handleVisibility);
  }, [isOfflineSandbox, syncToIframes]);

  const buildOfflineTournamentMatches = useCallback((teams: TeamState[], questionsPerMatch: number = 3) => {
    return [
      {
        id: "SF-1",
        roundIndex: 0,
        roundName: "Bán kết 1",
        matchIndex: 0,
        team1Id: teams[0]?.id,
        team1Name: teams[0]?.name,
        team1Color: teams[0]?.color,
        team2Id: teams[3]?.id || teams[1]?.id,
        team2Name: teams[3]?.name || teams[1]?.name,
        team2Color: teams[3]?.color || teams[1]?.color,
        team1Score: 0,
        team2Score: 0,
        status: "IN_PROGRESS" as const,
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
        status: "UPCOMING" as const,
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
        status: "UPCOMING" as const,
        currentQuestionInMatch: 0,
        totalQuestionsInMatch: questionsPerMatch,
      },
    ];
  }, []);

  // Offline Sandbox Simulator Initialization
  const startOfflineSandbox = useCallback((mode: GameMode, bankId?: string) => {
    if (ONLINE_ONLY_MODES.has(mode)) {
      addLog(`⚠️ Chế độ [${mode}] yêu cầu kết nối Online (chuông/đồng bộ thời gian thực), không hỗ trợ Offline.`);
      return;
    }
    setIsOfflineSandbox(true);
    const offlineCode = "OFFLINE";
    setCode(offlineCode);
    initialTeamOrderRef.current = [];
    setActiveTeamIndex(0);
    saveSandboxSession(offlineCode, true, mode, bankId);

    if (offlineTimerRef.current) {
      clearInterval(offlineTimerRef.current);
      offlineTimerRef.current = null;
    }

    const bank = (bankId && offlineStorage.getLocalBankById(bankId)) || DEFAULT_OFFLINE_BANK;
    const rawQuestions = (bank.questions || []).map((q: any) => ({
      ...q,
      points: normalizeToThreeLevels(q.points || 10),
    }));
    const activeCustomTeams = sandboxCustomTeams.length >= 2 ? sandboxCustomTeams : [
      { name: "Thí sinh 1", color: "#38bdf8" },
      { name: "Thí sinh 2", color: "#38bdf8" },
      { name: "Thí sinh 3", color: "#38bdf8" },
      { name: "Thí sinh 4", color: "#38bdf8" },
    ];
    const numTeams = activeCustomTeams.length;

    const maxQ = roomState?.config?.matchMaxQuestions && roomState.config.matchMaxQuestions > 0 ? roomState.config.matchMaxQuestions : undefined;
    const allocResult = allocateQuestionsForMatch({
      questions: rawQuestions,
      targetCount: maxQ,
      mode,
      teamsCount: numTeams,
    });
    offlineQuestionsRef.current = allocResult.allocatedQuestions;
    offlineQIndexRef.current = -1;
    offlineAnswersRef.current.clear();
    offlineUsedQuestionIdsRef.current.clear();

    const modeAllowedPowerups = getDefaultAllowedPowerupsForMode(mode);
    const initialScore = mode === "DICE_RACE" ? 1 : mode === "WAGER" ? 50 : 0;
    const teamIds = activeCustomTeams.map((_, idx) => `t_${idx}`);
    initialTeamOrderRef.current = teamIds;
    const offlineCardsMap = distributeCategorizedCardsToTeams(teamIds, modeAllowedPowerups as any, 2, 2);
    offlineSharedPowerupUsedThisQuestionRef.current = false;

    const palette = ["#ef4444", "#3b82f6", "#eab308", "#10b981", "#a855f7", "#ec4899", "#06b6d4", "#f97316"];
    let teams = activeCustomTeams.map((t, idx) => {
      const tid = teamIds[idx];
      return {
        id: tid,
        name: idx === 0 ? `${t.name} (Bạn)` : `${t.name} 🤖`,
        color: t.color || palette[idx % palette.length],
        score: initialScore,
        isEliminated: false,
        frozenRounds: 0,
        shieldCount: 0,
        cards: mode === "MYSTERY_QUEST" ? [] : (offlineCardsMap.get(tid) || [modeAllowedPowerups[0] || "FIFTY_FIFTY", modeAllowedPowerups[1] || "TIME_PLUS"]).map((type, cidx) => ({ id: `c_${idx}_${cidx + 1}`, type, ownerType: "TEAM" as const, teamId: tid, used: false })),
        playerCount: 1,
        isGhost: false,
        ghostStreak: 0,
        ghostRoundAllCorrect: false,
        ghostTotalCorrect: 0,
        ghostTotalAnswered: 0,
        ghostCurrentRoundCorrect: 0,
        eliminationInterval: 3,
      };
    });

    const players = teams.map((t, idx) => ({
      id: idx === 0 ? `sb_${offlineCode}_t0` : `bot_${idx}`,
      name: idx === 0 ? "Bạn (Tester)" : t.name,
      score: initialScore,
      teamId: t.id,
      isHost: idx === 0,
      isOnline: true,
    }));

    let gridCaroState: GridCaroState | undefined = undefined;
    if (mode === "GRID_CARO") {
      const rows = 4;
      const cols = 4;
      const totalCells = rows * cols;
      const diffPresets: Array<{ points: number; difficulty: "DỄ" | "TRUNG BÌNH" | "KHÓ" }> = [
        { points: 10, difficulty: "DỄ" },
        { points: 20, difficulty: "TRUNG BÌNH" },
        { points: 30, difficulty: "KHÓ" },
      ];
      const cells = Array.from({ length: totalCells }, (_, i) => {
        const preset = diffPresets[i % diffPresets.length];
        return {
          id: i + 1,
          row: Math.floor(i / cols),
          col: i % cols,
          points: preset.points,
          difficulty: preset.difficulty,
          isCompleted: false,
          attemptCount: 0,
        };
      });
      gridCaroState = {
        rows,
        cols,
        totalCells,
        cells,
        previewActive: false,
        previewRemaining: 0,
        currentTurnTeamId: teams[0].id,
        currentTurnTeamName: teams[0].name,
        currentRound: 1,
        maxRounds: 3,
        turnsCompleted: 0,
        maxTurns: numTeams * 3,
        caroEnabled: true,
        streakTargetK: 3,
        caroAchievedTeams: [],
        caroBonusPoints: 50,
      };
    }

    let diceRaceState: any = undefined;
    if (mode === "DICE_RACE") {
      const totalTiles = 60;
      const tiles = generateBalancedDiceTiles(totalTiles);
      const teamPositions: Record<string, any> = {};
      for (const t of teams) {
        teamPositions[t.id] = {
          teamId: t.id,
          teamName: t.name,
          teamColor: t.color,
          position: 0,
          hasFinished: false,
          hasShield: false,
        };
      }
      diceRaceState = {
        totalTiles,
        tiles,
        teamPositions,
        currentTurnTeamId: teams[0].id,
        currentTurnTeamName: teams[0].name,
        currentTurnIndex: 0,
        canRollDice: false,
        finishLeaderboard: [],
      };
    }

    let mysteryQuestState: any = undefined;
    if (mode === "MYSTERY_QUEST") {
      mysteryQuestState = generateMysteryStageForTurn({
        turnIndex: 0,
        currentTeam: teams[0],
        teams,
        turnsPerTeam: allocResult.derivedConfig?.mysteryQuestTurnsPerTeam || 2,
      });
      teams = teams.map((t) => ({
        ...t,
        hearts: mysteryQuestState.teamHearts?.[t.id] ?? mysteryQuestState.initialHeartsPerTeam ?? 0,
      }));
    }

    let magicWheelState: any = undefined;
    if (mode === "MAGIC_WHEEL") {
      const bankWordPuzzles = (bank.questions || []).filter((q: any) => q.type === "WORD_PUZZLE");
      const customPuzzles: MagicWheelPuzzle[] = bankWordPuzzles.map((q: any, i: number) => {
        const roundOpt = q.options?.find((o: any) => o.id === "round");
        return {
          id: `puzzle-sandbox-${i + 1}`,
          roundNumber: roundOpt ? Number(roundOpt.text) || (i + 1) : (i + 1),
          category: q.hint || "TỔNG HỢP",
          secretPhrase: (q.answer || "").toUpperCase(),
          clue: q.content || "",
          revealedIndices: [],
        };
      });
      const activePuzzles = buildMagicWheelMatchPuzzles(customPuzzles, teams.length);
      const totalMainRounds = Math.max(3, teams.length);

      magicWheelState = {
        subMode: "WORD_PUZZLE",
        edition: "VIETNAMESE",
        englishPreset: "RANDOM_MIX",
        blackoutGuessedLetters: true,
        operationMode: "SELF_SERVICE",
        roundStage: "TOSS_UP_1",
        totalMainRounds,
        sectors: generateMagicWheelSectors(1),
        currentTurnTeamId: teams[0].id,
        currentTurnTeamName: teams[0].name,
        mainRound1StarterTeamId: teams[0].id,
        currentRound: 0,
        maxRounds: activePuzzles.length,
        puzzles: activePuzzles,
        currentPuzzle: { ...activePuzzles[0], revealedIndices: [] },
        isSpinning: false,
        spinPower: 50,
        targetRotationDegrees: 0,
        guessedLetters: [],
        wrongGuessesCount: {},
        freeSpinCount: {},
        roundScores: {},
        permanentScores: {},
        disqualifiedTeamIdsInRound: [],
        consecutiveWrongGuesses: {},
        mustSolveWithTones: false,
        tossUpRevealOrder: [],
        tossUpWrongTeamIds: [],
        jackpotPool: 2000,
        expressTrainActive: false,
        speedUpBellActive: false,
        pendingSpecialAction: "NONE",
        phase: "TOSS_UP_READY",
        lastActionMessage: `⚡ VÒNG ĐOÁN NHANH 1 (+500đ): Mời MC/Admin bấm bắt đầu để các chữ cái xuất hiện ngẫu nhiên (0,75s/chữ)!`,
      };
    }

    let tournamentState: any = undefined;
    if (mode === "TOURNAMENT") {
      const tourMatches = buildOfflineTournamentMatches(teams);
      tournamentState = {
        matches: tourMatches,
        currentMatchId: tourMatches[0]?.id || "SF-1",
        questionsPerMatch: allocResult.derivedConfig?.tournamentQuestionsPerMatch || 3,
      };
    }

    let wagerState: any = undefined;
    if (mode === "WAGER") {
      wagerState = {
        isWagerWindowOpen: false,
        wagers: {},
        bailoutTeamIds: [],
        knockoutTeamIds: [],
        autoWagerSeconds: 15,
        phase: "WAGER_PERIOD",
      };
    }

    const initialRoomState: RoomState = {
      id: "room_offline_local",
      code: offlineCode,
      name: `Phòng Sandbox Ngoại tuyến (${mode})`,
      mode,
      teamMode: "TEAM",
      status: "LOBBY",
      currentQuestionIndex: 0,
      totalQuestions: allocResult.allocatedQuestions.length,
      teams,
      players,
      sharedCards: [],
      config: {
        ...(allocResult.derivedConfig || {}),
        powerupEnabled: mode === "MYSTERY_QUEST" ? false : true,
        powerupOwnerType: "TEAM",
        powerupCountPerTeam: mode === "MYSTERY_QUEST" ? 0 : 2,
        powerupCountShared: 0,
        sharedPowerupTeamQuota: 2,
        sharedPowerupProbability: DEFAULT_SHARED_POWERUP_PROBABILITY,
        allowedPowerups: mode === "MYSTERY_QUEST" ? [] : modeAllowedPowerups,
        timeBonusEnabled: true,
        penaltyForWrong: true,
        penaltyPoints: 10,
        maxTeams: 4,
        buzzMode: mode === "BUZZ",
        eliminationRounds: 1,
        eliminationIntervalQuestions: 3,
        eliminationTeamsPerStage: 1,
        eliminationRevivalCount: 1,
        eliminationDeepScoring: true,
        answerSubmissionMode: "ALLOW_CHANGE",
        autoTimerStart: false,
      },
      gridCaroState,
      diceRaceState,
      mysteryQuestState,
      magicWheelState,
      tournamentState,
      wagerState,
    };

    roomStateRef.current = initialRoomState;
    currentQuestionRef.current = null;
    revealPayloadRef.current = null;
    timerRef.current = null;
    setRoomState(initialRoomState);
    setCurrentQuestion(null);
    setRevealPayload(null);
    setTimer(null);
    syncToIframes({
      roomState: initialRoomState,
      currentQuestion: null,
      revealPayload: null,
      timer: null,
    });
    addLog(`⚡ Đã kích hoạt Sandbox Ngoại tuyến (Offline Mode) - Chế độ: ${mode}`);
  }, [addLog, saveSandboxSession, syncToIframes]);

  // ── Auto Restore Sandbox Room on Mount / Browser Refresh (F5) ───────────────
  const restoredRef = useRef(false);
  useEffect(() => {
    if (restoredRef.current) return;
    restoredRef.current = true;
    if (typeof window === "undefined") return;

    syncLocalSandboxRoomsState();

    const searchParams = new URLSearchParams(window.location.search);
    const urlCode = searchParams.get("code");
    const urlOffline = searchParams.get("offline") === "1";
    const urlMode = searchParams.get("mode") as GameMode | null;

    const storedCode =
      sessionStorage.getItem("sandbox_current_code") ||
      localStorage.getItem("sandbox_current_code");
    const storedOffline =
      sessionStorage.getItem("sandbox_is_offline") === "1" ||
      localStorage.getItem("sandbox_is_offline") === "1";
    const storedMode = (sessionStorage.getItem("sandbox_offline_mode") ||
      localStorage.getItem("sandbox_offline_mode")) as GameMode | null;
    const storedBank =
      sessionStorage.getItem("sandbox_offline_bank") ||
      localStorage.getItem("sandbox_offline_bank") ||
      "";

    // Only restore offline mode if explicitly requested in URL (e.g. ?offline=1 or ?code=OFFLINE)
    const isExplicitlyOffline = urlOffline || (urlCode === "OFFLINE" || (urlCode?.startsWith("OFFLINE") ?? false));

    if (isExplicitlyOffline) {
      const modeToUse = urlMode || storedMode || "OLYMPIA";
      const bankToUse = storedBank || "";
      setSelectedMode(modeToUse);
      setIsOfflineSandbox(true);
      if (modeToUse === "OLYMPIA") {
        setOlympiaSandboxActive(true);
        setCode("OFFLINE");
      } else {
        startOfflineSandbox(modeToUse, bankToUse);
      }
    } else {
      const candidateCode = (urlCode || (!storedOffline ? storedCode : "") || "").trim();
      if (candidateCode && candidateCode.length === 6 && candidateCode !== "OFFLINE") {
        // Validate with server first before mounting iframes to prevent flashing dead room UI
        fetch(`/api/rooms/${candidateCode}/validate`)
          .then((r) => {
            if (!r.ok) throw new Error("Phòng không tồn tại hoặc đã kết thúc");
            return r.json();
          })
          .then((data) => {
            if (data?.room && data.room.status !== "FINISHED") {
              setCode(candidateCode);
              setIsOfflineSandbox(false);
              if (data.room.mode) setSelectedMode(data.room.mode);
              saveSandboxSession(candidateCode, false, data.room.mode, undefined, undefined, data.room.name);
              connectAdminSocket(candidateCode);
            } else {
              removeSandboxRoomFromLocal(candidateCode);
              clearSandboxSession();
              setCode("");
              setIsOfflineSandbox(false);
              setRoomState(null);
            }
          })
          .catch(() => {
            removeSandboxRoomFromLocal(candidateCode);
            clearSandboxSession();
            setCode("");
            setIsOfflineSandbox(false);
            setRoomState(null);
          });
      } else {
        // Fresh start: clear any stale offline flags so user starts in online selection mode
        clearSandboxSession();
        setCode("");
        setIsOfflineSandbox(false);
        setRoomState(null);
      }
    }
  }, [connectAdminSocket, startOfflineSandbox, saveSandboxSession, clearSandboxSession, removeSandboxRoomFromLocal, syncLocalSandboxRoomsState]);

  const checkOfflineEarlyCompletion = () => {
    if (!currentQuestionRef.current) return;
    const curQ = currentQuestionRef.current;
    const teams = roomStateRef.current?.teams || [];

    // Chế độ trả lời qua MC: MC chọn đáp án và công bố đáp án hoàn toàn THỦ CÔNG, không tự động kết thúc!
    const isMcMode = roomStateRef.current?.config?.answerMethod === "MC";
    if (isMcMode) return;

    const effectiveMode = roomStateRef.current?.mode || selectedMode;
    let neededTeamIds: string[] = [];
    if (effectiveMode === "BOUNCEBACK") {
      if (curQ.stealBuzzedTeamId) {
        neededTeamIds = [curQ.stealBuzzedTeamId];
      } else if (curQ.primaryTeamId) {
        neededTeamIds = [curQ.primaryTeamId];
      }
    } else if (effectiveMode === "GRID_CARO") {
      const curTurnId = roomStateRef.current?.gridCaroState?.currentTurnTeamId;
      if (curTurnId) neededTeamIds = [curTurnId];
    } else if (effectiveMode === "DICE_RACE") {
      const curTurnId = roomStateRef.current?.diceRaceState?.currentTurnTeamId;
      if (curTurnId) neededTeamIds = [curTurnId];
    } else if (effectiveMode === "MYSTERY_QUEST") {
      const curTurnId = roomStateRef.current?.mysteryQuestState?.currentTurnTeamId;
      if (curTurnId) neededTeamIds = [curTurnId];
    } else if (effectiveMode === "TOURNAMENT") {
      if (curQ.tournamentTeam1Id && curQ.tournamentTeam2Id) {
        neededTeamIds = [curQ.tournamentTeam1Id, curQ.tournamentTeam2Id];
      }
    } else if (effectiveMode === "BUZZ") {
      if (curQ.buzzedTeamId) {
        neededTeamIds = [curQ.buzzedTeamId];
      } else {
        return;
      }
    } else if (effectiveMode === "ELIMINATION") {
      neededTeamIds = teams.map((t) => t.id);
    } else {
      neededTeamIds = teams.filter((t) => !t.isEliminated).map((t) => t.id);
    }

    const testerTeamId = activeTeamIdRef.current || stableTeams[activeTeamIndex]?.id || stableTeams[0]?.id || "t_0";
    const testerNeedsToFinalize = neededTeamIds.includes(testerTeamId);
    if (testerNeedsToFinalize && !offlineFinalizedActorsRef.current.has(testerTeamId)) {
      // Tester is playing this question and has not finalized yet! Do not end early!
      return;
    }

    if (neededTeamIds.length > 0 && neededTeamIds.every((id) => offlineFinalizedActorsRef.current.has(id))) {
      if (offlineTimerRef.current) {
        clearInterval(offlineTimerRef.current);
        offlineTimerRef.current = null;
      }
      offlineRemainingRef.current = 0;
      setTimer({ remaining: 0, total: curQ.timeLimit || 30, endsAt: 0 });
      syncToIframes({
        timer: { remaining: 0, total: curQ.timeLimit || 30, endsAt: 0 },
      });
      addLog(`⚡ Tất cả người chơi (${neededTeamIds.length}/${neededTeamIds.length}) đã chốt/nộp bài! Đang chuẩn bị công bố đáp án sau 2.5s...`);
      setTimeout(() => {
        handleAdminReveal();
      }, 2500);
    }
  };

  const handleOfflineBouncebackPointsPicked = (pts: 10 | 20 | 30) => {
    const ptsTimeLimit = pts === 10 ? 15 : pts === 20 ? 20 : 30;
    if (offlineTimerRef.current) {
      clearInterval(offlineTimerRef.current);
      offlineTimerRef.current = null;
    }
    const primaryId = currentQuestionRef.current?.primaryTeamId || roomStateRef.current?.teams[0]?.id || stableTeams[0]?.id || "t_0";
    const primaryName = roomStateRef.current?.teams.find((t) => t.id === primaryId)?.name || "Đội chính";

    // Step 1: 3s prepare countdown
    let prepSeconds = 3;
    const prepEndsAt = Date.now() + 3000 + 250;
    syncToIframes({
      questionPrepare: { seconds: prepSeconds, points: pts, primaryTeamId: primaryId, primaryTeamName: primaryName, endsAt: prepEndsAt, total: 3 },
      currentQuestion: null,
      timer: null,
    });
    addLog(`Đội [${primaryName}] đã chọn gói ${pts}đ. Chuẩn bị câu hỏi trong 3s...`);

    const prepInterval = setInterval(() => {
      prepSeconds -= 1;
      if (prepSeconds > 0) {
        syncToIframes({
          questionPrepare: { seconds: prepSeconds, points: pts, primaryTeamId: primaryId, primaryTeamName: primaryName, endsAt: prepEndsAt, total: 3 },
        });
      } else {
        clearInterval(prepInterval);
        const updatedQ: QuestionState = {
          ...(currentQuestionRef.current || ({} as any)),
          bouncebackSelectPhase: false,
          selectedPointLevel: pts,
          timeLimit: ptsTimeLimit,
          startedAt: Date.now(),
          endsAt: undefined,
          timerPending: true,
          timerStarted: false,
          question: {
            ...currentQuestionRef.current!.question,
            points: pts,
            timeLimit: ptsTimeLimit,
          },
        };
        setCurrentQuestion(updatedQ);
        setTimer(null);
        syncToIframes({
          questionPrepare: null,
          currentQuestion: updatedQ,
          timer: null,
        });
        addLog(`📖 Câu hỏi ${pts}đ đã mở (Timer dừng cho MC đọc đề). Nhấn [Bắt đầu tính giờ] để đếm ngược ${ptsTimeLimit}s!`);
      }
    }, 1000);
  };

  const handleGrantBailout = useCallback((teamId: string) => {
    if (!roomStateRef.current?.wagerState) return;
    const curWager = roomStateRef.current.wagerState;
    const curTeams = roomStateRef.current.teams;

    if (isOfflineSandbox) {
      const q = curWager.bailoutQueue || [];
      if (q.length === 0) {
        addLog("⚠️ Hàng đợi cứu trợ đang trống!");
        return;
      }
      if (curWager.currentQuestionBailoutUsed) {
        addLog("⚠️ Chỉ có thể cứu trợ 1 đội trong mỗi câu hỏi! Vui lòng chờ câu tiếp theo.");
        return;
      }

      const topQueueItem = q[0];
      if (topQueueItem.teamId !== teamId) {
        addLog(`⚠️ Phải ưu tiên cứu đội rời cuộc chơi sớm hơn: [${topQueueItem.teamName}]!`);
        return;
      }

      const team = curTeams.find((t) => t.id === teamId);
      if (!team) return;

      const positiveScores = curTeams.filter((t) => t.score > 0).map((t) => t.score);
      if (positiveScores.length < 1) {
        addLog("⚠️ Điều kiện cứu trợ không thỏa mãn: Cần còn ít nhất 2 đội còn sống!");
        return;
      }

      const lowestPositiveScore = Math.min(...positiveScores);
      const updatedTeams = curTeams.map((t) => {
        if (t.id === teamId) {
          return { ...t, score: lowestPositiveScore, isEliminated: false };
        }
        return t;
      });

      const bailoutMax = roomStateRef.current.config.wagerBailoutLimit ?? 1;
      const bailoutInfo = {
        ...(curWager.teamBailouts?.[teamId] || { remaining: bailoutMax, max: bailoutMax }),
      };
      bailoutInfo.remaining = Math.max(0, bailoutInfo.remaining - 1);

      const nextQueue = q.slice(1);
      const nextWagerState: WagerState = {
        ...curWager,
        teamBailouts: {
          ...curWager.teamBailouts,
          [teamId]: bailoutInfo,
        },
        bailoutQueue: nextQueue,
        currentQuestionBailoutUsed: true,
      };

      const nextRoomState: RoomState = {
        ...roomStateRef.current,
        teams: updatedTeams,
        wagerState: nextWagerState,
      };

      setRoomState(nextRoomState);
      syncToIframes({ roomState: nextRoomState });
      addLog(`🆘 Admin đã cấp trợ cấp hồi sinh cho Đội [${team.name}] (${lowestPositiveScore}đ)!`);
      return;
    }

    // Online Sandbox Mode
    adminSocketRef.current?.emit("admin:wager:grant_bailout" as any, { teamId });
    const targetTeam = curTeams.find((t) => t.id === teamId);
    addLog(`Admin: Kích hoạt cứu trợ cho Đội [${targetTeam?.name || teamId}]...`);
  }, [isOfflineSandbox, addLog, syncToIframes]);

  const handleSetBailoutLimit = useCallback((limit: number) => {
    if (isOfflineSandbox) {
      if (!roomStateRef.current?.wagerState) return;
      const updatedBailouts = { ...(roomStateRef.current.wagerState.teamBailouts || {}) };
      Object.keys(updatedBailouts).forEach((tid) => {
        updatedBailouts[tid] = { ...updatedBailouts[tid], max: limit, remaining: Math.min(updatedBailouts[tid].remaining, limit) };
      });
      const nextRoomState: RoomState = {
        ...roomStateRef.current,
        config: { ...roomStateRef.current.config, wagerBailoutLimit: limit },
        wagerState: { ...roomStateRef.current.wagerState, teamBailouts: updatedBailouts },
      };
      setRoomState(nextRoomState);
      syncToIframes({ roomState: nextRoomState });
      addLog(`Admin: Đã chỉnh giới hạn cứu trợ tối đa: ${limit} lần/đội`);
      return;
    }
    adminSocketRef.current?.emit("admin:wager:set_bailout_limit" as any, { limit });
    addLog(`Admin: Chỉnh giới hạn cứu trợ: ${limit} lần`);
  }, [isOfflineSandbox, addLog, syncToIframes]);

  // ── Admin Features Implementation ──────────────────────────────────────────

  const handleSkipPrepare = useCallback(() => {
    if (effectiveActiveMode === "OLYMPIA") {
      setMatchStarting(null);
      setQuestionPrepare(null);
      syncToIframes({ matchStarting: null, questionPrepare: null });
      sendOlympiaAction("game:start");
      addLog("Admin: Bỏ qua chuẩn bị và bắt đầu trận đấu Olympia!");
      return;
    }
    if (isOfflineSandbox) {
      if (offlinePrepIntervalRef.current) {
        clearInterval(offlinePrepIntervalRef.current);
        offlinePrepIntervalRef.current = null;
      }
      if (offlineWarmupIntervalRef.current) {
        clearInterval(offlineWarmupIntervalRef.current);
        offlineWarmupIntervalRef.current = null;
      }
      setMatchStarting(null);
      setQuestionPrepare(null);
      if (pendingOfflineLaunchRef.current) {
        pendingOfflineLaunchRef.current();
        pendingOfflineLaunchRef.current = null;
      }
      syncToIframes({ matchStarting: null, questionPrepare: null });
      addLog("Admin: Đã bỏ qua đếm ngược chuẩn bị");
      return;
    }
    adminSocketRef.current?.emit("admin:skip:prepare" as any, { code });
    setMatchStarting(null);
    setQuestionPrepare(null);
    addLog("Admin: Bỏ qua đếm ngược chuẩn bị");
  }, [isOfflineSandbox, code, addLog, syncToIframes]);

  const handleWagerSkipTimer = useCallback(() => {
    if (isOfflineSandbox) {
      if (!roomStateRef.current?.wagerState || roomStateRef.current.wagerState.phase !== "WAGER_PERIOD") return;
      if (offlineTimerRef.current) {
        clearInterval(offlineTimerRef.current);
        offlineTimerRef.current = null;
      }
      const curWager = roomStateRef.current.wagerState;
      let assignedHighest = curWager.currentHighestWager || 10;
      let winningTeamId = curWager.lastWagerTeamId;
      let winningTeamName = curWager.autoAssignedTeamName;

      if (!winningTeamId) {
        const eligible = (roomStateRef.current.teams || []).filter((t) => t.score > 0 && t.id !== curWager.previousQuestionWagerTeamId);
        const picked = eligible[0] || roomStateRef.current.teams[0];
        if (picked) {
          winningTeamId = picked.id;
          winningTeamName = picked.name;
          assignedHighest = Math.min(10, picked.score || 10);
        }
      }

      const nextWagerState: WagerState = {
        ...curWager,
        currentHighestWager: assignedHighest,
        lastWagerTeamId: winningTeamId,
        autoAssignedTeamId: winningTeamId,
        autoAssignedTeamName: winningTeamName,
        phase: "QUESTION_PERIOD",
        questionReady: false,
        wagerTimeRemaining: 0,
      };

      const nextRoomState: RoomState = { ...roomStateRef.current, wagerState: nextWagerState };
      setRoomState(nextRoomState);
      setTimer(null);
      syncToIframes({ roomState: nextRoomState, timer: null });
      addLog(`Admin: Bỏ qua đếm ngược cược — Đã chốt cược: [${winningTeamName || "Đội cược"}] với ${assignedHighest}đ. Tự động mở câu hỏi sau 2.5s...`);
      setTimeout(() => {
        handleWagerLaunchQuestionRef.current();
      }, 2500);
      return;
    }
    adminSocketRef.current?.emit("admin:wager:skip_timer" as any, { code });
    addLog("Admin: Bỏ qua đếm ngược và chốt cược sớm");
  }, [isOfflineSandbox, code, addLog, syncToIframes]);

  const handleTournamentAdvance = useCallback(() => {
    if (isOfflineSandbox) {
      if (!roomStateRef.current?.tournamentState) return;
      const tournament = { ...roomStateRef.current.tournamentState };
      const curMatch = tournament.matches.find((m) => m.id === tournament.currentMatchId);
      if (curMatch) {
        curMatch.status = "COMPLETED";
        const winnerId = curMatch.team1Score >= curMatch.team2Score ? curMatch.team1Id : curMatch.team2Id;
        const winnerName = curMatch.team1Score >= curMatch.team2Score ? curMatch.team1Name : curMatch.team2Name;
        const winnerColor = curMatch.team1Score >= curMatch.team2Score ? curMatch.team1Color : curMatch.team2Color;

        const finalMatch = tournament.matches.find((m) => m.id === "FINAL");
        if (finalMatch && curMatch.id !== "FINAL") {
          if (!finalMatch.team1Id) {
            finalMatch.team1Id = winnerId;
            finalMatch.team1Name = winnerName;
            finalMatch.team1Color = winnerColor;
          } else if (!finalMatch.team2Id) {
            finalMatch.team2Id = winnerId;
            finalMatch.team2Name = winnerName;
            finalMatch.team2Color = winnerColor;
          }
        } else if (curMatch.id === "FINAL") {
          tournament.championTeamId = winnerId;
          tournament.championTeamName = winnerName;
        }
      }
      const nextPending = tournament.matches.find((m) => m.status === "UPCOMING" && m.team1Id && m.team2Id);
      if (nextPending) {
        nextPending.status = "IN_PROGRESS";
        tournament.currentMatchId = nextPending.id;
      }
      const nextRoomState: RoomState = { ...roomStateRef.current, tournamentState: tournament };
      setRoomState(nextRoomState);
      syncToIframes({ roomState: nextRoomState, tournamentState: tournament });
      addLog(`Admin: Chuyển sang trận tiếp theo trong giải đấu: ${tournament.currentMatchId || "Chung kết"}`);
      return;
    }
    adminSocketRef.current?.emit("admin:tournament:advance" as any, { code });
    addLog("Admin: Chuyển sang trận tiếp theo (1v1)");
  }, [isOfflineSandbox, code, addLog, syncToIframes]);

  const handleScoreManual = useCallback((answerId: string, points: number, teamId?: string, playerId?: string) => {
    if (isOfflineSandbox) {
      if (!revealPayloadRef.current) return;
      const updatedAnswers = (revealPayloadRef.current.answers || []).map((a: any) => {
        if ((a.id && a.id === answerId) || (teamId && a.teamId === teamId) || (playerId && a.playerId === playerId)) {
          return {
            ...a,
            isCorrect: points > 0,
            pointsAwarded: points,
          };
        }
        return a;
      });

      const nextReveal = { ...revealPayloadRef.current, answers: updatedAnswers };
      setRevealPayload(nextReveal);

      if (teamId) {
        setRoomState((prev) => {
          if (!prev) return prev;
          const updatedTeams = prev.teams.map((t) => (t.id === teamId ? { ...t, score: Math.max(0, t.score + points) } : t));
          return { ...prev, teams: updatedTeams };
        });
      }

      syncToIframes({ revealPayload: nextReveal });
      addLog(`Admin: Chấm tự luận: ${points}đ cho [${teamId || playerId || answerId}]`);
      return;
    }

    adminSocketRef.current?.emit("admin:score:manual" as any, { answerId, points, code });
    addLog(`Admin: Chấm tự luận: ${points}đ (ID: ${answerId})`);
  }, [isOfflineSandbox, code, addLog, syncToIframes]);

  const handleOverrideVerdict = useCallback(
    (targetTeamId: string, isCorrect: boolean, answerId?: string, playerId?: string) => {
      const qId = currentQuestionRef.current?.question?.id || adminQuestionDataRef.current?.questionId || "";
      if (!qId) return;

      const teamObj = roomStateRef.current?.teams.find((t) => t.id === targetTeamId);
      const teamName = teamObj?.name || targetTeamId;

      if (!isOfflineSandbox) {
        // Online Room / Sandbox Online: Emit socket event to authoritative server
        adminSocketRef.current?.emit("admin:answer:override_verdict" as any, {
          questionId: qId,
          teamId: targetTeamId,
          playerId,
          answerId,
          isCorrect,
          code,
        });
        addLog(
          isCorrect
            ? `⚖️ MC Can thiệp: DUYỆT ĐÚNG cho [${teamName}]! Hệ thống mở khóa hành động tiếp theo.`
            : `❌ MC Can thiệp: CHẤM SAI / HỦY ĐIỂM cho [${teamName}].`
        );
        return;
      }

      // Offline Sandbox Mode: Process synchronously
      const curQ = currentQuestionRef.current?.question;
      const rawQ = curQ || offlineQuestionsRef.current[offlineQIndexRef.current];
      const basePts = normalizeToThreeLevels(curQ?.points || rawQ?.points || 10);
      let newAwarded = isCorrect ? basePts : 0;

      // Update offline answers cache
      const prevAns = offlineAnswersRef.current.get(targetTeamId);
      const prevAwarded = prevAns?.points ?? 0;
      offlineAnswersRef.current.set(targetTeamId, {
        answer: prevAns?.answer || "MC_OVERRIDE",
        isCorrect,
        points: newAwarded,
      });

      // Update revealPayload
      if (revealPayloadRef.current) {
        const updatedAnswers = (revealPayloadRef.current.answers || []).map((a: any) => {
          if (a.teamId === targetTeamId || (answerId && a.id === answerId)) {
            return {
              ...a,
              isCorrect,
              pointsAwarded: newAwarded,
            };
          }
          return a;
        });

        if (!updatedAnswers.some((a: any) => a.teamId === targetTeamId)) {
          updatedAnswers.push({
            id: answerId || `ans_ov_${targetTeamId}`,
            teamId: targetTeamId,
            teamName,
            answer: prevAns?.answer || "(MC duyệt đúng)",
            isCorrect,
            pointsAwarded: newAwarded,
          });
        }

        const nextReveal = { ...revealPayloadRef.current, answers: updatedAnswers };
        revealPayloadRef.current = nextReveal;
        setRevealPayload(nextReveal);
        syncToIframes({ revealPayload: nextReveal });
      }

      // Mode-specific progression in Offline Sandbox
      setRoomState((prev) => {
        if (!prev) return prev;
        const curMode = selectedMode;

        // Score delta calculation
        const netDelta = newAwarded - prevAwarded;
        let updatedTeams = prev.teams.map((t) =>
          t.id === targetTeamId ? { ...t, score: Math.max(0, t.score + netDelta) } : t
        );

        let nextMystery = prev.mysteryQuestState;
        if (curMode === "MYSTERY_QUEST" && prev.mysteryQuestState) {
          const curMystery = prev.mysteryQuestState;
          if (curMystery.currentTurnTeamId === targetTeamId) {
            if (isCorrect) {
              const promo = generateMysteryPromoPerk(basePts, curMystery.miniGameType, {
                teams: prev.teams,
                currentTeamId: targetTeamId,
                currentRound: curMystery.currentRound ?? 1,
              });
              nextMystery = {
                ...curMystery,
                phase: "DECISION_CHOICE",
                baseQuestionPoints: basePts,
                potPoints: basePts,
                potMultiplier: 1,
                promoPerk: promo,
                hasShield: promo === "SHIELD_PROMO",
                decisionMade: undefined,
                turnFinishedReason: undefined,
                storyResult: undefined,
              };
              nextMystery = synchronizeMysteryStageWithQuestionPoints({
                state: nextMystery,
                questionPoints: basePts,
                theme: nextMystery.theme,
                teams: updatedTeams,
              });
            } else {
              const currentTeamObj = updatedTeams.find((t) => t.id === curMystery.currentTurnTeamId);
              const teamHearts = curMystery.teamHearts ? { ...curMystery.teamHearts } : {};
              const currentHearts = teamHearts[curMystery.currentTurnTeamId] ?? currentTeamObj?.hearts ?? curMystery.initialHeartsPerTeam ?? 0;
              const currentScore = currentTeamObj?.score || 0;

              curMystery.baseQuestionPoints = basePts;
              curMystery.potPoints = 0;
              curMystery.potMultiplier = 1;
              curMystery.turnFinishedReason = undefined;

              // KHI TRẢ LỜI SAI:
              // Nếu còn tim: Chỉ có 1 trong 2 lựa chọn: hoặc giữ nguyên điểm nhưng mất hết tim, hoặc chơi minigame!
              // Nếu đã hết tim (0 tim): Bắt buộc vào thẳng Minigame Sinh Tử!
              if (currentHearts > 0) {
                nextMystery = {
                  ...curMystery,
                  phase: "DECISION_CHOICE",
                  survivalDilemmaPending: true,
                  survivalDilemmaChoice: undefined,
                  isPenaltySurvivalMode: false,
                  teamHearts,
                };
              } else {
                const clonedState = {
                  ...curMystery,
                  survivalDilemmaPending: false,
                  teamHearts,
                };
                startSurvivalPenaltyMinigame({
                  state: clonedState,
                  team: currentTeamObj!,
                  allTeams: updatedTeams,
                });
                nextMystery = clonedState;
              }
            }
          }
        }

        let nextDice = prev.diceRaceState;
        if (curMode === "DICE_RACE" && prev.diceRaceState) {
          if (prev.diceRaceState.currentTurnTeamId === targetTeamId) {
            nextDice = {
              ...prev.diceRaceState,
              canRollDice: isCorrect,
              dicePendingAnswer: false,
            };
          }
        }

        let nextGrid = prev.gridCaroState;
        if (curMode === "GRID_CARO" && prev.gridCaroState) {
          const cell = prev.gridCaroState.cells.find((c) => c.id === prev.gridCaroState?.selectedCellId);
          if (cell && prev.gridCaroState.currentTurnTeamId === targetTeamId) {
            const nextCells = prev.gridCaroState.cells.map((c) => {
              if (c.id === cell.id) {
                return {
                  ...c,
                  isCompleted: isCorrect,
                  claimedByTeamId: isCorrect ? targetTeamId : undefined,
                  claimedByTeamName: isCorrect ? teamName : undefined,
                  claimedByTeamColor: isCorrect ? teamObj?.color : undefined,
                };
              }
              return c;
            });
            nextGrid = {
              ...prev.gridCaroState,
              cells: nextCells,
            };
          }
        }

        let nextWager = prev.wagerState;
        if (curMode === "WAGER" && prev.wagerState) {
          nextWager = {
            ...prev.wagerState,
            phase: "REVEAL_PERIOD",
          };
        }

        const nextRoomState: RoomState = {
          ...prev,
          teams: updatedTeams,
          mysteryQuestState: nextMystery,
          diceRaceState: nextDice,
          gridCaroState: nextGrid,
          wagerState: nextWager,
        };
        roomStateRef.current = nextRoomState;
        syncToIframes({
          roomState: nextRoomState,
          mysteryQuestState: nextMystery,
          diceRaceState: nextDice,
          gridCaroState: nextGrid,
          wagerState: nextWager,
        });
        return nextRoomState;
      });

      addLog(
        isCorrect
          ? `⚖️ [Offline Sandbox] MC Can thiệp: DUYỆT ĐÚNG cho [${teamName}]! Hệ thống mở khóa hành động tiếp theo.`
          : `❌ [Offline Sandbox] MC Can thiệp: CHẤM SAI cho [${teamName}].`
      );
    },
    [isOfflineSandbox, code, selectedMode, addLog, syncToIframes]
  );

  const handleAdminSubmitDirectAnswer = useCallback((teamId: string, answerId: string) => {
    if (!currentQuestionRef.current) return;
    const targetTeam = roomStateRef.current?.teams.find((t) => t.id === teamId);
    const teamName = targetTeam?.name || teamId;

    setTeamSelectedAnswers((prev) => ({ ...prev, [teamId]: answerId }));
    setShowDirectAnswerModal(false);

    // Forward action to tester player iframe so mobile UI updates instantly
    playerIframeRef.current?.contentWindow?.postMessage(
      {
        type: "FORCE_TESTER_ACTION",
        action: "answer",
        answer: answerId,
        teamId,
      },
      "*"
    );

    if (isOfflineSandbox) {
      const rawQ = offlineQuestionsRef.current[offlineQIndexRef.current] || currentQuestionRef.current.question;
      const correctOpt = rawQ.options?.find((o: any) => o.isCorrect);
      const isCorrect = correctOpt ? correctOpt.id === answerId : false;
      const awarded = isCorrect ? (currentQuestionRef.current.question.points || 10) : 0;

      offlineAnswersRef.current.set(teamId, {
        answer: answerId,
        isCorrect,
        points: awarded,
      });
      offlineFinalizedActorsRef.current.add(teamId);
      syncToIframes({ teamAnswers: { [teamId]: answerId } });

      addLog(`🎙️ MC đã nộp đáp án [${answerId}] cho Đội [${teamName}] (${isCorrect ? "Đúng" : "Sai"})`);
      return;
    }

    adminSocketRef.current?.emit("admin:submit:answer" as any, {
      questionId: currentQuestionRef.current.question.id,
      teamId,
      answer: answerId,
      code,
    });
    addLog(`🎙️ MC đã nộp đáp án [${answerId}] cho Đội [${teamName}]`);
  }, [isOfflineSandbox, code, addLog, syncToIframes]);

  const handleToggleCards = useCallback((locked: boolean) => {
    setCardsLocked(locked);
    if (isOfflineSandbox) {
      addLog(locked ? "Admin: Đã khóa thẻ hỗ trợ" : "Admin: Đã mở thẻ hỗ trợ");
      return;
    }
    adminSocketRef.current?.emit("admin:lock:cards" as any, locked);
    addLog(locked ? "Admin: Đã khóa thẻ hỗ trợ" : "Admin: Đã mở thẻ hỗ trợ");
  }, [isOfflineSandbox, addLog]);

  const handleShuffleCards = useCallback(() => {
    if (isOfflineSandbox) {
      addLog("Admin: Đã xáo lại thẻ hỗ trợ");
      return;
    }
    adminSocketRef.current?.emit("admin:shuffle:cards" as any);
    addLog("Admin: Đã xáo lại thẻ hỗ trợ");
  }, [isOfflineSandbox, addLog]);

  const handleSetAllTeamsInitialScores = useCallback((score: number) => {
    const cleanScore = Math.max(0, score);
    if (isOfflineSandbox) {
      setRoomState((prev) => {
        if (!prev) return prev;
        const updatedTeams = prev.teams.map((t) => ({ ...t, score: cleanScore }));
        return {
          ...prev,
          config: { ...prev.config, initialTeamScore: cleanScore } as any,
          teams: updatedTeams,
        };
      });
      syncToIframes();
      addLog(`Admin: Đã đặt điểm xuất phát ban đầu: ${cleanScore}đ cho tất cả đội`);
      return;
    }
    adminSocketRef.current?.emit(
      "admin:teams:set_initial_scores" as any,
      { defaultScore: cleanScore, code },
      (res: any) => {
        if (!res?.success) alert(res?.error || "Không thể đặt điểm ban đầu");
        else addLog(`Admin: Đã đặt điểm xuất phát ban đầu: ${cleanScore}đ cho tất cả đội`);
      }
    );
  }, [isOfflineSandbox, code, addLog, syncToIframes]);

  const handleCleanOfflinePlayers = useCallback(() => {
    if (isOfflineSandbox) {
      addLog("Ngoại tuyến: Tất cả thí sinh là Bot mô phỏng, không có người offline");
      return;
    }
    adminSocketRef.current?.emit("admin:clean:offline" as any, (res: any) => {
      if (res?.success) addLog(`Admin: Đã dọn dẹp ${res.count ?? 0} thí sinh offline`);
      else alert(res?.error || "Lỗi khi dọn dẹp thí sinh offline");
    });
  }, [isOfflineSandbox, addLog]);

  const handleAssignQuizBank = useCallback(async (bankId: string) => {
    if (isOfflineSandbox) {
      setSelectedBankId(bankId);
      let bank = (bankId && offlineStorage.getLocalBankById(bankId)) || null;
      if (!bank && bankId) {
        try {
          const res = await fetch(`/api/quiz-bank/${bankId}`);
          if (res.ok) {
            const data = await res.json();
            if (data?.bank) {
              const fetchedBank = data.bank;
              bank = fetchedBank;
              offlineStorage.saveLocalBank(fetchedBank as any);
            }
          }
        } catch (e) {
          console.error("Failed to fetch bank for offline sandbox:", e);
        }
      }
      if (!bank) bank = DEFAULT_OFFLINE_BANK;

      const rawQuestions = (bank.questions && bank.questions.length > 0 ? bank.questions : DEFAULT_OFFLINE_BANK.questions!).map((q: any) => ({
        ...q,
        points: normalizeToThreeLevels(q.points || 10),
      }));

      const maxQ = roomState?.config?.matchMaxQuestions && roomState.config.matchMaxQuestions > 0 ? roomState.config.matchMaxQuestions : undefined;
      const allocResult = allocateQuestionsForMatch({
        questions: rawQuestions,
        targetCount: maxQ,
        mode: roomState?.mode || "CLASSIC",
        teamsCount: roomState?.teams?.length || 4,
      });

      offlineQuestionsRef.current = allocResult.allocatedQuestions;
      offlineUsedQuestionIdsRef.current.clear();
      offlineAnswersRef.current.clear();
      offlineQIndexRef.current = -1;

      setRoomState((prev) => {
        if (!prev) return prev;
        const updatedConfig = {
          ...prev.config,
          ...(allocResult.derivedConfig || {}),
        };
        let updatedMystery = prev.mysteryQuestState;
        let nextTeams = prev.teams;
        if (prev.mode === "MYSTERY_QUEST" && prev.teams.length > 0) {
          updatedMystery = generateMysteryStageForTurn({
            turnIndex: 0,
            currentTeam: prev.teams[0],
            teams: prev.teams,
            turnsPerTeam: allocResult.derivedConfig?.mysteryQuestTurnsPerTeam || 2,
          });
          nextTeams = nextTeams.map((t) => ({
            ...t,
            hearts: updatedMystery?.teamHearts?.[t.id] ?? updatedMystery?.initialHeartsPerTeam ?? 0,
          }));
        }
        let updatedWheel = prev.magicWheelState;
        if (prev.mode === "MAGIC_WHEEL" && rawQuestions.length > 0) {
          const bankWordPuzzles = rawQuestions.filter((q: any) => q.type === "WORD_PUZZLE");
          const candidateQuestions = bankWordPuzzles.length > 0 ? bankWordPuzzles : rawQuestions;
          const customPuzzles: MagicWheelPuzzle[] = candidateQuestions.map((q: any, i: number) => {
            const roundOpt = q.options?.find((o: any) => o.id === "round");
            const rawAns = q.answer || q.options?.find((o: any) => o.isCorrect)?.text || "";
            return {
              id: `puzzle-assigned-${i + 1}`,
              roundNumber: roundOpt ? Number(roundOpt.text) || (i + 1) : (i + 1),
              category: q.hint || q.category || "TỔNG HỢP",
              secretPhrase: (rawAns || "").toUpperCase().trim(),
              clue: q.content || "",
              revealedIndices: [],
            };
          }).filter((p: any) => p.secretPhrase.length > 0);

          const bankTitle = (bank as any)?.title || "Bộ đề mới";
          const detectedEd = detectQuizBankLanguage(bank || { title: bankTitle });
          const newPuzzles = buildMagicWheelMatchPuzzles(
            prev.teams?.length || 4,
            customPuzzles,
            detectedEd,
            prev.magicWheelState?.englishPreset || "RANDOM_MIX"
          );
          if (newPuzzles.length > 0) {
            updatedWheel = {
              ...(prev.magicWheelState || {}),
              subMode: "WORD_PUZZLE",
              edition: detectedEd,
              puzzles: newPuzzles,
              currentPuzzle: newPuzzles[0],
              currentRound: 1,
              guessedLetters: [],
              lastActionMessage: `Đã nạp ${newPuzzles.length} ô chữ từ bộ đề [${bankTitle}]`,
            } as any;
          }
        }
        const nextState = {
          ...prev,
          teams: nextTeams,
          totalQuestions: allocResult.allocatedQuestions.length,
          config: updatedConfig,
          mysteryQuestState: updatedMystery,
          magicWheelState: updatedWheel,
        };
        setTimeout(() => syncToIframes({ roomState: nextState }), 50);
        return nextState;
      });

      addLog(`Ngoại tuyến: Đã chuyển sang bộ đề [${bank.title}] (${allocResult.allocatedQuestions.length} câu)`);
      return;
    }
    const isMw = (roomState?.mode || selectedMode) === "MAGIC_WHEEL";
    const selectedBank =
      compatibleBanks.find((b) => b.id === bankId) ||
      quizBanks.find((b) => b.id === bankId) ||
      (bankId ? offlineStorage.getLocalBankById(bankId) : null);
    if (bankId && selectedBank && effectiveActiveMode !== "OLYMPIA") {
      const isWp = isWordPuzzleBank(selectedBank);
      if (isMw && !isWp) {
        alert("⚠️ chế độ Vòng Quay Trí Tuệ chỉ chấp nhận bộ đề Ô Chữ (Word Puzzle)! Vui lòng chọn bộ đề Ô Chữ phù hợp.");
        return;
      }
      if (!isMw && isWp) {
        alert("⚠️ Bộ đề Ô Chữ chỉ dành riêng cho chế độ Vòng Quay Trí Tuệ! Vui lòng chọn bộ đề trắc nghiệm phù hợp.");
        return;
      }
    }

    try {
      const token = typeof window !== "undefined" ? (localStorage.getItem("admin_token") || sessionStorage.getItem("admin_token")) : null;
      const storedHostKey = typeof window !== "undefined" ? (localStorage.getItem(`host_key_${code}`) || new URLSearchParams(window.location.search).get("key") || "") : "";
      const headers: Record<string, string> = { "Content-Type": "application/json", "x-sandbox": "1" };
      if (token) headers["Authorization"] = `Bearer ${token}`;
      if (storedHostKey) headers["x-host-key"] = storedHostKey;

      const isOlympiaPreset = !bankId || bankId.startsWith("olympia_preset");
      const olympiaSetToPersist =
        effectiveActiveMode === "OLYMPIA" && !isOlympiaPreset
          ? (selectedBank as any)?.set
          : undefined;

      const res = await fetch(`/api/rooms/${code}?sandbox=1`, {
        method: "PATCH",
        headers,
        body: JSON.stringify({ 
          quizBankId: bankId || null,
          quizBankTitle: selectedBank?.title || undefined,
          olympiaQuestionSet: olympiaSetToPersist,
          localBank: effectiveActiveMode === "OLYMPIA" ? undefined : (selectedBank || undefined),
        }),
      });
      if (res.ok) {
        setSelectedBankId(bankId);
        const bTitle = quizBanks.find((b) => b.id === bankId)?.title || selectedBank?.title || bankId;
        addLog(`Admin: Đã đổi bộ đề gán cho phòng: [${bTitle}]`);
        if (adminSocketRef.current?.connected) {
          adminSocketRef.current.emit("admin:room:change_quiz_bank" as any, { 
            quizBankId: bankId || null,
            localBank: selectedBank || undefined,
          });
        }
        if (olympiaSocketRef.current) {
          let oSet = (selectedBank as any)?.set;
          if (!oSet && bankId) {
            const p = getPresetOlympiaBanks().find((b) => b.id === bankId);
            if (p) oSet = p.set;
          }
          olympiaSocketRef.current.emit("olympia:change_quiz_bank", {
            quizBankId: bankId || null,
            quizBankTitle: selectedBank?.title || undefined,
            questionSet: oSet,
          });
        }

        // If Magic Wheel, dynamically reload word puzzles from newly assigned bank
        if (roomState?.mode === "MAGIC_WHEEL" && bankId) {
          try {
            let candidateQuestions: any[] = [];
            let bDataBank: any = null;
            try {
              const bRes = await fetch(`/api/quiz-bank/${bankId}`);
              if (bRes.ok) {
                const bData = await bRes.json();
                bDataBank = bData?.bank;
                const bankQuestions = bDataBank?.questions || [];
                const bankWordPuzzles = bankQuestions.filter((q: any) => q.type === "WORD_PUZZLE");
                candidateQuestions = bankWordPuzzles.length > 0 ? bankWordPuzzles : bankQuestions;
              }
            } catch {}

            // Fallback nếu API /api/quiz-bank chưa có bản ghi (ví dụ đề Preset/Local)
            const selQuestions: any[] = (selectedBank as any)?.questions || [];
            if (candidateQuestions.length === 0 && selQuestions.length > 0) {
              const bankWordPuzzles = selQuestions.filter((q: any) => q.type === "WORD_PUZZLE");
              candidateQuestions = bankWordPuzzles.length > 0 ? bankWordPuzzles : selQuestions;
            }

            if (candidateQuestions.length > 0) {
              const customPuzzles: MagicWheelPuzzle[] = candidateQuestions.map((q: any, i: number) => {
                const roundOpt = q.options?.find((o: any) => o.id === "round");
                const rawAns = q.answer || q.options?.find((o: any) => o.isCorrect)?.text || "";
                return {
                  id: `puzzle-assigned-${i + 1}`,
                  roundNumber: roundOpt ? Number(roundOpt.text) || (i + 1) : (i + 1),
                  category: q.hint || q.category || "TỔNG HỢP",
                  secretPhrase: (rawAns || "").toUpperCase().trim(),
                  clue: q.content || "",
                  revealedIndices: [],
                };
              }).filter((p: any) => p.secretPhrase.length > 0);

              const detectedEd = detectQuizBankLanguage(bDataBank || selectedBank || { title: bTitle });
              const curWheel = roomState.magicWheelState;
              const newPuzzles = buildMagicWheelMatchPuzzles(
                roomState.teams?.length || 4,
                customPuzzles,
                detectedEd,
                curWheel?.englishPreset || "RANDOM_MIX"
              );
              const newSectors = generateMagicWheelSectors(1, curWheel?.roundStage || "MAIN", detectedEd);
              const updatedWheel: any = {
                ...(curWheel || {}),
                subMode: curWheel?.subMode || "WORD_PUZZLE",
                edition: detectedEd,
                sectors: newSectors,
                puzzles: newPuzzles,
                currentPuzzle: newPuzzles[0] || curWheel?.currentPuzzle,
                currentRound: 1,
                guessedLetters: [],
                lastActionMessage: `Đã nạp ${newPuzzles.length} ô chữ từ bộ đề [${bTitle}] (${detectedEd === "ENGLISH" ? "Bản Tiếng Anh" : "Bản Tiếng Việt"})`,
              };
              setRoomState((prev) => {
                if (!prev) return prev;
                const nextR = {
                  ...prev,
                  config: { ...(prev.config as any), magicWheelPuzzles: customPuzzles, magicWheelEdition: detectedEd },
                  magicWheelState: updatedWheel,
                };
                roomStateRef.current = nextR;
                syncToIframes({ roomState: nextR, magicWheelState: updatedWheel });
                return nextR;
              });
              if (adminSocketRef.current?.connected) {
                adminSocketRef.current.emit("admin:magic_wheel:emergency_change_bank" as any, { 
                  quizBankId: bankId,
                  localBank: selectedBank || undefined,
                });
                adminSocketRef.current.emit("admin:magic_wheel:set_edition" as any, { 
                  edition: detectedEd,
                  force: true,
                });
                adminSocketRef.current.emit("game:magic_wheel:update" as any, updatedWheel);
              }
            }
          } catch (loadErr) {
            console.error("Failed to reload magic wheel puzzles after bank change:", loadErr);
          }
        }
      } else {
        const errJson = await res.json().catch(() => null);
        alert(errJson?.error || "Lỗi khi cập nhật bộ đề cho phòng!");
      }
    } catch (err) {
      console.error(err);
      alert("Lỗi kết nối khi đổi bộ đề!");
    }
  }, [isOfflineSandbox, code, quizBanks, addLog, roomState, syncToIframes]);

  const processOfflineWager = useCallback((targetTeamId: string, amount: number) => {
    if (!roomStateRef.current?.wagerState) return;
    const curWager = roomStateRef.current.wagerState;
    if (curWager.phase !== "WAGER_PERIOD") return;

    const team = roomStateRef.current.teams.find((t) => t.id === targetTeamId);
    if (!team) return;

    if (curWager.previousQuestionWagerTeamId === team.id) {
      addLog(`⚠️ [${team.name}] đã cược ở câu trước nên tạm nghỉ cược câu này!`);
      return;
    }

    const isAutoAssignedFirstBid = curWager.autoAssignedTeamId === team.id;
    if (curWager.lastWagerTeamId === team.id && !isAutoAssignedFirstBid) {
      addLog(`⚠️ [${team.name}] không thể cược 2 lần liên tiếp!`);
      return;
    }

    if (amount > team.score) {
      addLog(`⚠️ [${team.name}] cược ${amount}đ vượt quá điểm hiện có (${team.score}đ)!`);
      return;
    }

    if (curWager.maxBetCap && amount > curWager.maxBetCap) {
      addLog(`⚠️ [${team.name}] cược ${amount}đ vượt quá trần cược (${curWager.maxBetCap}đ)!`);
      return;
    }

    const currentHighest = curWager.currentHighestWager || 0;
    const minOption = currentHighest + 5;
    if (amount < minOption) {
      addLog(`⚠️ [${team.name}] cược ${amount}đ không hợp lệ (tối thiểu ${minOption}đ)!`);
      return;
    }

    const nextWager: WagerState = {
      ...curWager,
      currentHighestWager: amount,
      lastWagerTeamId: team.id,
      autoAssignedTeamId: isAutoAssignedFirstBid ? undefined : curWager.autoAssignedTeamId,
      wagerHistory: [
        ...(curWager.wagerHistory || []),
        {
          order: (curWager.wagerHistory?.length || 0) + 1,
          teamId: team.id,
          teamName: team.name,
          teamColor: team.color,
          amount,
          timestamp: Date.now(),
        },
      ],
      teamWagers: {
        ...curWager.teamWagers,
        [team.id]: {
          teamId: team.id,
          teamName: team.name,
          amount,
          submitted: true,
          order: (curWager.wagerHistory?.length || 0) + 1,
        },
      },
    };

    const nextMinOption = amount + 5;
    const canAnyBet = checkOfflineCanAnyTeamBet(roomStateRef.current.teams, nextWager, nextMinOption);

    if (!canAnyBet) {
      if (offlineTimerRef.current) {
        clearInterval(offlineTimerRef.current);
        offlineTimerRef.current = null;
      }
      nextWager.phase = "QUESTION_PERIOD";
      nextWager.questionReady = false;
      nextWager.wagerTimeRemaining = 0;

      const nextRoomState: RoomState = { ...roomStateRef.current, wagerState: nextWager };
      setRoomState(nextRoomState);
      setTimer(null);
      syncToIframes({ roomState: nextRoomState, timer: null });
      addLog(`👑 [${team.name}] cược ${amount}đ — Không còn đội nào đủ điều kiện nâng cược! Tự động chốt cược và mở câu hỏi sau 2.5s...`);
      setTimeout(() => {
        handleWagerLaunchQuestionRef.current();
      }, 2500);
      return;
    }

    if (curWager.wagerSubPhase === "INITIAL_5S") {
      if (offlineTimerRef.current) {
        clearInterval(offlineTimerRef.current);
        offlineTimerRef.current = null;
      }
      const configuredWagerDuration = (roomStateRef.current.config as any)?.wagerTimeSeconds || 15;
      nextWager.wagerSubPhase = "MAIN_15S";
      nextWager.wagerTimeRemaining = configuredWagerDuration;
      nextWager.wagerTimeTotal = configuredWagerDuration;

      const nextRoomState: RoomState = { ...roomStateRef.current, wagerState: nextWager };
      setRoomState(nextRoomState);
      setTimer({ remaining: configuredWagerDuration, total: configuredWagerDuration, endsAt: Date.now() + configuredWagerDuration * 1000 });
      syncToIframes({ roomState: nextRoomState, timer: { remaining: configuredWagerDuration, total: configuredWagerDuration, endsAt: Date.now() + configuredWagerDuration * 1000 } });
      addLog(`💰 [${team.name}] mở màn cược ${amount}đ! Bắt đầu ${configuredWagerDuration}s cho các đội khác nâng cược.`);

      let mainRem = configuredWagerDuration;
      offlineTimerRef.current = setInterval(() => {
        mainRem--;
        if (mainRem <= 0) {
          if (offlineTimerRef.current) {
            clearInterval(offlineTimerRef.current);
            offlineTimerRef.current = null;
          }
          const finalWager: WagerState = {
            ...nextWager,
            phase: "QUESTION_PERIOD",
            questionReady: false,
            wagerTimeRemaining: 0,
          };
          setRoomState((prev) => prev ? { ...prev, wagerState: finalWager } : prev);
          setTimer(null);
          syncToIframes({ roomState: { ...(roomStateRef.current || {}), wagerState: finalWager }, timer: null });
          addLog(`⌛ Đã hết ${configuredWagerDuration}s cược! Tự động chốt cược và mở câu hỏi trong 2.5s...`);
          setTimeout(() => {
            handleWagerLaunchQuestionRef.current();
          }, 2500);
        } else {
          setTimer((prev) => prev ? { ...prev, remaining: mainRem } : null);
          setRoomState((prev) => prev?.wagerState ? { ...prev, wagerState: { ...prev.wagerState, wagerTimeRemaining: mainRem } } : prev);
        }
      }, 1000);
      return;
    }

    const nextRoomState: RoomState = { ...roomStateRef.current, wagerState: nextWager };
    setRoomState(nextRoomState);
    syncToIframes({ roomState: nextRoomState });
    addLog(`💰 [${team.name}] nâng cược lên ${amount}đ!`);
  }, [addLog, syncToIframes]);

  // Handle player actions sent from the mobile viewport iframe
  useEffect(() => {
    const handlePlayerAction = (e: MessageEvent) => {
      if (e.data?.type === "WAGER_GRANT_BAILOUT") {
        handleGrantBailout(e.data.teamId);
        return;
      }
      if (e.data?.type === "WAGER_SET_BAILOUT_LIMIT") {
        handleSetBailoutLimit(e.data.limit);
        return;
      }
      if (e.data?.type === "MYSTERY_FLIP" || e.data?.action === "mystery_flip") {
        const tileId = Number(e.data?.tileId);
        if (!isOfflineSandbox) {
          // Thí sinh trong iframe ở Sandbox Online đã emit trực tiếp qua socket thí sinh.
          // Tuyệt đối không emit thêm từ admin socket để tránh rút 2 lá 1 lúc!
          return;
        }
        if (!roomStateRef.current?.mysteryQuestState) return;
        const curMystery = { ...roomStateRef.current.mysteryQuestState };
        const activeTeam = roomStateRef.current.teams.find((t) => t.id === curMystery.currentTurnTeamId);
        if (!activeTeam) return;

        const {
          updatedState,
          isBomb,
          scorePenalty,
          finalScoreDelta,
          recipientTeamId,
          giftedPoints,
          darkBombRecipients,
          victimTeamId,
          victimTeamName,
          stolenPoints,
          temperanceBonusRecipients,
          shouldResetMismatchedCards,
        } = handleMysteryFlipCard({
          state: curMystery,
          tileId,
          team: activeTeam,
          allTeams: roomStateRef.current.teams,
        });

        let updatedTeams = [...roomStateRef.current.teams];
        if (victimTeamId && stolenPoints && stolenPoints > 0 && updatedState.miniGameType !== "PUSH_YOUR_LUCK") {
          updatedTeams = updatedTeams.map((t) => {
            if (t.id === victimTeamId) return { ...t, score: Math.max(0, t.score - stolenPoints) };
            if (t.id === activeTeam.id) return { ...t, score: t.score + (finalScoreDelta || stolenPoints) };
            return t;
          });
          addLog(`🗡️ [${activeTeam.name}] cướp thành công ${stolenPoints}đ từ [${victimTeamName || "Đội dẫn đầu"}] (có giới hạn bảo vệ)!`);
        } else if (isBomb) {
          if (darkBombRecipients && darkBombRecipients.length > 0) {
            const recipientMap = new Map(darkBombRecipients.map((r) => [r.teamId, r.points]));
            updatedTeams = updatedTeams.map((t) => {
              if (t.id === activeTeam.id) return { ...t, score: Math.max(0, t.score - scorePenalty) };
              if (recipientMap.has(t.id)) return { ...t, score: t.score + (recipientMap.get(t.id) || 0) };
              return t;
            });
          } else if (recipientTeamId && giftedPoints && giftedPoints > 0) {
            updatedTeams = updatedTeams.map((t) => {
              if (t.id === activeTeam.id) return { ...t, score: Math.max(0, t.score - giftedPoints) };
              if (t.id === recipientTeamId) return { ...t, score: t.score + giftedPoints };
              return t;
            });
          } else if (scorePenalty > 0) {
            const netDelta = (finalScoreDelta !== undefined && finalScoreDelta !== 0) ? finalScoreDelta : -scorePenalty;
            updatedTeams = updatedTeams.map((t) =>
              t.id === activeTeam.id ? { ...t, score: Math.max(0, t.score + netDelta) } : t
            );
          }
        } else if (finalScoreDelta !== undefined && finalScoreDelta !== 0) {
          const temperanceMap = new Map((temperanceBonusRecipients || []).map((r) => [r.teamId, r.points]));
          updatedTeams = updatedTeams.map((t) => {
            if (t.id === activeTeam.id) return { ...t, score: Math.max(0, t.score + finalScoreDelta) };
            if (temperanceMap.has(t.id)) return { ...t, score: t.score + (temperanceMap.get(t.id) || 0) };
            return t;
          });
        } else if (updatedState.turnFinishedReason === "ALL_CLEARED") {
          updatedTeams = updatedTeams.map((t) =>
            t.id === activeTeam.id ? { ...t, score: t.score + updatedState.potPoints } : t
          );
        }

        const nextRoomState: RoomState = {
          ...roomStateRef.current,
          teams: updatedTeams,
          mysteryQuestState: updatedState,
        };
        roomStateRef.current = nextRoomState;
        setRoomState(nextRoomState);
        syncToIframes({ roomState: nextRoomState, mysteryQuestState: updatedState });
        if (updatedState.turnFinishedReason === "PAIR_MATCHED" || updatedState.turnFinishedReason === "SURVIVAL_ESCAPE") {
          addLog(`🎉 [${activeTeam.name}] ${updatedState.turnFinishedReason === "SURVIVAL_ESCAPE" ? "THOÁT HIỂM THÀNH CÔNG" : "GHÉP CẶP THÀNH CÔNG"}: ${updatedState.storyResult?.rewardText || ""} (+${finalScoreDelta || 0}đ)`);
        } else if (isBomb || updatedState.turnFinishedReason === "SURVIVAL_FAILED") {
          addLog(`💥 [${activeTeam.name}] ${updatedState.turnFinishedReason === "SURVIVAL_FAILED" ? "SINH TỬ THẤT BẠI" : "dẫm phải BOM"} ở ô #${tileId}! ${updatedState.bombExploded?.penaltyText || updatedState.storyResult?.rewardText || ""}`);
        } else {
          addLog(`💎 [${activeTeam.name}] lật mở thành công ô #${tileId}! Hũ điểm: ${updatedState.potPoints}đ`);
        }

        // Memory Pairs mismatch auto reset in offline sandbox
        if (shouldResetMismatchedCards && updatedState.memoryPairsState) {
          setTimeout(() => {
            if (!roomStateRef.current?.mysteryQuestState?.memoryPairsState) return;
            const cur = { ...roomStateRef.current.mysteryQuestState };
            const curMem = { ...cur.memoryPairsState! };
            if (curMem.isBombRescueActive) return;
            const { firstFlippedTileId, secondFlippedTileId, thirdFlippedTileId, keptBombTileIds } = curMem;
            const keptBombsSet = new Set((keptBombTileIds || []).map(Number));
            cur.tiles = cur.tiles.map((t) => {
              const isTurnTile = Number(t.id) === Number(firstFlippedTileId) ||
                                 Number(t.id) === Number(secondFlippedTileId) ||
                                 Number(t.id) === Number(thirdFlippedTileId);
              if (isTurnTile && !keptBombsSet.has(Number(t.id))) {
                return { ...t, isOpened: false };
              }
              return { ...t };
            });
            curMem.firstFlippedTileId = null;
            curMem.secondFlippedTileId = null;
            curMem.thirdFlippedTileId = null;
            curMem.isMismatchResolving = false;
            cur.memoryPairsState = curMem;
            const updatedRState = { ...roomStateRef.current, mysteryQuestState: cur };
            roomStateRef.current = updatedRState;
            setRoomState(updatedRState);
            syncToIframes({ roomState: updatedRState, mysteryQuestState: cur });
          }, 1500);
        }

        return;
      }
      if (e.data?.type === "MYSTERY_PAIRS_DECISION" || e.data?.action === "mystery_pairs_decision") {
        if (!isOfflineSandbox) return;
        if (!roomStateRef.current?.mysteryQuestState) return;
        const curMystery = { ...roomStateRef.current.mysteryQuestState };
        const activeTeam = roomStateRef.current.teams.find((t) => t.id === curMystery.currentTurnTeamId);
        if (!activeTeam) return;

        const { updatedState, finalScoreDelta } = handleMemoryPairsSecondChanceDecision({
          state: curMystery,
          team: activeTeam,
          choice: e.data.choice,
        });

        let updatedTeams = [...roomStateRef.current.teams];
        if (finalScoreDelta > 0) {
          updatedTeams = updatedTeams.map((t) =>
            t.id === activeTeam.id
              ? {
                  ...t,
                  score: t.score + finalScoreDelta,
                  hearts: updatedState.teamHearts?.[t.id] ?? t.hearts,
                }
              : { ...t, hearts: updatedState.teamHearts?.[t.id] ?? t.hearts }
          );
          const remainingHearts = updatedState.teamHearts?.[activeTeam.id] ?? activeTeam.hearts ?? 0;
          addLog(`💰 [${activeTeam.name}] dừng lại an toàn nhận +${finalScoreDelta}đ từ câu hỏi (Tiêu hao 1 ❤️, còn ${remainingHearts} ❤️)!`);
        } else if (e.data.choice === "PLAY_ROUND_2") {
          addLog(`🔥 [${activeTeam.name}] quyết định chơi tiếp Vòng 2 (4 lượt mới né bom)! Đã randomize lại vị trí toàn bộ bài!`);
        }

        const nextRoomState: RoomState = {
          ...roomStateRef.current,
          teams: updatedTeams,
          mysteryQuestState: updatedState,
        };
        roomStateRef.current = nextRoomState;
        setRoomState(nextRoomState);
        syncToIframes({ roomState: nextRoomState, mysteryQuestState: updatedState });
        return;
      }
      if (e.data?.type === "MYSTERY_DOORS_DECISION" || e.data?.action === "mystery_doors_decision") {
        if (!isOfflineSandbox) {
          adminSocketRef.current?.emit("admin:mystery:doors_decision" as any, {
            decision: e.data.decision,
            chosenDoorId: e.data.chosenDoorId,
            swapRemovedDoorId: e.data.swapRemovedDoorId,
            swapAddedDoorId: e.data.swapAddedDoorId,
            code,
          });
          return;
        }
        if (!roomStateRef.current?.mysteryQuestState) return;
        const curMystery = { ...roomStateRef.current.mysteryQuestState };
        const activeTeam = roomStateRef.current.teams.find((t) => t.id === curMystery.currentTurnTeamId);
        if (!activeTeam) return;

        const {
          updatedState,
          finalScoreDelta,
          victimTeamId,
          victimTeamName,
          stolenPoints,
          recipientTeamId,
          giftedPoints,
          darkBombRecipients,
          temperanceBonusRecipients,
        } = handleMysteryDoorsDecision({
          state: curMystery,
          team: activeTeam,
          allTeams: roomStateRef.current.teams,
          decision: e.data.decision,
          chosenDoorId: e.data.chosenDoorId,
          swapRemovedDoorId: e.data.swapRemovedDoorId,
          swapAddedDoorId: e.data.swapAddedDoorId,
        });

        let updatedTeams = [...roomStateRef.current.teams];
        if (victimTeamId && stolenPoints && stolenPoints > 0) {
          updatedTeams = updatedTeams.map((t) => {
            if (t.id === victimTeamId) return { ...t, score: Math.max(0, t.score - stolenPoints) };
            if (t.id === activeTeam.id) return { ...t, score: t.score + finalScoreDelta };
            return t;
          });
          addLog(`🗡️ [${activeTeam.name}] cướp thành công ${stolenPoints}đ từ [${victimTeamName || "Đội dẫn đầu"}] (Đạo Tặc 5đ)!`);
        } else if (darkBombRecipients && darkBombRecipients.length > 0) {
          updatedTeams = updatedTeams.map((t) => {
            if (t.id === activeTeam.id) return { ...t, score: Math.max(0, t.score + finalScoreDelta) };
            const rec = darkBombRecipients.find((r) => r.teamId === t.id);
            if (rec) return { ...t, score: t.score + (rec.points || 0) };
            return t;
          });
        } else if (recipientTeamId && giftedPoints && giftedPoints > 0) {
          updatedTeams = updatedTeams.map((t) => {
            if (t.id === activeTeam.id) return { ...t, score: Math.max(0, t.score + (finalScoreDelta || -giftedPoints)) };
            if (t.id === recipientTeamId) return { ...t, score: t.score + giftedPoints };
            return t;
          });
          const recipientTeam = roomStateRef.current.teams.find((t) => t.id === recipientTeamId);
          addLog(`🎁 [${activeTeam.name}] dính Bom Từ Thiện: Chuyển ${giftedPoints}đ cho [${recipientTeam?.name || "Top 1"}]!`);
        } else if (finalScoreDelta !== 0) {
          const temperanceMap = new Map((temperanceBonusRecipients || []).map((r) => [r.teamId, r.points]));
          updatedTeams = updatedTeams.map((t) => {
            if (t.id === activeTeam.id) return { ...t, score: Math.max(0, t.score + finalScoreDelta) };
            if (temperanceMap.has(t.id)) return { ...t, score: t.score + (temperanceMap.get(t.id) || 0) };
            return t;
          });
        }

        if (updatedState.teamHearts) {
          updatedTeams = updatedTeams.map((t) => ({
            ...t,
            hearts: updatedState.teamHearts?.[t.id] ?? t.hearts,
          }));
        }

        const nextRoomState: RoomState = {
          ...roomStateRef.current,
          teams: updatedTeams,
          mysteryQuestState: updatedState,
        };
        roomStateRef.current = nextRoomState;
        setRoomState(nextRoomState);
        syncToIframes({ roomState: nextRoomState, mysteryQuestState: updatedState });
        return;
      }
      if (e.data?.type === "MYSTERY_TAROT_REDRAW" || e.data?.action === "mystery_tarot_redraw") {
        if (!isOfflineSandbox) {
          adminSocketRef.current?.emit("admin:mystery:tarot_redraw" as any, { code });
          return;
        }
        if (!roomStateRef.current?.mysteryQuestState) return;
        const curMystery = { ...roomStateRef.current.mysteryQuestState };
        const { updatedState } = handleMysteryTarotRedraw({
          state: curMystery,
        });

        const nextRoomState: RoomState = {
          ...roomStateRef.current,
          mysteryQuestState: updatedState,
        };
        roomStateRef.current = nextRoomState;
        setRoomState(nextRoomState);
        syncToIframes({ roomState: nextRoomState, mysteryQuestState: updatedState });
        return;
      }
      if (e.data?.type === "MYSTERY_TAROT_KEEP" || e.data?.action === "mystery_tarot_keep") {
        if (!isOfflineSandbox) {
          adminSocketRef.current?.emit("admin:mystery:tarot_keep" as any, { code });
          return;
        }
        if (!roomStateRef.current?.mysteryQuestState) return;
        const curMystery = { ...roomStateRef.current.mysteryQuestState };
        const activeTeam = roomStateRef.current.teams.find((t) => t.id === curMystery.currentTurnTeamId);
        if (!activeTeam) return;

        const { updatedState, finalScoreDelta } = handleMysteryTarotConfirmKeep({
          state: curMystery,
          team: activeTeam,
          allTeams: roomStateRef.current.teams,
        });

        const delta = finalScoreDelta || 0;
        const updatedTeams = roomStateRef.current.teams.map((t) =>
          t.id === activeTeam.id ? { ...t, score: Math.max(0, (t.score || 0) + delta) } : t
        );

        const nextRoomState: RoomState = {
          ...roomStateRef.current,
          teams: updatedTeams,
          mysteryQuestState: updatedState,
        };
        roomStateRef.current = nextRoomState;
        setRoomState(nextRoomState);
        syncToIframes({ roomState: nextRoomState, mysteryQuestState: updatedState });
        return;
      }
      if (e.data?.type === "MYSTERY_USE_PEEK" || e.data?.action === "mystery_use_peek") {
        if (!isOfflineSandbox) {
          adminSocketRef.current?.emit("admin:mystery:use_peek" as any, { code });
          return;
        }
        if (!roomStateRef.current?.mysteryQuestState) return;
        const curMystery = { ...roomStateRef.current.mysteryQuestState };
        const { updatedState } = handleMysteryPushYourLuckUsePeek({
          state: curMystery,
        });

        const nextRoomState: RoomState = {
          ...roomStateRef.current,
          mysteryQuestState: updatedState,
        };
        roomStateRef.current = nextRoomState;
        setRoomState(nextRoomState);
        syncToIframes({ roomState: nextRoomState, mysteryQuestState: updatedState });
        return;
      }
      if (e.data?.type === "MYSTERY_TAROT_PROPHECY_DECISION" || e.data?.action === "mystery_tarot_prophecy_decision") {
        const choice = e.data?.choice as "KEEP" | "DISCARD";
        if (!isOfflineSandbox) {
          adminSocketRef.current?.emit("admin:mystery:tarot_prophecy_decision" as any, { choice, code });
          return;
        }
        if (!roomStateRef.current?.mysteryQuestState) return;
        const curMystery = { ...roomStateRef.current.mysteryQuestState };
        const activeTeam = roomStateRef.current.teams.find((t) => t.id === curMystery.currentTurnTeamId);
        if (!activeTeam) return;

        const { updatedState, finalScoreDelta, isBomb, scorePenalty } = handleMysteryTarotProphecyDecision({
          state: curMystery,
          team: activeTeam,
          allTeams: roomStateRef.current.teams,
          choice,
        });

        let updatedTeams = [...roomStateRef.current.teams];
        if (choice === "KEEP") {
          if (isBomb && scorePenalty && scorePenalty > 0) {
            updatedTeams = updatedTeams.map((t) =>
              t.id === activeTeam.id ? { ...t, score: Math.max(0, (t.score || 0) - scorePenalty) } : t
            );
          } else if (finalScoreDelta !== undefined && finalScoreDelta !== 0) {
            updatedTeams = updatedTeams.map((t) =>
              t.id === activeTeam.id ? { ...t, score: Math.max(0, (t.score || 0) + finalScoreDelta) } : t
            );
          }
        }

        const nextRoomState: RoomState = {
          ...roomStateRef.current,
          teams: updatedTeams,
          mysteryQuestState: updatedState,
        };
        roomStateRef.current = nextRoomState;
        setRoomState(nextRoomState);
        syncToIframes({ roomState: nextRoomState, mysteryQuestState: updatedState });
        return;
      }
      if (e.data?.type === "MYSTERY_CHOOSE_STEAL_TARGET" || e.data?.action === "mystery_choose_steal_target") {
        const targetTeamId = e.data?.targetTeamId;
        if (!isOfflineSandbox) {
          adminSocketRef.current?.emit("admin:mystery:choose_steal_target" as any, { targetTeamId, code });
          return;
        }
        if (!roomStateRef.current?.mysteryQuestState) return;
        const curMystery = { ...roomStateRef.current.mysteryQuestState };
        const activeTeam = roomStateRef.current.teams.find((t) => t.id === curMystery.currentTurnTeamId);
        if (!activeTeam) return;

        const { updatedState, victimTeamId, victimTeamName, stolenPoints, finalScoreDelta } = handleMysteryChooseStealTarget({
          state: curMystery,
          targetTeamId,
          allTeams: roomStateRef.current.teams,
        });

        let updatedTeams = [...roomStateRef.current.teams];
        if (updatedState.miniGameType === "PUSH_YOUR_LUCK") {
          // Trong push-your-luck, điểm được nạp vào pot, trừ điểm đối thủ khi chốt điểm
        } else {
          if (victimTeamId && stolenPoints && stolenPoints > 0) {
            updatedTeams = updatedTeams.map((t) =>
              t.id === victimTeamId ? { ...t, score: Math.max(0, t.score - stolenPoints) } : t
            );
            addLog(`🗡️ [${activeTeam.name}] đã cướp thành công ${stolenPoints}đ từ [${victimTeamName || "Đối thủ"}]!`);
          }
          if (finalScoreDelta && finalScoreDelta > 0) {
            updatedTeams = updatedTeams.map((t) =>
              t.id === activeTeam.id ? { ...t, score: t.score + finalScoreDelta } : t
            );
          }
        }

        const nextRoomState: RoomState = {
          ...roomStateRef.current,
          teams: updatedTeams,
          mysteryQuestState: updatedState,
        };
        roomStateRef.current = nextRoomState;
        setRoomState(nextRoomState);
        syncToIframes({ roomState: nextRoomState, mysteryQuestState: updatedState });
        return;
      }
      if (e.data?.type === "MYSTERY_CASH_OUT" || e.data?.action === "mystery_cash_out") {
        if (!isOfflineSandbox) {
          adminSocketRef.current?.emit("admin:mystery:cash_out" as any, { code });
        }
        if (!roomStateRef.current?.mysteryQuestState) return;
        const curMystery = { ...roomStateRef.current.mysteryQuestState };
        const activeTeam = roomStateRef.current.teams.find((t) => t.id === curMystery.currentTurnTeamId);
        if (!activeTeam) return;

        const { updatedState, finalScoreDelta, victimTeamId, victimTeamName, stolenPoints } = handleMysteryCashOut({
          state: curMystery,
          team: activeTeam,
          allTeams: roomStateRef.current.teams,
        });

        let updatedTeams = [...roomStateRef.current.teams];
        if (victimTeamId && stolenPoints && stolenPoints > 0) {
          updatedTeams = updatedTeams.map((t) => {
            if (t.id === victimTeamId) return { ...t, score: Math.max(0, t.score - stolenPoints) };
            if (t.id === activeTeam.id) return { ...t, score: t.score + finalScoreDelta };
            return t;
          });
          addLog(`💰 [${activeTeam.name}] BẢO TOÀN ĐIỂM (+${finalScoreDelta}đ) & CƯỚP ${stolenPoints}đ từ [${victimTeamName || "Đội dẫn đầu"}] (có giới hạn)!`);
        } else {
          updatedTeams = updatedTeams.map((t) =>
            t.id === activeTeam.id ? { ...t, score: t.score + finalScoreDelta } : t
          );
          addLog(`💰 [${activeTeam.name}] quyết định BẢO TOÀN ĐIỂM! Thu về an toàn +${finalScoreDelta} điểm!`);
        }

        const nextRoomState: RoomState = {
          ...roomStateRef.current,
          teams: updatedTeams,
          mysteryQuestState: updatedState,
        };
        roomStateRef.current = nextRoomState;
        setRoomState(nextRoomState);
        syncToIframes({ roomState: nextRoomState, mysteryQuestState: updatedState });
        return;
      }
      if (e.data?.type === "MYSTERY_CHOOSE_ACTION" || e.data?.action === "mystery_choose_action") {
        let actionChoice = e.data?.actionChoice || e.data?.action || e.data?.choice;
        const targetTeamId = e.data?.teamId || roomStateRef.current?.mysteryQuestState?.currentTurnTeamId;
        if (!isOfflineSandbox) {
          adminSocketRef.current?.emit("admin:mystery:choose_action" as any, { action: actionChoice, teamId: targetTeamId, code });
          addLog(`🎲 MC/Thí sinh chọn: ${actionChoice === "TAKE_BASE_POINTS" ? "Nhận điểm gốc" : "Thử thách Minigame"}`);
          return;
        }
        if (!roomStateRef.current?.mysteryQuestState) return;
        const curMystery = { ...roomStateRef.current.mysteryQuestState };
        const activeTeam = roomStateRef.current.teams.find((t) => t.id === (targetTeamId || curMystery.currentTurnTeamId));
        if (!activeTeam) return;

        const teamHearts = curMystery.teamHearts ? { ...curMystery.teamHearts } : {};
        const currentHearts = teamHearts[activeTeam.id] ?? activeTeam.hearts ?? curMystery.initialHeartsPerTeam ?? 0;

        if (actionChoice === "TAKE_BASE_POINTS") {
          if (currentHearts <= 0) {
            actionChoice = "PLAY_MINIGAME";
          } else {
            teamHearts[activeTeam.id] = Math.max(0, currentHearts - 1);
            const basePts = normalizeToThreeLevels(curMystery.baseQuestionPoints || curMystery.potPoints || 10);
            const updatedTeams = roomStateRef.current.teams.map((t) =>
              t.id === activeTeam.id
                ? { ...t, score: t.score + basePts, hearts: teamHearts[t.id] }
                : { ...t, hearts: teamHearts[t.id] ?? t.hearts }
            );
            const updatedState = {
              ...curMystery,
              teamHearts,
              phase: "TURN_SUMMARY" as const,
              turnFinishedReason: "TOOK_BASE_POINTS" as const,
              decisionMade: "TAKE_BASE_POINTS" as const,
              potPoints: 0,
              storyResult: {
                teamId: activeTeam.id,
                teamName: activeTeam.name,
                teamColor: activeTeam.color,
                rewardText: `🛡️ Đội đã dùng 1 ❤️ để chốt an toàn +${basePts} điểm câu hỏi! (Còn ${teamHearts[activeTeam.id]} ❤️)`,
                scoreDelta: basePts,
                oldScore: activeTeam.score,
                newScore: activeTeam.score + basePts,
              },
            };
            const nextRoomState: RoomState = {
              ...roomStateRef.current,
              teams: updatedTeams,
              mysteryQuestState: updatedState,
            };
            roomStateRef.current = nextRoomState;
            setRoomState(nextRoomState);
            syncToIframes({ roomState: nextRoomState, mysteryQuestState: updatedState });
            addLog(`🛡️ [${activeTeam.name}] CHỌN AN TOÀN (Dùng 1 ❤️, còn ${teamHearts[activeTeam.id]} ❤️): Nhận +${basePts} điểm câu hỏi!`);
            return;
          }
        }

        // PLAY_MINIGAME
        const perkType = typeof curMystery.promoPerk === "string" ? curMystery.promoPerk : curMystery.promoPerk?.type;
        const basePts = normalizeToThreeLevels(curMystery.baseQuestionPoints || 10);
        const initialPot = basePts + (perkType === "EXTRA_POT_PROMO" ? 5 : 0);
        let updatedState: MysteryQuestState = {
          ...curMystery,
          cardsFlippedCount: 0,
          baseQuestionPoints: basePts,
          potPoints: initialPot,
          hasShield: perkType === "SHIELD_PROMO",
          phase: "PUSH_YOUR_LUCK" as const,
          decisionMade: "PLAY_MINIGAME" as const,
          memoryPairsState: getInitialMemoryPairsState(curMystery.promoPerk),
        };
        updatedState = synchronizeMysteryStageWithQuestionPoints({
          state: updatedState,
          questionPoints: basePts,
          theme: updatedState.theme,
          teams: roomStateRef.current?.teams || [],
        });
        const nextRoomState: RoomState = {
          ...roomStateRef.current,
          mysteryQuestState: updatedState,
        };
        roomStateRef.current = nextRoomState;
        setRoomState(nextRoomState);
        syncToIframes({ roomState: nextRoomState, mysteryQuestState: updatedState });
        addLog(`🎲 [${activeTeam.name}] CHỌN THỬ THÁCH MINIGAME: Quyết định chơi lớn!`);
        return;
      }
      if (e.data?.type === "MYSTERY_SURVIVAL_CHOICE" || e.data?.action === "mystery_survival_choice") {
        const choice: "SACRIFICE_HEART" | "RISK_SURVIVAL" = e.data?.choice;
        if (!isOfflineSandbox) {
          adminSocketRef.current?.emit("admin:mystery:survival_choice" as any, { choice, code });
          addLog(`💀 Thí sinh/MC chọn Sinh Tử: ${choice === "SACRIFICE_HEART" ? "Hy sinh 1 Tim để giữ điểm" : "Vào Minigame Sinh Tử"}`);
          return;
        }
        if (!roomStateRef.current?.mysteryQuestState) return;
        const curMystery = { ...roomStateRef.current.mysteryQuestState };
        const activeTeam = roomStateRef.current.teams.find((t) => t.id === curMystery.currentTurnTeamId);
        if (!activeTeam) return;

        const teamHearts = curMystery.teamHearts ? { ...curMystery.teamHearts } : {};
        const currentHearts = teamHearts[activeTeam.id] ?? activeTeam.hearts ?? curMystery.initialHeartsPerTeam ?? 0;

        curMystery.survivalDilemmaPending = false;
        curMystery.survivalDilemmaChoice = choice;

        let updatedTeams = [...roomStateRef.current.teams];

        if (choice === "SACRIFICE_HEART") {
          teamHearts[activeTeam.id] = 0; // Mất hết tim!
          curMystery.teamHearts = teamHearts;
          curMystery.phase = "TURN_SUMMARY";
          curMystery.turnFinishedReason = "QUESTION_FAILED";
          curMystery.potPoints = 0;
          curMystery.storyResult = {
            teamId: activeTeam.id,
            teamName: activeTeam.name,
            teamColor: activeTeam.color,
            rewardText: `💔 Đội chấp nhận đánh đổi toàn bộ tim (mất hết ❤️) để bảo toàn nguyên vẹn ${activeTeam.score} điểm!`,
            scoreDelta: 0,
            oldScore: activeTeam.score,
            newScore: activeTeam.score,
          };
          updatedTeams = updatedTeams.map((t) => ({
            ...t,
            hearts: t.id === activeTeam.id ? 0 : (teamHearts[t.id] ?? t.hearts),
          }));
          addLog(`💔 [${activeTeam.name}] CHỌN BẢO TOÀN ĐIỂM: Mất toàn bộ tim để giữ nguyên ${activeTeam.score}đ!`);
        } else if (choice === "RISK_SURVIVAL") {
          startSurvivalPenaltyMinigame({
            state: curMystery,
            team: activeTeam,
            allTeams: roomStateRef.current.teams,
          });
          addLog(`💀 [${activeTeam.name}] BƯỚC VÀO MINIGAME SINH TỬ: Đặt cược số điểm để bảo vệ Tim!`);
        }

        const nextRoomState: RoomState = {
          ...roomStateRef.current,
          teams: updatedTeams,
          mysteryQuestState: curMystery,
        };
        roomStateRef.current = nextRoomState;
        setRoomState(nextRoomState);
        syncToIframes({ roomState: nextRoomState, mysteryQuestState: curMystery });
        return;
      }
      if (e.data?.type === "MYSTERY_DRAW_TAROT" || e.data?.action === "mystery_draw_tarot") {
        if (!isOfflineSandbox) {
          adminSocketRef.current?.emit("admin:mystery:draw_tarot" as any, { code });
          return;
        }
        if (!roomStateRef.current?.mysteryQuestState) return;
        const curMystery = { ...roomStateRef.current.mysteryQuestState };
        const activeTeam = roomStateRef.current.teams.find((t) => t.id === curMystery.currentTurnTeamId);
        if (!activeTeam) return;

        const { updatedState, scoreDeltas, drawnCard } = handleAncientTarotDraw({
          state: curMystery,
          team: activeTeam,
          allTeams: roomStateRef.current.teams,
        });

        let updatedTeams = [...roomStateRef.current.teams];
        for (const item of scoreDeltas) {
          if (item.delta !== 0) {
            updatedTeams = updatedTeams.map((t) =>
              t.id === item.teamId ? { ...t, score: Math.max(0, (t.score || 0) + item.delta) } : t
            );
          }
        }

        const nextRoomState: RoomState = {
          ...roomStateRef.current,
          teams: updatedTeams,
          mysteryQuestState: updatedState,
        };
        roomStateRef.current = nextRoomState;
        setRoomState(nextRoomState);
        syncToIframes({ roomState: nextRoomState, mysteryQuestState: updatedState });
        addLog(`🔮 [${activeTeam.name}] RÚT BÀI TAROT: [${drawnCard.nameVi}]!`);
        return;
      }
      if (e.data?.type === "MYSTERY_SPIN_TAROT_WHEEL" || e.data?.action === "mystery_spin_tarot_wheel") {
        const powerPercent = typeof e.data?.powerPercent === "number" ? e.data.powerPercent : 50;
        if (!isOfflineSandbox) {
          adminSocketRef.current?.emit("admin:mystery:spin_tarot_wheel" as any, { code, powerPercent });
          return;
        }
        const currentRoomState = roomStateRef.current;
        if (!currentRoomState?.mysteryQuestState) return;
        const curMystery = currentRoomState.mysteryQuestState;
        const activeTeam = currentRoomState.teams.find((t) => t.id === curMystery.currentTurnTeamId);
        if (!activeTeam) return;

        const { updatedState, scoreDeltas, landedSegment, startAngle, targetAngle, spinDurationMs, landedIndex, drawnCard } = handleAncientTarotSpinWheel({
          state: { ...curMystery, tarotState: curMystery.tarotState ? { ...curMystery.tarotState } : undefined },
          team: activeTeam,
          allTeams: currentRoomState.teams,
          powerPercent,
        });

        // Set wheel to spinning state first so animation runs
        const spinningMystery: MysteryQuestState = {
          ...curMystery,
          tarotState: {
            ...curMystery.tarotState,
            isWheelSpinning: true,
            wheelPower: Math.max(1, Math.min(100, Math.round(powerPercent))),
            startAngle,
            targetAngle,
            spinDurationMs,
            selectedSegmentIndex: landedIndex,
            drawnCard,
            isDrawn: false,
            isRevealPending: false,
          },
        };
        (spinningMystery as any)._pendingScoreDeltas = scoreDeltas;

        const spinningRoomState: RoomState = {
          ...currentRoomState,
          mysteryQuestState: spinningMystery,
        };
        roomStateRef.current = spinningRoomState;
        setRoomState(spinningRoomState);
        syncToIframes({ roomState: spinningRoomState, mysteryQuestState: spinningMystery });

        setTimeout(() => {
          if (!roomStateRef.current) return;
          const settledMystery: MysteryQuestState = {
            ...updatedState,
            phase: "PUSH_YOUR_LUCK",
          };
          (settledMystery as any)._pendingScoreDeltas = scoreDeltas;

          const nextRoomState: RoomState = {
            ...roomStateRef.current,
            mysteryQuestState: settledMystery,
          };
          roomStateRef.current = nextRoomState;
          setRoomState(nextRoomState);
          syncToIframes({ roomState: nextRoomState, mysteryQuestState: settledMystery });
          addLog(`🎡 [${activeTeam.name}] QUAY VÒNG TAROT (Lực ${powerPercent}%): Dừng tại [${landedSegment.nameVi}] (Chờ lật bài)!`);

          // Tự động lật bài sau 2.2s (khớp 650ms bay + 1500ms đính icon trên client)
          setTimeout(() => {
            if (roomStateRef.current?.mysteryQuestState?.tarotState?.isRevealPending) {
              window.postMessage({ type: "MYSTERY_TAROT_REVEAL", action: "mystery_tarot_reveal" }, "*");
            }
          }, 2200);
        }, spinDurationMs + 100);
        return;
      }
      if (e.data?.type === "MYSTERY_TAROT_REVEAL" || e.data?.action === "mystery_tarot_reveal") {
        if (!isOfflineSandbox) {
          adminSocketRef.current?.emit("admin:mystery:ancient_tarot_reveal" as any, { code });
          return;
        }
        if (!roomStateRef.current?.mysteryQuestState?.tarotState?.isRevealPending) return;
        const curMystery = roomStateRef.current.mysteryQuestState;
        const drawnCard = curMystery.tarotState?.drawnCard;
        const isShieldRespin = Boolean(curMystery.tarotState?.isShieldRespin);
        const isGamble = !curMystery.isPenaltySurvivalMode && (drawnCard?.key === "THE_STAR" || drawnCard?.key === "THE_MOON");

        // Nếu lá bài yêu cầu chọn đội cướp (The Empress, The Lovers, The Chariot, The Death, Judgement, The World)
        // Chuyển sang phase STEAL_TARGET_SELECT để người chơi tự chọn đối thủ!
        if (curMystery.pendingSteal && (curMystery.pendingSteal.eligibleTeamIds?.length || 0) > 0) {
          const targetSelectState: MysteryQuestState = {
            ...curMystery,
            phase: "STEAL_TARGET_SELECT",
            turnFinishedReason: undefined,
            tarotState: {
              ...curMystery.tarotState,
              isRevealPending: false,
            },
          };
          delete (targetSelectState as any)._pendingScoreDeltas;
          const nextRoomState = {
            ...roomStateRef.current,
            mysteryQuestState: targetSelectState,
          };
          roomStateRef.current = nextRoomState;
          setRoomState(nextRoomState);
          syncToIframes({ roomState: nextRoomState, mysteryQuestState: targetSelectState });
          return;
        }

        let pendingDeltas: Array<{ teamId: string; delta: number }> = (curMystery as any)._pendingScoreDeltas || [];
        if (pendingDeltas.length === 0 && curMystery.currentTurnTeamId) {
          if (drawnCard?.scoreDelta) {
            pendingDeltas.push({ teamId: curMystery.currentTurnTeamId, delta: drawnCard.scoreDelta });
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

        let updatedTeams = [...roomStateRef.current.teams];
        if (!isGamble && !isShieldRespin && pendingDeltas.length > 0) {
          for (const item of pendingDeltas) {
            if (item.delta !== 0) {
              updatedTeams = updatedTeams.map((t) =>
                t.id === item.teamId ? { ...t, score: Math.max(0, (t.score || 0) + item.delta) } : t
              );
            }
          }
        }

        const updatedTarot = {
          ...curMystery.tarotState,
          isRevealPending: false,
          isGambling: isGamble,
          isShieldRespin,
          shieldTransformedCardKey: curMystery.tarotState?.shieldTransformedCardKey,
        };
        const updatedMystery: MysteryQuestState = {
          ...curMystery,
          phase: (isGamble || isShieldRespin) ? "PUSH_YOUR_LUCK" : "TURN_SUMMARY",
          turnFinishedReason: (isGamble || isShieldRespin)
            ? undefined
            : curMystery.isPenaltySurvivalMode
            ? drawnCard?.key === "THE_PEACE"
              ? "SURVIVAL_ESCAPE"
              : "SURVIVAL_FAILED"
            : "TAROT_WHEEL_SPUN",
          tarotState: updatedTarot,
        };
        delete (updatedMystery as any)._pendingScoreDeltas;

        const nextRoomState: RoomState = {
          ...roomStateRef.current,
          teams: updatedTeams,
          mysteryQuestState: updatedMystery,
        };
        roomStateRef.current = nextRoomState;
        setRoomState(nextRoomState);
        syncToIframes({ roomState: nextRoomState, mysteryQuestState: updatedMystery });
        addLog(`🔮 Đã lật bài Tarot: ${updatedTarot.drawnCard?.nameVi || ""} (Lá ${updatedTarot.drawnCard?.roman || ""})!`);
        return;
      }
      if (e.data?.type === "MYSTERY_TAROT_RESPIN" || e.data?.action === "mystery_tarot_respin") {
        if (!isOfflineSandbox) {
          adminSocketRef.current?.emit("admin:mystery:ancient_tarot_respin" as any, { code });
          return;
        }
        if (!roomStateRef.current?.mysteryQuestState?.tarotState) return;
        const curMystery = roomStateRef.current.mysteryQuestState;
        const respinMystery: MysteryQuestState = {
          ...curMystery,
          phase: "PUSH_YOUR_LUCK",
          turnFinishedReason: undefined,
          tarotState: {
            ...curMystery.tarotState,
            isDrawn: false,
            isRevealPending: false,
            drawnCard: undefined,
            isWheelSpinning: false,
            shieldTransformedCardKey: curMystery.tarotState?.shieldTransformedCardKey,
            isShieldRespin: false,
          },
        };
        const nextRoomState = { ...roomStateRef.current, mysteryQuestState: respinMystery };
        setRoomState(nextRoomState);
        roomStateRef.current = nextRoomState;
        syncToIframes({ roomState: nextRoomState, mysteryQuestState: respinMystery });
        addLog(`🛡️ [KHIÊN THẦN] Đã hóa giải ô trừ thành ô cộng điểm! Chuẩn bị bước vào Lượt quay 2!`);
        return;
      }
      if (e.data?.type === "MYSTERY_TAROT_GAMBLE_PREPARE" || e.data?.action === "mystery_tarot_gamble_prepare") {
        if (!isOfflineSandbox) {
          adminSocketRef.current?.emit("admin:mystery:ancient_tarot_gamble_prepare" as any, { code });
          return;
        }
        if (!roomStateRef.current?.mysteryQuestState?.tarotState) return;
        const curMystery = roomStateRef.current.mysteryQuestState;
        const prepareMystery: MysteryQuestState = {
          ...curMystery,
          phase: "PUSH_YOUR_LUCK",
          turnFinishedReason: undefined,
          tarotState: {
            ...curMystery.tarotState,
            isDrawn: false,
            isRevealPending: false,
            isWheelSpinning: false,
            isGamblingWaitingSpin: true,
          },
        };
        const nextRoomState = { ...roomStateRef.current, mysteryQuestState: prepareMystery };
        setRoomState(nextRoomState);
        roomStateRef.current = nextRoomState;
        syncToIframes({ roomState: nextRoomState, mysteryQuestState: prepareMystery });
        addLog(`⭐ [ĐÁNH CƯỢC] Đã mở lại Vòng Quay Tarot! Hãy canh thanh lực Ping-pong để Quay Tiếp!`);
        return;
      }
      if (e.data?.type === "MYSTERY_TAROT_GAMBLE_DECISION" || e.data?.action === "mystery_tarot_gamble_decision") {
        const spinAgain = Boolean(e.data?.spinAgain);
        const powerPercent = typeof e.data?.powerPercent === "number" ? e.data.powerPercent : 50;
        if (!isOfflineSandbox) {
          adminSocketRef.current?.emit("admin:mystery:ancient_tarot_gamble_decision" as any, { spinAgain, powerPercent, code });
          return;
        }
        if (!roomStateRef.current?.mysteryQuestState) return;
        const curMystery = roomStateRef.current.mysteryQuestState;
        const activeTeam = roomStateRef.current.teams.find((t) => t.id === curMystery.currentTurnTeamId);
        if (!activeTeam) return;

        const { updatedState, scoreDeltas, finalScoreDelta, drawnCard, landedSegment, startAngle, targetAngle, spinDurationMs, landedIndex } = handleAncientTarotGambleDecision({
          state: { ...curMystery, tarotState: curMystery.tarotState ? { ...curMystery.tarotState } : undefined },
          team: activeTeam,
          allTeams: roomStateRef.current.teams,
          spinAgain,
          powerPercent,
        });

        if (spinAgain && targetAngle !== undefined && landedSegment) {
          const spinningMystery: MysteryQuestState = {
            ...curMystery,
            phase: "PUSH_YOUR_LUCK",
            tarotState: {
              ...curMystery.tarotState,
              isWheelSpinning: true,
              wheelPower: Math.max(1, Math.min(100, Math.round(powerPercent))),
              startAngle,
              targetAngle,
              spinDurationMs: spinDurationMs || 20000,
              selectedSegmentIndex: landedIndex,
              drawnCard,
              isDrawn: false,
              isRevealPending: false,
              isGambling: false,
            },
          };
          (spinningMystery as any)._pendingScoreDeltas = scoreDeltas;
          const spinningRoomState = { ...roomStateRef.current, mysteryQuestState: spinningMystery };
          roomStateRef.current = spinningRoomState;
          setRoomState(spinningRoomState);
          syncToIframes({ roomState: spinningRoomState, mysteryQuestState: spinningMystery });

          setTimeout(() => {
            if (!roomStateRef.current) return;
            const settledMystery: MysteryQuestState = {
              ...updatedState,
              phase: "PUSH_YOUR_LUCK",
            };
            (settledMystery as any)._pendingScoreDeltas = scoreDeltas;
            const nextRoomState = {
              ...roomStateRef.current,
              mysteryQuestState: settledMystery,
            };
            roomStateRef.current = nextRoomState;
            setRoomState(nextRoomState);
            syncToIframes({ roomState: nextRoomState, mysteryQuestState: settledMystery });
            addLog(`🎲 [${activeTeam.name}] QUAY THÊM TAROT: Dừng tại [${landedSegment.nameVi}] (Chờ lật bài)!`);

            setTimeout(() => {
              if (roomStateRef.current?.mysteryQuestState?.tarotState?.isRevealPending) {
                window.postMessage({ type: "MYSTERY_TAROT_REVEAL", action: "mystery_tarot_reveal" }, "*");
              }
            }, 2800);
          }, (spinDurationMs || 20000) + 100);
        } else {
          let updatedTeams = [...roomStateRef.current.teams];
          if (scoreDeltas && scoreDeltas.length > 0) {
            for (const item of scoreDeltas) {
              if (item.delta !== 0) {
                updatedTeams = updatedTeams.map((t) =>
                  t.id === item.teamId ? { ...t, score: Math.max(0, (t.score || 0) + item.delta) } : t
                );
              }
            }
          }
          delete (updatedState as any)._pendingScoreDeltas;
          const nextRoomState = {
            ...roomStateRef.current,
            teams: updatedTeams,
            mysteryQuestState: updatedState,
          };
          roomStateRef.current = nextRoomState;
          setRoomState(nextRoomState);
          syncToIframes({ roomState: nextRoomState, mysteryQuestState: updatedState });
          addLog(`🛑 [${activeTeam.name}] DỪNG LẠI AN TOÀN (+${finalScoreDelta} điểm)!`);
        }
        return;
      }
      const isOfflineTeamAllowedToAnswer = (checkTeamId: string): boolean => {
        if (!currentQuestion) return false;
        const curState = roomStateRef.current || roomState;
        const activeMode = curState?.mode || selectedMode;
        if (activeMode === "ELIMINATION") {
          const tObj = curState?.teams.find((t) => t.id === checkTeamId);
          if (tObj?.isEliminated) return false;
        }
        if (activeMode === "BOUNCEBACK") {
          if (currentQuestion.bouncebackSelectPhase || currentQuestion.isStealPhase) return false;
          if (currentQuestion.stealBuzzedTeamId) {
            return Boolean(currentQuestion.stealAnsweringActive && currentQuestion.stealBuzzedTeamId === checkTeamId);
          }
          return currentQuestion.primaryTeamId === checkTeamId;
        }
        if (activeMode === "BUZZ") {
          return Boolean(
            currentQuestion.buzzAnsweringActive &&
            currentQuestion.buzzedTeamId &&
            currentQuestion.buzzedTeamId === checkTeamId
          );
        }
        if (activeMode === "GRID_CARO") {
          const turnTeamId = currentQuestion.primaryTeamId || curState?.gridCaroState?.currentTurnTeamId;
          return Boolean(turnTeamId && turnTeamId === checkTeamId);
        }
        if (activeMode === "DICE_RACE") {
          const turnTeamId = currentQuestion.primaryTeamId || curState?.diceRaceState?.currentTurnTeamId;
          return Boolean(turnTeamId && turnTeamId === checkTeamId);
        }
        if (activeMode === "MYSTERY_QUEST") {
          const turnTeamId = currentQuestion.primaryTeamId || curState?.mysteryQuestState?.currentTurnTeamId;
          return Boolean(turnTeamId && turnTeamId === checkTeamId);
        }
        if (activeMode === "TOURNAMENT") {
          const activeMatch =
            curState?.tournamentState?.matches.find(
              (m) => m.id === curState?.tournamentState?.currentMatchId || m.status === "IN_PROGRESS"
            ) || curState?.tournamentState?.matches[0];
          const t1 = currentQuestion.tournamentTeam1Id || activeMatch?.team1Id;
          const t2 = currentQuestion.tournamentTeam2Id || activeMatch?.team2Id;
          if (t1 || t2) {
            return checkTeamId === t1 || checkTeamId === t2;
          }
        }
        return true;
      };

      if (e.data?.type === "SANDBOX_PLAYER_ANSWER_UPDATE") {
        const { teamId, answer } = e.data;
        if (teamId && answer) {
          if (isOfflineSandbox && currentQuestion && !isOfflineTeamAllowedToAnswer(teamId)) {
            return;
          }
          const singleAns = Array.isArray(answer) ? answer[0] : answer;
          setTeamSelectedAnswers((prev) => ({ ...prev, [teamId]: singleAns }));
          if (isOfflineSandbox && currentQuestion && !offlineFinalizedActorsRef.current.has(teamId)) {
            const qData = currentQuestion.question;
            const rawQ = offlineQuestionsRef.current[offlineQIndexRef.current] || qData;
            const { isAutoCorrect } = evaluateAnswerCorrectness(rawQ, answer);
            const isCorrect = isAutoCorrect === true;
            const timeLimit = currentQuestion.timeLimit || 30;
            const remaining = offlineRemainingRef.current !== undefined ? offlineRemainingRef.current : (timer?.remaining ?? timeLimit);
            const timeSpentMs = Math.max(500, (timeLimit - remaining) * 1000);
            const base = getBasePointsForMode(currentQuestion.question.points || 10, selectedMode);
            let awarded = 0;
            if (isCorrect) {
              if (selectedMode === "CLASSIC" || selectedMode === "ELIMINATION") {
                const ratio = Math.max(0, 1 - timeSpentMs / (timeLimit * 1000));
                const speedBonus = Math.round(base * 0.5 * ratio);
                awarded = base + speedBonus;
              } else {
                awarded = base;
              }
            }
            offlineAnswersRef.current.set(teamId, { answer: singleAns, isCorrect, points: awarded, timeSpent: timeSpentMs });
          }
        }
        return;
      }
      if (e.data?.type === "MYSTERY_SET_MINIGAME" || e.data?.action === "mystery_set_minigame") {
        const miniGameType = e.data?.miniGameType;
        if (!isOfflineSandbox) {
          adminSocketRef.current?.emit("admin:mystery:set_minigame_type" as any, { miniGameType, code });
          addLog(`🎮 Admin đổi Minigame sang: ${miniGameType}`);
          return;
        }
        if (!roomStateRef.current?.mysteryQuestState) return;
        const curMystery = roomStateRef.current.mysteryQuestState;
        const teams = roomStateRef.current.teams;
        const currentTeam = teams.find((t) => t.id === curMystery.currentTurnTeamId) || teams[0];
        const nextStage = generateMysteryStageForTurn({
          turnIndex: curMystery.currentTurnIndex,
          currentTeam,
          teams,
          turnsPerTeam: curMystery.turnsPerTeam,
          prevTheme: curMystery.theme,
          forcedMiniGameType: miniGameType,
          initialHeartsPerTeam: curMystery.initialHeartsPerTeam,
          teamHearts: curMystery.teamHearts,
          teamMaxHearts: curMystery.teamMaxHearts,
          teamShields: curMystery.teamShields,
          teamImmunities: curMystery.teamImmunities,
          timesStolenInCycle: curMystery.timesStolenInCycle,
          consecutiveBombsByTeam: curMystery.consecutiveBombsByTeam,
        });
        nextStage.phase = curMystery.phase;
        nextStage.potPoints = curMystery.potPoints;
        const nextRoomState: RoomState = {
          ...roomStateRef.current,
          mysteryQuestState: nextStage,
        };
        roomStateRef.current = nextRoomState;
        setRoomState(nextRoomState);
        syncToIframes({ roomState: nextRoomState, mysteryQuestState: nextStage });
        addLog(`🎮 Sandbox đổi Minigame sang: ${miniGameType}`);
        return;
      }
      if (e.data?.type === "MYSTERY_ADVANCE_TURN" || e.data?.action === "mystery_advance_turn") {
        if (!isOfflineSandbox) {
          adminSocketRef.current?.emit("admin:mystery:advance_turn" as any, { code });
          addLog("➡️ Admin chuyển lượt tiếp theo trong Sandbox Online");
          return;
        }
        if (!roomStateRef.current?.mysteryQuestState) return;
        const curMystery = roomStateRef.current.mysteryQuestState;

        // Tự động giải ngân điểm số chưa lật nếu MC bấm qua lượt sớm:
        let teams = [...roomStateRef.current.teams];
        const pendingDeltas: Array<{ teamId: string; delta: number }> = (curMystery as any)._pendingScoreDeltas || [];
        if (pendingDeltas.length > 0) {
          for (const item of pendingDeltas) {
            if (item.delta !== 0) {
              teams = teams.map((t) =>
                t.id === item.teamId ? { ...t, score: Math.max(0, (t.score || 0) + item.delta) } : t
              );
            }
          }
        }
        delete (curMystery as any)._pendingScoreDeltas;

        const nextTurnIdx = curMystery.currentTurnIndex + 1;

        if (nextTurnIdx >= curMystery.totalTurns) {
          addLog("🏁 Mystery Quest: Đã hoàn thành tất cả các lượt chơi!");
          const finalState: RoomState = {
            ...roomStateRef.current,
            teams,
            status: "FINISHED",
          };
          roomStateRef.current = finalState;
          setRoomState(finalState);
          setCurrentQuestion(null);
          setRevealPayload(null);
          setTimer(null);
          syncToIframes({
            roomState: finalState,
            currentQuestion: null,
            revealPayload: null,
            timer: null,
          });
          return;
        }

        const nextTeam = teams[nextTurnIdx % teams.length];

        let nextStage = generateMysteryStageForTurn({
          turnIndex: nextTurnIdx,
          currentTeam: nextTeam,
          teams,
          turnsPerTeam: curMystery.turnsPerTeam,
          prevTheme: curMystery.theme,
          prevMiniGameType: curMystery.miniGameType,
          initialHeartsPerTeam: curMystery.initialHeartsPerTeam,
          teamHearts: curMystery.teamHearts,
          teamMaxHearts: curMystery.teamMaxHearts,
          teamShields: curMystery.teamShields,
          teamImmunities: curMystery.teamImmunities,
          timesStolenInCycle: curMystery.timesStolenInCycle,
          consecutiveBombsByTeam: curMystery.consecutiveBombsByTeam,
        });

        const questions = offlineQuestionsRef.current;
        let nextQIdx = -1;
        for (let i = 0; i < questions.length; i++) {
          const qId = questions[i].id || `q_${i + 1}`;
          if (!offlineUsedQuestionIdsRef.current.has(qId)) {
            nextQIdx = i;
            break;
          }
        }
        if (nextQIdx === -1 && questions.length > 0) {
          nextQIdx = (offlineQIndexRef.current + 1) % questions.length;
        }

        const nextQ = questions[nextQIdx];
        if (nextQ?.points) {
          const normPts = normalizeToThreeLevels(nextQ.points);
          nextStage = synchronizeMysteryStageWithQuestionPoints({
            state: nextStage,
            questionPoints: normPts,
            theme: nextStage.theme,
            teams,
          });
        }

        const nextRoomState: RoomState = {
          ...roomStateRef.current,
          teams,
          mysteryQuestState: nextStage,
        };
        roomStateRef.current = nextRoomState;
        setRoomState(nextRoomState);
        setCurrentQuestion(null);
        setRevealPayload(null);
        setTimer(null);
        syncToIframes({
          roomState: nextRoomState,
          mysteryQuestState: nextStage,
          currentQuestion: null,
          revealPayload: null,
          timer: null,
        });
        addLog(`➡️ Chuyển sang lượt #${nextTurnIdx + 1} của [${nextTeam.name}] (Chủ đề: ${nextStage.themeNameVi})`);

        soundManager.stopQuestionMusic(0, true);
        if (nextQIdx !== -1) {
          launchOfflineQuestionRef.current?.(nextQIdx);
        }
        return;
      }
      if (e.data?.type === "OFFLINE_PLAYER_ACTION" && isOfflineSandbox) {
      const { action, answer, points, cellId, teamId } = e.data;
      const targetTeamId = teamId || stableTeams[activeTeamIndex]?.id || stableTeams[0]?.id || "t_0";
      const targetTeamName = stableTeams.find((t) => t.id === targetTeamId)?.name || "Bạn (Tester)";

      if (action === "answer") {
        if (!currentQuestion) return;
        if (!isOfflineTeamAllowedToAnswer(targetTeamId)) {
          addLog(`⚠️ [${targetTeamName}] chưa đến lượt trả lời ở chế độ này!`);
          return;
        }
        const qData = currentQuestion.question;
        const opts = qData.options || [];
        const chosenOpt = opts.find((o: any) => o.id === answer || o.text === answer);
        const rawQ = offlineQuestionsRef.current[offlineQIndexRef.current] || qData;
        const { isAutoCorrect } = evaluateAnswerCorrectness(rawQ, answer);
        const isCorrect = isAutoCorrect === true;
        const timeLimit = currentQuestion.timeLimit || 30;
        const remaining = offlineRemainingRef.current !== undefined ? offlineRemainingRef.current : (timer?.remaining ?? timeLimit);
        const timeSpentMs = Math.max(500, (timeLimit - remaining) * 1000);

        const base = getBasePointsForMode(currentQuestion.question.points || 10, selectedMode);
        let awarded = 0;
        if (isCorrect) {
          if (selectedMode === "CLASSIC" || selectedMode === "ELIMINATION") {
            const ratio = Math.max(0, 1 - timeSpentMs / (timeLimit * 1000));
            const speedBonus = Math.round(base * 0.5 * ratio);
            awarded = base + speedBonus;
          } else {
            awarded = base;
          }
        }
        offlineAnswersRef.current.set(targetTeamId, { answer, isCorrect, points: awarded, timeSpent: timeSpentMs });
        const singleAns = Array.isArray(answer) ? answer[0] : answer;
        setTeamSelectedAnswers((prev) => ({ ...prev, [targetTeamId]: singleAns }));

        const isSingleSubmit = roomState?.config.answerSubmissionMode === "SINGLE_SUBMIT";
        const isStealInBounceback = selectedMode === "BOUNCEBACK" && currentQuestion.stealBuzzedTeamId === targetTeamId;

        if (isSingleSubmit || isStealInBounceback) {
          offlineFinalizedActorsRef.current.add(targetTeamId);
          addLog(`🔒 [${targetTeamName}] nộp bài (Bấm 1 lần duy nhất): ${chosenOpt?.text || answer}`);
          checkOfflineEarlyCompletion();
        } else {
          addLog(`[${targetTeamName}] đã chọn đáp án: ${chosenOpt?.text || answer} (có thể đổi tiếp)`);
        }
      } else if (action === "finalize_answer") {
        if (!currentQuestion) return;
        if (!isOfflineTeamAllowedToAnswer(targetTeamId)) {
          addLog(`⚠️ [${targetTeamName}] chưa đến lượt chốt đáp án ở chế độ này!`);
          return;
        }
        const qData = currentQuestion.question;
        const rawQ = offlineQuestionsRef.current[offlineQIndexRef.current] || qData;
        const existingAns = offlineAnswersRef.current.get(targetTeamId)?.answer;
        const finalAns = answer || existingAns;
        if (finalAns) {
          const { isAutoCorrect } = evaluateAnswerCorrectness(rawQ, finalAns);
          const isCorrect = isAutoCorrect === true;
          const timeLimit = currentQuestion.timeLimit || 30;
          const remaining = offlineRemainingRef.current !== undefined ? offlineRemainingRef.current : (timer?.remaining ?? timeLimit);
          const timeSpentMs = Math.max(500, (timeLimit - remaining) * 1000);

          const base = getBasePointsForMode(currentQuestion.question.points || 10, selectedMode);
          let awarded = 0;
          if (isCorrect) {
            if (selectedMode === "CLASSIC" || selectedMode === "ELIMINATION") {
              const ratio = Math.max(0, 1 - timeSpentMs / (timeLimit * 1000));
              const speedBonus = Math.round(base * 0.5 * ratio);
              awarded = base + speedBonus;
            } else {
              awarded = base;
            }
          }
          offlineAnswersRef.current.set(targetTeamId, { answer: finalAns, isCorrect, points: awarded, timeSpent: timeSpentMs });

          if (selectedMode === "BOUNCEBACK") {
            const isSteal = Boolean(currentQuestion.stealBuzzedTeamId);
            const chosenOpt = (qData.options || []).find((o: any) => o.id === finalAns || o.text === finalAns);
            const ansText = chosenOpt ? `${chosenOpt.text}` : String(finalAns);
            const ansArr = [finalAns];

            setCurrentQuestion((prev) =>
              prev
                ? {
                    ...prev,
                    bouncebackAwaitingJudgment: isSteal ? "STEAL" : "PRIMARY",
                    bouncebackAutoCorrect: isCorrect,
                    bouncebackAnswerText: ansText,
                    bouncebackPrimaryAnswer: !isSteal ? ansArr : prev.bouncebackPrimaryAnswer,
                    bouncebackStealAnswer: isSteal ? ansArr : prev.bouncebackStealAnswer,
                  }
                : prev
            );
          }
        }
        offlineFinalizedActorsRef.current.add(targetTeamId);
        addLog(`🔒 [${targetTeamName}] đã CHỐT ĐÁP ÁN!`);
        checkOfflineEarlyCompletion();
      } else if (action === "buzz") {
        if (selectedMode === "BOUNCEBACK") {
          if (!currentQuestion?.isStealPhase || currentQuestion.stealBuzzedTeamId) {
            return;
          }
          if (currentQuestion.primaryTeamId === targetTeamId) {
            addLog(`⚠️ [${targetTeamName}] là đội chính nên không được cướp điểm!`);
            return;
          }
          if (offlineTimerRef.current) {
            clearInterval(offlineTimerRef.current);
            offlineTimerRef.current = null;
          }
          const stealData = { teamId: targetTeamId, teamName: targetTeamName, playerId: "", playerName: "" };
          const updatedQ: QuestionState = {
            ...currentQuestion,
            isStealPhase: false,
            stealBuzzedTeamId: targetTeamId,
            stealBuzzedTeamName: targetTeamName,
            stealAnsweringActive: false,
            timerPending: true,
            timerStarted: false,
          };
          setCurrentQuestion(updatedQ);
          addLog(`⚡ [${targetTeamName}] đã BẤM CHUÔNG CƯỚP ĐIỂM thành công!`);
          syncToIframes({
            isStealOpen: false,
            stealBuzzed: stealData,
            currentQuestion: updatedQ,
          });
        } else if (selectedMode === "BUZZ") {
          if (!currentQuestion) return;
          if (currentQuestion.buzzedTeamId) return; // Anti race condition lock
          if (currentQuestion.buzzUnlocked === false) return; // Buzz not unlocked
          if (currentQuestion.buzzDisqualifiedTeamIds?.includes(targetTeamId)) {
            addLog(`⚠️ [${targetTeamName}] đã bị loại khỏi câu hỏi này do trả lời sai trước đó!`);
            return;
          }

          if (offlineTimerRef.current) {
            clearInterval(offlineTimerRef.current);
            offlineTimerRef.current = null;
          }

          const buzzedQ: QuestionState = {
            ...currentQuestion,
            buzzedTeamId: targetTeamId,
            buzzedTeamName: targetTeamName,
            buzzAnsweringActive: true,
            buzzUnlocked: false,
            timerPending: false,
            timerStarted: true,
            timeLimit: 5,
            endsAt: Date.now() + 5000,
          };
          setCurrentQuestion(buzzedQ);
          setTimer({ remaining: 5, total: 5, endsAt: Date.now() + 5000 });
          addLog(`⚡ [${targetTeamName}] đã BẤM CHUÔNG giành quyền trả lời! Có 5s để đưa ra đáp án.`);
          syncToIframes({
            buzzedBy: { playerName: targetTeamName, teamId: targetTeamId },
            currentQuestion: buzzedQ,
            timer: { remaining: 5, total: 5, endsAt: Date.now() + 5000 },
          });

          // 5s countdown for the buzzed team
          let rem5s = 5;
          offlineRemainingRef.current = 5;
          offlineTimerRef.current = setInterval(() => {
            rem5s -= 1;
            offlineRemainingRef.current = rem5s;
            if (rem5s <= 0) {
              if (offlineTimerRef.current) {
                clearInterval(offlineTimerRef.current);
                offlineTimerRef.current = null;
              }
              handleBuzzJudge(false);
            } else {
              syncTimerToIframes({ remaining: rem5s, total: 5, endsAt: Date.now() + rem5s * 1000 });
            }
          }, 1000);
        } else {
          if (currentQuestion?.buzzedTeamId) return;
          setCurrentQuestion((prev) => prev ? { ...prev, buzzedTeamId: targetTeamId, buzzedTeamName: targetTeamName, buzzAnsweringActive: false, timerPending: true, timerStarted: false } : prev);
          addLog(`⚡ [${targetTeamName}] đã BẤM CHUÔNG thành công!`);
          syncToIframes({ buzzedBy: { playerName: targetTeamName, teamId: targetTeamId } });
        }
      } else if (action === "bounceback_select_points") {
        if (currentQuestion?.primaryTeamId && currentQuestion.primaryTeamId !== targetTeamId) {
          addLog(`⚠️ Không phải lượt của [${targetTeamName}] để chọn gói điểm!`);
          return;
        }
        const pts = (points as 10 | 20 | 30) || 20;
        handleOfflineBouncebackPointsPicked(pts);
      } else if (action === "stop_early") {
        if (offlineTimerRef.current) {
          clearInterval(offlineTimerRef.current);
          offlineTimerRef.current = null;
        }
        offlineRemainingRef.current = 0;
        setTimer({ remaining: 0, total: currentQuestion?.timeLimit || 30, endsAt: 0 });
        syncToIframes({ timer: { remaining: 0, total: currentQuestion?.timeLimit || 30, endsAt: 0 } });
        addLog(`⏹️ [Dừng giờ sớm] Đội [${targetTeamName}] đã chốt kết thúc thời gian!`);
        setTimeout(() => {
          handleAdminReveal();
        }, 500);
      } else if (action === "powerup_use") {
        const { cardId, targetTeamId: powerupTargetTeamId } = e.data;
        const curRem = offlineRemainingRef.current !== undefined ? offlineRemainingRef.current : (timer?.remaining ?? 30);
        if (curRem <= 5 && !revealPayload) {
          addLog(`⚠️ Không thể sử dụng thẻ hỗ trợ trong 5 giây cuối của câu hỏi!`);
          return;
        }
        if (selectedMode === "BOUNCEBACK" && (currentQuestion?.isStealPhase || currentQuestion?.stealBuzzedTeamId)) {
          addLog(`⚠️ Toàn bộ thẻ hỗ trợ bị vô hiệu hóa trong lượt cướp điểm!`);
          return;
        }

        const teams = roomStateRef.current?.teams || [];
        let cardFound: any = null;
        let cardTeam: any = null;

        for (const t of teams) {
          const c = (t.cards || []).find((card) => card.id === cardId && !card.used);
          if (c) {
            cardFound = c;
            cardTeam = t;
            break;
          }
        }

        if (!cardFound) {
          addLog(`⚠️ Thẻ không tồn tại hoặc đã được sử dụng!`);
          return;
        }

        if (isSharedPowerup(cardFound.type as CardType)) {
          if (offlineSharedPowerupUsedThisQuestionRef.current) {
            addLog(`⚠️ Đã có đội kích hoạt thẻ dùng chung ở câu hỏi này! Mỗi câu chỉ được dùng tối đa 1 thẻ dùng chung.`);
            return;
          }
        }

        cardFound.used = true;
        const cType = cardFound.type;

        if (cType === "FIFTY_FIFTY") {
          const qData = currentQuestion?.question;
          const rawQ = offlineQuestionsRef.current[offlineQIndexRef.current] || qData;
          const wrongOpts = (rawQ?.options || []).filter((o: any) => !o.isCorrect);
          const toHide = wrongOpts.slice(0, 2).map((o: any) => o.id);
          syncToIframes({ hiddenOptionIds: toHide });
          addLog(`🃏 [${cardTeam.name}] dùng [50:50]: Đã loại bỏ 2 phương án sai!`);
        } else if (cType === "TIME_PLUS") {
          offlineRemainingRef.current = (offlineRemainingRef.current || 30) + 15;
          const newTotal = (currentQuestion?.timeLimit || 30) + 15;
          const newEndsAt = Date.now() + offlineRemainingRef.current * 1000;
          setTimer({ remaining: offlineRemainingRef.current, total: newTotal, endsAt: newEndsAt });
          syncToIframes({ timer: { remaining: offlineRemainingRef.current, total: newTotal, endsAt: newEndsAt } });
          addLog(`🃏 [${cardTeam.name}] dùng [Cộng giờ]: Đã cộng thêm 15 giây!`);
        } else if (cType === "SKIP") {
          addLog(`🃏 [${cardTeam.name}] dùng [Đổi câu hỏi]: Bỏ qua câu hỏi hiện tại để đổi câu mới!`);
          setTimeout(() => {
            handleAdminNextRef.current();
          }, 800);
        } else if (cType === "DOUBLE_POINT" || cType === "DOUBLE") {
          offlineTeamMultiplierRef.current.set(cardTeam.id, 2);
          addLog(`🃏 [${cardTeam.name}] dùng [Nhân đôi điểm]: Nhân 2 điểm nếu trả lời đúng!`);
        } else if (cType === "SHIELD") {
          cardTeam.shieldCount = (cardTeam.shieldCount || 0) + 1;
          addLog(`🃏 [${cardTeam.name}] dùng [Khiên bảo vệ]: Được miễn trừ trừ điểm!`);
        } else if (cType === "FREEZE") {
          if (powerupTargetTeamId) {
            const targetT = teams.find((t) => t.id === powerupTargetTeamId);
            if (targetT) targetT.frozenRounds = 1;
          }
          addLog(`🃏 [${cardTeam.name}] dùng [Băng tuyết]: Đóng băng đối thủ!`);
        } else if (cType === "STEAL_POINTS" || cType === "STEAL") {
          if (powerupTargetTeamId) {
            const targetT = teams.find((t) => t.id === powerupTargetTeamId);
            if (targetT && targetT.score > 0) {
              const stealAmt = Math.min(targetT.score, 30);
              targetT.score -= stealAmt;
              cardTeam.score += stealAmt;
              addLog(`🃏 [${cardTeam.name}] dùng [Cướp điểm]: Cướp ${stealAmt}đ từ [${targetT.name}]!`);
            } else {
              addLog(`⚠️ [${cardTeam.name}] dùng [Cướp điểm] không thành công: Mục tiêu không có điểm để cướp! Thẻ được bảo toàn.`);
            }
          }
        } else if (cType === "SWAP_SCORES") {
          if (powerupTargetTeamId) {
            const targetT = teams.find((t) => t.id === powerupTargetTeamId);
            if (targetT) {
              const tmp = targetT.score;
              targetT.score = cardTeam.score;
              cardTeam.score = tmp;
              addLog(`🃏 [${cardTeam.name}] dùng [Hoán đổi]: Đổi điểm với [${targetT.name}]!`);
            }
          }
        }

        if (isSharedPowerup(cType as CardType)) {
          offlineSharedPowerupUsedThisQuestionRef.current = true;
          syncToIframes({
            sharedPowerupLocked: true,
            sharedPowerupLockedTeamName: cardTeam.name,
          });
        }

        const powerupPayload = {
          cardId,
          cardType: cType,
          playerId: e.data.playerId || "",
          playerName: cardTeam.name,
          teamId: cardTeam.id,
          teamName: cardTeam.name,
          targetTeamId: powerupTargetTeamId,
          targetTeamName: teams.find((t) => t.id === powerupTargetTeamId)?.name,
          usedAt: Date.now(),
        };

        setRoomState((prev) => (prev ? { ...prev, teams: [...teams] } : prev));
        syncToIframes({
          lastPowerup: powerupPayload,
          roomState: { ...(roomStateRef.current || {}), teams: [...teams] },
        });
      } else if (action === "grid_select" || action === "grid_select_cell") {
        const cId = Number(cellId || e.data?.cellId);
        addLog(`🏁 [${targetTeamName}] đã chọn ô #${cId}`);
        if (isOfflineSandbox && cId) {
          setRoomState((prev) => {
            if (!prev || !prev.gridCaroState) return prev;
            const curGrid = prev.gridCaroState;
            if (curGrid.selectedCellId || curGrid.previewActive) return prev;
            const cell = curGrid.cells.find((c) => c.id === cId);
            if (!cell || cell.isCompleted) return prev;
            const nextGrid: GridCaroState = {
              ...curGrid,
              selectedCellId: cId,
              selectedCellAnimation: true,
              selectedCellInfo: {
                cellId: cell.id,
                teamId: targetTeamId,
                teamName: targetTeamName,
                difficulty: cell.difficulty,
                points: cell.points,
              },
              questionReady: true,
            };
            const nextRoom = { ...prev, gridCaroState: nextGrid };
            roomStateRef.current = nextRoom;
            syncToIframes({ roomState: nextRoom, gridCaroState: nextGrid });
            return nextRoom;
          });
        }
      } else if (action === "dice_roll") {
        handleDiceRollManual();
      } else if (action === "wager_submit") {
        processOfflineWager(targetTeamId, Number(e.data.amount) || 10);
      } else if (action === "select_team") {
        if (roomStateRef.current?.teamsLocked) {
          addLog("⚠️ Thí sinh không thể đổi đội vì Quản trò đã khóa phân đội!");
          return;
        }
        setRoomState((prev) => {
          if (!prev) return prev;
          const currentPid = e.data.playerId || "p_you";
          const exists = prev.players.some((p) => p.id === currentPid);
          let updatedPlayers: any[];
          if (exists) {
            updatedPlayers = prev.players.map((p) =>
              p.id === currentPid ? { ...p, teamId: targetTeamId } : p
            );
          } else {
            updatedPlayers = [
              ...prev.players,
              { id: currentPid, name: targetTeamName, score: 0, teamId: targetTeamId, isHost: false, isOnline: true },
            ];
          }
          const nextState = { ...prev, players: updatedPlayers };
          roomStateRef.current = nextState;
          return nextState;
        });
        syncToIframes();
        }
      }

      if (typeof e.data?.type === "string" && e.data.type.startsWith("MAGIC_WHEEL_") && !isOfflineSandbox && adminSocketRef.current?.connected) {
        const msg = e.data;
        if (msg.type === "MAGIC_WHEEL_TOSS_UP_BUZZ") {
          adminSocketRef.current.emit("magic_wheel:toss_up_buzz" as any, { teamId: msg.teamId });
        } else if (msg.type === "MAGIC_WHEEL_TOSS_UP_START") {
          adminSocketRef.current.emit("magic_wheel:toss_up_start" as any);
        } else if (msg.type === "MAGIC_WHEEL_TOSS_UP_TICK" || msg.type === "MAGIC_WHEEL_TOSS_UP_REVEAL_TICK") {
          adminSocketRef.current.emit("magic_wheel:toss_up_reveal_tick" as any, { index: msg.index });
        } else if (msg.type === "MAGIC_WHEEL_SPIN") {
          adminSocketRef.current.emit("magic_wheel:spin" as any, { power: msg.power });
        } else if (msg.type === "MAGIC_WHEEL_GUESS_LETTER") {
          adminSocketRef.current.emit("magic_wheel:guess_letter" as any, { letter: msg.letter });
        } else if (msg.type === "MAGIC_WHEEL_SOLVE_PUZZLE") {
          const tId = msg.teamId || roomStateRef.current?.magicWheelState?.tossUpBuzzedTeamId || roomStateRef.current?.magicWheelState?.currentTurnTeamId;
          adminSocketRef.current.emit("magic_wheel:solve_puzzle" as any, { answer: msg.answer, teamId: tId });
        } else if (msg.type === "MAGIC_WHEEL_OPEN_BOARD") {
          adminSocketRef.current.emit("admin:magic_wheel:open_board" as any);
        } else if (msg.type === "MAGIC_WHEEL_SET_TEMPORARY_TEXT") {
          adminSocketRef.current.emit("admin:magic_wheel:set_temporary_text" as any, { text: msg.text });
        } else if (msg.type === "MAGIC_WHEEL_CLEAR_TEMPORARY_TEXT") {
          adminSocketRef.current.emit("admin:magic_wheel:clear_temporary_text" as any);
        } else if (msg.type === "MAGIC_WHEEL_PASS_TURN") {
          adminSocketRef.current.emit("admin:magic_wheel:pass_turn" as any);
        } else if (msg.type === "MAGIC_WHEEL_QUICK_REVEAL") {
          adminSocketRef.current.emit("admin:magic_wheel:quick_reveal_letter" as any);
        } else if (msg.type === "MAGIC_WHEEL_REVEAL_ALL") {
          adminSocketRef.current.emit("admin:magic_wheel:reveal_all" as any);
        } else if (msg.type === "MAGIC_WHEEL_SET_DISPLAY_LAYOUT") {
          adminSocketRef.current.emit("admin:magic_wheel:set_display_layout" as any, { layout: msg.layout });
        } else if (msg.type === "MAGIC_WHEEL_ADVANCE_ROUND" || msg.type === "MAGIC_WHEEL_NEXT_ROUND") {
          adminSocketRef.current.emit("admin:magic_wheel:advance_round" as any);
        } else if (msg.type === "MAGIC_WHEEL_JUDGE_SOLVE") {
          adminSocketRef.current.emit("admin:magic_wheel:judge_solve" as any, { isCorrect: msg.correct });
        } else if (msg.type === "MAGIC_WHEEL_OVERRIDE_TURN") {
          adminSocketRef.current.emit("admin:magic_wheel:override_turn" as any, { teamId: msg.teamId });
        } else if (msg.type === "MAGIC_WHEEL_LUCKY_PICK") {
          adminSocketRef.current.emit("magic_wheel:lucky_pick" as any, { index: msg.index });
        } else if (msg.type === "MAGIC_WHEEL_REWARD_SELECT") {
          adminSocketRef.current.emit("magic_wheel:reward_select" as any, msg);
        } else if (msg.type === "MAGIC_WHEEL_MYSTERY_DECIDE") {
          adminSocketRef.current.emit("magic_wheel:mystery_decide" as any, { openMystery: msg.openMystery });
        } else if (msg.type === "MAGIC_WHEEL_TRADE_DECIDE") {
          adminSocketRef.current.emit("magic_wheel:trade_decide" as any, { trade: msg.trade, boxIndex: msg.boxIndex });
        } else if (msg.type === "MAGIC_WHEEL_EXPRESS_DECIDE") {
          adminSocketRef.current.emit("magic_wheel:express_decide" as any, { rideExpress: msg.boardTrain });
        } else if (msg.type === "MAGIC_WHEEL_STEAL_SWAP_DECIDE") {
          adminSocketRef.current.emit("magic_wheel:steal_swap_decide" as any, { action: msg.action || (msg.mode === "STEAL_50" ? "STEAL_50" : "SWAP_LEADER"), targetTeamId: msg.targetTeamId });
        } else if (msg.type === "MAGIC_WHEEL_SPECIAL_ORDER") {
          adminSocketRef.current.emit("magic_wheel:special_choose_order" as any, { order: msg.order });
        } else if (msg.type === "MAGIC_WHEEL_SPECIAL_PICK_LETTERS") {
          adminSocketRef.current.emit("magic_wheel:special_pick_letters" as any, { letters: msg.letters });
        } else if (msg.type === "MAGIC_WHEEL_SET_MODE") {
          adminSocketRef.current.emit("magic_wheel:set_operation_mode" as any, { mode: msg.mode });
        } else if (msg.type === "MAGIC_WHEEL_BUY_VOWEL") {
          adminSocketRef.current.emit("magic_wheel:buy_vowel" as any, { vowel: msg.vowel });
        } else if (msg.type === "MAGIC_WHEEL_USE_FREE_SPIN") {
          adminSocketRef.current.emit("magic_wheel:use_free_spin" as any, { use: msg.use });
          adminSocketRef.current.emit("admin:magic_wheel:use_free_spin" as any, { use: msg.use });
        } else if (msg.type === "MAGIC_WHEEL_TRADE_DECIDE") {
          adminSocketRef.current.emit("magic_wheel:trade_decide" as any, { trade: msg.trade, boxIndex: msg.boxIndex });
        } else if (msg.type === "MAGIC_WHEEL_SET_EDITION") {
          if (adminSocketRef.current?.connected) {
            adminSocketRef.current.emit("admin:magic_wheel:set_edition" as any, { edition: msg.edition });
          }
        } else if (msg.type === "MAGIC_WHEEL_SET_BLACKOUT_GUESSED") {
          adminSocketRef.current.emit("magic_wheel:set_blackout_guessed" as any, { enabled: msg.enabled });
          adminSocketRef.current.emit("admin:magic_wheel:set_blackout_guessed" as any, { enabled: msg.enabled });
        } else if (msg.type === "MAGIC_WHEEL_SET_ENGLISH_PRESET") {
          adminSocketRef.current.emit("magic_wheel:set_english_preset" as any, { preset: msg.preset });
          adminSocketRef.current.emit("admin:magic_wheel:set_english_preset" as any, { preset: msg.preset });
        }
      }

      if (e.data?.type === "MAGIC_WHEEL_SPIN") {
        // Optimistic UI for player iframe spin: xoay ngay tức khắc trên Display screen
        const spinPwr = e.data.power || Math.floor(Math.random() * 40 + 50);
        soundManager.playMagicWheelSpin();
        setRoomState((prev) => {
          if (!prev || !prev.magicWheelState || prev.magicWheelState.isSpinning) return prev;
          const cur = { ...prev.magicWheelState, isSpinning: true, spinPower: spinPwr };
          const nextRoom = { ...prev, magicWheelState: cur };
          roomStateRef.current = nextRoom;
          syncToIframes({ roomState: nextRoom });
          return nextRoom;
        });
        if (!isOfflineSandbox && adminSocketRef.current?.connected) {
          adminSocketRef.current.emit("magic_wheel:spin" as any, { power: spinPwr });
          return;
        }
        const { power } = e.data;
        setRoomState((prev) => {
          if (!prev || !prev.magicWheelState || prev.magicWheelState.isSpinning) return prev;
          const cur = { ...prev.magicWheelState };
          const effPower = Math.max(10, Math.min(100, power || 50));
          const { targetDegrees, landingSectorIndex } = calculateSpinDestination(
            cur.targetRotationDegrees,
            effPower,
            cur.sectors.length
          );
          cur.isSpinning = true;
          cur.mustSpinOnly = false;
          cur.spinPower = effPower;
          cur.targetRotationDegrees = targetDegrees;
          cur.selectedSectorIndex = landingSectorIndex;
          cur.phase = "SPINNING";
          const spinDurationMs = 15000 + Math.round((effPower / 100) * 6000);
          const spinningRoom = { ...prev, magicWheelState: cur };
          roomStateRef.current = spinningRoom;

          setTimeout(() => {
            setRoomState((latest) => {
              if (!latest || !latest.magicWheelState) return latest;
              const nextWheel = { ...latest.magicWheelState };
              nextWheel.isSpinning = false;
              const sector = nextWheel.sectors[landingSectorIndex] || nextWheel.sectors[0];
              nextWheel.selectedSector = sector;
              nextWheel.selectedSectorIndex = landingSectorIndex;
              const tId = nextWheel.currentTurnTeamId;
              const teamName = nextWheel.currentTurnTeamName;
              let currentTeams = latest.teams;
              const eligibleTeams = latest.teams.filter(
                (t) =>
                  !(nextWheel.disqualifiedTeamIdsInRound || []).includes(t.id) &&
                  !(nextWheel.round3TradedTeams || []).includes(t.id)
              );
              const isSoleSurvivor = eligibleTeams.length === 1 && latest.teams.length > 1;

              // Vòng Đặc Biệt: Quay trúng phong bì giải thưởng
              if (nextWheel.roundStage === "SPECIAL_FINAL") {
                nextWheel.specialEnvelopePrize = {
                  label: `Phong bì ${sector.label} điểm`,
                  value: sector.value || 10000,
                };
                if (nextWheel.specialFinalChoiceOrder === "SPIN_FIRST") {
                  const allowed = calculateSpecialRoundAllowedLetters(
                    nextWheel.currentPuzzle?.secretPhrase || ""
                  );
                  nextWheel.specialAllowedLettersCount = allowed;
                  nextWheel.specialPickedLetters = [];
                  nextWheel.phase = "SPECIAL_PICK_LETTERS";
                  nextWheel.lastActionMessage = `🎉 Đã khóa ${nextWheel.specialEnvelopePrize.label}! Bây giờ mời ${teamName} chọn trước ${allowed} chữ cái!`;
                } else {
                  nextWheel.phase = "ROUND_RECAP";
                  const prizeVal = nextWheel.specialEnvelopePrize.value;
                  const perm = { ...(nextWheel.permanentScores || {}) };
                  perm[tId] = (perm[tId] || 0) + prizeVal;
                  nextWheel.permanentScores = perm;
                  const updatedTeams = latest.teams.map((t) =>
                    t.id === tId ? { ...t, score: (t.score || 0) + prizeVal } : t
                  );
                  nextWheel.lastActionMessage = `🏆 CHÚC MỪNG NHÀ VÔ ĐỊCH ${teamName}! Mở phong bì nhận thêm +${prizeVal.toLocaleString()}đ!`;
                  const nextRoom = { ...latest, teams: updatedTeams, magicWheelState: nextWheel };
                  roomStateRef.current = nextRoom;
                  syncToIframes({ roomState: nextRoom });
                  return nextRoom;
                }
                const nextRoom = { ...latest, magicWheelState: nextWheel };
                roomStateRef.current = nextRoom;
                syncToIframes({ roomState: nextRoom });
                return nextRoom;
              }

              // Tích lũy quỹ Jackpot ở Vòng 4+
              if (nextWheel.currentRound >= 4 && sector.type === "POINTS" && (sector.value || 0) > 0) {
                nextWheel.jackpotPool = (nextWheel.jackpotPool || 2000) + 500;
              }

              if (sector.type === "LOSE_TURN") {
                nextWheel.pendingSpecialAction = "NONE";
                if (isSoleSurvivor) {
                  nextWheel.phase = "SPIN_WAITING";
                  nextWheel.lastActionMessage = `Đội ${teamName} quay vào MẤT LƯỢT nhưng vì là đội duy nhất còn lại nên được miễn phạt và quay tiếp!`;
                } else if ((nextWheel.freeSpinCount[tId] || 0) > 0) {
                  nextWheel.freeSpinCount = { ...nextWheel.freeSpinCount, [tId]: nextWheel.freeSpinCount[tId] - 1 };
                  nextWheel.phase = "SPIN_WAITING";
                  nextWheel.lastActionMessage = `Đội ${teamName} quay vào MẤT LƯỢT nhưng đã dùng 1 Thẻ Thêm Lượt để giữ quyền chơi!`;
                } else {
                  const activeIdx = eligibleTeams.findIndex((t) => t.id === nextWheel.currentTurnTeamId);
                  const nextIdx = (activeIdx + 1) % Math.max(1, eligibleTeams.length);
                  nextWheel.currentTurnTeamId = eligibleTeams[nextIdx]?.id || "";
                  nextWheel.currentTurnTeamName = eligibleTeams[nextIdx]?.name || "";
                  nextWheel.phase = "SPIN_WAITING";
                  nextWheel.selectedSector = sector;
                  nextWheel.lastActionMessage = generateFlexibleMCCommentary({
                    event: "LOSE_TURN",
                    teamName,
                    nextTeamName: nextWheel.currentTurnTeamName,
                  });
                }
              } else if (sector.type === "BANKRUPT") {
                nextWheel.pendingSpecialAction = "NONE";
                // V5 25k bonus clawback logic: mỗi lần quay trúng ô mất điểm sẽ bị trừ 1 lần 25.000đ đã nhận từ ô kẹp
                if (nextWheel.held25kBonusTeams && (nextWheel.held25kBonusTeams[tId] || 0) > 0) {
                  nextWheel.held25kBonusTeams = {
                    ...nextWheel.held25kBonusTeams,
                    [tId]: nextWheel.held25kBonusTeams[tId] - 1,
                  };
                  currentTeams = currentTeams.map((t) =>
                    t.id === tId ? { ...t, score: Math.max(0, (t.score || 0) - 25000) } : t
                  );
                }
                nextWheel.roundScores = { ...nextWheel.roundScores, [tId]: 0 };
                if (isSoleSurvivor) {
                  nextWheel.phase = "SPIN_WAITING";
                  nextWheel.lastActionMessage = `Đội ${teamName} quay vào ô MẤT ĐIỂM (về 0đ)! Vì là đội duy nhất còn lại nên vẫn được quay tiếp.`;
                } else if ((nextWheel.freeSpinCount[tId] || 0) > 0) {
                  nextWheel.freeSpinCount = { ...nextWheel.freeSpinCount, [tId]: nextWheel.freeSpinCount[tId] - 1 };
                  nextWheel.phase = "SPIN_WAITING";
                  nextWheel.lastActionMessage = `Đội ${teamName} quay vào ô MẤT ĐIỂM (về 0đ)! Đã dùng Thẻ Thêm Lượt để quay tiếp.`;
                } else {
                  const activeIdx = eligibleTeams.findIndex((t) => t.id === nextWheel.currentTurnTeamId);
                  const nextIdx = (activeIdx + 1) % Math.max(1, eligibleTeams.length);
                  nextWheel.currentTurnTeamId = eligibleTeams[nextIdx]?.id || "";
                  nextWheel.currentTurnTeamName = eligibleTeams[nextIdx]?.name || "";
                  nextWheel.phase = "SPIN_WAITING";
                  nextWheel.selectedSector = sector;
                  nextWheel.lastActionMessage = generateFlexibleMCCommentary({
                    event: "BANKRUPT",
                    teamName,
                    nextTeamName: nextWheel.currentTurnTeamName,
                  });
                }
              } else if (sector.type === "HALF") {
                nextWheel.pendingSpecialAction = "HALF";
                nextWheel.roundScores = {
                  ...nextWheel.roundScores,
                  [tId]: Math.floor((nextWheel.roundScores[tId] || 0) / 2),
                };
                nextWheel.phase = "ACTION_INPUT";
                nextWheel.lastActionMessage = `Đội ${teamName} quay vào ô CHIA ĐÔI! Điểm vòng còn ${nextWheel.roundScores[tId]}đ. Mời chọn chữ cái!`;
              } else if (sector.type === "DOUBLE") {
                nextWheel.pendingSpecialAction = "DOUBLE";
                nextWheel.phase = "ACTION_INPUT";
                const curPts = nextWheel.roundScores[tId] || 0;
                nextWheel.lastActionMessage = curPts > 0
                  ? `Đội ${teamName} quay vào ô NHÂN ĐÔI! Đoán đúng chữ cái để x2 số điểm vòng (${curPts}đ -> ${curPts * 2}đ)!`
                  : `Đội ${teamName} quay vào ô NHÂN ĐÔI! Mời chọn chữ cái!`;
              } else if (sector.type === "TRIPLE") {
                nextWheel.pendingSpecialAction = "TRIPLE";
                nextWheel.phase = "ACTION_INPUT";
                nextWheel.lastActionMessage = `🔥 Đội ${teamName} quay vào ô NHÂN BA (X3)! Đoán đúng chữ cái để nhân 3 điểm vòng!`;
              } else if (sector.type === "EXTRA_TURN") {
                nextWheel.pendingSpecialAction = "EXTRA_TURN";
                nextWheel.phase = "ACTION_INPUT";
                nextWheel.lastActionMessage = `Đội ${teamName} quay vào ô THÊM LƯỢT 🎟️! Hãy đoán đúng 1 chữ cái để chính thức nhận thẻ!`;
              } else if (sector.type === "LUCKY") {
                nextWheel.pendingSpecialAction = "LUCKY";
                nextWheel.phase = "LUCKY_PICK";
                nextWheel.lastActionMessage = `Đội ${teamName} quay vào ô MAY MẮN! Mời bấm chọn 1 ô bất kỳ trên bảng để lật mở miễn phí!`;
              } else if (sector.type === "PRIZE") {
                nextWheel.pendingSpecialAction = "PRIZE";
                nextWheel.phase = "REWARD_CHOICE";
                nextWheel.lastActionMessage = `Đội ${teamName} quay vào ô PHẦN THƯỞNG 🎁! Hãy chọn 1 trong 20 lá thăm bí mật!`;
              } else if (sector.type === "MYSTERY") {
                nextWheel.pendingSpecialAction = "MYSTERY";
                nextWheel.phase = "MYSTERY_CHOICE";
                nextWheel.lastActionMessage = `Đội ${teamName} quay vào ô BÍ MẬT 🔮! Hãy quyết định lật ô bí mật hay nhận điểm an toàn.`;
              } else if (sector.type === "EXPRESS") {
                nextWheel.pendingSpecialAction = "EXPRESS";
                nextWheel.phase = "EXPRESS_CHOICE";
                nextWheel.lastActionMessage = `🚄 Đội ${teamName} quay vào ô TÀU TỐC HÀNH! Chọn Lên Tàu (đoán liên tiếp 1.000đ/chữ, sai 1 chữ = Phá sản) hay đoán bình thường?`;
              } else if (sector.type === "JACKPOT") {
                nextWheel.pendingSpecialAction = "JACKPOT";
                nextWheel.phase = "ACTION_INPUT";
                nextWheel.lastActionMessage = `💎 Đội ${teamName} quay vào ô KÉT SẮT JACKPOT (${(nextWheel.jackpotPool || 2000).toLocaleString()}đ)! Đoán đúng chữ cái để tiếp tục tích quỹ và mở khóa giải thưởng!`;
              } else if (sector.type === "STEAL_SWAP") {
                nextWheel.pendingSpecialAction = "STEAL_SWAP";
                nextWheel.phase = "ACTION_INPUT";
                nextWheel.lastActionMessage = `⚡ Đội ${teamName} quay vào ô CƯỚP / HOÁN ĐỔI! Hãy đoán đúng 1 chữ cái trước để kích hoạt quyền Cướp 50% hoặc Hoán đổi điểm!`;
              } else if (sector.type === "ONE_MILLION_SANDWICH") {
                nextWheel.pendingSpecialAction = "ONE_MILLION_SANDWICH";
                nextWheel.phase = "ACTION_INPUT";
                nextWheel.lastActionMessage = `🌟 KỲ DIỆU! Đội ${teamName} quay trúng Ô 25.000 ĐIỂM kẹp giữa 2 ô Mất Điểm! Hãy đoán đúng ít nhất 1 chữ cái để rinh trọn 25.000đ thưởng nóng! (Nếu đoán sai sẽ không có điểm). Mời gọi chữ cái!`;
              } else {
                nextWheel.pendingSpecialAction = "POINTS";
                nextWheel.phase = "ACTION_INPUT";
                nextWheel.lastActionMessage = generateFlexibleMCCommentary({
                  event: "SPIN_POINTS",
                  teamName,
                  sectorValue: sector.value,
                });
              }

              const nextRoom = { ...latest, teams: currentTeams, magicWheelState: nextWheel };
              roomStateRef.current = nextRoom;
              syncToIframes({ roomState: nextRoom });
              return nextRoom;
            });
          }, spinDurationMs);

          const nextRoom = { ...prev, magicWheelState: cur };
          roomStateRef.current = nextRoom;
          syncToIframes({ roomState: nextRoom });
          return nextRoom;
        });
      } else if (e.data?.type === "MAGIC_WHEEL_GUESS_LETTER") {
        const { letter } = e.data;
        setRoomState((prev) => {
          if (!prev || !prev.magicWheelState || prev.magicWheelState.phase !== "ACTION_INPUT") return prev;
          const cur = { ...prev.magicWheelState };
          const normLetter = normalizeVietnameseBaseLetter(letter);
          if (cur.guessedLetters.includes(normLetter)) return prev;

          cur.guessedLetters = [...cur.guessedLetters, normLetter];
          const p = cur.currentPuzzle ? { ...cur.currentPuzzle } : null;
          if (!p) return prev;
          cur.currentPuzzle = p;

          const check = checkLetterInSecretPhrase(p.secretPhrase, normLetter, p.revealedIndices);
          const tId = cur.currentTurnTeamId;
          const teamName = cur.currentTurnTeamName;
          const eligibleTeams = prev.teams.filter(
            (t) =>
              !(cur.disqualifiedTeamIdsInRound || []).includes(t.id) &&
              !(cur.round3TradedTeams || []).includes(t.id)
          );

          if (check.found) {
            cur.consecutiveWrongGuesses = { ...cur.consecutiveWrongGuesses, [tId]: 0 };
            cur.wrongGuessesCount = { ...cur.wrongGuessesCount, [tId]: 0 };
            p.revealedIndices = check.newRevealedIndices;
            let earned = 0;
            if (cur.expressTrainActive) {
              earned = 1000 * check.count;
              cur.roundScores = { ...cur.roundScores, [tId]: (cur.roundScores[tId] || 0) + earned };
            } else if (cur.pendingSpecialAction === "DOUBLE") {
              const prevSc = cur.roundScores[tId] || 0;
              if (prevSc > 0) {
                cur.roundScores = { ...cur.roundScores, [tId]: prevSc * 2 };
                earned = prevSc;
              }
            } else if (cur.pendingSpecialAction === "TRIPLE") {
              const prevSc = cur.roundScores[tId] || 0;
              if (prevSc > 0) {
                cur.roundScores = { ...cur.roundScores, [tId]: prevSc * 3 };
                earned = prevSc * 2;
              }
            } else if (cur.pendingSpecialAction === "HALF") {
              earned = 0;
            } else if (cur.pendingSpecialAction === "EXTRA_TURN") {
              if (eligibleTeams.length > 1) {
                cur.freeSpinCount = { ...cur.freeSpinCount, [tId]: (cur.freeSpinCount[tId] || 0) + 1 };
              }
              earned = 0;
            } else if (cur.pendingSpecialAction === "STEAL_SWAP") {
              earned = 300 * check.count;
              cur.roundScores = { ...cur.roundScores, [tId]: (cur.roundScores[tId] || 0) + earned };
              cur.phase = "STEAL_SWAP_CHOICE";
              cur.pendingSpecialAction = "NONE";
              cur.lastActionMessage = `⚡ Có ${check.count} chữ ${normLetter}! Mời Đội ${teamName} chọn Cướp 50% điểm hoặc Hoán đổi điểm với đối thủ!`;
              const nextRoom = { ...prev, magicWheelState: cur };
              roomStateRef.current = nextRoom;
              syncToIframes({ roomState: nextRoom });
              return nextRoom;
            } else if (cur.pendingSpecialAction === "ONE_MILLION_SANDWICH") {
              earned = 25000;
              cur.roundScores = { ...cur.roundScores, [tId]: (cur.roundScores[tId] || 0) + 25000 };
              cur.held25kBonusTeams = {
                ...cur.held25kBonusTeams,
                [tId]: ((cur.held25kBonusTeams?.[tId]) || 0) + 1,
              };
            } else {
              const baseVal = cur.selectedSector?.value || 300;
              earned = baseVal * check.count;
              cur.roundScores = { ...cur.roundScores, [tId]: (cur.roundScores[tId] || 0) + earned };
              if (cur.selectedSector?.type === "WILD_CARD") {
                cur.wildCardsCount = { ...cur.wildCardsCount, [tId]: (cur.wildCardsCount?.[tId] || 0) + 1 };
              }
              if (cur.selectedSector?.overlayType === "FREE_SPIN") {
                cur.freeSpinCount = { ...cur.freeSpinCount, [tId]: (cur.freeSpinCount?.[tId] || 0) + 1 };
                cur.freeSpinTokenClaimed = true;
                cur.sectors = cur.sectors.map((s) => (s.id === 5 ? { ...s, overlayType: undefined } : s));
              }
            }

            if (isPuzzleFullyRevealed(p.secretPhrase, p.revealedIndices)) {
              if (cur.edition === "ENGLISH") {
                cur.phase = "ROUND_RECAP";
                cur.expressTrainActive = false;
                cur.pendingSpecialAction = "NONE";
                cur.lastActionMessage = `🎉 Tuyệt vời! Đội ${teamName} đã lật mở chữ cái cuối cùng và giải mã trọn vẹn ô chữ: "${p.secretPhrase}"! Đội ${teamName} giành chiến thắng vòng này!`;
                if (!cur.permanentScores) cur.permanentScores = {};
                cur.permanentScores[tId] = (cur.permanentScores[tId] || 0) + (cur.roundScores[tId] || 0);
              } else {
                cur.mustSolveWithTones = true;
                cur.expressTrainActive = false;
                cur.phase = "SPIN_WAITING";
                cur.pendingSpecialAction = "NONE";
                cur.lastActionMessage = generateFlexibleMCCommentary({
                  event: "ALL_LETTERS_OPEN_NEED_TONES",
                  teamName,
                  letter: normLetter,
                  count: check.count,
                  earnedPoints: earned,
                });
              }
            } else if (cur.expressTrainActive) {
              cur.phase = "ACTION_INPUT";
              cur.lastActionMessage = `🚄 [TÀU TỐC HÀNH] Tuyệt vời! Có ${check.count} chữ ${normLetter} (+${earned.toLocaleString()}đ). Mời Đội ${teamName} đoán tiếp chữ cái hoặc bấm Giải Ô Chữ!`;
            } else {
              cur.phase = "SPIN_WAITING";
              cur.pendingSpecialAction = "NONE";
              if (cur.edition === "ENGLISH") {
                const noMore = checkNoMoreConsonants(p.secretPhrase, p.revealedIndices, "ENGLISH");
                cur.noMoreConsonants = noMore;
                if (noMore) {
                  cur.lastActionMessage = `🔔 NO MORE CONSONANTS! (Không còn phụ âm nào trên bảng). Đội ${teamName} buộc phải chọn: Mua nguyên âm (250đ) hoặc Đoán ô chữ!`;
                } else {
                  cur.lastActionMessage = generateFlexibleMCCommentary({
                    event: "LETTER_HIT",
                    teamName,
                    letter: normLetter,
                    count: check.count,
                    earnedPoints: earned,
                  });
                }
              } else {
                cur.lastActionMessage = generateFlexibleMCCommentary({
                  event: "LETTER_HIT",
                  teamName,
                  letter: normLetter,
                  count: check.count,
                  earnedPoints: earned,
                });
              }
            }
          } else {
            if (cur.expressTrainActive) {
              cur.expressTrainActive = false;
              cur.roundScores = { ...cur.roundScores, [tId]: 0 };
              const activeIdx = eligibleTeams.findIndex((t) => t.id === cur.currentTurnTeamId);
              const nextIdx = (activeIdx + 1) % Math.max(1, eligibleTeams.length);
              cur.currentTurnTeamId = eligibleTeams[nextIdx]?.id || "";
              cur.currentTurnTeamName = eligibleTeams[nextIdx]?.name || "";
              cur.phase = "SPIN_WAITING";
              cur.selectedSector = undefined;
              cur.pendingSpecialAction = "NONE";
              cur.lastActionMessage = `💥 [TRẬT ĐƯỜNG RAY!] Không có chữ ${normLetter}! Đội ${teamName} mất toàn bộ điểm vòng (về 0đ) và chuyển lượt sang ${cur.currentTurnTeamName}!`;
            } else {
              const strikes = (cur.consecutiveWrongGuesses[tId] ?? cur.wrongGuessesCount[tId] ?? 0) + 1;
              cur.consecutiveWrongGuesses = { ...cur.consecutiveWrongGuesses, [tId]: strikes };
              cur.wrongGuessesCount = { ...cur.wrongGuessesCount, [tId]: strikes };

              if (cur.edition !== "ENGLISH" && strikes >= 3) {
                // Luật Việt: Phạm 3 lỗi liên tiếp bị dừng quyền chơi vòng này
                cur.disqualifiedTeamIdsInRound = [...(cur.disqualifiedTeamIdsInRound || []), tId];
                cur.roundScores = { ...cur.roundScores, [tId]: 0 };
                const remaining = prev.teams.filter(
                  (t) =>
                    !cur.disqualifiedTeamIdsInRound.includes(t.id) &&
                    !(cur.round3TradedTeams || []).includes(t.id)
                );
                if (remaining.length > 0) {
                  cur.currentTurnTeamId = remaining[0].id;
                  cur.currentTurnTeamName = remaining[0].name;
                  cur.phase = "SPIN_WAITING";
                  cur.lastActionMessage = `❌ Đội ${teamName} phạm 3 LỖI LIÊN TIẾP (3/3 X) và bị dừng quyền chơi vòng này! Chuyển lượt sang ${cur.currentTurnTeamName}.`;
                } else {
                  cur.phase = "ROUND_RECAP";
                  cur.lastActionMessage = "Tất cả các đội đều đã dừng cuộc chơi trong vòng này!";
                }
              } else if ((cur.freeSpinCount[tId] || 0) > 0) {
                if (cur.edition === "ENGLISH") {
                  cur.phase = "FREE_SPIN_CHOICE";
                  cur.pendingSpecialAction = "NONE";
                  cur.lastActionMessage = `❌ Không có chữ "${normLetter}"! Đội ${teamName} đang sở hữu ${cur.freeSpinCount[tId]} Thẻ Free Spin. Bạn có muốn sử dụng 1 thẻ để quay tiếp không? (Bắt buộc phải quay nón ở lượt được thêm!)`;
                } else {
                  cur.freeSpinCount = { ...cur.freeSpinCount, [tId]: cur.freeSpinCount[tId] - 1 };
                  cur.phase = "SPIN_WAITING";
                  cur.mustSpinOnly = false;
                  cur.pendingSpecialAction = "NONE";
                  cur.lastActionMessage = `Không có chữ "${normLetter}"! Đội ${teamName} đã dùng 1 Lượt Thêm để giữ quyền chơi (Lỗi liên tiếp: ${strikes}/3). Bạn có thể tiếp tục QUAY TIẾP hoặc ĐOÁN Ô CHỮ ngay!`;
                }
              } else {
                const activeIdx = eligibleTeams.findIndex((t) => t.id === cur.currentTurnTeamId);
                const nextIdx = (activeIdx + 1) % Math.max(1, eligibleTeams.length);
                cur.currentTurnTeamId = eligibleTeams[nextIdx]?.id || "";
                cur.currentTurnTeamName = eligibleTeams[nextIdx]?.name || "";
                cur.phase = "SPIN_WAITING";
                cur.selectedSector = undefined;
                cur.pendingSpecialAction = "NONE";
                cur.lastActionMessage =
                  cur.edition === "ENGLISH"
                    ? `Không có chữ "${normLetter}"! Đội ${teamName} bị mất lượt. Chuyển lượt sang ${cur.currentTurnTeamName}.`
                    : generateFlexibleMCCommentary({
                        event: "LETTER_MISS",
                        teamName,
                        letter: normLetter,
                        nextTeamName: cur.currentTurnTeamName,
                        strikes,
                      });
              }
            }
          }

          const nextRoom = { ...prev, magicWheelState: cur };
          roomStateRef.current = nextRoom;
          syncToIframes({ roomState: nextRoom });
          return nextRoom;
        });
      } else if (e.data?.type === "MAGIC_WHEEL_BUY_VOWEL") {
        const { vowel } = e.data;
        setRoomState((prev) => {
          if (!prev || !prev.magicWheelState) return prev;
          const cur = { ...prev.magicWheelState };
          if (cur.edition === "ENGLISH" && cur.mustSpinOnly) return prev;
          const p = cur.currentPuzzle ? { ...cur.currentPuzzle } : null;
          if (!p) return prev;
          cur.currentPuzzle = p;
          const tId = cur.currentTurnTeamId;
          const teamObj = prev.teams.find((t) => t.id === tId);
          const teamName = teamObj?.name || cur.currentTurnTeamName;
          const currentScore = cur.roundScores[tId] || 0;
          if (currentScore < 250) return prev;
          const normVowel = vowel.trim().toUpperCase();
          if (!["A", "E", "I", "O", "U"].includes(normVowel) || cur.guessedLetters.includes(normVowel)) return prev;

          cur.roundScores = { ...cur.roundScores, [tId]: currentScore - 250 };
          cur.guessedLetters = [...cur.guessedLetters, normVowel];

          const check = checkLetterInSecretPhrase(p.secretPhrase, normVowel, p.revealedIndices);
          if (check.count > 0) {
            p.revealedIndices = check.newRevealedIndices;
            if (isPuzzleFullyRevealed(p.secretPhrase, p.revealedIndices)) {
              cur.phase = "ROUND_RECAP";
              cur.lastActionMessage = `🎉 Tuyệt vời! Đội ${teamName} đã mua nguyên âm "${normVowel}" và giải mã trọn vẹn ô chữ: "${p.secretPhrase}"!`;
              if (!cur.permanentScores) cur.permanentScores = {};
              cur.permanentScores[tId] = (cur.permanentScores[tId] || 0) + (cur.roundScores[tId] || 0);
            } else {
              cur.phase = "SPIN_WAITING";
              const noMore = checkNoMoreConsonants(p.secretPhrase, p.revealedIndices, "ENGLISH");
              cur.noMoreConsonants = noMore;
              if (noMore) {
                cur.lastActionMessage = `🛒 Mua nguyên âm thành công! Có ${check.count} chữ "${normVowel}" (-250đ). (🔔 NO MORE CONSONANTS: Bạn chỉ có thể Mua tiếp nguyên âm hoặc Đoán ô chữ!)`;
              } else {
                cur.lastActionMessage = `🛒 Mua nguyên âm thành công! Có ${check.count} chữ "${normVowel}" (-250đ). Mời Đội ${teamName} tiếp tục quay nón, mua tiếp nguyên âm hoặc Giải ô chữ!`;
              }
            }
          } else {
            const eligibleTeams = prev.teams.filter(
              (t) =>
                !(cur.disqualifiedTeamIdsInRound || []).includes(t.id) &&
                !(cur.round3TradedTeams || []).includes(t.id)
            );
            const activeIdx = eligibleTeams.findIndex((t) => t.id === cur.currentTurnTeamId);
            const nextIdx = (activeIdx + 1) % Math.max(1, eligibleTeams.length);
            cur.currentTurnTeamId = eligibleTeams[nextIdx]?.id || "";
            cur.currentTurnTeamName = eligibleTeams[nextIdx]?.name || "";
            cur.phase = "SPIN_WAITING";
            if (cur.edition === "ENGLISH" && cur.noMoreConsonants) {
              cur.lastActionMessage = `🛒 Không có nguyên âm "${normVowel}" (-250đ)! Quyền chơi chuyển sang ${cur.currentTurnTeamName}. (🔔 NO MORE CONSONANTS: Bạn chỉ có thể Mua nguyên âm hoặc Đoán ô chữ!)`;
            } else {
              cur.lastActionMessage = `🛒 Không có nguyên âm "${normVowel}" (-250đ)! Quyền chơi chuyển sang ${cur.currentTurnTeamName}.`;
            }
          }
          const nextRoom = { ...prev, magicWheelState: cur };
          roomStateRef.current = nextRoom;
          syncToIframes({ roomState: nextRoom });
          return nextRoom;
        });
      } else if (e.data?.type === "MAGIC_WHEEL_SET_EDITION") {
        if (!isOfflineSandbox && adminSocketRef.current?.connected) {
          return;
        }
        const edition = (e.data.edition === "ENGLISH" ? "ENGLISH" : "VIETNAMESE") as "VIETNAMESE" | "ENGLISH";
        setRoomState((prev) => {
          if (!prev) return prev;
          const teamsCount = Math.max(3, prev.teams?.length || 3);
          const curWheel: any = prev.magicWheelState || {
            subMode: (prev.config as any)?.magicWheelSubMode || "WORD_PUZZLE",
            edition,
            englishPreset: (prev.config as any)?.magicWheelEnglishPreset || "RANDOM_MIX",
            blackoutGuessedLetters: (prev.config as any)?.magicWheelBlackoutGuessedLetters !== false,
            operationMode: (prev.config as any)?.magicWheelOperationMode === "HOST_ASSISTED" ? "HOST_ASSISTED" : "SELF_SERVICE",
            boardStage: "EMPTY_56",
            sectors: generateMagicWheelSectors(1, "TOSS_UP_1", edition),
            currentTurnTeamId: prev.teams[0]?.id || "",
            currentTurnTeamName: prev.teams[0]?.name || "",
            currentRound: 1,
            maxRounds: 8,
            roundStage: "TOSS_UP_1",
            mainRoundNumber: 0,
            totalMainRounds: teamsCount,
            round1StarterTeamId: prev.teams[0]?.id || "",
            puzzles: [],
            currentPuzzle: undefined,
            isSpinning: false,
            spinPower: 50,
            targetRotationDegrees: 0,
            guessedLetters: [],
            wrongGuessesCount: {},
            freeSpinCount: {},
            roundScores: {},
            disqualifiedTeamIdsInRound: [],
            consecutiveWrongGuesses: {},
            pendingSpecialAction: "NONE",
            phase: "TOSS_UP_READY",
            lastActionMessage: edition === "ENGLISH" ? "Welcome to Wheel of Fortune!" : "Chào mừng đến với Vòng Quay Trí Tuệ!",
          };
          const hasCustomPuzzles = Boolean((prev.config as any)?.magicWheelPuzzles?.length);
          const activePuzzles = hasCustomPuzzles
            ? (curWheel.puzzles?.length ? curWheel.puzzles : buildMagicWheelMatchPuzzles(teamsCount, (prev.config as any)?.magicWheelPuzzles, edition, curWheel.englishPreset || "RANDOM_MIX"))
            : buildMagicWheelMatchPuzzles(teamsCount, undefined, edition, curWheel.englishPreset || "RANDOM_MIX");

          const updatedWheel: any = {
            ...curWheel,
            edition,
            sectors: generateMagicWheelSectors(curWheel.currentRound || 1, curWheel.roundStage || "TOSS_UP_1", edition),
            puzzles: activePuzzles,
            currentPuzzle: activePuzzles[0] || curWheel.currentPuzzle,
            maxRounds: activePuzzles.length,
            currentTurnTeamId: curWheel.currentTurnTeamId || prev.teams[0]?.id || "",
            currentTurnTeamName: curWheel.currentTurnTeamName || prev.teams[0]?.name || "",
            round1StarterTeamId: curWheel.round1StarterTeamId || prev.teams[0]?.id || "",
          };
          const updatedConfig = { ...(prev.config as any), magicWheelEdition: edition };
          const nextRoom = { ...prev, config: updatedConfig, magicWheelState: updatedWheel };
          roomStateRef.current = nextRoom;
          syncToIframes({ roomState: nextRoom, magicWheelState: updatedWheel });
          return nextRoom;
        });
      } else if (e.data?.type === "MAGIC_WHEEL_SET_ENGLISH_PRESET") {
        const preset = e.data.preset as any;
        setRoomState((prev) => {
          if (!prev) return prev;
          const teamsCount = Math.max(3, prev.teams?.length || 3);
          const curWheel: any = prev.magicWheelState || {
            subMode: (prev.config as any)?.magicWheelSubMode || "WORD_PUZZLE",
            edition: "ENGLISH",
            englishPreset: preset,
            blackoutGuessedLetters: (prev.config as any)?.magicWheelBlackoutGuessedLetters !== false,
            operationMode: (prev.config as any)?.magicWheelOperationMode === "HOST_ASSISTED" ? "HOST_ASSISTED" : "SELF_SERVICE",
            boardStage: "EMPTY_56",
            sectors: generateMagicWheelSectors(1, "TOSS_UP_1", "ENGLISH"),
            currentTurnTeamId: prev.teams[0]?.id || "",
            currentTurnTeamName: prev.teams[0]?.name || "",
            currentRound: 1,
            maxRounds: 8,
            roundStage: "TOSS_UP_1",
            mainRoundNumber: 0,
            totalMainRounds: teamsCount,
            round1StarterTeamId: prev.teams[0]?.id || "",
            puzzles: [],
            currentPuzzle: undefined,
            isSpinning: false,
            spinPower: 50,
            targetRotationDegrees: 0,
            guessedLetters: [],
            wrongGuessesCount: {},
            freeSpinCount: {},
            roundScores: {},
            disqualifiedTeamIdsInRound: [],
            consecutiveWrongGuesses: {},
            pendingSpecialAction: "NONE",
            phase: "TOSS_UP_READY",
            lastActionMessage: "Welcome to Wheel of Fortune!",
          };
          const hasCustomPuzzles = Boolean((prev.config as any)?.magicWheelPuzzles?.length);
          const activePuzzles = hasCustomPuzzles
            ? (curWheel.puzzles?.length ? curWheel.puzzles : buildMagicWheelMatchPuzzles(teamsCount, (prev.config as any)?.magicWheelPuzzles, "ENGLISH", preset))
            : buildMagicWheelMatchPuzzles(teamsCount, undefined, "ENGLISH", preset);

          const updatedWheel: any = {
            ...curWheel,
            edition: "ENGLISH",
            englishPreset: preset,
            sectors: generateMagicWheelSectors(1, curWheel.roundStage || "TOSS_UP_1", "ENGLISH"),
            puzzles: activePuzzles,
            currentPuzzle: curWheel.currentPuzzle || activePuzzles[0],
            maxRounds: activePuzzles.length,
          };
          const updatedConfig = { ...(prev.config as any), magicWheelEdition: "ENGLISH", magicWheelEnglishPreset: preset };
          const nextRoom = { ...prev, config: updatedConfig, magicWheelState: updatedWheel };
          roomStateRef.current = nextRoom;
          syncToIframes({ roomState: nextRoom, magicWheelState: updatedWheel });
          return nextRoom;
        });
      } else if (e.data?.type === "MAGIC_WHEEL_SET_BLACKOUT_GUESSED") {
        const { enabled } = e.data;
        setRoomState((prev) => {
          if (!prev || !prev.magicWheelState) return prev;
          const cur = { ...prev.magicWheelState, blackoutGuessedLetters: enabled };
          const nextRoom = { ...prev, magicWheelState: cur };
          roomStateRef.current = nextRoom;
          syncToIframes({ roomState: nextRoom });
          return nextRoom;
        });
      } else if (e.data?.type === "MAGIC_WHEEL_USE_FREE_SPIN") {
        const { use } = e.data;
        setRoomState((prev) => {
          if (!prev || !prev.magicWheelState || prev.magicWheelState.phase !== "FREE_SPIN_CHOICE") return prev;
          const cur = { ...prev.magicWheelState };
          const tId = cur.currentTurnTeamId;
          const teamName = cur.currentTurnTeamName;
          const eligibleTeams = prev.teams.filter(
            (t) =>
              !(cur.disqualifiedTeamIdsInRound || []).includes(t.id) &&
              !(cur.round3TradedTeams || []).includes(t.id)
          );

          if (use && (cur.freeSpinCount[tId] || 0) > 0) {
            cur.freeSpinCount = { ...cur.freeSpinCount, [tId]: cur.freeSpinCount[tId] - 1 };
            cur.phase = "SPIN_WAITING";
            if (cur.edition === "ENGLISH") {
              cur.mustSpinOnly = true;
              cur.lastActionMessage = `🎟️ Đội ${teamName} đã dùng 1 Thẻ Free Spin! Ở bản Anh, bạn BẮT BUỘC PHẢI QUAY NÓN ở lượt được thêm này (chưa được đoán ô chữ ngay)!`;
            } else {
              cur.mustSpinOnly = false;
              cur.lastActionMessage = `🎟️ Đội ${teamName} đã dùng 1 Lượt Thêm! Bạn được giữ quyền chơi và có thể tiếp tục Quay nón HOẶC Đoán ô chữ!`;
            }
          } else {
            cur.mustSpinOnly = false;
            const activeIdx = eligibleTeams.findIndex((t) => t.id === cur.currentTurnTeamId);
            const nextIdx = (activeIdx + 1) % Math.max(1, eligibleTeams.length);
            cur.currentTurnTeamId = eligibleTeams[nextIdx]?.id || "";
            cur.currentTurnTeamName = eligibleTeams[nextIdx]?.name || "";
            cur.phase = "SPIN_WAITING";
            cur.lastActionMessage = `Đội ${teamName} quyết định giữ lại Thẻ Free Spin. Quyền chơi chuyển sang ${cur.currentTurnTeamName}.`;
          }
          const nextRoom = { ...prev, magicWheelState: cur };
          roomStateRef.current = nextRoom;
          syncToIframes({ roomState: nextRoom });
          return nextRoom;
        });
      } else if (e.data?.type === "MAGIC_WHEEL_TRADE_DECIDE") {
        const { trade } = e.data;
        setRoomState((prev) => {
          if (!prev || !prev.magicWheelState || prev.magicWheelState.phase !== "TRADE_CHOICE") return prev;
          const cur = { ...prev.magicWheelState };
          const tId = cur.currentTurnTeamId;
          const teamName = cur.currentTurnTeamName;
          if (!cur.round3TradedTeams) cur.round3TradedTeams = [];
          if (!cur.round3ForbiddenSolveTeams) cur.round3ForbiddenSolveTeams = [];

          if (trade) {
            cur.round3TradedTeams.push(tId);
            if (!cur.disqualifiedTeamIdsInRound) cur.disqualifiedTeamIdsInRound = [];
            if (!cur.disqualifiedTeamIdsInRound.includes(tId)) {
              cur.disqualifiedTeamIdsInRound.push(tId);
            }
            const eligibleTeams = prev.teams.filter(
              (t) =>
                !cur.disqualifiedTeamIdsInRound.includes(t.id) &&
                !(cur.round3TradedTeams || []).includes(t.id)
            );
            if (eligibleTeams.length > 0) {
              cur.currentTurnTeamId = eligibleTeams[0].id;
              cur.currentTurnTeamName = eligibleTeams[0].name;
              cur.phase = "SPIN_WAITING";
              cur.lastActionMessage = `🎁 Đội ${teamName} đã chọn ĐỔI và kết thúc Vòng 3! Lượt chơi chuyển sang ${cur.currentTurnTeamName}.`;
            } else {
              cur.phase = "ROUND_RECAP";
              cur.lastActionMessage = `Tất cả các đội đã dừng cuộc chơi trong vòng 3!`;
            }
          } else {
            if (!cur.round3ForbiddenSolveTeams.includes(tId)) {
              cur.round3ForbiddenSolveTeams.push(tId);
            }
            cur.phase = "SPIN_WAITING";
            cur.lastActionMessage = `Đội ${teamName} chọn KHÔNG ĐỔI! Tiếp tục quay và lật mở từng chữ cho đến ô cuối cùng.`;
          }
          const nextRoom = { ...prev, magicWheelState: cur };
          roomStateRef.current = nextRoom;
          syncToIframes({ roomState: nextRoom });
          return nextRoom;
        });
      } else if (e.data?.type === "MAGIC_WHEEL_SOLVE_PUZZLE") {
        const { answer } = e.data;
        setRoomState((prev) => {
          if (!prev || !prev.magicWheelState || !prev.magicWheelState.currentPuzzle) return prev;
          const cur = { ...prev.magicWheelState };
          if (cur.edition === "ENGLISH" && cur.mustSpinOnly) return prev;
          const p = { ...prev.magicWheelState.currentPuzzle };
          cur.currentPuzzle = p;
          const tId = cur.tossUpBuzzedTeamId || cur.currentTurnTeamId;
          const teamObj = prev.teams.find((t) => t.id === tId);
          const teamName = teamObj?.name || cur.currentTurnTeamName;
          const isCorrect = matchWholeSecretPhrase(p.secretPhrase, answer);
          cur.lastSolveAttemptText = answer;

          // Vòng Đoán Nhanh 1 & 2
          if (cur.roundStage === "TOSS_UP_1" || cur.roundStage === "TOSS_UP_2") {
            if (isCorrect) {
              if (magicWheelTossUpIntervalRef.current) {
                clearInterval(magicWheelTossUpIntervalRef.current);
                magicWheelTossUpIntervalRef.current = null;
              }
              if (magicWheelTossUpFirstTimerRef.current) {
                clearTimeout(magicWheelTossUpFirstTimerRef.current);
                magicWheelTossUpFirstTimerRef.current = null;
              }
              p.revealedIndices = Array.from({ length: p.secretPhrase.length }, (_, i) => i);
              const bonusPts = cur.roundStage === "TOSS_UP_1" ? 500 : 1000;
              const perm = { ...(cur.permanentScores || {}) };
              perm[tId] = (perm[tId] || 0) + bonusPts;
              cur.permanentScores = perm;
              cur.roundScores = { ...cur.roundScores, [tId]: bonusPts };
              if (cur.roundStage === "TOSS_UP_2") {
                cur.mainRound1StarterTeamId = tId;
                cur.currentTurnTeamId = tId;
                cur.currentTurnTeamName = teamName;
              }
              cur.tossUpBuzzedTeamId = undefined;
              cur.tossUpBuzzedTeamName = undefined;
              cur.phase = "ROUND_RECAP";
              cur.lastAwardedPoints = bonusPts;
              cur.lastSolveFeedback = {
                teamId: tId,
                teamName,
                guess: answer,
                isCorrect: true,
                pointsAwarded: bonusPts,
                correctPhrase: p.secretPhrase,
                timestamp: Date.now(),
              };
              if (cur.tieBreakerPending) {
                cur.tieBreakerPending = false;
                cur.specialFinalTeamId = tId;
                cur.specialFinalTeamName = teamName;
                cur.lastActionMessage = `🏆 ĐỘI ${teamName} ĐÃ GIẢI ĐÚNG Ô CHỮ PHỤ VÀ GIÀNH TẤM VÉ DUY NHẤT BƯỚC VÀO VÒNG ĐẶC BIỆT!`;
              } else {
                cur.lastActionMessage =
                  cur.roundStage === "TOSS_UP_1"
                    ? `⚡ CHÍNH XÁC! Đội ${teamName} giải đúng Ô chữ Đoán Nhanh 1 ("${p.secretPhrase}") và nhận ngay +500 điểm thưởng!`
                    : `⚡ XUẤT SẮC! Đội ${teamName} giải đúng Ô chữ Đoán Nhanh 2 ("${p.secretPhrase}", +1.000đ) và giành quyền QUAY ĐẦU TIÊN ở Vòng Chính 1!`;
              }
              const updatedTeams = prev.teams.map((t) =>
                t.id === tId ? { ...t, score: (t.score || 0) + bonusPts } : t
              );
              const nextRoom = { ...prev, teams: updatedTeams, magicWheelState: cur };
              roomStateRef.current = nextRoom;
              syncToIframes({ roomState: nextRoom });
              return nextRoom;
            } else {
              if (!cur.tossUpWrongTeamIds) cur.tossUpWrongTeamIds = [];
              if (!cur.tossUpWrongTeamIds.includes(tId)) {
                cur.tossUpWrongTeamIds.push(tId);
              }
              cur.tossUpBuzzedTeamId = undefined;
              cur.tossUpBuzzedTeamName = undefined;
              cur.tossUpAnswerEndsAt = undefined;
              cur.lastSolveFeedback = {
                teamId: tId,
                teamName,
                guess: answer,
                isCorrect: false,
                timestamp: Date.now(),
              };

              const allFailed = cur.tossUpWrongTeamIds.length >= prev.teams.length;
              if (allFailed) {
                if (magicWheelTossUpIntervalRef.current) {
                  clearInterval(magicWheelTossUpIntervalRef.current);
                  magicWheelTossUpIntervalRef.current = null;
                }
                if (magicWheelTossUpFirstTimerRef.current) {
                  clearTimeout(magicWheelTossUpFirstTimerRef.current);
                  magicWheelTossUpFirstTimerRef.current = null;
                }
                p.revealedIndices = Array.from({ length: p.secretPhrase.length }, (_, i) => i);
                cur.phase = "ROUND_RECAP";
                cur.lastActionMessage = `❌ Tất cả các đội đều đã trả lời sai trong Vòng Đoán Nhanh! Đáp án chính xác là: "${p.secretPhrase}"!`;
              } else {
                cur.phase = "TOSS_UP_REVEALING";
                cur.lastActionMessage = `❌ Đáp án "${answer}" của ${teamName} chưa chính xác! Các chữ cái tiếp tục mở (0,75s/ô) — Mời các đội còn lại bấm chuông!`;
                // Resume authoritative 750ms interval directly ONLY in offline sandbox (server runs interval in online mode)
                if (magicWheelTossUpIntervalRef.current) clearInterval(magicWheelTossUpIntervalRef.current);
                if (isOfflineSandbox) {
                  magicWheelTossUpIntervalRef.current = setInterval(() => {
                    setRoomState((rPrev) => {
                      if (!rPrev || !rPrev.magicWheelState?.currentPuzzle) {
                        if (magicWheelTossUpIntervalRef.current) clearInterval(magicWheelTossUpIntervalRef.current);
                        return rPrev;
                      }
                      if (rPrev.magicWheelState.phase !== "TOSS_UP_REVEALING" && rPrev.magicWheelState.phase !== "TOSS_UP_RUNNING") {
                        if (magicWheelTossUpIntervalRef.current) clearInterval(magicWheelTossUpIntervalRef.current);
                        return rPrev;
                      }
                      const rCur = { ...rPrev.magicWheelState };
                      const rP = { ...rCur.currentPuzzle! };
                      rCur.currentPuzzle = rP;
                      const rOrder = rCur.tossUpRevealOrder || [];
                      const rNextIdx = rOrder.find((idx) => !rP.revealedIndices.includes(idx));
                      if (rNextIdx === undefined) {
                        if (magicWheelTossUpIntervalRef.current) clearInterval(magicWheelTossUpIntervalRef.current);
                        rCur.mustSolveWithTones = true;
                        rCur.lastActionMessage = `⚡ Tất cả chữ cái gốc đã lộ diện! Đội nào bấm chuông và gõ đúng dấu thanh nhanh nhất sẽ chiến thắng!`;
                        const rNextRoom = { ...rPrev, magicWheelState: rCur };
                        roomStateRef.current = rNextRoom;
                        syncToIframes({ roomState: rNextRoom });
                        return rNextRoom;
                      }
                      rP.revealedIndices = [...rP.revealedIndices, rNextIdx];
                      if (isPuzzleFullyRevealed(rP.secretPhrase, rP.revealedIndices)) {
                        rCur.mustSolveWithTones = true;
                        rCur.lastActionMessage = `⚡ Tất cả chữ cái gốc đã lộ diện! Đội nào bấm chuông và gõ đúng dấu thanh nhanh nhất sẽ chiến thắng!`;
                      }
                      const rNextRoom = { ...rPrev, magicWheelState: rCur };
                      roomStateRef.current = rNextRoom;
                      syncToIframes({ roomState: rNextRoom });
                      return rNextRoom;
                    });
                  }, 750);
                }
              }
              const nextRoom = { ...prev, magicWheelState: cur };
              roomStateRef.current = nextRoom;
              syncToIframes({ roomState: nextRoom });
              return nextRoom;
            }
          }

          // Vòng Đặc Biệt (SPECIAL_FINAL)
          if (cur.roundStage === "SPECIAL_FINAL") {
            if (isCorrect) {
              p.revealedIndices = Array.from({ length: p.secretPhrase.length }, (_, i) => i);
              cur.mustSolveWithTones = false;
              if (cur.specialFinalChoiceOrder === "SOLVE_FIRST" && !cur.specialEnvelopePrize) {
                cur.phase = "SPIN_WAITING";
                cur.sectors = generateSpecialRoundWheelSectors();
                cur.lastSolveFeedback = {
                  teamId: tId,
                  teamName,
                  guess: answer,
                  isCorrect: true,
                  correctPhrase: p.secretPhrase,
                  timestamp: Date.now(),
                };
                cur.lastActionMessage = `🎉 TUYỆT VỜI! Đội ${teamName} đã giải đúng Ô Chữ Đặc Biệt ("${p.secretPhrase}")! Bây giờ mời bạn QUAY NÓN để mở Phong bì Giải Thưởng Chung Cuộc!`;
                const nextRoom = { ...prev, magicWheelState: cur };
                roomStateRef.current = nextRoom;
                syncToIframes({ roomState: nextRoom });
                return nextRoom;
              } else {
                const prizeVal = cur.specialEnvelopePrize?.value || 10000;
                const perm = { ...(cur.permanentScores || {}) };
                perm[tId] = (perm[tId] || 0) + prizeVal;
                cur.permanentScores = perm;
                cur.phase = "ROUND_RECAP";
                cur.lastAwardedPoints = prizeVal;
                cur.lastSolveFeedback = {
                  teamId: tId,
                  teamName,
                  guess: answer,
                  isCorrect: true,
                  pointsAwarded: prizeVal,
                  correctPhrase: p.secretPhrase,
                  timestamp: Date.now(),
                };
                cur.lastActionMessage = `🏆 CHÚC MỪNG NHÀ VÔ ĐỊCH ${teamName}! Giải chính xác Ô Chữ Đặc Biệt ("${p.secretPhrase}") và nhận giải thưởng +${prizeVal.toLocaleString()}đ!`;
                const updatedTeams = prev.teams.map((t) =>
                  t.id === tId ? { ...t, score: (t.score || 0) + prizeVal } : t
                );
                const nextRoom = { ...prev, teams: updatedTeams, magicWheelState: cur };
                roomStateRef.current = nextRoom;
                syncToIframes({ roomState: nextRoom });
                return nextRoom;
              }
            } else {
              // Trong Vòng Đặc Biệt người chơi được gõ liên tục trong thời gian quy định
              cur.lastSolveFeedback = {
                teamId: tId,
                teamName,
                guess: answer,
                isCorrect: false,
                timestamp: Date.now(),
              };
              cur.lastActionMessage = `Chưa chính xác ("${answer}")! Bạn vẫn có thể tiếp tục gõ đáp án khác trong thời gian quy định!`;
              const nextRoom = { ...prev, magicWheelState: cur };
              roomStateRef.current = nextRoom;
              syncToIframes({ roomState: nextRoom });
              return nextRoom;
            }
          }

          // Vòng Chính 1..N (Mỗi đội chỉ có duy nhất 1 lượt Giải Ô Chữ mỗi vòng — sai là dừng cuộc chơi ở vòng đó!)
          if ((cur.roundEliminatedTeamIds || []).includes(tId)) {
            return prev;
          }

          if (isCorrect) {
            p.revealedIndices = Array.from({ length: p.secretPhrase.length }, (_, i) => i);
            cur.mustSolveWithTones = false;
            cur.expressTrainActive = false;
            const roundPts = Math.max(500, cur.roundScores[tId] || 0);
            const jackpotBonus =
              cur.pendingSpecialAction === "JACKPOT" || cur.selectedSector?.type === "JACKPOT"
                ? cur.jackpotPool || 2000
                : 0;
            const totalWon = roundPts + jackpotBonus;
            cur.roundScores = { ...cur.roundScores, [tId]: totalWon };
            const perm = { ...(cur.permanentScores || {}) };
            perm[tId] = (perm[tId] || 0) + totalWon;
            cur.permanentScores = perm;
            cur.phase = "ROUND_RECAP";
            cur.lastAwardedPoints = totalWon;
            cur.lastSolveFeedback = {
              teamId: tId,
              teamName,
              guess: answer,
              isCorrect: true,
              pointsAwarded: totalWon,
              correctPhrase: p.secretPhrase,
              timestamp: Date.now(),
            };
            cur.lastActionMessage = generateFlexibleMCCommentary({
              event: "SOLVE_WIN",
              teamName,
              earnedPoints: totalWon,
            });
            const updatedTeams = prev.teams.map((t) =>
              t.id === tId ? { ...t, score: (t.score || 0) + totalWon } : t
            );
            const nextRoom = { ...prev, teams: updatedTeams, magicWheelState: cur };
            roomStateRef.current = nextRoom;
            syncToIframes({ roomState: nextRoom });
            return nextRoom;
          } else if (cur.edition === "ENGLISH") {
            // Luật Anh: Đoán giải ô chữ sai chỉ bị mất lượt, KHÔNG bị loại, GIỮ NGUYÊN điểm vòng!
            cur.expressTrainActive = false;
            const activeIdx = prev.teams.findIndex((t) => t.id === cur.currentTurnTeamId);
            const nextIdx = (activeIdx + 1) % prev.teams.length;
            cur.currentTurnTeamId = prev.teams[nextIdx]?.id || "";
            cur.currentTurnTeamName = prev.teams[nextIdx]?.name || "";
            cur.phase = "SPIN_WAITING";
            cur.lastActionMessage = `❌ Đáp án "${answer}" chưa chính xác! Theo luật Anh, Đội ${teamName} chỉ bị mất lượt (không bị loại và giữ nguyên điểm vòng). Chuyển lượt sang Đội ${cur.currentTurnTeamName}!`;
            cur.lastSolveFeedback = {
              teamId: tId,
              teamName,
              guess: answer,
              isCorrect: false,
              eliminatedFromRound: false,
              allTeamsEliminated: false,
              timestamp: Date.now(),
            };
            const nextRoom = { ...prev, magicWheelState: cur };
            roomStateRef.current = nextRoom;
            syncToIframes({ roomState: nextRoom });
            return nextRoom;
          } else {
            // Luật Việt: Bị loại khỏi vòng chơi ngay lập tức
            cur.expressTrainActive = false;
            const elimList = Array.from(new Set([...(cur.roundEliminatedTeamIds || []), tId]));
            const disqList = Array.from(new Set([...(cur.disqualifiedTeamIdsInRound || []), tId]));
            cur.roundEliminatedTeamIds = elimList;
            cur.disqualifiedTeamIdsInRound = disqList;
            cur.consecutiveWrongGuesses = { ...cur.consecutiveWrongGuesses, [tId]: 3 };
            cur.wrongGuessesCount = { ...cur.wrongGuessesCount, [tId]: 3 };
            cur.roundScores = { ...cur.roundScores, [tId]: 0 };

            const remaining = prev.teams.filter(
              (t) =>
                !disqList.includes(t.id) &&
                !elimList.includes(t.id) &&
                !(cur.round3TradedTeams || []).includes(t.id)
            );
            const allEliminated = remaining.length === 0;
            if (remaining.length > 0) {
              const activeIdx = remaining.findIndex((t) => t.id === cur.currentTurnTeamId);
              const nextIdx = (activeIdx + 1) % remaining.length;
              cur.currentTurnTeamId = remaining[nextIdx]?.id || "";
              cur.currentTurnTeamName = remaining[nextIdx]?.name || "";
              cur.phase = "SPIN_WAITING";
              cur.lastActionMessage = `❌ Đáp án "${answer}" chưa chính xác! Đội ${teamName} đã hết quyền thi đấu trong vòng này (mỗi đội chỉ có 1 lượt Giải Ô Chữ). Chuyển lượt sang Đội ${cur.currentTurnTeamName}!`;
            } else {
              p.revealedIndices = Array.from({ length: p.secretPhrase.length }, (_, i) => i);
              cur.phase = "ROUND_RECAP";
              cur.lastActionMessage = `❌ Đáp án "${answer}" chưa chính xác! Tất cả các đội đã hết lượt Giải Ô Chữ trong vòng này. Đáp án đúng là: "${p.secretPhrase}"!`;
            }
            cur.lastSolveFeedback = {
              teamId: tId,
              teamName,
              guess: answer,
              isCorrect: false,
              eliminatedFromRound: true,
              allTeamsEliminated: allEliminated,
              correctPhrase: allEliminated ? p.secretPhrase : undefined,
              timestamp: Date.now(),
            };
            const nextRoom = { ...prev, magicWheelState: cur };
            roomStateRef.current = nextRoom;
            syncToIframes({ roomState: nextRoom });
            return nextRoom;
          }
        });
      } else if (e.data?.type === "MAGIC_WHEEL_LUCKY_PICK") {
        const { index } = e.data;
        setRoomState((prev) => {
          if (!prev || !prev.magicWheelState || !prev.magicWheelState.currentPuzzle) return prev;
          const cur = { ...prev.magicWheelState };
          const p = { ...prev.magicWheelState.currentPuzzle };
          cur.currentPuzzle = p;
          if (index >= 0 && index < p.secretPhrase.length && !p.revealedIndices.includes(index)) {
            p.revealedIndices = [...p.revealedIndices, index];
            const baseChar = normalizeVietnameseBaseLetter(p.secretPhrase[index]);
            if ( isPuzzleFullyRevealed(p.secretPhrase, p.revealedIndices) ) {
              cur.mustSolveWithTones = true;
              cur.phase = "SPIN_WAITING";
              cur.lastActionMessage = `🍀 Ô May Mắn đã mở chữ "${baseChar}"! Toàn bộ chữ cái gốc đã lộ diện — mời Đội ${cur.currentTurnTeamName} bấm GIẢI Ô CHỮ chính xác từng dấu thanh!`;
            } else {
              cur.phase = "SPIN_WAITING";
              cur.lastActionMessage = `🍀 Ô May Mắn đã lật mở vị trí #${index + 1} (chữ "${baseChar}")! Mời Đội ${cur.currentTurnTeamName} quay tiếp.`;
            }
          }
          const nextRoom = { ...prev, magicWheelState: cur };
          roomStateRef.current = nextRoom;
          syncToIframes({ roomState: nextRoom });
          return nextRoom;
        });
      } else if (e.data?.type === "MAGIC_WHEEL_MYSTERY_DECIDE") {
        const { openMystery } = e.data;
        setRoomState((prev) => {
          if (!prev || !prev.magicWheelState) return prev;
          const cur = { ...prev.magicWheelState };
          const tId = cur.currentTurnTeamId;
          const teamName = cur.currentTurnTeamName;
          const currentSector = cur.selectedSector || cur.sectors[cur.selectedSectorIndex ?? -1];
          const basePts = currentSector?.basePoints || (currentSector?.id === 13 ? 100 : 200);
          const is3M = currentSector?.mysteryContent ? currentSector.mysteryContent === "PRIZE_3M" : Math.random() >= 0.5;
          let updatedTeams = prev.teams;

          if (openMystery) {
            if (currentSector) {
              const sIdx = cur.sectors.findIndex((s) => s.id === currentSector.id);
              if (sIdx !== -1) {
                const orig = BASE_24_SECTORS.find((b) => b.id === currentSector.id) || {
                  id: currentSector.id,
                  label: String(basePts),
                  type: "POINTS" as const,
                  value: basePts,
                  color: basePts === 100 ? "#16a34a" : "#059669",
                  textColor: "#ffffff",
                };
                cur.sectors = cur.sectors.map((sec, idx) => (idx === sIdx ? { ...orig } : sec));
              }
            }

            if (is3M) {
              const prizeCash = { ...(cur.prizeCash || {}) };
              prizeCash[tId] = (prizeCash[tId] || 0) + 3000;
              cur.prizeCash = prizeCash;
              cur.phase = "ACTION_INPUT";
              cur.pendingSpecialAction = "POINTS";
              cur.lastActionMessage = `🎉 CHÚC MỪNG! Mặt sau ô Bí Mật là 3.000.000 VNĐ tiền thưởng vĩnh viễn! (Không tính vào kết quả xét đội vào Vòng Đặc Biệt). Mời Đội ${teamName} gọi chữ cái!`;
            } else {
              cur.roundScores = { ...cur.roundScores, [tId]: 0 };
              const eligibleTeams = prev.teams.filter(
                (t) =>
                  !(cur.disqualifiedTeamIdsInRound || []).includes(t.id) &&
                  !(cur.round3TradedTeams || []).includes(t.id)
              );
              if (eligibleTeams.length > 0) {
                const activeIdx = eligibleTeams.findIndex((t) => t.id === cur.currentTurnTeamId);
                const nextIdx = (activeIdx + 1) % eligibleTeams.length;
                cur.currentTurnTeamId = eligibleTeams[nextIdx]?.id || "";
                cur.currentTurnTeamName = eligibleTeams[nextIdx]?.name || "";
              }
              cur.phase = "SPIN_WAITING";
              cur.lastActionMessage = `💥 ÔI KHÔNG! Mặt sau ô Bí Mật là MẤT ĐIỂM! Đội ${teamName} mất toàn bộ điểm vòng 2! Chuyển lượt sang ${cur.currentTurnTeamName}.`;
            }
          } else {
            if (currentSector) {
              currentSector.value = 1000;
            }
            cur.phase = "ACTION_INPUT";
            cur.pendingSpecialAction = "POINTS";
            cur.lastActionMessage = `Đội ${teamName} chọn AN TOÀN! Nhận 1.000đ x số chữ cái đoán đúng. Mời gọi chữ cái!`;
          }
          const nextRoom = { ...prev, teams: updatedTeams, magicWheelState: cur };
          roomStateRef.current = nextRoom;
          syncToIframes({ roomState: nextRoom });
          return nextRoom;
        });
      } else if (e.data?.type === "MAGIC_WHEEL_FORCE_PHASE") {
        setRoomState((prev) => {
          if (!prev || !prev.magicWheelState) return prev;
          const cur = { ...prev.magicWheelState, phase: e.data.phase || "ACTION_INPUT" };
          if (e.data.selectedSector) cur.selectedSector = e.data.selectedSector;
          if (e.data.lastActionMessage) cur.lastActionMessage = e.data.lastActionMessage;
          const nextRoom = { ...prev, magicWheelState: cur };
          roomStateRef.current = nextRoom;
          syncToIframes({ roomState: nextRoom });
          return nextRoom;
        });
      } else if (e.data?.type === "MAGIC_WHEEL_REWARD_SELECT") {
        const { cardIndex, rewardType, points, cardType, cardId } = e.data;
        setRoomState((prev) => {
          if (!prev || !prev.magicWheelState) return prev;
          const cur = { ...prev.magicWheelState };
          const tId = cur.currentTurnTeamId;
          const teamName = cur.currentTurnTeamName;
          const perm = { ...(cur.permanentScores || {}) };
          const shields = { ...(cur.teamShields || {}) };
          const freeSpins = { ...(cur.freeSpinCount || {}) };
          const cardNum = cardIndex !== undefined ? cardIndex + 1 : 1;
          let updatedTeams = prev.teams;

          if (rewardType === "POINTS") {
            const pts = points || 500;
            cur.roundScores = { ...cur.roundScores, [tId]: (cur.roundScores[tId] || 0) + pts };
            cur.lastActionMessage = `🎁 Đội ${teamName} bốc được lá thăm #${cardNum}: Nhận ngay +${pts} điểm vòng!`;
          } else if (rewardType === "FREE_SPIN") {
            freeSpins[tId] = (freeSpins[tId] || 0) + 1;
            cur.lastActionMessage = `🎟️ Đội ${teamName} bốc được lá thăm #${cardNum}: Nhận 1 Thẻ Thêm Lượt bảo lưu!`;
          } else if (rewardType === "JACKPOT_LETTER") {
            const pts = points || 3000;
            cur.roundScores = { ...cur.roundScores, [tId]: (cur.roundScores[tId] || 0) + pts };
            if (cur.currentPuzzle) {
              const p = { ...cur.currentPuzzle };
              cur.currentPuzzle = p;
              const unrevealed: number[] = [];
              for (let i = 0; i < p.secretPhrase.length; i++) {
                if (/[a-zA-Zà-ỹÀ-Ỹ]/.test(p.secretPhrase[i]) && !p.revealedIndices.includes(i)) {
                  unrevealed.push(i);
                }
              }
              if (unrevealed.length > 0) {
                const luckyIdx = unrevealed[Math.floor(Math.random() * unrevealed.length)];
                p.revealedIndices = [...p.revealedIndices, luckyIdx];
                const baseChar = normalizeVietnameseBaseLetter(p.secretPhrase[luckyIdx]);
                if (isPuzzleFullyRevealed(p.secretPhrase, p.revealedIndices)) {
                  cur.mustSolveWithTones = true;
                }
                cur.lastActionMessage = `⭐ Đội ${teamName} bốc trúng SIÊU PHẦN THƯỞNG lá thăm #${cardNum}: +${pts} điểm VÀ mở chữ "${baseChar}"!`;
              } else {
                cur.lastActionMessage = `⭐ Đội ${teamName} bốc trúng SIÊU PHẦN THƯỞNG lá thăm #${cardNum}: +${pts} điểm!`;
              }
            } else {
              cur.lastActionMessage = `⭐ Đội ${teamName} bốc trúng SIÊU PHẦN THƯỞNG lá thăm #${cardNum}: +${pts} điểm!`;
            }
          } else if (cardType === "POINTS_1500" || cardId === "CARD_1500") {
            perm[tId] = (perm[tId] || 0) + 1500;
            updatedTeams = prev.teams.map((t) =>
              t.id === tId ? { ...t, score: (t.score || 0) + 1500 } : t
            );
            cur.lastActionMessage = `🎁 Đội ${teamName} nhận Thẻ +1.500 Điểm Vĩnh Viễn!`;
          } else if (cardType === "FREE_SPIN" || cardId === "CARD_EXTRA_TURN") {
            freeSpins[tId] = (freeSpins[tId] || 0) + 1;
            cur.lastActionMessage = `🎟️ Đội ${teamName} nhận Thẻ Thêm Lượt bảo lưu!`;
          } else if (cardType === "SHIELD" || cardId === "CARD_SHIELD") {
            shields[tId] = true;
            cur.lastActionMessage = `🛡️ Đội ${teamName} nhận Khiên Bảo Hộ chống mất điểm/mất lượt 1 lần!`;
          }
          cur.permanentScores = perm;
          cur.teamShields = shields;
          cur.freeSpinCount = freeSpins;
          cur.phase = "SPIN_WAITING";
          cur.pendingSpecialAction = "NONE";
          const nextRoom = { ...prev, teams: updatedTeams, magicWheelState: cur };
          roomStateRef.current = nextRoom;
          syncToIframes({ roomState: nextRoom });
          return nextRoom;
        });
      } else if (e.data?.type === "MAGIC_WHEEL_TRADE_DECIDE") {
        const { trade, acceptTrade, boxIndex, giftBoxId } = e.data;
        const isTradeAccepted = trade !== undefined ? trade : Boolean(acceptTrade);
        setRoomState((prev) => {
          if (!prev || !prev.magicWheelState) return prev;
          const cur = { ...prev.magicWheelState };
          const tId = cur.currentTurnTeamId;
          const teamName = cur.currentTurnTeamName;
          const eligibleTeams = prev.teams.filter(
            (t) => !(cur.disqualifiedTeamIdsInRound || []).includes(t.id)
          );
          let updatedTeams = prev.teams;

          if (isTradeAccepted) {
            const traded = [...(cur.round3TradedTeams || [])];
            if (!traded.includes(tId)) traded.push(tId);
            cur.round3TradedTeams = traded;
            const prizeCash = { ...(cur.prizeCash || {}) };
            const physicalPrizes = { ...(cur.physicalPrizes || {}) };

            if (boxIndex === 0 || giftBoxId === "BOX_A") {
              prizeCash[tId] = (prizeCash[tId] || 0) + 5000;
              cur.lastActionMessage = `🎁 [HỘP QUÀ 1] Đội ${teamName} nhận 5.000.000 VNĐ tiền mặt (Không tính vào điểm xét Vòng Đặc Biệt) và dừng chơi Vòng 3!`;
            } else if (boxIndex === 1 || giftBoxId === "BOX_B") {
              prizeCash[tId] = (prizeCash[tId] || 0) + 3000;
              cur.lastActionMessage = `🎁 [HỘP QUÀ 2] Đội ${teamName} nhận 3.000.000 VNĐ tiền mặt (Không tính vào điểm xét Vòng Đặc Biệt) và dừng chơi Vòng 3!`;
            } else if (boxIndex === 2 || giftBoxId === "BOX_C") {
              physicalPrizes[tId] = [...(physicalPrizes[tId] || []), "Nồi chiên không dầu cao cấp (trị giá 2.500.000đ)"];
              cur.lastActionMessage = `🎁 [HỘP QUÀ 3] Đội ${teamName} nhận Nồi chiên không dầu cao cấp (trị giá 2.500.000đ) và dừng chơi Vòng 3!`;
            } else {
              physicalPrizes[tId] = [...(physicalPrizes[tId] || []), "Bộ nồi Inox 5 đáy & Máy xay sinh tố đa năng (trị giá 2.000.000đ)"];
              cur.lastActionMessage = `🎁 [HỘP QUÀ 4] Đội ${teamName} nhận Bộ nồi Inox 5 đáy & Máy xay sinh tố đa năng (trị giá 2.000.000đ) và dừng chơi Vòng 3!`;
            }
            cur.prizeCash = prizeCash;
            cur.physicalPrizes = physicalPrizes;

            const remaining = eligibleTeams.filter((t) => !traded.includes(t.id));
            if (remaining.length > 0) {
              cur.currentTurnTeamId = remaining[0].id;
              cur.currentTurnTeamName = remaining[0].name;
              cur.phase = "SPIN_WAITING";
            } else {
              if (cur.currentPuzzle) {
                const p = { ...cur.currentPuzzle };
                p.revealedIndices = Array.from({ length: p.secretPhrase.length }, (_, i) => i);
                cur.currentPuzzle = p;
              }
              const phrase = cur.currentPuzzle?.secretPhrase || "";
              cur.phase = "ROUND_RECAP";
              cur.lastSolveFeedback = {
                teamId: tId,
                teamName,
                guess: phrase,
                isCorrect: true,
                pointsAwarded: 0,
                correctPhrase: phrase,
                allTeamsEliminated: true,
                timestamp: Date.now(),
              };
              cur.lastActionMessage = `🎁 Tất cả các đội đều đã nhận quà Đổi Hộp Quà ở Vòng 3! Đáp án chính xác của chương trình là: "${phrase}"!`;
            }
          } else {
            const forbidden = [...(cur.round3ForbiddenSolveTeams || [])];
            if (!forbidden.includes(tId)) forbidden.push(tId);
            cur.round3ForbiddenSolveTeams = forbidden;
            cur.phase = "SPIN_WAITING";
            cur.lastActionMessage = `Đội ${teamName} CHỌN KHÔNG ĐỔI! Đội sẽ tiếp tục quay mở ô chữ nhưng BỊ CẤM ĐOÁN Ô CHỮ cho đến khi toàn bộ chữ cái được lật mở!`;
          }

          const nextRoom = { ...prev, teams: updatedTeams, magicWheelState: cur };
          roomStateRef.current = nextRoom;
          syncToIframes({ roomState: nextRoom });
          return nextRoom;
        });
      } else if (e.data?.type === "MAGIC_WHEEL_SET_TEMPORARY_TEXT") {
        setRoomState((prev) => {
          if (!prev || !prev.magicWheelState) return prev;
          const text = (e.data.text || "").trim().slice(0, 56);
          if (!text) return prev;
          const cur = {
            ...prev.magicWheelState,
            temporaryDisplayText: text,
            temporaryDisplayActive: true,
            lastActionMessage: `📢 Bảng ô chữ đang hiển thị: "${text}"`,
          };
          const nextRoom = { ...prev, magicWheelState: cur };
          roomStateRef.current = nextRoom;
          syncToIframes({ roomState: nextRoom });
          return nextRoom;
        });
      } else if (e.data?.type === "MAGIC_WHEEL_CLEAR_TEMPORARY_TEXT") {
        setRoomState((prev) => {
          if (!prev || !prev.magicWheelState) return prev;
          const cur = {
            ...prev.magicWheelState,
            temporaryDisplayText: undefined,
            temporaryDisplayActive: false,
          };
          const nextRoom = { ...prev, magicWheelState: cur };
          roomStateRef.current = nextRoom;
          syncToIframes({ roomState: nextRoom });
          return nextRoom;
        });
      } else if (e.data?.type === "MAGIC_WHEEL_OPEN_BOARD") {
        setRoomState((prev) => {
          if (!prev || !prev.magicWheelState) return prev;
          const cur = {
            ...prev.magicWheelState,
            boardStage: "BLANK_PHRASE" as const,
            temporaryDisplayText: undefined,
            temporaryDisplayActive: false,
          };
          cur.lastActionMessage = "⭐ Quản trò mở ô chữ & chủ đề! Bảng ô chữ đang lật mở...";
          const nextRoom = { ...prev, magicWheelState: cur };
          roomStateRef.current = nextRoom;
          syncToIframes({ roomState: nextRoom });

          const secretPhrase = cur.currentPuzzle?.secretPhrase || "";
          const nonSpaceCharsCount = secretPhrase.replace(/\s+/g, "").length;
          const cutDurationMs = Math.max(1600, nonSpaceCharsCount * 125 + 600);

          setTimeout(() => {
            setRoomState((latest) => {
              if (!latest || !latest.magicWheelState) return latest;
              const readyCur = { ...latest.magicWheelState, boardStage: "READY_CLUE" as const };
              readyCur.lastActionMessage = `⭐ CHỦ ĐỀ: ${readyCur.currentPuzzle?.category || "TỔNG HỢP"} — ${readyCur.currentPuzzle?.clue || ""}`;
              const readyRoom = { ...latest, magicWheelState: readyCur };
              roomStateRef.current = readyRoom;
              syncToIframes({ roomState: readyRoom });
              return readyRoom;
            });
          }, cutDurationMs);
          return nextRoom;
        });
      } else if (e.data?.type === "MAGIC_WHEEL_TOSS_UP_START") {
        if (magicWheelTossUpIntervalRef.current) {
          clearInterval(magicWheelTossUpIntervalRef.current);
          magicWheelTossUpIntervalRef.current = null;
        }
        if (magicWheelTossUpFirstTimerRef.current) {
          clearTimeout(magicWheelTossUpFirstTimerRef.current);
          magicWheelTossUpFirstTimerRef.current = null;
        }

        let firstLetterIdxToReveal: number | undefined = undefined;

        setRoomState((prev) => {
          if (!prev || !prev.magicWheelState?.currentPuzzle) return prev;
          const cur = { ...prev.magicWheelState };
          const p = { ...prev.magicWheelState.currentPuzzle };
          cur.currentPuzzle = p;
          const allIndices: number[] = [];
          for (let i = 0; i < p.secretPhrase.length; i++) {
            const ch = p.secretPhrase[i];
            const isLetter = isVietnameseAlphabetLetter(ch);
            if (isLetter && !p.revealedIndices.includes(i)) {
              allIndices.push(i);
            }
          }
          // The FIRST valid Vietnamese/Latin alphabet letter of secretPhrase MUST ALWAYS be firstIdx!
          // Numbers (0-9) and special characters are pre-revealed and ignored here!
          const firstLetterIdx = allIndices.find((idx) => isVietnameseAlphabetLetter(p.secretPhrase[idx])) ?? allIndices[0];
          firstLetterIdxToReveal = firstLetterIdx;
          const restIndices = allIndices.filter((idx) => idx !== firstLetterIdx);
          for (let i = restIndices.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [restIndices[i], restIndices[j]] = [restIndices[j], restIndices[i]];
          }
          const finalRevealOrder = firstLetterIdx !== undefined ? [firstLetterIdx, ...restIndices] : restIndices;
          cur.tossUpRevealOrder = finalRevealOrder;
          cur.tossUpStartTime = Date.now();
          cur.tossUpBuzzedTeamId = undefined;
          cur.tossUpBuzzedTeamName = undefined;
          cur.phase = "TOSS_UP_REVEALING";
          cur.lastActionMessage = `⚡ Người mẫu chạm tay mở ô chữ đầu tiên — Các chữ cái đang xuất hiện ngẫu nhiên (0,75s/ô)! Hãy bấm chuông giành quyền trả lời!`;
          const nextRoom = { ...prev, magicWheelState: cur };
          roomStateRef.current = nextRoom;
          syncToIframes({ roomState: nextRoom });
          return nextRoom;
        });

        // 1. Authoritative delay for Tile 1 (750ms VN, 1000ms EN) + driver interval ONLY for offline sandbox
        if (isOfflineSandbox) {
          const isEnglish = roomStateRef.current?.magicWheelState?.edition === "ENGLISH";
          const delayMs = isEnglish ? 1000 : 750;
          const intervalMs = isEnglish ? 1000 : 750;

          magicWheelTossUpFirstTimerRef.current = setTimeout(() => {
            setRoomState((prev) => {
              if (!prev || !prev.magicWheelState?.currentPuzzle) return prev;
              if (prev.magicWheelState.phase !== "TOSS_UP_REVEALING" && prev.magicWheelState.phase !== "TOSS_UP_RUNNING") return prev;
              const cur = { ...prev.magicWheelState };
              const p = { ...cur.currentPuzzle! };
              cur.currentPuzzle = p;
              const order = cur.tossUpRevealOrder || [];
              const targetFirst = firstLetterIdxToReveal !== undefined ? firstLetterIdxToReveal : order[0];
              if (targetFirst !== undefined && !p.revealedIndices.includes(targetFirst)) {
                p.revealedIndices = [...p.revealedIndices, targetFirst];
              }
              const nextRoom = { ...prev, magicWheelState: cur };
              roomStateRef.current = nextRoom;
              syncToIframes({ roomState: nextRoom });
              return nextRoom;
            });

            // 2. Authoritative driver interval for all subsequent letters (750ms VN, 1000ms EN)
            magicWheelTossUpIntervalRef.current = setInterval(() => {
              setRoomState((prev) => {
                if (!prev || !prev.magicWheelState?.currentPuzzle) {
                  if (magicWheelTossUpIntervalRef.current) clearInterval(magicWheelTossUpIntervalRef.current);
                  return prev;
                }
                if (prev.magicWheelState.phase !== "TOSS_UP_REVEALING" && prev.magicWheelState.phase !== "TOSS_UP_RUNNING") {
                  if (magicWheelTossUpIntervalRef.current) clearInterval(magicWheelTossUpIntervalRef.current);
                  return prev;
                }
                const cur = { ...prev.magicWheelState };
                const p = { ...cur.currentPuzzle! };
                cur.currentPuzzle = p;
                const order = cur.tossUpRevealOrder || [];
                const nextIdx = order.find((idx) => !p.revealedIndices.includes(idx));
                if (nextIdx === undefined) {
                  if (magicWheelTossUpIntervalRef.current) clearInterval(magicWheelTossUpIntervalRef.current);
                  cur.mustSolveWithTones = true;
                  cur.lastActionMessage = `⚡ Tất cả chữ cái gốc đã lộ diện! Đội nào bấm chuông và gõ đúng dấu thanh nhanh nhất sẽ chiến thắng!`;
                  const nextRoom = { ...prev, magicWheelState: cur };
                  roomStateRef.current = nextRoom;
                  syncToIframes({ roomState: nextRoom });
                  return nextRoom;
                }

                p.revealedIndices = [...p.revealedIndices, nextIdx];
                if (isPuzzleFullyRevealed(p.secretPhrase, p.revealedIndices)) {
                  cur.mustSolveWithTones = true;
                  cur.lastActionMessage = `⚡ Tất cả chữ cái gốc đã lộ diện! Đội nào bấm chuông và gõ đúng dấu thanh nhanh nhất sẽ chiến thắng!`;
                }
                const nextRoom = { ...prev, magicWheelState: cur };
                roomStateRef.current = nextRoom;
                syncToIframes({ roomState: nextRoom });
                return nextRoom;
              });
            }, intervalMs);
          }, delayMs);
        }
      } else if (e.data?.type === "MAGIC_WHEEL_TOSS_UP_TICK" || e.data?.type === "MAGIC_WHEEL_TOSS_UP_REVEAL_TICK") {
        const tickIdx = e.data.index;
        setRoomState((prev) => {
          if (
            !prev ||
            !prev.magicWheelState?.currentPuzzle ||
            (prev.magicWheelState.phase !== "TOSS_UP_REVEALING" && prev.magicWheelState.phase !== "TOSS_UP_RUNNING")
          ) {
            return prev;
          }
          const cur = { ...prev.magicWheelState };
          const p = { ...prev.magicWheelState.currentPuzzle };
          cur.currentPuzzle = p;
          const order = [...(cur.tossUpRevealOrder || [])];
          const targetIndex = typeof tickIdx === "number" ? tickIdx : order.find((idx) => !p.revealedIndices.includes(idx));
          if (targetIndex !== undefined && !p.revealedIndices.includes(targetIndex)) {
            p.revealedIndices = [...p.revealedIndices, targetIndex];
          }
          if (isPuzzleFullyRevealed(p.secretPhrase, p.revealedIndices)) {
            cur.mustSolveWithTones = true;
            cur.lastActionMessage = `⚡ Tất cả chữ cái gốc đã lộ diện! Đội nào bấm chuông và gõ đúng dấu thanh nhanh nhất sẽ chiến thắng!`;
          }
          const nextRoom = { ...prev, magicWheelState: cur };
          roomStateRef.current = nextRoom;
          syncToIframes({ roomState: nextRoom });
          return nextRoom;
        });
      } else if (e.data?.type === "MAGIC_WHEEL_TOSS_UP_BUZZ") {
        if (magicWheelTossUpIntervalRef.current) {
          clearInterval(magicWheelTossUpIntervalRef.current);
          magicWheelTossUpIntervalRef.current = null;
        }
        if (magicWheelTossUpFirstTimerRef.current) {
          clearTimeout(magicWheelTossUpFirstTimerRef.current);
          magicWheelTossUpFirstTimerRef.current = null;
        }
        const { teamId } = e.data;
        const revealedCount = roomStateRef.current?.magicWheelState?.currentPuzzle?.revealedIndices?.length || 0;
        if (revealedCount < 1 && roomStateRef.current?.magicWheelState?.phase !== "TOSS_UP_REVEALING" && roomStateRef.current?.magicWheelState?.phase !== "TOSS_UP_RUNNING") {
          return;
        }
        if (roomStateRef.current?.magicWheelState?.phase === "TOSS_UP_BUZZED" || roomStateRef.current?.magicWheelState?.tossUpBuzzedTeamId) {
          return;
        }
        const targetBuzzTeam = roomStateRef.current?.teams.find((t) => t.id === teamId) || roomStateRef.current?.teams[0];
        // Note: Socket emission is handled once by the top-level MAGIC_WHEEL_* forwarder (line ~4461).
        // Avoid duplicate socket emission here.
        setRoomState((prev) => {
          if (!prev || !prev.magicWheelState) return prev;
          const cur = { ...prev.magicWheelState };
          if (cur.phase !== "TOSS_UP_REVEALING" && cur.phase !== "TOSS_UP_READY" && cur.phase !== "TOSS_UP_RUNNING") return prev;
          if (cur.tossUpBuzzedTeamId) return prev;
          const buzzTeam = prev.teams.find((t) => t.id === teamId) || prev.teams[0];
          if (!buzzTeam) return prev;
          cur.tossUpBuzzedTeamId = buzzTeam.id;
          cur.tossUpBuzzedTeamName = buzzTeam.name;
          cur.phase = "TOSS_UP_BUZZED";
          cur.tossUpAnswerEndsAt = undefined;
          cur.lastActionMessage = `🔔 Đội ${buzzTeam.name} đã bấm chuông giành quyền trả lời! Mời nhập đáp án chính xác từng dấu thanh!`;
          const nextRoom = { ...prev, magicWheelState: cur };
          roomStateRef.current = nextRoom;
          syncToIframes({ roomState: nextRoom });
          return nextRoom;
        });
      } else if (e.data?.type === "MAGIC_WHEEL_EXPRESS_DECIDE") {
        const { boardTrain } = e.data;
        setRoomState((prev) => {
          if (!prev || !prev.magicWheelState) return prev;
          const cur = { ...prev.magicWheelState };
          cur.expressTrainActive = Boolean(boardTrain);
          cur.phase = "ACTION_INPUT";
          cur.pendingSpecialAction = "POINTS";
          cur.lastActionMessage = boardTrain
            ? `🚄 Đội ${cur.currentTurnTeamName} ĐÃ LÊN TÀU TỐC HÀNH! Mỗi chữ cái đúng nhận +1.000đ liên tiếp không cần quay nón, nhưng đoán sai 1 chữ sẽ PHÁ SẢN ngay!`
            : `Đội ${cur.currentTurnTeamName} chọn đoán bình thường (+500đ/chữ). Mời chọn chữ cái!`;
          const nextRoom = { ...prev, magicWheelState: cur };
          roomStateRef.current = nextRoom;
          syncToIframes({ roomState: nextRoom });
          return nextRoom;
        });
      } else if (e.data?.type === "MAGIC_WHEEL_STEAL_SWAP_DECIDE") {
        const { mode, targetTeamId } = e.data;
        setRoomState((prev) => {
          if (!prev || !prev.magicWheelState) return prev;
          const cur = { ...prev.magicWheelState };
          const tId = cur.currentTurnTeamId;
          const teamName = cur.currentTurnTeamName;
          const targetTeam = prev.teams.find((t) => t.id === targetTeamId);
          const targetName = targetTeam?.name || "Đối thủ";
          const rScores = { ...cur.roundScores };

          if (mode === "STEAL_HALF") {
            const stolen = Math.floor((rScores[targetTeamId] || 0) / 2);
            rScores[targetTeamId] = (rScores[targetTeamId] || 0) - stolen;
            rScores[tId] = (rScores[tId] || 0) + stolen;
            cur.lastActionMessage = `⚡ Đội ${teamName} đã CƯỚP 50% điểm vòng (+${stolen.toLocaleString()}đ) từ Đội ${targetName}!`;
          } else {
            const mySc = rScores[tId] || 0;
            const targetSc = rScores[targetTeamId] || 0;
            rScores[tId] = targetSc;
            rScores[targetTeamId] = mySc;
            cur.lastActionMessage = `🔄 Đội ${teamName} đã HOÁN ĐỔI điểm vòng với Đội ${targetName} (${mySc.toLocaleString()}đ ↔ ${targetSc.toLocaleString()}đ)!`;
          }
          cur.roundScores = rScores;
          cur.phase = "SPIN_WAITING";
          const nextRoom = { ...prev, magicWheelState: cur };
          roomStateRef.current = nextRoom;
          syncToIframes({ roomState: nextRoom });
          return nextRoom;
        });
      } else if (e.data?.type === "MAGIC_WHEEL_SPECIAL_ORDER") {
        const { order } = e.data;
        setRoomState((prev) => {
          if (!prev || !prev.magicWheelState) return prev;
          const cur = { ...prev.magicWheelState };
          cur.specialFinalChoiceOrder = order;
          const allowed = calculateSpecialRoundAllowedLetters(
            cur.currentPuzzle?.secretPhrase || ""
          );
          cur.specialAllowedLettersCount = allowed;
          cur.specialPickedLetters = [];

          if (order === "SPIN_FIRST") {
            cur.sectors = generateSpecialRoundWheelSectors();
            cur.phase = "SPIN_WAITING";
            cur.lastActionMessage = `🌟 Đội ${cur.currentTurnTeamName} chọn QUAY PHẦN THƯỞNG TRƯỚC! Mời quay nón để lấy Phong bì Giải Thưởng!`;
          } else {
            cur.phase = "SPECIAL_PICK_LETTERS";
            cur.lastActionMessage = `🧠 Đội ${cur.currentTurnTeamName} chọn GIẢI Ô CHỮ TRƯỚC! Hệ thống cho phép bạn đoán trước ${allowed} chữ cái!`;
          }
          const nextRoom = { ...prev, magicWheelState: cur };
          roomStateRef.current = nextRoom;
          syncToIframes({ roomState: nextRoom });
          return nextRoom;
        });
      } else if (e.data?.type === "MAGIC_WHEEL_SPECIAL_PICK_LETTERS") {
        const { letters } = e.data;
        setRoomState((prev) => {
          if (!prev || !prev.magicWheelState?.currentPuzzle) return prev;
          const cur = { ...prev.magicWheelState };
          const p = { ...prev.magicWheelState.currentPuzzle };
          cur.currentPuzzle = p;
          const normLetters: string[] = (letters || []).map((l: string) =>
            normalizeVietnameseBaseLetter(l)
          );
          cur.specialPickedLetters = normLetters;
          cur.guessedLetters = [...new Set([...cur.guessedLetters, ...normLetters])];

          let revealed = [...p.revealedIndices];
          for (const ch of normLetters) {
            const res = checkLetterInSecretPhrase(p.secretPhrase, ch, revealed);
            revealed = res.newRevealedIndices;
          }
          p.revealedIndices = revealed;
          cur.specialThinkEndsAt = Date.now() + 30000;
          cur.specialAnswerEndsAt = Date.now() + 40000;
          cur.phase = "SPECIAL_THINKING";
          cur.lastActionMessage = `⏱️ Đã mở các chữ cái [${normLetters.join(", ")}]! Bạn có 30s suy nghĩ + 10s trả lời (được gõ đáp án liên tục bất kỳ lúc nào)!`;
          const nextRoom = { ...prev, magicWheelState: cur };
          roomStateRef.current = nextRoom;
          syncToIframes({ roomState: nextRoom });
          return nextRoom;
        });
      } else if (e.data?.type === "MAGIC_WHEEL_SET_MODE") {
        const { mode } = e.data;
        setRoomState((prev) => {
          if (!prev || !prev.magicWheelState) return prev;
          const cur = {
            ...prev.magicWheelState,
            operationMode: mode,
            lastActionMessage:
              mode === "HOST_ASSISTED"
                ? "🎙️ Đã chuyển sang Mode MC/Admin thao tác giúp (Sân khấu lớn)."
                : "💻 Đã chuyển sang Mode Người chơi tự thao tác trên máy.",
          };
          const nextRoom = { ...prev, magicWheelState: cur };
          roomStateRef.current = nextRoom;
          syncToIframes({ roomState: nextRoom });
          return nextRoom;
        });
      } else if (e.data?.type === "MAGIC_WHEEL_JUDGE_SOLVE") {
        const { correct } = e.data;
        setRoomState((prev) => {
          if (!prev || !prev.magicWheelState?.currentPuzzle) return prev;
          const cur = { ...prev.magicWheelState };
          const p = { ...prev.magicWheelState.currentPuzzle };
          cur.currentPuzzle = p;
          const tId = cur.tossUpBuzzedTeamId || cur.currentTurnTeamId;
          const teamObj = prev.teams.find((t) => t.id === tId);
          const teamName = teamObj?.name || cur.currentTurnTeamName;

          if (correct) {
            p.revealedIndices = Array.from({ length: p.secretPhrase.length }, (_, i) => i);
            cur.mustSolveWithTones = false;
            const earned =
              cur.roundStage === "TOSS_UP_1"
                ? 500
                : cur.roundStage === "TOSS_UP_2"
                ? 1000
                : cur.roundStage === "SPECIAL_FINAL"
                ? cur.specialEnvelopePrize?.value || 10000
                : Math.max(500, cur.roundScores[tId] || 0);
            const perm = { ...(cur.permanentScores || {}) };
            perm[tId] = (perm[tId] || 0) + earned;
            cur.permanentScores = perm;
            cur.roundScores = { ...cur.roundScores, [tId]: earned };
            if (cur.roundStage === "TOSS_UP_2") {
              cur.mainRound1StarterTeamId = tId;
            }
            cur.lastSolveFeedback = {
              teamId: tId,
              teamName,
              guess: p.secretPhrase,
              isCorrect: true,
              correctPhrase: p.secretPhrase,
              timestamp: Date.now(),
            };
            cur.phase = "ROUND_RECAP";
            cur.lastActionMessage = `🎉 MC xác nhận Đội ${teamName} GIẢI Ô CHỮ CHÍNH XÁC (+${earned.toLocaleString()}đ)!`;
            const updatedTeams = prev.teams.map((t) =>
              t.id === tId ? { ...t, score: (t.score || 0) + earned } : t
            );
            const nextRoom = { ...prev, teams: updatedTeams, magicWheelState: cur };
            roomStateRef.current = nextRoom;
            syncToIframes({ roomState: nextRoom });
            return nextRoom;
          } else {
            // Case 1: Toss-Up Rounds (TOSS_UP_1, TOSS_UP_2)
            if (cur.roundStage === "TOSS_UP_1" || cur.roundStage === "TOSS_UP_2") {
              cur.tossUpBuzzedTeamId = undefined;
              cur.tossUpBuzzedTeamName = undefined;
              cur.tossUpAnswerEndsAt = undefined;
              cur.lastSolveFeedback = {
                teamId: tId,
                teamName,
                guess: "(MC Chấm SAI)",
                isCorrect: false,
                timestamp: Date.now(),
              };

              cur.phase = "TOSS_UP_REVEALING";
              cur.lastActionMessage = `❌ MC chấm SAI Đội ${teamName}! Các chữ cái tiếp tục mở (0,75s/ô) — Tất cả các đội đều có thể bấm chuông tiếp!`;
              if (magicWheelTossUpIntervalRef.current) clearInterval(magicWheelTossUpIntervalRef.current);
              if (isOfflineSandbox) {
                  magicWheelTossUpIntervalRef.current = setInterval(() => {
                    setRoomState((rPrev) => {
                      if (!rPrev || !rPrev.magicWheelState?.currentPuzzle) {
                        if (magicWheelTossUpIntervalRef.current) clearInterval(magicWheelTossUpIntervalRef.current);
                        return rPrev;
                      }
                      if (rPrev.magicWheelState.phase !== "TOSS_UP_REVEALING" && rPrev.magicWheelState.phase !== "TOSS_UP_RUNNING") {
                        if (magicWheelTossUpIntervalRef.current) clearInterval(magicWheelTossUpIntervalRef.current);
                        return rPrev;
                      }
                      const rCur = { ...rPrev.magicWheelState };
                      const rP = { ...rCur.currentPuzzle! };
                      rCur.currentPuzzle = rP;
                      const rOrder = rCur.tossUpRevealOrder || [];
                      const rNextIdx = rOrder.find((idx) => !rP.revealedIndices.includes(idx));
                      if (rNextIdx === undefined) {
                        if (magicWheelTossUpIntervalRef.current) clearInterval(magicWheelTossUpIntervalRef.current);
                        rCur.mustSolveWithTones = true;
                        rCur.lastActionMessage = `⚡ Tất cả chữ cái gốc đã lộ diện! Đội nào bấm chuông và gõ đúng dấu thanh nhanh nhất sẽ chiến thắng!`;
                        const rNextRoom = { ...rPrev, magicWheelState: rCur };
                        roomStateRef.current = rNextRoom;
                        syncToIframes({ roomState: rNextRoom });
                        return rNextRoom;
                      }
                      rP.revealedIndices = [...rP.revealedIndices, rNextIdx];
                      if (isPuzzleFullyRevealed(rP.secretPhrase, rP.revealedIndices)) {
                        rCur.mustSolveWithTones = true;
                        rCur.lastActionMessage = `⚡ Tất cả chữ cái gốc đã lộ diện! Đội nào bấm chuông và gõ đúng dấu thanh nhanh nhất sẽ chiến thắng!`;
                      }
                      const rNextRoom = { ...rPrev, magicWheelState: rCur };
                      roomStateRef.current = rNextRoom;
                      syncToIframes({ roomState: rNextRoom });
                      return rNextRoom;
                    });
                  }, 750);
                }
              const nextRoom = { ...prev, magicWheelState: cur };
              roomStateRef.current = nextRoom;
              syncToIframes({ roomState: nextRoom });
              return nextRoom;
            }

            // Case 2: Special Final Round continuous solving
            if (cur.roundStage === "SPECIAL_FINAL") {
              cur.lastSolveFeedback = {
                teamId: tId,
                teamName,
                guess: "(MC Chấm SAI)",
                isCorrect: false,
                timestamp: Date.now(),
              };
              cur.lastActionMessage = `❌ MC chấm đáp án của Đội ${teamName} chưa chính xác! Tiếp tục đoán trong thời gian còn lại!`;
              const nextRoom = { ...prev, magicWheelState: cur };
              roomStateRef.current = nextRoom;
              syncToIframes({ roomState: nextRoom });
              return nextRoom;
            }

            // Case 3: Main Rounds (Phạt SAI / Chấm SAI -> +1 Strike, chuyển lượt ngay, tiếp tục chơi)
            cur.isSpinning = false;
            cur.pendingSpecialAction = "NONE";
            const strikes = (cur.consecutiveWrongGuesses[tId] ?? cur.wrongGuessesCount[tId] ?? 0) + 1;
            cur.consecutiveWrongGuesses = { ...cur.consecutiveWrongGuesses, [tId]: strikes };
            cur.wrongGuessesCount = { ...cur.wrongGuessesCount, [tId]: strikes };
            cur.lastSolveFeedback = {
              teamId: tId,
              teamName,
              guess: "(MC Phạt SAI)",
              isCorrect: false,
              timestamp: Date.now(),
            };

            if (strikes >= 3) {
              if (!cur.disqualifiedTeamIdsInRound) cur.disqualifiedTeamIdsInRound = [];
              if (!cur.disqualifiedTeamIdsInRound.includes(tId)) {
                cur.disqualifiedTeamIdsInRound.push(tId);
              }
              cur.roundScores[tId] = 0;
            }

            const eligibleTeams = prev.teams.filter(
              (t) => !(cur.disqualifiedTeamIdsInRound || []).includes(t.id)
            );
            if (eligibleTeams.length === 0) {
              p.revealedIndices = Array.from({ length: p.secretPhrase.length }, (_, i) => i);
              cur.phase = "ROUND_RECAP";
              cur.lastActionMessage = `❌ Tất cả các đội đều đã hết quyền thi đấu trong vòng này! Đáp án là: "${p.secretPhrase}"!`;
            } else {
              const activeIdx = eligibleTeams.findIndex((t) => t.id === cur.currentTurnTeamId);
              const nextIdx = (activeIdx + 1) % eligibleTeams.length;
              cur.currentTurnTeamId = eligibleTeams[nextIdx]?.id || "";
              cur.currentTurnTeamName = eligibleTeams[nextIdx]?.name || "";
              cur.phase = "SPIN_WAITING";
              cur.lastActionMessage = strikes >= 3
                ? `❌ Đội ${teamName} đã phạm quy/đoán sai 3 lần liên tiếp và bị loại khỏi vòng này! Chuyển lượt sang ${cur.currentTurnTeamName}.`
                : `❌ MC phạt SAI Đội ${teamName} (${strikes}/3 lỗi). Chuyển lượt sang ${cur.currentTurnTeamName}!`;
            }
            const nextRoom = { ...prev, magicWheelState: cur };
            roomStateRef.current = nextRoom;
            syncToIframes({ roomState: nextRoom });
            return nextRoom;
          }
        });
      } else if (e.data?.type === "MAGIC_WHEEL_OVERRIDE_TURN") {
        const { teamId } = e.data;
        setRoomState((prev) => {
          if (!prev || !prev.magicWheelState) return prev;
          const targetTeam = prev.teams.find((t) => t.id === teamId);
          if (!targetTeam) return prev;
          const cur = {
            ...prev.magicWheelState,
            currentTurnTeamId: targetTeam.id,
            currentTurnTeamName: targetTeam.name,
            lastActionMessage: `🎙️ Quản trò trao quyền lượt chơi cho Đội ${targetTeam.name}.`,
          };
          const nextRoom = { ...prev, magicWheelState: cur };
          roomStateRef.current = nextRoom;
          syncToIframes({ roomState: nextRoom });
          return nextRoom;
        });
      } else if (e.data?.type === "MAGIC_WHEEL_PASS_TURN") {
        setRoomState((prev) => {
          if (!prev || !prev.magicWheelState) return prev;
          const cur = { ...prev.magicWheelState };
          const eligibleTeams = prev.teams.filter(
            (t) =>
              !(cur.disqualifiedTeamIdsInRound || []).includes(t.id) &&
              !(cur.round3TradedTeams || []).includes(t.id)
          );
          if (eligibleTeams.length > 0) {
            const activeIdx = eligibleTeams.findIndex((t) => t.id === cur.currentTurnTeamId);
            const nextIdx = (activeIdx + 1) % eligibleTeams.length;
            cur.currentTurnTeamId = eligibleTeams[nextIdx]?.id || "";
            cur.currentTurnTeamName = eligibleTeams[nextIdx]?.name || "";
            cur.phase = "SPIN_WAITING";
            cur.selectedSector = undefined;
            cur.pendingSpecialAction = "NONE";
            cur.lastActionMessage = `Quản trò chuyển lượt sang Đội ${cur.currentTurnTeamName}.`;
          }
          const nextRoom = { ...prev, magicWheelState: cur };
          roomStateRef.current = nextRoom;
          syncToIframes({ roomState: nextRoom });
          return nextRoom;
        });
      } else if (e.data?.type === "MAGIC_WHEEL_QUICK_REVEAL") {
        setRoomState((prev) => {
          if (!prev || !prev.magicWheelState?.currentPuzzle) return prev;
          const cur = { ...prev.magicWheelState };
          const p = { ...prev.magicWheelState.currentPuzzle };
          cur.currentPuzzle = p;
          const unrevealed: number[] = [];
          for (let i = 0; i < p.secretPhrase.length; i++) {
            if (p.secretPhrase[i] !== " " && !p.revealedIndices.includes(i)) unrevealed.push(i);
          }
          if (unrevealed.length > 0) {
            const pick = unrevealed[Math.floor(Math.random() * unrevealed.length)];
            p.revealedIndices = [...p.revealedIndices, pick];
            const baseChar = normalizeVietnameseBaseLetter(p.secretPhrase[pick]);
            cur.lastActionMessage = `Quản trò mở nhanh vị trí #${pick + 1} (${baseChar})`;
            if (isPuzzleFullyRevealed(p.secretPhrase, p.revealedIndices)) {
              cur.mustSolveWithTones = true;
              cur.lastActionMessage = `Toàn bộ chữ cái gốc đã lộ diện! Người chơi vẫn phải bấm GIẢI Ô CHỮ đúng từng dấu thanh!`;
            }
          }
          const nextRoom = { ...prev, magicWheelState: cur };
          roomStateRef.current = nextRoom;
          syncToIframes({ roomState: nextRoom });
          return nextRoom;
        });
      } else if (e.data?.type === "MAGIC_WHEEL_REVEAL_ALL") {
        setRoomState((prev) => {
          if (!prev || !prev.magicWheelState?.currentPuzzle) return prev;
          const cur = { ...prev.magicWheelState };
          const p = { ...prev.magicWheelState.currentPuzzle };
          cur.currentPuzzle = p;
          p.revealedIndices = Array.from({ length: p.secretPhrase.length }, (_, i) => i);
          cur.mustSolveWithTones = false;
          cur.phase = "ROUND_RECAP";
          cur.lastSolveFeedback = {
            teamId: cur.currentTurnTeamId,
            teamName: "Chương trình",
            guess: p.secretPhrase,
            isCorrect: true,
            pointsAwarded: 0,
            correctPhrase: p.secretPhrase,
            allTeamsEliminated: true,
            timestamp: Date.now(),
          };
          cur.lastActionMessage = `📢 Quản trò đã công bố toàn bộ ô chữ có dấu: "${p.secretPhrase}"!`;
          const nextRoom = { ...prev, magicWheelState: cur };
          roomStateRef.current = nextRoom;
          syncToIframes({ roomState: nextRoom });
          return nextRoom;
        });
      } else if (e.data?.type === "MAGIC_WHEEL_ADVANCE_ROUND" || e.data?.type === "MAGIC_WHEEL_NEXT_ROUND") {
        if (magicWheelTossUpIntervalRef.current) {
          clearInterval(magicWheelTossUpIntervalRef.current);
          magicWheelTossUpIntervalRef.current = null;
        }
        if (magicWheelTossUpFirstTimerRef.current) {
          clearTimeout(magicWheelTossUpFirstTimerRef.current);
          magicWheelTossUpFirstTimerRef.current = null;
        }
        setRoomState((prev) => {
          if (!prev || !prev.magicWheelState) return prev;
          const cur = { ...prev.magicWheelState };
          const totalMain = cur.totalMainRounds || Math.min(8, Math.max(3, prev.teams.length));
          cur.lastSolveFeedback = undefined;
          cur.roundEliminatedTeamIds = [];
          cur.boardStage = "EMPTY_56";
          cur.temporaryDisplayText = undefined;
          cur.temporaryDisplayActive = false;

          // 1. Từ TOSS_UP_1 -> TOSS_UP_2
          if (cur.roundStage === "TOSS_UP_1") {
            cur.roundStage = "TOSS_UP_2";
            cur.currentPuzzle = { ...(cur.puzzles[1] || cur.puzzles[0]), revealedIndices: [] };
            cur.guessedLetters = [];
            cur.roundScores = {};
            cur.mustSolveWithTones = false;
            cur.tossUpRevealOrder = [];
            cur.tossUpBuzzedTeamId = undefined;
            cur.tossUpBuzzedTeamName = undefined;
            cur.phase = "TOSS_UP_READY";
            cur.lastActionMessage = `⚡ VÒNG ĐOÁN NHANH 2 (+1.000đ & Quyền đi đầu Vòng Chính 1): Mời MC bấm Bắt đầu mở chữ!`;
          }
          // 2. Từ TOSS_UP_2 -> Vòng Chính 1
          else if (cur.roundStage === "TOSS_UP_2") {
            cur.roundStage = "MAIN";
            cur.currentRound = 1;
            cur.mainRoundNumber = 1;
            cur.sectors = generateMagicWheelSectors(1, "MAIN", cur.edition);
            cur.currentPuzzle = { ...(cur.puzzles[2] || cur.puzzles[0]), revealedIndices: [] };
            const starterId = cur.mainRound1StarterTeamId || prev.teams[0]?.id || "";
            const starterTeam = prev.teams.find((t) => t.id === starterId) || prev.teams[0];
            cur.currentTurnTeamId = starterTeam?.id || "";
            cur.currentTurnTeamName = starterTeam?.name || "";
            cur.guessedLetters = [];
            cur.wrongGuessesCount = {};
            cur.consecutiveWrongGuesses = {};
            cur.roundScores = {};
            cur.disqualifiedTeamIdsInRound = [];
            cur.mustSolveWithTones = false;
            cur.expressTrainActive = false;
            cur.speedUpBellActive = false;
            cur.phase = "SPIN_WAITING";
            cur.selectedSector = undefined;
            cur.lastActionMessage = `🎡 BẮT ĐẦU VÒNG CHÍNH 1! Đội ${cur.currentTurnTeamName} (Thắng Đoán Nhanh 2) được quyền mở màn!`;
          }
          // 3. Từ Vòng Chính k -> Vòng Chính k+1 hoặc Vòng Đặc Biệt
          else if ((cur.roundStage === "MAIN" || (cur.roundStage as string) === "MAIN_ROUND") && (cur.mainRoundNumber || cur.currentRound) < totalMain) {
            cur.roundStage = "MAIN";
            const nextMainNum = (cur.mainRoundNumber || cur.currentRound) + 1;
            cur.currentRound = nextMainNum;
            cur.mainRoundNumber = nextMainNum;
            cur.sectors = generateMagicWheelSectors(nextMainNum, "MAIN", cur.edition);
            const puzzleIdx = Math.min(cur.puzzles.length - 2, nextMainNum + 1);
            cur.currentPuzzle = { ...(cur.puzzles[puzzleIdx] || cur.puzzles[0]), revealedIndices: [] };
            // Xoay vòng người chơi mở màn kế tiếp người đã mở màn Vòng 1
            const r1StarterIdx = Math.max(
              0,
              prev.teams.findIndex((t) => t.id === cur.mainRound1StarterTeamId)
            );
            const nextStarterTeam =
              prev.teams[(r1StarterIdx + (nextMainNum - 1)) % Math.max(1, prev.teams.length)];
            cur.currentTurnTeamId = nextStarterTeam?.id || prev.teams[0]?.id || "";
            cur.currentTurnTeamName = nextStarterTeam?.name || prev.teams[0]?.name || "";
            cur.guessedLetters = [];
            cur.wrongGuessesCount = {};
            cur.consecutiveWrongGuesses = {};
            cur.roundScores = {};
            cur.disqualifiedTeamIdsInRound = [];
            cur.round3TradedTeams = [];
            cur.round3ForbiddenSolveTeams = [];
            cur.mustSolveWithTones = false;
            cur.expressTrainActive = false;
            cur.speedUpBellActive = nextMainNum >= 6;
            cur.pendingSpecialAction = "NONE";
            cur.phase = "SPIN_WAITING";
            cur.selectedSector = undefined;
            cur.lastActionMessage = `🎡 BẮT ĐẦU VÒNG CHÍNH ${nextMainNum}! Theo thứ tự xoay vòng, mời Đội ${cur.currentTurnTeamName} mở màn!`;
          }
          // 4. Sang Vòng Đặc Biệt (SPECIAL_FINAL)
          else {
            const sortedTeams = [...prev.teams].sort((a, b) => (b.score || 0) - (a.score || 0));
            const topScore = sortedTeams[0]?.score || 0;
            const tiedTopTeams = sortedTeams.filter((t) => (t.score || 0) === topScore && topScore > 0);

            if (tiedTopTeams.length > 1 && !cur.specialFinalTeamId) {
              cur.tieBreakerPending = true;
              cur.tiedTeamIds = tiedTopTeams.map((t) => t.id);
              const tiedNames = tiedTopTeams.map((t) => t.name).join(", ");
              cur.roundStage = "TOSS_UP_1";
              cur.phase = "TOSS_UP_READY";
              cur.currentPuzzle = {
                id: "mw-tie-breaker-aux",
                roundNumber: 99,
                stage: "TOSS_UP_1",
                category: "Ô CHỮ PHỤ: PHÂN ĐỊNH VÀO VÒNG ĐẶC BIỆT",
                secretPhrase: "NGÔI SAO CHIẾN THẮNG",
                clue: "Ô chữ phụ phân định tấm vé duy nhất bước vào Vòng Đặc Biệt!",
                revealedIndices: [],
              };
              cur.sectors = generateMagicWheelSectors(1, "TOSS_UP_1");
              cur.lastActionMessage = `⚡ KỊCH TÍNH! Có ${tiedTopTeams.length} đội bằng điểm cao nhất (${topScore.toLocaleString()}đ): ${tiedNames}! Bắt đầu Ô CHỮ PHỤ để phân định đại diện duy nhất vào VÒNG ĐẶC BIỆT!`;
            } else {
              cur.tieBreakerPending = false;
              cur.tiedTeamIds = undefined;
              cur.roundStage = "SPECIAL_FINAL";
              cur.sectors = generateSpecialRoundWheelSectors();
              const finalPuzzle = cur.puzzles[cur.puzzles.length - 1] || cur.puzzles[0];
              cur.currentPuzzle = { ...finalPuzzle, revealedIndices: [] };
              const topTeam = (cur.specialFinalTeamId ? prev.teams.find((t) => t.id === cur.specialFinalTeamId) : null) || sortedTeams[0] || prev.teams[0];
              cur.currentTurnTeamId = topTeam?.id || "";
              cur.currentTurnTeamName = topTeam?.name || "";
              cur.specialFinalTeamId = topTeam?.id || "";
              cur.specialFinalTeamName = topTeam?.name || "";
              cur.guessedLetters = [];
              cur.wrongGuessesCount = {};
              cur.consecutiveWrongGuesses = {};
              cur.roundScores = {};
              cur.mustSolveWithTones = false;
              cur.specialFinalChoiceOrder = undefined;
              cur.specialEnvelopePrize = undefined;
              cur.specialPickedLetters = [];
              cur.specialAllowedLettersCount = calculateSpecialRoundAllowedLetters(
                finalPuzzle.secretPhrase
              );
              cur.phase = "SPECIAL_CHOOSE_ORDER";
              cur.lastActionMessage = `👑 VÒNG ĐẶC BIỆT! Chúc mừng Đội ${cur.currentTurnTeamName} (Điểm cao nhất: ${(topTeam?.score || 0).toLocaleString()}đ) bước vào Vòng Đặc Biệt! Hãy chọn QUAY PHẦN THƯỞNG TRƯỚC hoặc GIẢI Ô CHỮ TRƯỚC!`;
            }
          }

          const nextRoom = { ...prev, magicWheelState: cur };
          roomStateRef.current = nextRoom;
          syncToIframes({ roomState: nextRoom });
          return nextRoom;
        });
      } else if (e.data?.type === "TOURNAMENT_PREDICT") {
        const { matchId, predictedWinnerId, teamId } = e.data;
        setRoomState((prev) => {
          if (!prev || !prev.tournamentState) return prev;
          const matches = prev.tournamentState.matches.map((m) => {
            if (m.id === matchId) {
              const predictions = { ...(m.predictions || {}), [teamId]: predictedWinnerId };
              return { ...m, predictions };
            }
            return m;
          });
          const nextTournament = { ...prev.tournamentState, matches };
          syncToIframes({ tournamentState: nextTournament });
          return { ...prev, tournamentState: nextTournament };
        });
        const predTeamName = stableTeams.find((t) => t.id === teamId)?.name || teamId || "Đội";
        addLog(`🔮 Đội [${predTeamName}] đã DỰ ĐOÁN đội thắng cho trận [${matchId}]!`);
      } else if (e.data?.type === "TOURNAMENT_CHEER") {
        const { matchId, targetTeamId: cheerTeamId, emoji } = e.data;
        setRoomState((prev) => {
          if (!prev || !prev.tournamentState) return prev;
          const match = prev.tournamentState.matches.find((m) => m.id === matchId);
          if (!match) return prev;
          const currentCheers = match.cheers || { countA: 0, countB: 0 };
          const countA = cheerTeamId === match.team1Id ? currentCheers.countA + 1 : currentCheers.countA;
          const countB = cheerTeamId === match.team2Id ? currentCheers.countB + 1 : currentCheers.countB;
          const total = countA + countB;
          const percentA = total > 0 ? Math.round((countA / total) * 100) : 50;
          const percentB = 100 - percentA;
          const cheers = { countA, countB };
          const matches = prev.tournamentState.matches.map((m) => m.id === matchId ? { ...m, cheers } : m);
          const nextTour = { ...prev.tournamentState, matches, cheers };
          syncToIframes({
            tournamentState: nextTour,
            liveCheer: { matchId, targetTeamId: cheerTeamId, emoji, countA, countB, percentA, percentB },
          });
          return { ...prev, tournamentState: nextTour };
        });
      }
    };

    window.addEventListener("message", handlePlayerAction);
    return () => window.removeEventListener("message", handlePlayerAction);
  }, [isOfflineSandbox, currentQuestion, addLog, syncToIframes, activeTeamIndex, roomState?.teams, roomState?.config.answerSubmissionMode, selectedMode, processOfflineWager]);

  const stopAndResetSandboxTts = useCallback(() => {
    try {
      displayIframeRef.current?.contentWindow?.postMessage({ type: "TTS_STOP", reset: true }, "*");
    } catch {}
    try {
      cancelTTS();
      resetOlympiaTtsSession();
    } catch {}
  }, []);

  const sandboxAudioUnlockedRef = useRef<boolean>(false);
  const lastUnlockForwardAtRef = useRef<number>(0);

  const forwardUnlock = useCallback((forceOrEvent?: boolean | unknown) => {
    const force = forceOrEvent === true;
    const nowPerf = typeof performance !== "undefined" ? performance.now() : Date.now();
    if (!force && sandboxAudioUnlockedRef.current && nowPerf - lastUnlockForwardAtRef.current < 400) {
      return;
    }
    lastUnlockForwardAtRef.current = nowPerf;
    sandboxAudioUnlockedRef.current = true;
    try {
      unlockOlympiaTTS();
      const win = displayIframeRef.current?.contentWindow as any;
      if (win) {
        if (typeof win.__OLYMPIA_UNLOCK_AUDIO__ === "function") {
          win.__OLYMPIA_UNLOCK_AUDIO__();
        } else {
          win.postMessage({ type: "UNLOCK_AUDIO" }, "*");
        }
      }
    } catch {}
  }, []);

  const initialDisplayRulesetForCode = useMemo(() => olympiaRulesetId, [code]);

  useEffect(() => {
    if (typeof window !== "undefined") {
      (window as any).__OLYMPIA_FORWARD_UNLOCK__ = forwardUnlock;
    }
  }, [forwardUnlock]);

  useEffect(() => {
    const handleMsg = (e: MessageEvent) => {
      if (e.data?.type === "UNLOCK_AUDIO") {
        forwardUnlock();
      }
    };
    window.addEventListener("message", handleMsg);
    window.addEventListener("pointerdown", forwardUnlock, { passive: true });
    window.addEventListener("keydown", forwardUnlock, { passive: true });
    window.addEventListener("click", forwardUnlock, { passive: true });
    return () => {
      window.removeEventListener("message", handleMsg);
      window.removeEventListener("pointerdown", forwardUnlock);
      window.removeEventListener("keydown", forwardUnlock);
      window.removeEventListener("click", forwardUnlock);
    };
  }, [forwardUnlock]);

  // ── Helper lấy vị trí Logo 2D ở góc trên bên trái của thẻ Mode ────────────
  const getModeIconRect = (targetMode: GameMode) => {
    if (typeof document !== "undefined") {
      const el = document.getElementById(`mode-card-icon-${targetMode}`);
      if (el) {
        const r = el.getBoundingClientRect();
        return { top: r.top, left: r.left, width: r.width, height: r.height };
      }
    }
    return null;
  };

  // ── 1-Click Launch with 3D Hologram Transition (110% Screen Wipe) ──────────
  const handleLaunchOffline = useCallback(() => {
    if (ONLINE_ONLY_MODES.has(selectedMode)) {
      addLog(`⚠️ Chế độ [${selectedMode}] yêu cầu kết nối Online (chuông/đồng bộ thời gian thực), không hỗ trợ Offline.`);
      return;
    }
    stopAndResetSandboxTts();
    setOlympiaState(null);
    const meta = AVAILABLE_MODES.find((m) => m.mode === selectedMode) || AVAILABLE_MODES[0];
    setLaunchingMeta(meta);
    setLaunchSourceRect(getModeIconRect(selectedMode));
    setIsLaunchingAnim(true);
    setIsLaunchReady(false);
    // Cho phép video transition 3D khởi chạy mượt mà ngay frame đầu tiên không bị giật lag
    setTimeout(() => {
      startOfflineSandbox(selectedMode, selectedBankId);
      setIsLaunchReady(true);
    }, 120);
  }, [selectedMode, selectedBankId, startOfflineSandbox, addLog, stopAndResetSandboxTts]);

  const handleLaunchSandbox = async (targetMode?: GameMode) => {
    stopAndResetSandboxTts();
    setOlympiaState(null);
    const modeToUse = targetMode || selectedMode;
    const meta = AVAILABLE_MODES.find((m) => m.mode === modeToUse) || AVAILABLE_MODES[0];
    setLaunchingMeta(meta);
    setLaunchSourceRect(getModeIconRect(modeToUse));
    setIsLaunchingAnim(true);
    setIsLaunchReady(false);
    setCreating(true);

    // For online-only modes, do not fall back to offline when navigator is offline
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      if (ONLINE_ONLY_MODES.has(modeToUse)) {
        addLog(`⚠️ Mất kết nối mạng: Chế độ [${modeToUse}] chỉ chạy Online, không thể chuyển sang Offline.`);
        setIsLaunchingAnim(false);
        setCreating(false);
        return;
      }
      setTimeout(() => {
        startOfflineSandbox(modeToUse, selectedBankId);
        setIsLaunchReady(true);
        setCreating(false);
      }, 120);
      return;
    }

    try {
      const token =
        typeof window !== "undefined"
          ? localStorage.getItem("admin_token") || sessionStorage.getItem("admin_token")
          : null;
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (token) headers["Authorization"] = `Bearer ${token}`;

      const selectedBank = compatibleBanks.find((b) => b.id === selectedBankId);
      // Chỉ gửi questionSet nếu là bộ đề tự soạn của người dùng; các preset chuẩn đã có sẵn trên máy chủ để tránh vượt ngưỡng 413
      const isPreset = !selectedBankId || selectedBankId.startsWith("olympia_preset");
      const olympiaQuestionSet = isPreset ? undefined : (selectedBank as any)?.set;

      if (modeToUse === "OLYMPIA" && selectedBankId && !isPreset && !olympiaQuestionSet) {
        throw new Error(
          `Không đọc được dữ liệu bộ đề Olympia "${selectedBank?.title || selectedBankId}". Vui lòng kiểm tra lại bộ đề trước khi tạo phòng!`
        );
      }

      const chosenBankTitle = modeToUse === "OLYMPIA"
        ? (selectedBank?.title || `Đề Thi Olympia (${olympiaRulesetId})`)
        : selectedBank?.title;

      const res = await fetch("/api/sandbox/create", {
        method: "POST",
        headers,
        body: JSON.stringify({
          mode: modeToUse,
          quizBankId: selectedBankId,
          quizBankTitle: chosenBankTitle,
          teams: sandboxCustomTeams,
          config: modeToUse === "OLYMPIA" ? {
            olympia: {
              rulesetId: olympiaRulesetId,
              o22Quarter: olympiaRulesetId === "O22" ? olympiaO22Quarter : undefined,
              chpQuestionLimit: olympiaChpLimit,
              playIntroOnCreate: sandboxPlayIntroOnCreate,
              questionSet: olympiaQuestionSet,
            }
          } : {
            playIntroOnCreate: sandboxPlayIntroOnCreate,
          },
        }),
      });

      if (!res.ok) {
        let serverError = `Lỗi máy chủ (${res.status})`;
        try {
          const errData = await res.json();
          if (errData?.error) serverError = errData.error;
        } catch {
          const rawTxt = await res.text().catch(() => "");
          if (rawTxt.includes("413")) {
            serverError = "Dữ liệu bộ đề vượt quá giới hạn tải lên (Nginx 413). Vui lòng chọn bộ đề nhẹ hơn.";
          } else if (rawTxt.includes("502")) {
            serverError = "Máy chủ đang cập nhật (502 Bad Gateway). Vui lòng thử lại sau 3 giây.";
          } else if (rawTxt) {
            serverError = `Lỗi HTTP ${res.status}: ${rawTxt.slice(0, 100)}`;
          }
        }
        throw new Error(serverError);
      }

      const data = await res.json();
      if (data.success && data.code) {
        if (data.hostKey) {
          localStorage.setItem(`host_key_${data.code}`, data.hostKey);
        }
        // Nạp ngầm bàn đấu NGAY LẬP TỨC vào DOM (đang được che kín bởi transition loading)
        setCurrentQuestion(null);
        setRevealPayload(null);
        setTimer(null);
        setMatchStarting(null);
        setQuestionPrepare(null);
        setIntermission(null);
        setAdminQuestionData(null);
        adminQuestionDataRef.current = null;
        setOlympiaState(null);
        setCode(data.code);
        setIsOfflineSandbox(false);
        setSelectedMode(data.mode || modeToUse);
        saveSandboxSession(data.code, false, data.mode || modeToUse, selectedBankId, data.hostKey, data.name);
        connectAdminSocket(data.code);
        const modeLabel = (data.mode || modeToUse) === "OLYMPIA"
          ? `Đường Lên Đỉnh Olympia - ${olympiaRulesetId}`
          : (MODE_DISPLAY_NAMES[(data.mode || modeToUse) as GameMode] || data.mode);
        addLog(`⚡ Đã khởi tạo Sandbox Online: Phòng ${data.code} (${modeLabel}) - Bộ đề: ${data.quizBankTitle || chosenBankTitle || "Đề thi Olympia Chuẩn"}`);

        // Chờ 150ms để React hoàn tất mount bàn đấu ngầm, sau đó kích hoạt pha quét logo 110vh & vén màn
        setTimeout(() => {
          setIsLaunchReady(true);
        }, 150);
      } else {
        setIsLaunchingAnim(false);
        setIsLaunchReady(false);
        const errorMsg = data?.error || "Không thể tạo phòng Sandbox trên máy chủ";
        addLog(`❌ Không thể tạo phòng online: ${errorMsg}`);
        const wantOffline = window.confirm(`Không thể tạo phòng Sandbox Online trên máy chủ:\n\n"${errorMsg}"\n\nBạn có muốn chuyển sang chế độ Sandbox Offline (mô phỏng trên trình duyệt) không?`);
        if (wantOffline) {
          if (modeToUse === "OLYMPIA") {
            setIsOfflineSandbox(true);
            setOlympiaSandboxActive(true);
            setCode("OFFLINE");
            setSelectedMode("OLYMPIA");
            saveSandboxSession("OFFLINE", true, "OLYMPIA", selectedBankId);
            setIsLaunchReady(true);
          } else {
            startOfflineSandbox(modeToUse, selectedBankId);
            setIsLaunchReady(true);
          }
        }
      }
    } catch (err: any) {
      setIsLaunchingAnim(false);
      setIsLaunchReady(false);
      const errorMsg = err?.message || "Lỗi kết nối mạng";
      addLog(`❌ Lỗi kết nối mạng: ${errorMsg}`);
      const wantOffline = window.confirm(`Lỗi kết nối mạng khi tạo Sandbox Online:\n\n"${errorMsg}"\n\nBạn có muốn chuyển sang chế độ Sandbox Offline (mô phỏng trên trình duyệt) không?`);
      if (wantOffline) {
        if (modeToUse === "OLYMPIA") {
          setIsOfflineSandbox(true);
          setOlympiaSandboxActive(true);
          setCode("OFFLINE");
          setSelectedMode("OLYMPIA");
          saveSandboxSession("OFFLINE", true, "OLYMPIA", selectedBankId);
          setIsLaunchReady(true);
        } else {
          startOfflineSandbox(modeToUse, selectedBankId);
          setIsLaunchReady(true);
        }
      }
    } finally {
      setCreating(false);
    }
  };

  const handleConnectExisting = (e: React.FormEvent) => {
    e.preventDefault();
    if (inputCode.trim().length === 6) {
      const clean = inputCode.trim();
      stopAndResetSandboxTts();
      setOlympiaState(null);
      setCurrentQuestion(null);
      setRevealPayload(null);
      setTimer(null);
      setMatchStarting(null);
      setQuestionPrepare(null);
      setIntermission(null);
      setAdminQuestionData(null);
      adminQuestionDataRef.current = null;
      prevScoresRef.current.clear();
      prevPlayerScoresRef.current.clear();
      setCode(clean);
      setIsOfflineSandbox(false);
      saveSandboxSession(clean, false, selectedMode);
      connectAdminSocket(clean);
    }
  };

  const handleExitSandboxRoom = useCallback(() => {
    stopAndResetSandboxTts();
    setOlympiaState(null);
    prevScoresRef.current.clear();
    prevPlayerScoresRef.current.clear();
    if (adminSocketRef.current) {
      adminSocketRef.current.disconnect();
      adminSocketRef.current = null;
    }
    botSocketsRef.current.forEach((s) => s.disconnect());
    botSocketsRef.current.clear();
    clearSandboxSession();
    setCode("");
    setRoomState(null);
    setCurrentQuestion(null);
    setRevealPayload(null);
    setTimer(null);
    setMatchStarting(null);
    setQuestionPrepare(null);
    setIntermission(null);
    setAdminQuestionData(null);
    adminQuestionDataRef.current = null;
    setIsOfflineSandbox(false);
    syncLocalSandboxRoomsState();
  }, [clearSandboxSession, syncLocalSandboxRoomsState, stopAndResetSandboxTts]);

  const handleDeleteSandboxRoom = useCallback(
    async (targetCode?: string, skipConfirm?: boolean) => {
      const codeToDelete = (targetCode || code || "").trim();
      if (!codeToDelete) return;
      if (!skipConfirm && !window.confirm(`Xóa hoàn toàn phòng Sandbox "${codeToDelete}" khỏi máy và máy chủ?`)) {
        return;
      }

      if (codeToDelete === code) {
        stopAndResetSandboxTts();
        setOlympiaState(null);
      }

      if (codeToDelete !== "OFFLINE" && !codeToDelete.startsWith("OFFLINE")) {
        try {
          const token =
            typeof window !== "undefined"
              ? localStorage.getItem("admin_token") || sessionStorage.getItem("admin_token")
              : null;
          const hostKey =
            typeof window !== "undefined" ? localStorage.getItem(`host_key_${codeToDelete}`) : null;
          const headers: Record<string, string> = {};
          if (token) headers["Authorization"] = `Bearer ${token}`;
          if (hostKey) headers["x-host-key"] = hostKey;
          await fetch(`/api/rooms/${codeToDelete}`, { method: "DELETE", headers });
        } catch {}
      }

      removeSandboxRoomFromLocal(codeToDelete);
      if (codeToDelete === code) {
        handleExitSandboxRoom();
      } else {
        syncLocalSandboxRoomsState();
      }
      addLog(`🗑️ Đã xóa phòng Sandbox: ${codeToDelete}`);
    },
    [code, removeSandboxRoomFromLocal, handleExitSandboxRoom, syncLocalSandboxRoomsState, addLog, stopAndResetSandboxTts]
  );

  const handleDeleteAllLocalSandboxRooms = useCallback(async () => {
    if (localSandboxRooms.length === 0) return;
    if (!window.confirm(`Xóa toàn bộ ${localSandboxRooms.length} phòng Sandbox đã lưu trên máy (và trên máy chủ)?`)) {
      return;
    }
    for (const r of localSandboxRooms) {
      await handleDeleteSandboxRoom(r.code, true);
    }
    try {
      localStorage.removeItem("sandbox_local_rooms");
      setLocalSandboxRooms([]);
    } catch {}
  }, [localSandboxRooms, handleDeleteSandboxRoom]);

  // ── Host Actions ──────────────────────────────────────────────────────────
  const replenishOfflineTeamPowerups = () => {
    setRoomState((prev) => {
      if (!prev) return prev;
      const config = prev.config || {};
      if (config.powerupEnabled === false) return prev;

      const currentModeAllowed =
        (config.allowedPowerups as CardType[]) ||
        getDefaultAllowedPowerupsForMode((prev.mode || "CLASSIC") as GameMode);
      if (!currentModeAllowed || currentModeAllowed.length === 0) return prev;

      const maxHand = config.maxHandSize || 3;
      const sharedQuota = config.sharedPowerupTeamQuota ?? (prev.teams.length <= 3 ? 1 : 2);
      const sharedProbability = config.sharedPowerupProbability ?? DEFAULT_SHARED_POWERUP_PROBABILITY;

      const sharedAllowed = currentModeAllowed.filter((t) => isSharedPowerup(t));
      const privateAllowed = currentModeAllowed.filter((t) => !isSharedPowerup(t));
      const safePrivatePool = privateAllowed.length > 0 ? privateAllowed : currentModeAllowed;

      let currentSharedTeamCount = prev.teams.filter((t) =>
        !t.isEliminated && (t.cards || []).some((c: any) => !c.used && isSharedPowerup(c.type as CardType))
      ).length;

      let anyReplenished = false;
      const updatedTeams = prev.teams.map((t) => {
        if (t.isEliminated) return t;
        const activeUnused = (t.cards || []).filter((c: any) => !c.used).length;
        if (activeUnused >= maxHand) return t;

        const hasShared = (t.cards || []).some((c: any) => !c.used && isSharedPowerup(c.type as CardType));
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
          cardTypeToGive = safePrivatePool[Math.floor(Math.random() * safePrivatePool.length)];
        }

        const newCard = {
          id: `card_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
          type: cardTypeToGive,
          ownerType: "TEAM" as const,
          teamId: t.id,
          used: false,
        };
        anyReplenished = true;
        return {
          ...t,
          cards: [...(t.cards || []), newCard],
        };
      });

      if (!anyReplenished) return prev;

      const nextState = { ...prev, teams: updatedTeams };
      roomStateRef.current = nextState;
      syncToIframes({ roomState: nextState });
      addLog(`🎁 [Hồi thẻ hiệp]: Đã hồi +1 thẻ cho các đội còn dưới ${maxHand} thẻ!`);
      return nextState;
    });
  };

  const launchOfflineQuestion = (nextIdx: number) => {
    if (offlineIntermissionTimerRef.current) {
      clearTimeout(offlineIntermissionTimerRef.current);
      offlineIntermissionTimerRef.current = null;
    }
    setIntermission(null);
    if (offlineTimerRef.current) {
      clearInterval(offlineTimerRef.current);
      offlineTimerRef.current = null;
    }
    offlineAnswersRef.current.clear();
    offlineFinalizedActorsRef.current.clear();
    setTeamSelectedAnswers({});
    offlineSharedPowerupUsedThisQuestionRef.current = false;

    // Multi-round replenish: Replenish +1 card for each team with < 3 cards every 3 questions
    if (nextIdx > 0 && nextIdx % 3 === 0) {
      replenishOfflineTeamPowerups();
    }

    const questions = offlineQuestionsRef.current;
    offlineQIndexRef.current = nextIdx;
    const q = questions[nextIdx] || DEFAULT_OFFLINE_BANK.questions![0];

    const normPoints = normalizeToThreeLevels(q.points || 10);
    const timeLimit = quantizeOlympiaTimeLimit(normPoints, q.timeLimit);
    const endsAt = Date.now() + timeLimit * 1000;
    const autoTimer = roomState?.config.autoTimerStart === true;
    const offlineQId = q.id || `q_${nextIdx + 1}`;
    offlineUsedQuestionIdsRef.current.add(offlineQId);

    adminQuestionDataRef.current = {
      questionId: offlineQId,
      options: q.options || [],
      answer: q.answer,
      type: q.type,
      explanation: q.hint,
    };
    setAdminQuestionData(adminQuestionDataRef.current);

    const activeOfflineMatch =
      selectedMode === "TOURNAMENT"
        ? roomState?.tournamentState?.matches.find(
            (m) => m.id === roomState?.tournamentState?.currentMatchId || m.status === "IN_PROGRESS"
          ) || roomState?.tournamentState?.matches[0]
        : undefined;

    const qState: QuestionState = {
      question: {
        id: offlineQId,
        type: q.type || "MC_SINGLE",
        content: q.content,
        options: q.options?.map((o: any) => ({ id: o.id, text: o.text, isCorrect: o.isCorrect })),
        points: normPoints,
        timeLimit,
        hint: q.hint,
        order: (selectedMode === "MYSTERY_QUEST" && roomState?.mysteryQuestState ? roomState.mysteryQuestState.currentTurnIndex : nextIdx) + 1,
      },
      timeLimit,
      startedAt: Date.now(),
      endsAt: (selectedMode === "BOUNCEBACK" || !autoTimer) ? undefined : endsAt,
      serverTime: Date.now(),
      activeBoosts: [],
      hasSharedPowerupUsed: false,
      timerPending: selectedMode === "BOUNCEBACK" || !autoTimer,
      timerStarted: selectedMode !== "BOUNCEBACK" && autoTimer,
      buzzUnlocked: selectedMode === "BUZZ" ? false : true,
      buzzUnlockMode: "MANUAL",
      bouncebackSelectPhase: selectedMode === "BOUNCEBACK",
      answerSubmissionMode: roomState?.config.answerSubmissionMode || "ALLOW_CHANGE",
      totalParticipantsCount: roomState?.teams.length || 4,
      primaryTeamId:
        selectedMode === "BOUNCEBACK"
          ? roomState?.teams[nextIdx % (roomState?.teams.length || 4)]?.id
          : selectedMode === "MYSTERY_QUEST"
          ? (roomState?.mysteryQuestState?.currentTurnTeamId || roomState?.teams[nextIdx % (roomState?.teams.length || 4)]?.id)
          : selectedMode === "GRID_CARO"
          ? (roomState?.gridCaroState?.currentTurnTeamId || roomState?.teams[nextIdx % (roomState?.teams.length || 4)]?.id)
          : selectedMode === "DICE_RACE"
          ? (roomState?.diceRaceState?.currentTurnTeamId || roomState?.teams[nextIdx % (roomState?.teams.length || 4)]?.id)
          : selectedMode === "TOURNAMENT"
          ? (activeOfflineMatch?.team1Id || roomState?.teams[0]?.id)
          : undefined,
      primaryTeamName:
        selectedMode === "BOUNCEBACK"
          ? roomState?.teams[nextIdx % (roomState?.teams.length || 4)]?.name
          : selectedMode === "MYSTERY_QUEST"
          ? (roomState?.mysteryQuestState?.currentTurnTeamName || roomState?.teams[nextIdx % (roomState?.teams.length || 4)]?.name)
          : selectedMode === "GRID_CARO"
          ? (roomState?.gridCaroState?.currentTurnTeamName || roomState?.teams[nextIdx % (roomState?.teams.length || 4)]?.name)
          : selectedMode === "DICE_RACE"
          ? (roomState?.diceRaceState?.currentTurnTeamName || roomState?.teams[nextIdx % (roomState?.teams.length || 4)]?.name)
          : selectedMode === "TOURNAMENT"
          ? `${activeOfflineMatch?.team1Name || roomState?.teams[0]?.name || "Đội 1"} vs ${activeOfflineMatch?.team2Name || roomState?.teams[1]?.name || "Đội 2"}`
          : undefined,
      tournamentTeam1Id: selectedMode === "TOURNAMENT" ? (activeOfflineMatch?.team1Id || roomState?.teams[0]?.id) : undefined,
      tournamentTeam2Id: selectedMode === "TOURNAMENT" ? (activeOfflineMatch?.team2Id || roomState?.teams[1]?.id) : undefined,
      isGoldQuestion: selectedMode === "CLASSIC" && questions.length >= 7 && (
        normPoints === 30 || nextIdx >= Math.floor(questions.length * 0.7)
      ),
    };

    const prevForLaunch = roomStateRef.current;
    if (prevForLaunch) {
      const nextDice = prevForLaunch.diceRaceState
        ? { ...prevForLaunch.diceRaceState, canRollDice: false }
        : undefined;
      let nextMystery = prevForLaunch.mysteryQuestState;
      if (nextMystery) {
        nextMystery = {
          ...nextMystery,
          phase: "QUESTION_ACTIVE" as const,
          baseQuestionPoints: normPoints,
          cardsFlippedCount: 0,
          potPoints: 0,
          potMultiplier: 1,
          bombExploded: undefined,
          turnFinishedReason: undefined,
          storyResult: undefined,
          lastFlippedTile: undefined,
          decisionMade: undefined,
          pendingSteal: undefined,
          isPenaltySurvivalMode: false,
          survivalDilemmaPending: false,
          memoryPairsState: getInitialMemoryPairsState(nextMystery.promoPerk),
        };
        nextMystery = synchronizeMysteryStageWithQuestionPoints({
          state: nextMystery,
          questionPoints: normPoints,
          theme: nextMystery.theme,
          teams: prevForLaunch.teams,
        });
      }
      const nextLaunchedRoom: RoomState = {
        ...prevForLaunch,
        status: "PLAYING",
        currentQuestionIndex:
          selectedMode === "MYSTERY_QUEST" && prevForLaunch.mysteryQuestState
            ? prevForLaunch.mysteryQuestState.currentTurnIndex
            : nextIdx,
        diceRaceState: nextDice,
        mysteryQuestState: nextMystery,
      };
      roomStateRef.current = nextLaunchedRoom;
      setRoomState(nextLaunchedRoom);
    }
    currentQuestionRef.current = qState;
    revealPayloadRef.current = null;

    if (selectedMode === "BOUNCEBACK") {
      setCurrentQuestion(qState);
      setRevealPayload(null);
      setTimer(null);
      offlineRemainingRef.current = 0;
      if (offlineTimerRef.current) {
        clearInterval(offlineTimerRef.current);
        offlineTimerRef.current = null;
      }
      syncToIframes({
        currentQuestion: qState,
        timer: null,
        sharedPowerupLocked: false,
        sharedPowerupLockedTeamName: undefined,
      });
      addLog(`🎯 Đội [${qState.primaryTeamName || "Chính"}] đang chọn gói điểm (10/20/30đ)...`);
    } else if (selectedMode === "WAGER") {
      const prevWagerTeamId = roomState?.wagerState?.lastWagerTeamId;
      const initialWagers: Record<string, TeamWager> = {};
      (roomState?.teams || []).forEach((t) => {
        initialWagers[t.id] = { teamId: t.id, teamName: t.name, amount: 10, submitted: false };
      });
      const teamsCount = Math.max(1, (roomState?.teams || []).length);
      const wagerRounds = roomState?.config?.wagerRoundsPerTeam || 2;
      const currentRoundIdx = Math.floor(nextIdx / teamsCount);
      const wagerMultCap = Math.max(1.0, Math.min(3.0, Number(roomState?.config?.wagerMultiplierCap) || 2.5));
      const basePts = q.points || 10;
      const calculatedMaxBetCap = Math.floor(basePts * wagerMultCap);
      const currentBankTitle = quizBanks.find((b) => b.id === selectedBankId)?.title || "";
      const bloomLevel = getBloomLevelFromPoints(basePts);
      const configuredWagerDuration = roomState?.config?.wagerTimeSeconds || 15;
      const newWagerState: WagerState = {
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
        allowanceMinScore: 50,
        initialPoints: 50,
        topicPreview: getBroadTopic({
          topic: (q as any).topic,
          content: q.content,
          bankTitle: currentBankTitle,
        }),
        difficultyPreview: bloomLevel,
        teamWagers: initialWagers,
        teamBailouts: roomState?.wagerState?.teamBailouts || {},
        bailoutQueue: roomState?.wagerState?.bailoutQueue || [],
        currentQuestionBailoutUsed: false,
        maxBetCap: calculatedMaxBetCap,
        wagerMultiplierCap: wagerMultCap,
        baseQuestionPoints: basePts,
        roundIndex: currentRoundIdx,
        totalRounds: wagerRounds,
      };
      setRoomState((prev) => prev ? { ...prev, wagerState: newWagerState } : prev);
      setCurrentQuestion(null);
      setRevealPayload(null);
      setTimer({ remaining: 5, total: 5, endsAt: Date.now() + 5000 });
      syncToIframes({
        currentQuestion: null,
        roomState: { ...(roomState || {}), wagerState: newWagerState },
        timer: { remaining: 5, total: 5 },
        intermission: null,
      });
      addLog(`💰 Phiên cược câu #${nextIdx + 1} (Vòng ${currentRoundIdx + 1}/${wagerRounds}, trần ${calculatedMaxBetCap}đ) bắt đầu! 5s mở màn...`);

      let initRem = 5;
      if (offlineTimerRef.current) {
        clearInterval(offlineTimerRef.current);
        offlineTimerRef.current = null;
      }
      offlineTimerRef.current = setInterval(() => {
        initRem -= 1;
        if (initRem > 0) {
          const updatedState: WagerState = { ...newWagerState, wagerTimeRemaining: initRem };
          setRoomState((prev) => prev ? { ...prev, wagerState: updatedState } : prev);
          setTimer({ remaining: initRem, total: 5 });
          syncToIframes({
            roomState: { ...(roomState || {}), wagerState: updatedState },
            timer: { remaining: initRem, total: 5 },
          });
        } else {
          if (offlineTimerRef.current) {
            clearInterval(offlineTimerRef.current);
            offlineTimerRef.current = null;
          }
          const currentTeams = roomStateRef.current?.teams || [];
          const activeTeams = currentTeams.filter((t) => !t.isEliminated);
          const eligibleTeams = prevWagerTeamId && activeTeams.filter((t) => t.id !== prevWagerTeamId).length > 0
            ? activeTeams.filter((t) => t.id !== prevWagerTeamId)
            : activeTeams;

          // Round-robin opening assignment: câu 1 đội 1, câu 2 đội 2, câu 3 đội 3...
          const roundRobinIndex = nextIdx % eligibleTeams.length;
          const pickedTeam = eligibleTeams[roundRobinIndex] || activeTeams[0];
          const assignedWager = 10;
          if (pickedTeam) {
            newWagerState.currentHighestWager = assignedWager;
            newWagerState.lastWagerTeamId = pickedTeam.id;
            newWagerState.autoAssignedTeamId = pickedTeam.id;
            newWagerState.autoAssignedTeamName = pickedTeam.name;
            newWagerState.wagerHistory = [{
              order: 1,
              teamId: pickedTeam.id,
              teamName: pickedTeam.name,
              teamColor: pickedTeam.color,
              amount: assignedWager,
              timestamp: Date.now(),
            }];
            newWagerState.teamWagers[pickedTeam.id] = {
              teamId: pickedTeam.id,
              teamName: pickedTeam.name,
              amount: assignedWager,
              submitted: true,
              order: 1,
            };
            addLog(`🤖 Hệ thống chọn [${pickedTeam.name}] mở cược: ${assignedWager}đ`);
          }

          const nextMin = assignedWager + 5;
          const canAnyBet = checkOfflineCanAnyTeamBet(currentTeams, newWagerState, nextMin);
          if (!canAnyBet) {
            newWagerState.phase = "QUESTION_PERIOD";
            newWagerState.questionReady = false;
            newWagerState.wagerTimeRemaining = 0;

            setRoomState((prev) => prev ? { ...prev, wagerState: { ...newWagerState } } : prev);
            setTimer(null);
            syncToIframes({
              roomState: { ...(roomState || {}), wagerState: { ...newWagerState } },
              timer: null,
            });
            addLog(`👑 Đã chốt cược: [${pickedTeam?.name || "Đội cược"}] (${assignedWager}đ) do không còn đội nào đủ điều kiện nâng cược! Tự động mở câu hỏi sau 2.5s...`);
            setTimeout(() => {
              handleWagerLaunchQuestionRef.current();
            }, 2500);
            return;
          }

          let mainRem = configuredWagerDuration;
          newWagerState.wagerSubPhase = "MAIN_15S";
          newWagerState.wagerTimeRemaining = mainRem;
          newWagerState.wagerTimeTotal = configuredWagerDuration;

          setRoomState((prev) => prev ? { ...prev, wagerState: { ...newWagerState } } : prev);
          setTimer({ remaining: mainRem, total: configuredWagerDuration, endsAt: Date.now() + mainRem * 1000 });
          syncToIframes({
            roomState: { ...(roomState || {}), wagerState: { ...newWagerState } },
            timer: { remaining: mainRem, total: configuredWagerDuration, endsAt: Date.now() + mainRem * 1000 },
          });
          addLog(`💰 Bắt đầu ${configuredWagerDuration}s để các đội bí mật chốt cược!`);

          offlineTimerRef.current = setInterval(() => {
            mainRem -= 1;
            if (mainRem > 0) {
              const uState: WagerState = { ...newWagerState, wagerTimeRemaining: mainRem };
              setRoomState((prev) => {
                if (!prev) return prev;
                const nxt = { ...prev, wagerState: uState };
                roomStateRef.current = nxt;
                return nxt;
              });
              setTimer({ remaining: mainRem, total: configuredWagerDuration });
              syncToIframes({
                roomState: { ...(roomStateRef.current || {}), wagerState: uState },
                timer: { remaining: mainRem, total: configuredWagerDuration },
              });
            } else {
              if (offlineTimerRef.current) {
                clearInterval(offlineTimerRef.current);
                offlineTimerRef.current = null;
              }
              newWagerState.phase = "QUESTION_PERIOD";
              newWagerState.questionReady = false;
              newWagerState.wagerTimeRemaining = 0;

              setRoomState((prev) => {
                if (!prev) return prev;
                const nxt = { ...prev, wagerState: { ...newWagerState } };
                roomStateRef.current = nxt;
                return nxt;
              });
              setTimer(null);
              syncToIframes({
                roomState: { ...(roomStateRef.current || {}), wagerState: { ...newWagerState } },
                timer: null,
              });
              addLog(`⌛ Đã hết ${configuredWagerDuration}s cược! Tự động chốt cược và mở câu hỏi trong 2.5s...`);
              setTimeout(() => {
                handleWagerLaunchQuestionRef.current();
              }, 2500);
            }
          }, 1000);
        }
      }, 1000);
    } else {
      if (offlinePrepIntervalRef.current) {
        clearInterval(offlinePrepIntervalRef.current);
        offlinePrepIntervalRef.current = null;
      }
      setIntermission(null);
      setQuestionPrepare(null);
      setCurrentQuestion(qState);
      setRevealPayload(null);

      if (autoTimer) {
        setTimer({ remaining: timeLimit, total: timeLimit, endsAt });
        offlineRemainingRef.current = timeLimit;
        syncToIframes({
          matchStarting: null,
          intermission: null,
          questionPrepare: null,
          currentQuestion: qState,
          timer: { remaining: timeLimit, total: timeLimit, endsAt },
          sharedPowerupLocked: false,
          sharedPowerupLockedTeamName: undefined,
        });

        // Mode BUZZ: Nếu cài đặt tự động đếm giờ, chờ 3s đọc đề rồi mới tự động mở chuông
        if (selectedMode === "BUZZ") {
          setTimeout(() => {
            setCurrentQuestion((prev) => (prev ? { ...prev, buzzUnlocked: true } : prev));
            syncToIframes({ currentQuestion: { ...qState, buzzUnlocked: true } });
            addLog("🔔 [Tự động] Hết 3s đọc đề — Chuông đã MỞ KHÓA cho tất cả các đội bấm!");
          }, 3000);
        }

        offlineTimerRef.current = setInterval(() => {
          const rawRem = Math.max(0, Math.ceil((endsAt - Date.now()) / 1000));
          const rem = Math.min(offlineRemainingRef.current, Math.min(timeLimit, rawRem));
          offlineRemainingRef.current = rem;
          syncTimerToIframes({ remaining: rem, total: timeLimit, endsAt });
          if (rem <= 0) {
            if (offlineTimerRef.current) clearInterval(offlineTimerRef.current);
            offlineTimerRef.current = null;
            syncTimerToIframes({ remaining: 0, total: timeLimit, endsAt: 0 });
          }
        }, 500);
      } else {
        setTimer(null);
        syncToIframes({
          matchStarting: null,
          intermission: null,
          questionPrepare: null,
          currentQuestion: qState,
          timer: null,
          sharedPowerupLocked: false,
          sharedPowerupLockedTeamName: undefined,
        });
        addLog(`📖 Câu hỏi #${nextIdx + 1} đã mở ngay (Timer dừng cho MC đọc đề). Nhấn [Mở chuông] hoặc [Bắt đầu tính giờ] để mở chuông ngay lập tức không chờ!`);
      }
    }

    if (botAutoEnabled && selectedMode !== "BOUNCEBACK" && selectedMode !== "WAGER") {
      setTimeout(() => {
        handleTriggerAllBotsAnswer();
      }, 2200);
    }

    addLog(`Admin: Bắt đầu câu hỏi #${nextIdx + 1}: "${q.content.slice(0, 30)}..."`);
  };
  launchOfflineQuestionRef.current = launchOfflineQuestion;

  // ── Config Toggle Helper ──────────────────────────────────────────────────
  const updateConfig = useCallback(<K extends keyof NonNullable<RoomState["config"]>>(key: K, value: NonNullable<RoomState["config"]>[K]) => {
    setRoomState((prev) => {
      if (!prev) return prev;
      let nextWager = prev.wagerState;
      if (key === "wagerMultiplierCap" && nextWager) {
        const newMult = Number(value) || 2.5;
        const basePts = nextWager.baseQuestionPoints || 20;
        const newMaxBetCap = Math.floor(basePts * newMult);
        nextWager = {
          ...nextWager,
          wagerMultiplierCap: newMult,
          maxBetCap: newMaxBetCap,
        };
      }
      let derivedConfig: any = {};
      if (key === "matchMaxQuestions") {
        const maxQ = Number(value) || 0;
        derivedConfig = calculateModeDerivedConfig(prev.mode, maxQ, prev.teams.length);
        if (isOfflineSandbox) {
          const bank = (selectedBankId && offlineStorage.getLocalBankById(selectedBankId)) || DEFAULT_OFFLINE_BANK;
          const rawQ = (bank.questions || []).map((q: any) => ({
            ...q,
            points: normalizeToThreeLevels(q.points || 10),
          }));
          const alloc = allocateQuestionsForMatch({
            questions: rawQ,
            targetCount: maxQ > 0 ? maxQ : undefined,
            mode: prev.mode,
            teamsCount: prev.teams.length,
          });
          offlineQuestionsRef.current = alloc.allocatedQuestions;
        }
      }
      const effectiveValue = (key === "matchMaxQuestions" && derivedConfig.matchMaxQuestions !== undefined)
        ? derivedConfig.matchMaxQuestions
        : value;
      return {
        ...prev,
        config: { ...prev.config, ...derivedConfig, [key]: effectiveValue },
        wagerState: nextWager,
      };
    });
    addLog(`⚙️ Cài đặt [${String(key)}] = ${JSON.stringify(value)}`);

    if (!isOfflineSandbox) {
      adminSocketRef.current?.emit("admin:room:update_config", { key, value, code });
    } else {
      setTimeout(() => syncToIframes(), 50);
    }
  }, [addLog, isOfflineSandbox, syncToIframes, code]);

  const handleAdminNext = () => {
    if (isOfflineSandbox) {
      if (roomState?.status === "LOBBY") {
        offlineUsedQuestionIdsRef.current.clear();
        offlineAnswersRef.current.clear();
        let tourState: TournamentState | undefined = undefined;
        if (selectedMode === "TOURNAMENT") {
          const tourMatches = buildOfflineTournamentMatches(roomState?.teams || []);
          tourState = {
            matches: tourMatches,
            currentMatchId: tourMatches[0]?.id || "M1",
            questionsPerMatch: roomState?.config?.tournamentQuestionsPerMatch || 3,
          };
        }

        const warmupTotal = 5;
        const warmupEndsAt = Date.now() + warmupTotal * 1000 + 250;
        setMatchStarting({ seconds: warmupTotal, endsAt: warmupEndsAt, total: warmupTotal });
        syncToIframes({ matchStarting: { seconds: warmupTotal, endsAt: warmupEndsAt, total: warmupTotal } });
        addLog("🏁 Trận đấu bắt đầu! Đếm ngược chuẩn bị 5s...");

        const proceedAfterWarmup = () => {
          if (offlineWarmupIntervalRef.current) {
            clearInterval(offlineWarmupIntervalRef.current);
            offlineWarmupIntervalRef.current = null;
          }
          setMatchStarting(null);
          const baseState = roomStateRef.current || roomState;
          const updatedPlayingState: RoomState | null = baseState
            ? {
                ...baseState,
                status: "PLAYING",
                tournamentState: tourState || baseState.tournamentState,
              }
            : baseState;
          if (updatedPlayingState) {
            roomStateRef.current = updatedPlayingState;
            setRoomState(updatedPlayingState);
          } else {
            setRoomState((prev) => {
              if (!prev) return prev;
              const next = {
                ...prev,
                status: "PLAYING" as const,
                tournamentState: tourState || prev.tournamentState,
              };
              roomStateRef.current = next;
              return next;
            });
          }

          if (selectedMode === "DICE_RACE") {
            syncToIframes({
              matchStarting: null,
              roomState: updatedPlayingState || roomStateRef.current,
            });
            addLog("🏁 Cuộc đua cờ xí ngầu bắt đầu! Bàn cờ hiển thị toàn màn hình. Nhấn 'Hiện câu hỏi' khi sẵn sàng.");
            return;
          } else if (selectedMode === "GRID_CARO") {
            syncToIframes({
              matchStarting: null,
              roomState: updatedPlayingState || roomStateRef.current,
            });
            addLog("🏁 Bàn cờ Caro bắt đầu! Đội hiện tại chọn ô để mở câu hỏi.");
            return;
          } else if (selectedMode === "MAGIC_WHEEL") {
            const currentRState = roomStateRef.current || roomState;
            const updatedRoomState: RoomState = {
              ...(currentRState || {}),
              status: "PLAYING",
              magicWheelState: currentRState?.magicWheelState,
            };
            roomStateRef.current = updatedRoomState;
            setRoomState(updatedRoomState);
            setCurrentQuestion(null);
            setRevealPayload(null);
            setTimer(null);
            syncToIframes({
              matchStarting: null,
              roomState: updatedRoomState,
              magicWheelState: updatedRoomState.magicWheelState,
              currentQuestion: null,
              revealPayload: null,
              timer: null,
            });
            addLog("🎡 Vòng Quay Trí Tuệ (Magic Wheel) bắt đầu! Vòng quay nón và ô chữ 4x14 sẵn sàng.");
            return;
          }

          const questions = offlineQuestionsRef.current;
          if (questions.length === 0) return;
          let nextIdx = -1;
          for (let i = 0; i < questions.length; i++) {
            const qId = questions[i].id || `q_${i + 1}`;
            if (!offlineUsedQuestionIdsRef.current.has(qId)) {
              nextIdx = i;
              offlineUsedQuestionIdsRef.current.add(qId);
              break;
            }
          }
          if (nextIdx !== -1) {
            launchOfflineQuestion(nextIdx);
          }
        };

        pendingOfflineLaunchRef.current = proceedAfterWarmup;
        return;
      }

      const questions = offlineQuestionsRef.current;
      if (questions.length === 0) return;

      const targetTotal = getTargetTotalQuestions(
        selectedMode,
        roomState?.config,
        roomState?.teams.length || 4,
        questions.length
      );

      // Dừng trận đấu khi đủ số câu hỏi quy định theo luật hoặc hết bộ đề
      if (offlineUsedQuestionIdsRef.current.size >= targetTotal || offlineUsedQuestionIdsRef.current.size >= questions.length) {
        setRoomState((prev) => prev ? { ...prev, status: "FINISHED" } : prev);
        setCurrentQuestion(null);
        setRevealPayload(null);
        setIntermission(null);
        addLog(`🏁 Đã hoàn thành đủ ${targetTotal} câu hỏi theo luật thi đấu! Trận đấu kết thúc và công bố bảng xếp hạng.`);
        syncToIframes({ roomState: { ...(roomState || {}), status: "FINISHED" }, currentQuestion: null, intermission: null });
        return;
      }

      // Nếu đang ở màn hình Bảng xếp hạng giữa hiệp (Intermission): Bắt đầu câu hỏi tiếp theo ngay lập tức!
      if (intermission) {
        if (offlineIntermissionTimerRef.current) {
          clearTimeout(offlineIntermissionTimerRef.current);
          offlineIntermissionTimerRef.current = null;
        }
        const nextIdx = intermission.nextQuestionIndex;
        const qId = questions[nextIdx]?.id || `q_${nextIdx + 1}`;
        offlineUsedQuestionIdsRef.current.add(qId);
        setIntermission(null);
        launchOfflineQuestion(nextIdx);
        return;
      }

      // Chế độ bàn cờ/theo lượt (MYSTERY_QUEST, GRID_CARO, DICE_RACE): Chuyển lượt/về bàn cờ ngay lập tức 0ms, không treo đếm ngược 3s
      if (selectedMode === "GRID_CARO") {
        handleGridAdvanceNow();
        return;
      }
      if (selectedMode === "DICE_RACE") {
        if (!currentQuestion) {
          let nextIdx = -1;
          for (let i = 0; i < questions.length; i++) {
            const qId = questions[i].id || `q_${i + 1}`;
            if (!offlineUsedQuestionIdsRef.current.has(qId)) {
              nextIdx = i;
              break;
            }
          }
          if (nextIdx !== -1) {
            launchOfflineQuestion(nextIdx);
            return;
          }
        }
        setCurrentQuestion(null);
        setRevealPayload(null);
        setTimer(null);
        syncToIframes({ currentQuestion: null, revealPayload: null, timer: null });
        addLog("Admin: Quay về bàn cờ Đường Đua ngay lập tức (0s delay)");
        return;
      }
      if (selectedMode === "MYSTERY_QUEST") {
        setCurrentQuestion(null);
        setRevealPayload(null);
        setTimer(null);
        syncToIframes({ currentQuestion: null, revealPayload: null, timer: null });
        window.postMessage({ type: "MYSTERY_ADVANCE_TURN", action: "mystery_advance_turn" }, "*");
        return;
      }

      // Nếu đang trong câu hỏi hoặc vừa công bố đáp án xong: Chuyển qua màn hình Bảng xếp hạng giữa hiệp
      let nextIdx = -1;
      for (let i = 0; i < questions.length; i++) {
        const qId = questions[i].id || `q_${i + 1}`;
        if (!offlineUsedQuestionIdsRef.current.has(qId)) {
          nextIdx = i;
          break;
        }
      }

      if (nextIdx === -1) {
        setRoomState((prev) => prev ? { ...prev, status: "FINISHED" } : prev);
        setIntermission(null);
        addLog("🏁 Hết câu hỏi khả dụng! Trận đấu kết thúc.");
        syncToIframes({ roomState: { ...(roomState || {}), status: "FINISHED" }, currentQuestion: null, intermission: null });
        return;
      }

      if (offlineIntermissionTimerRef.current) {
        clearTimeout(offlineIntermissionTimerRef.current);
        offlineIntermissionTimerRef.current = null;
      }

      // Kích hoạt màn hình Bảng xếp hạng giữa hiệp (Leaderboard Intermission) với đếm ngược 3s tự động
      const intermissionPayload: GameIntermissionPayload = {
        nextQuestionIndex: nextIdx,
        totalQuestions: targetTotal,
        previousQuestionIndex: offlineQIndexRef.current,
        titleVi: `BẢNG XẾP HẠNG SAU CÂU #${offlineQIndexRef.current + 1}`,
        countdownSeconds: 3,
      };
      setIntermission(intermissionPayload);
      setCurrentQuestion(null);
      setRevealPayload(null);
      setTimer(null);
      syncToIframes({
        intermission: intermissionPayload,
        currentQuestion: null,
        revealPayload: null,
        timer: null,
      });
      // Hiển thị Bảng xếp hạng giữa hiệp (Leaderboard Intermission) - CHỈ chuyển sang câu tiếp theo khi Admin bấm Next!
      addLog(`📊 Đã hiển thị Bảng xếp hạng giữa hiệp (Sau câu #${offlineQIndexRef.current + 1}). Chờ Admin bấm để vào câu tiếp theo...`);
      return;
    }

    if (roomState?.status === "LOBBY") {
      addLog("⚡ Admin: Bắt đầu trận đấu — Đang khởi động 5s chuẩn bị...");
    }
    if (!adminSocketRef.current || !adminSocketRef.current.connected) {
      addLog("⚠️ Cảnh báo: Socket Admin chưa kết nối. Đang kết nối lại...");
      connectAdminSocket(code);
    }
    adminSocketRef.current?.emit("admin:next", { code });
    addLog("Admin: Bắt đầu / Next câu tiếp theo");
  };
  handleAdminNextRef.current = handleAdminNext;

  const handleConcludeMatch = () => {
    if (isOfflineSandbox) {
      if (offlineTimerRef.current) {
        clearInterval(offlineTimerRef.current);
        offlineTimerRef.current = null;
      }
      const questions = offlineQuestionsRef.current;
      const targetTotal = getTargetTotalQuestions(
        selectedMode,
        roomState?.config,
        roomState?.teams.length || 4,
        questions.length || 25
      );
      setRoomState((prev) => prev ? { ...prev, status: "FINISHED" } : prev);
      setCurrentQuestion(null);
      setRevealPayload(null);
      addLog(`🏆 Tổng kết trận đấu sau ${targetTotal} câu thi đấu hoàn tất! Trao giải và vinh danh.`);
      syncToIframes({ roomState: { ...(roomState || {}), status: "FINISHED" }, currentQuestion: null });
      return;
    }
    adminSocketRef.current?.emit("admin:next", { code });
  };

  const handleAdminReveal = () => {
    if (isOfflineSandbox) {
      if (offlineTimerRef.current) {
        clearInterval(offlineTimerRef.current);
        offlineTimerRef.current = null;
      }
      if (!currentQuestion) return;

      const qRaw = offlineQuestionsRef.current[offlineQIndexRef.current] || currentQuestion.question;
      const opts = qRaw.options as any[] | null;
      const correctOpts = opts && Array.isArray(opts) ? opts.filter((o: any) => o.isCorrect) : [];
      let correctId = "A";
      let correctAnswerText = "";
      if (correctOpts.length > 0) {
        correctId = correctOpts[0].id;
        const labels = ["A", "B", "C", "D", "E", "F"];
        correctAnswerText = correctOpts.map((o: any) => {
          const idx = (opts || []).findIndex((opt: any) => opt.id === o.id);
          const prefix = idx >= 0 && idx < labels.length ? `${labels[idx]}. ` : "";
          return `${prefix}${o.text}`;
        }).join(" | ");
      } else if (qRaw.answer) {
        correctId = qRaw.answer;
        correctAnswerText = qRaw.answer;
      }

      const answers: any[] = [];
      const scoreDeltas: { teamId: string; delta: number }[] = [];

      const isWagerMode = selectedMode === "WAGER";
      const curWager = roomState?.wagerState;
      const lastWagerTeamId = curWager?.lastWagerTeamId;
      const wagerAmount = curWager?.currentHighestWager || 10;
      const baseQPoints = normalizeToThreeLevels(currentQuestion.question.points || 10);

      const activeTesterId = activeTeamIdRef.current || stableTeams[activeTeamIndex]?.id || stableTeams[0]?.id || "t_0";

      // 1. Điểm các đội không cược khi đúng: 1/2 điểm gốc cố định (5đ/10đ/15đ), sai = 0đ
      const nonWagerCorrectPoints = Math.max(5, Math.floor(baseQPoints / 2));

      // 2. Tính số đội khác (không phải đội cược) trả lời đúng
      let otherCorrectCount = 0;
      (roomState?.teams || []).forEach((t) => {
        if (t.id !== lastWagerTeamId) {
          const recorded = offlineAnswersRef.current.get(t.id);
          const ansId = recorded ? recorded.answer : (t.id === activeTesterId ? correctId : "B");
          const isCorrect = recorded ? recorded.isCorrect : ansId === correctId;
          if (isCorrect) otherCorrectCount++;
        }
      });

      // 3. Tính điểm phạt đội cược nếu trả lời SAI:
      // Đơn vị phạt U = Round(Mức cược / 2), làm tròn về số chia hết cho 5 gần nhất
      const unitPenalty = Math.max(5, Math.round((wagerAmount / 2) / 5) * 5);
      let wagerPenalty = 0;
      if (otherCorrectCount > 0) {
        const maxPenaltyTeams = baseQPoints <= 10 ? 1 : (baseQPoints <= 20 ? 2 : 3);
        const effectiveTeams = Math.min(otherCorrectCount, maxPenaltyTeams);
        wagerPenalty = effectiveTeams * unitPenalty;
      }

      // Tính tỷ lệ đúng toàn phòng và độ phân biệt Top/Bottom trong sandbox
      const currentTeamsList = roomState?.teams || [];
      const totalSandboxAnswers = currentTeamsList.length;
      let correctSandboxCount = 0;
      const hasAnyRecorded = offlineAnswersRef.current.size > 0;
      currentTeamsList.forEach((t) => {
        const recorded = offlineAnswersRef.current.get(t.id);
        const ansId = recorded ? recorded.answer : (hasAnyRecorded ? null : (t.id === activeTesterId ? correctId : null));
        const isCorrect = recorded ? recorded.isCorrect : (ansId ? ansId === correctId : false);
        if (isCorrect) correctSandboxCount++;
      });
      const sandboxAccuracy = totalSandboxAnswers > 0 ? correctSandboxCount / totalSandboxAnswers : 1.0;

      const sortedSandboxTeams = [...currentTeamsList].sort((a, b) => b.score - a.score);
      const midPoint = Math.max(1, Math.floor(sortedSandboxTeams.length / 2));
      const topHalfIds = new Set(sortedSandboxTeams.slice(0, midPoint).map((t) => t.id));
      const bottomHalfIds = new Set(sortedSandboxTeams.slice(midPoint).map((t) => t.id));

      let topHalfCorrect = 0;
      let topHalfTotal = 0;
      let bottomHalfCorrect = 0;
      let bottomHalfTotal = 0;

      currentTeamsList.forEach((t) => {
        const recorded = offlineAnswersRef.current.get(t.id);
        const ansId = recorded ? recorded.answer : (hasAnyRecorded ? null : (t.id === activeTesterId ? correctId : null));
        const isCorrect = recorded ? recorded.isCorrect : (ansId ? ansId === correctId : false);
        if (topHalfIds.has(t.id)) {
          topHalfTotal++;
          if (isCorrect) topHalfCorrect++;
        } else if (bottomHalfIds.has(t.id)) {
          bottomHalfTotal++;
          if (isCorrect) bottomHalfCorrect++;
        }
      });

      const irtMetrics = calculateItemIRTMetrics({
        rawPoints: currentQuestion.question.points || 10,
        roomAccuracy: sandboxAccuracy,
        totalParticipants: totalSandboxAnswers,
        topHalfCorrect,
        topHalfTotal,
        bottomHalfCorrect,
        bottomHalfTotal,
      });

      const irtBonusPercent = (selectedMode === "CLASSIC" || selectedMode === "ELIMINATION")
        ? Math.round(irtMetrics.bonusRate * 100)
        : (sandboxAccuracy < 0.30 ? Math.round((0.30 - sandboxAccuracy) * 1.5 * 100) : 0);

      (roomState?.teams || []).forEach((t) => {
        const recorded = offlineAnswersRef.current.get(t.id);
        const ansId = recorded ? recorded.answer : (hasAnyRecorded ? null : (t.id === activeTesterId ? correctId : null));
        const isCorrect = recorded ? recorded.isCorrect : (ansId ? ansId === correctId : false);
        const timeSpent = recorded?.timeSpent ?? 3000;

        let pts = 0;
        let basePts = 0;
        let speedPts = 0;
        let rarityPts = 0;

        if (isWagerMode) {
          if (t.id === lastWagerTeamId) {
            pts = isCorrect ? wagerAmount : -wagerPenalty;
          } else {
            pts = isCorrect ? nonWagerCorrectPoints : 0;
          }
          basePts = pts;
        } else if (selectedMode === "ELIMINATION" && t.isEliminated) {
          pts = 0;
          basePts = 0;
        } else if (selectedMode === "CLASSIC" || selectedMode === "ELIMINATION") {
          const rawBase = currentQuestion.question.points || 10;
          const base = getBasePointsForMode(rawBase, selectedMode);
          const isGold = selectedMode === "CLASSIC" && Boolean(currentQuestion.isGoldQuestion);
          const effBase = isGold ? base * 2 : base;
          if (isCorrect) {
            const timeLimit = currentQuestion.timeLimit || 30;
            const ratio = Math.max(0, 1 - timeSpent / (timeLimit * 1000));
            basePts = Math.round(effBase * 0.5);
            speedPts = Math.round(effBase * 0.5 * ratio);
            rarityPts = irtMetrics.bonusRate > 0 ? Math.round(effBase * irtMetrics.bonusRate) : 0;
            pts = basePts + speedPts + rarityPts;
          } else {
            pts = 0;
            basePts = 0;
          }
        } else {
          const base = normalizeToThreeLevels(currentQuestion.question.points || 10);
          pts = isCorrect ? base : 0;
          basePts = pts;
        }

        const teamMult = offlineTeamMultiplierRef.current.get(t.id) || 1;
        if (teamMult > 1 && isCorrect) {
          pts *= teamMult;
          basePts *= teamMult;
          speedPts *= teamMult;
          rarityPts *= teamMult;
        }
        offlineTeamMultiplierRef.current.delete(t.id);

        if (t.shieldCount && t.shieldCount > 0 && pts < 0) {
          pts = 0;
          t.shieldCount -= 1;
        }

        answers.push({
          teamId: t.id,
          name: t.name,
          answer: [ansId],
          isCorrect,
          pointsAwarded: pts,
          timeSpent,
          basePoints: basePts,
          speedPoints: speedPts,
          rarityPoints: rarityPts,
        });
        scoreDeltas.push({ teamId: t.id, delta: pts });
      });

      const teamSummaries = (roomState?.teams || []).map((t) => {
        const delta = scoreDeltas.find((d) => d.teamId === t.id)?.delta || 0;
        const ans = answers.find((a) => a.teamId === t.id);
        const recorded = offlineAnswersRef.current.get(t.id);
        return {
          teamId: t.id,
          teamName: t.name,
          teamColor: t.color,
          totalOnlineMembers: 1,
          correctMembers: ans?.isCorrect ? 1 : 0,
          pointsAwarded: delta,
          speedBonus: ans?.speedPoints ? Math.round((ans.speedPoints / (ans.basePoints || 1)) * 100) : 0,
          multiplier: t.id === lastWagerTeamId ? Number((wagerAmount / baseQPoints).toFixed(1)) : 1,
          basePoints: ans?.basePoints ?? 0,
          speedPoints: ans?.speedPoints ?? 0,
          rarityPoints: ans?.rarityPoints ?? 0,
          avgTimeSpent: recorded?.timeSpent ?? ans?.timeSpent ?? 3000,
          isEliminated: t.isEliminated,
          effectiveDifficulty: irtMetrics.bEffective,
          discrimination: irtMetrics.discrimination,
        };
      });

      const payload = {
        questionId: currentQuestion.question.id,
        correctAnswer: [correctId],
        correctAnswerText: correctAnswerText || undefined,
        explanation: qRaw.hint || currentQuestion.question.hint || undefined,
        answers,
        teamSummaries,
        roomAccuracy: sandboxAccuracy,
        rarityBonusPercent: irtBonusPercent,
        effectiveDifficulty: irtMetrics.bEffective,
        itemDiscrimination: irtMetrics.discrimination,
      };

      const curTurnTeamId = roomState?.diceRaceState?.currentTurnTeamId;
      const curTeamAnswer = answers.find((a) => a.teamId === curTurnTeamId);
      const isCurTeamCorrect = Boolean(curTeamAnswer?.isCorrect);

      setRevealPayload(payload);
      syncToIframes({ revealPayload: payload });

      setRoomState((prev) => {
        if (!prev) return prev;
        let updatedTeams = prev.teams.map((t) => {
          const delta = scoreDeltas.find((d) => d.teamId === t.id)?.delta || 0;
          const ans = answers.find((a) => a.teamId === t.id);
          const hasAnswered = Boolean(ans && ans.answer && ans.answer.length > 0 && ans.answer[0]);
          const isCorrect = Boolean(ans?.isCorrect);

          let newGhostStreak = t.ghostStreak || 0;
          let newGhostTotalCorrect = t.ghostTotalCorrect || 0;
          let newGhostTotalAnswered = t.ghostTotalAnswered || 0;
          let newGhostCurrentRoundCorrect = t.ghostCurrentRoundCorrect || 0;

          if (selectedMode === "ELIMINATION" && t.isEliminated) {
            if (hasAnswered) {
              newGhostTotalAnswered += 1;
              if (isCorrect) {
                newGhostTotalCorrect += 1;
                newGhostCurrentRoundCorrect += 1;
                newGhostStreak += 1;
              } else {
                newGhostStreak = 0;
              }
            }
          }

          return {
            ...t,
            score: selectedMode === "WAGER" ? t.score + delta : Math.max(0, t.score + delta),
            isGhost: selectedMode === "ELIMINATION" && t.isEliminated,
            ghostStreak: newGhostStreak,
            ghostTotalCorrect: newGhostTotalCorrect,
            ghostTotalAnswered: newGhostTotalAnswered,
            ghostCurrentRoundCorrect: newGhostCurrentRoundCorrect,
            eliminationInterval: prev.config?.eliminationIntervalQuestions || 3,
          };
        });

        // Offline ELIMINATION stage boundary processing
        if (selectedMode === "ELIMINATION") {
          const interval = Math.max(1, prev.config?.eliminationIntervalQuestions || 3);
          const currentQNum = offlineQIndexRef.current + 1;

          if (currentQNum % interval === 0) {
            const currentStageNumber = Math.floor(currentQNum / interval);

            // 1. Evaluate round performance for each ghost team (100% correct -> ghostRoundAllCorrect)
            updatedTeams = updatedTeams.map((t) => {
              if (t.isEliminated) {
                const perfect = (t.ghostCurrentRoundCorrect || 0) >= interval;
                return {
                  ...t,
                  ghostRoundAllCorrect: t.ghostRoundAllCorrect || perfect,
                  ghostCurrentRoundCorrect: 0,
                };
              }
              return t;
            });

            // 2. Eliminate lowest active team
            const activeTeams = updatedTeams.filter((t) => !t.isEliminated);
            if (activeTeams.length > 1) {
              activeTeams.sort((a, b) => {
                if (a.score !== b.score) return a.score - b.score;
                return 0;
              });
              const toEliminate = activeTeams[0];
              updatedTeams = updatedTeams.map((t) => {
                if (t.id === toEliminate.id) {
                  return {
                    ...t,
                    isEliminated: true,
                    isGhost: true,
                    eliminatedAtStage: currentStageNumber,
                    firstGhostStage: currentStageNumber + 1,
                  };
                }
                return t;
              });
              addLog(`💀 [Vòng sinh tồn #${currentStageNumber}] Đội [${toEliminate.name}] có điểm thấp nhất và bị loại thành Bóng ma!`);
            }

            // 3. Ghost Revival Check at Penultimate Stage
            const totalQuestions = offlineQuestionsRef.current.length || 12;
            const totalStages = Math.floor(totalQuestions / interval);
            if (totalStages >= 4 && currentStageNumber === totalStages - 1) {
              const eliminatedCandidates = updatedTeams.filter((t) => t.isEliminated);
              if (eliminatedCandidates.length > 0) {
                eliminatedCandidates.sort((a, b) => {
                  const isPerfA = Boolean(a.ghostRoundAllCorrect);
                  const isPerfB = Boolean(b.ghostRoundAllCorrect);
                  if (isPerfA !== isPerfB) return isPerfA ? -1 : 1;
                  const accA = (a.ghostTotalAnswered || 0) > 0 ? (a.ghostTotalCorrect || 0) / a.ghostTotalAnswered! : 0;
                  const accB = (b.ghostTotalAnswered || 0) > 0 ? (b.ghostTotalCorrect || 0) / b.ghostTotalAnswered! : 0;
                  if (accA !== accB) return accB - accA;
                  return (b.ghostTotalCorrect || 0) - (a.ghostTotalCorrect || 0);
                });

                const candidateToRevive = eliminatedCandidates[0];
                const surviving = updatedTeams.filter((t) => !t.isEliminated);
                const minSurvivingScore = surviving.length > 0 ? Math.min(...surviving.map((t) => t.score)) : 0;

                updatedTeams = updatedTeams.map((t) => {
                  if (t.id === candidateToRevive.id) {
                    return {
                      ...t,
                      isEliminated: false,
                      isGhost: false,
                      score: minSurvivingScore,
                      ghostRoundAllCorrect: false,
                    };
                  }
                  return t;
                });

                const revivalPayload = {
                  round: currentStageNumber,
                  revivedTeamName: candidateToRevive.name,
                  revivedScore: minSurvivingScore,
                  eliminatedAtStage: candidateToRevive.eliminatedAtStage,
                };
                addLog(`✨ [HỒI SINH] Đội [${candidateToRevive.name}] đã HỒI SINH ngoạn mục với ${minSurvivingScore}đ!`);
                syncToIframes({ revivalNotice: revivalPayload });
              }
            }
          }
        }

        let nextWager = prev.wagerState;
        if (nextWager) {
          nextWager = { ...nextWager, phase: "REVEAL_PERIOD" };
        }

        let nextDice = prev.diceRaceState;
        if (prev.diceRaceState) {
          const teamIds = (prev.teams || []).map((t) => t.id);
          const curIdx = curTurnTeamId ? teamIds.indexOf(curTurnTeamId) : 0;
          const nextTeamId = teamIds[(curIdx + 1) % (teamIds.length || 1)];
          const nextTeamName = prev.teams.find((t) => t.id === nextTeamId)?.name;

          nextDice = {
            ...prev.diceRaceState,
            canRollDice: isCurTeamCorrect,
            currentTurnTeamId: isCurTeamCorrect ? prev.diceRaceState.currentTurnTeamId : nextTeamId,
            currentTurnTeamName: isCurTeamCorrect ? prev.diceRaceState.currentTurnTeamName : nextTeamName,
          };
        }

        let nextMystery = prev.mysteryQuestState;
        if (selectedMode === "MYSTERY_QUEST" && prev.mysteryQuestState) {
          const curMystery = prev.mysteryQuestState;
          const activeTeamId = curMystery.currentTurnTeamId;
          const activeAns = answers.find((a) => a.teamId === activeTeamId);
          const isCorrect = Boolean(activeAns?.isCorrect);

          if (isCorrect) {
            const curQ = currentQuestion?.question;
            const rawQ = curQ || offlineQuestionsRef.current[offlineQIndexRef.current];
            const basePts = normalizeToThreeLevels(curQ?.points || rawQ?.points || 10);
            const promo = generateMysteryPromoPerk(basePts, curMystery.miniGameType, {
              teams: prev.teams,
              currentTeamId: activeTeamId,
              currentRound: curMystery.currentRound ?? 1,
            });
            nextMystery = {
              ...curMystery,
              phase: "DECISION_CHOICE",
              baseQuestionPoints: basePts,
              potPoints: basePts,
              potMultiplier: 1,
              promoPerk: promo,
              hasShield: promo === "SHIELD_PROMO",
              decisionMade: undefined,
            };
            nextMystery = synchronizeMysteryStageWithQuestionPoints({
              state: nextMystery,
              questionPoints: basePts,
              theme: nextMystery.theme,
              teams: updatedTeams,
            });
          } else {
            const currentTeamObj = updatedTeams.find((t) => t.id === curMystery.currentTurnTeamId);
            const teamHearts = curMystery.teamHearts ? { ...curMystery.teamHearts } : {};
            const currentHearts = teamHearts[curMystery.currentTurnTeamId] ?? currentTeamObj?.hearts ?? curMystery.initialHeartsPerTeam ?? 0;
            const currentScore = currentTeamObj?.score || 0;
            const curQ = currentQuestion?.question;
            const rawQ = curQ || offlineQuestionsRef.current[offlineQIndexRef.current];
            const basePts = normalizeToThreeLevels(curQ?.points || rawQ?.points || 10);

            curMystery.baseQuestionPoints = basePts;
            curMystery.potPoints = 0;
            curMystery.potMultiplier = 1;
            curMystery.turnFinishedReason = undefined;

            // KHI TRẢ LỜI SAI:
            // Nếu còn tim: Chỉ có 1 trong 2 lựa chọn: hoặc giữ nguyên điểm nhưng mất hết tim, hoặc chơi minigame!
            // Nếu đã hết tim (0 tim): Bắt buộc vào thẳng Minigame Sinh Tử!
            if (currentHearts > 0) {
              nextMystery = {
                ...curMystery,
                phase: "DECISION_CHOICE",
                survivalDilemmaPending: true,
                survivalDilemmaChoice: undefined,
                isPenaltySurvivalMode: false,
                teamHearts,
              };
            } else {
              const clonedState = {
                ...curMystery,
                survivalDilemmaPending: false,
                teamHearts,
              };
              startSurvivalPenaltyMinigame({
                state: clonedState,
                team: currentTeamObj!,
                allTeams: updatedTeams,
              });
              nextMystery = clonedState;
            }
          }
        }

        let nextGrid = prev.gridCaroState;
        if (selectedMode === "GRID_CARO" && prev.gridCaroState) {
          const curGrid = prev.gridCaroState;
          const targetTid = curGrid.currentTurnTeamId;
          const curAns = answers.find((a) => a.teamId === targetTid);
          const isCorrect = Boolean(curAns?.isCorrect);
          const cell = curGrid.selectedCellId ? curGrid.cells.find((c) => c.id === curGrid.selectedCellId) : null;

          if (cell) {
            let nextCaroAchieved = [...(curGrid.caroAchievedTeams || [])];
            const nextCells = curGrid.cells.map((c) => {
              if (c.id !== cell.id) return c;
              if (isCorrect && targetTid) {
                const tObj = updatedTeams.find((t) => t.id === targetTid);
                return {
                  ...c,
                  isCompleted: true,
                  claimedByTeamId: targetTid,
                  claimedByTeamName: tObj?.name,
                  claimedByTeamColor: tObj?.color,
                };
              } else {
                return {
                  ...c,
                  isCompleted: false,
                  claimedByTeamId: undefined,
                  claimedByTeamName: undefined,
                  claimedByTeamColor: undefined,
                };
              }
            });

            if (isCorrect && targetTid && curGrid.caroEnabled) {
              const tObj = updatedTeams.find((t) => t.id === targetTid);
              if (tObj && !nextCaroAchieved.includes(tObj.name)) {
                const winningStreak = checkGridCaroStreak(
                  nextCells,
                  curGrid.rows,
                  curGrid.cols,
                  targetTid,
                  curGrid.streakTargetK
                );
                if (winningStreak && winningStreak.length > 0) {
                  const streakPtsSum = winningStreak.reduce((acc, c) => acc + c.points, 0);
                  const avgPts = streakPtsSum / winningStreak.length;
                  const dynamicBonus = Math.max(10, Math.round(avgPts / 5) * 5);
                  nextCaroAchieved.push(tObj.name);
                  updatedTeams = updatedTeams.map((t) =>
                    t.id === targetTid ? { ...t, score: t.score + dynamicBonus } : t
                  );
                  addLog(`🎉 [CARO STREAK!] Đội [${tObj.name}] hoàn thành chuỗi ${curGrid.streakTargetK} ô Caro! Nhận thưởng +${dynamicBonus}đ!`);
                }
              }
            }

            nextGrid = {
              ...curGrid,
              cells: nextCells,
              caroAchievedTeams: nextCaroAchieved,
            };
          }
        }

        let nextTournament = prev.tournamentState;
        if (selectedMode === "TOURNAMENT" && prev.tournamentState) {
          const curTour = prev.tournamentState;
          const curMatch = curTour.matches.find((m) => m.id === curTour.currentMatchId || m.status === "IN_PROGRESS");
          if (curMatch) {
            const t1Ans = curMatch.team1Id ? answers.find((a) => a.teamId === curMatch.team1Id) : null;
            const t2Ans = curMatch.team2Id ? answers.find((a) => a.teamId === curMatch.team2Id) : null;
            const basePts = currentQuestion?.question?.points || 10;

            const t1Earned = t1Ans?.isCorrect ? basePts : 0;
            const t2Earned = t2Ans?.isCorrect ? basePts : 0;

            const nextMatches = curTour.matches.map((m) => {
              if (m.id !== curMatch.id) return m;
              const updatedMatch = {
                ...m,
                team1Score: (m.team1Score || 0) + t1Earned,
                team2Score: (m.team2Score || 0) + t2Earned,
                currentQuestionInMatch: (m.currentQuestionInMatch || 0) + 1,
              };

              if (updatedMatch.currentQuestionInMatch >= updatedMatch.totalQuestionsInMatch) {
                if (updatedMatch.team1Score === updatedMatch.team2Score && updatedMatch.team1Id && updatedMatch.team2Id) {
                  updatedMatch.totalQuestionsInMatch += 1;
                  updatedMatch.isTieBreaker = true;
                } else {
                  updatedMatch.status = "COMPLETED" as const;
                  updatedMatch.isTieBreaker = false;
                  const winnerId = updatedMatch.team1Score > updatedMatch.team2Score ? updatedMatch.team1Id : updatedMatch.team2Id;
                  const winnerName = updatedMatch.team1Score > updatedMatch.team2Score ? updatedMatch.team1Name : updatedMatch.team2Name;
                  const winnerColor = winnerId === updatedMatch.team1Id ? updatedMatch.team1Color : updatedMatch.team2Color;
                  updatedMatch.winnerTeamId = winnerId;
                  updatedMatch.recap = {
                    team1Score: updatedMatch.team1Score,
                    team2Score: updatedMatch.team2Score,
                    winnerId,
                    winnerName: winnerName || "?",
                  };
                }
              }
              return updatedMatch;
            });

            const matchNow = nextMatches.find((m) => m.id === curMatch.id);
            let champId = curTour.championTeamId;
            let champName = curTour.championTeamName;

            if (matchNow && matchNow.status === "COMPLETED") {
              if (matchNow.id === "FINAL") {
                champId = matchNow.winnerTeamId;
                champName = matchNow.recap?.winnerName;
                addLog(`🏆 [TOURNAMENT] Đội [${champName}] đã giành chức VÔ ĐỊCH!`);
              } else {
                const finalMatch = nextMatches.find((m) => m.id === "FINAL");
                if (finalMatch) {
                  if (!finalMatch.team1Id) {
                    finalMatch.team1Id = matchNow.winnerTeamId;
                    finalMatch.team1Name = matchNow.recap?.winnerName;
                    finalMatch.team1Color = matchNow.winnerTeamId === matchNow.team1Id ? matchNow.team1Color : matchNow.team2Color;
                  } else if (!finalMatch.team2Id) {
                    finalMatch.team2Id = matchNow.winnerTeamId;
                    finalMatch.team2Name = matchNow.recap?.winnerName;
                    finalMatch.team2Color = matchNow.winnerTeamId === matchNow.team1Id ? matchNow.team1Color : matchNow.team2Color;
                  }
                }
              }
            }

            nextTournament = {
              ...curTour,
              matches: nextMatches,
              championTeamId: champId,
              championTeamName: champName,
            };
          }
        }

        const nextRoomState = {
          ...prev,
          teams: updatedTeams,
          diceRaceState: nextDice,
          wagerState: nextWager,
          mysteryQuestState: nextMystery,
          gridCaroState: nextGrid,
          tournamentState: nextTournament,
        };
        roomStateRef.current = nextRoomState;
        syncToIframes({
          roomState: nextRoomState,
          mysteryQuestState: nextMystery,
          gridCaroState: nextGrid,
          tournamentState: nextTournament,
        });
        return nextRoomState;
      });

      if (selectedMode === "MYSTERY_QUEST") {
        const curMystery = roomState?.mysteryQuestState;
        const curName = curMystery?.currentTurnTeamName || "Đội thi";
        const curTeamAns = answers.find((a) => a.teamId === curMystery?.currentTurnTeamId);
        if (curTeamAns?.isCorrect) {
          addLog(`🎉 [${curName}] trả lời ĐÚNG! Nhận ${currentQuestion.question.points || 20}đ vào Hũ và mở khóa Thử thách Lật Thẻ!`);
        } else {
          addLog(`❌ [${curName}] trả lời CHƯA ĐÚNG! Lượt thi kết thúc với 0 điểm.`);
        }
      }

      if (selectedMode === "DICE_RACE") {
        const curName = roomState?.diceRaceState?.currentTurnTeamName || curTurnTeamId;
        if (isCurTeamCorrect) {
          addLog(`🎲 [${curName}] trả lời ĐÚNG! Đã mở quyền gieo xúc xắc!`);
          if (botAutoEnabled && curTurnTeamId && curTurnTeamId !== activeTesterId) {
            setTimeout(() => {
              handleDiceRollManual();
            }, 1800);
          }
        } else {
          addLog(`❌ [${curName}] trả lời SAI! Mất lượt đổ xúc xắc.`);
        }
      }

      addLog(`Admin: Đã công bố đáp án câu hỏi #${offlineQIndexRef.current + 1}`);
      return;
    }

    adminSocketRef.current?.emit("admin:reveal", { code });
    addLog("Admin: Công bố đáp án");
  };

  const handleSkipTimerToOneSecond = () => {
    if (isOfflineSandbox) {
      offlineRemainingRef.current = 1;
      const endsAt = Date.now() + 1000;
      setTimer((prev) => prev ? { ...prev, remaining: 1, endsAt } : { remaining: 1, total: 30, endsAt });
      syncToIframes({ timer: { remaining: 1, total: currentQuestion?.timeLimit || 30, endsAt } });
      addLog("⚡ Admin tua nhanh: Đặt đếm ngược còn 1s!");
      return;
    }

    adminSocketRef.current?.emit("admin:timer:set", { seconds: 1, code });
    addLog("⚡ Admin tua nhanh: Đặt đếm ngược còn 1s!");
  };

  const handleAdminStopEarly = () => {
    if (isOfflineSandbox) {
      if (offlineTimerRef.current) {
        clearInterval(offlineTimerRef.current);
        offlineTimerRef.current = null;
      }
      offlineRemainingRef.current = 0;
      setTimer({ remaining: 0, total: currentQuestion?.timeLimit || 30, endsAt: 0 });
      syncToIframes({ timer: { remaining: 0, total: currentQuestion?.timeLimit || 30, endsAt: 0 } });
      addLog("⏹️ Admin đã bấm Dừng thời gian sớm!");
      setTimeout(() => {
        handleAdminReveal();
      }, 500);
      return;
    }

    adminSocketRef.current?.emit("admin:timer:stop_early", { code });
    addLog("Admin: Dừng thời gian sớm");
  };

  const handlePauseResume = () => {
    if (isOfflineSandbox) {
      setRoomState((prev) => {
        if (!prev) return prev;
        const nextStatus = prev.status === "PAUSED" ? "PLAYING" : "PAUSED";
        addLog(`Admin: ${nextStatus === "PAUSED" ? "Tạm dừng" : "Tiếp tục"} trận đấu`);
        return { ...prev, status: nextStatus };
      });
      return;
    }

    if (roomState?.status === "PAUSED") {
      adminSocketRef.current?.emit("admin:resume", { code });
      addLog("Admin: Tiếp tục trận đấu");
    } else {
      adminSocketRef.current?.emit("admin:pause", { code });
      addLog("Admin: Tạm dừng trận đấu");
    }
  };

  const handleStartTimer = () => {
    if (selectedMode === "BOUNCEBACK" && currentQuestion?.stealBuzzedTeamId) {
      handleBouncebackStartStealAnswer();
      return;
    }
    if (selectedMode === "BUZZ" && currentQuestion?.buzzedTeamId && !currentQuestion.buzzAnsweringActive) {
      handleBuzzStartAnswer();
      return;
    }

    if (isOfflineSandbox) {
      if (!currentQuestion) return;
      const ptsLimit = currentQuestion.selectedPointLevel === 10 ? 15 : currentQuestion.selectedPointLevel === 20 ? 20 : currentQuestion.selectedPointLevel === 30 ? 30 : null;
      const timeLimit = ptsLimit || quantizeOlympiaTimeLimit(currentQuestion.question?.points || 10, currentQuestion.timeLimit);
      const endsAt = Date.now() + timeLimit * 1000;
      const updatedQ: QuestionState = {
        ...currentQuestion,
        timerPending: false,
        timerStarted: true,
        endsAt,
        timeLimit,
        serverTime: Date.now(),
        buzzUnlocked: selectedMode === "BUZZ" ? true : currentQuestion.buzzUnlocked,
      };
      setCurrentQuestion(updatedQ);
      offlineRemainingRef.current = timeLimit;
      setTimer({ remaining: timeLimit, total: timeLimit, endsAt });
      syncToIframes({ currentQuestion: updatedQ, timer: { remaining: timeLimit, total: timeLimit, endsAt } });

      if (offlineTimerRef.current) clearInterval(offlineTimerRef.current);
      offlineTimerRef.current = setInterval(() => {
        const rawRem = Math.max(0, Math.ceil((endsAt - Date.now()) / 1000));
        const rem = Math.min(offlineRemainingRef.current, Math.min(timeLimit, rawRem));
        offlineRemainingRef.current = rem;
        syncTimerToIframes({ remaining: rem, total: timeLimit, endsAt });
        if (rem <= 0) {
          if (offlineTimerRef.current) clearInterval(offlineTimerRef.current);
          offlineTimerRef.current = null;
          syncTimerToIframes({ remaining: 0, total: timeLimit, endsAt: 0 });
        }
      }, 500);
      addLog(`Admin: Bắt đầu tính giờ (${timeLimit}s)${selectedMode === "BUZZ" ? " & Mở chuông ngay lập tức" : ""}`);
      return;
    }

    adminSocketRef.current?.emit("admin:question:start_timer");
    addLog("Admin: Bắt đầu tính giờ");
  };

  // ── Magic Wheel Dedicated Admin Controls ──────────────────────────────────
  const handleMagicWheelQuickSpin = () => {
    const power = Math.floor(Math.random() * 40 + 50);
    // Optimistic UI: Lập tức kích hoạt trạng thái quay và phát âm thanh, xóa bỏ độ trễ so với máy thí sinh
    soundManager.playMagicWheelSpin();
    setRoomState((prev) => {
      if (!prev || !prev.magicWheelState) return prev;
      const cur = { ...prev.magicWheelState, isSpinning: true, spinPower: power };
      const nextRoom = { ...prev, magicWheelState: cur };
      roomStateRef.current = nextRoom;
      syncToIframes({ roomState: nextRoom });
      return nextRoom;
    });

    if (adminSocketRef.current?.connected) {
      adminSocketRef.current.emit("magic_wheel:spin" as any, { power });
    } else {
      window.postMessage({ type: "MAGIC_WHEEL_SPIN", power }, "*");
    }
    addLog(`🎡 [Quản trò] Quay nón với lực ${power}%`);
  };

  const handleMagicWheelPassTurn = () => {
    if (adminSocketRef.current?.connected) {
      adminSocketRef.current.emit("admin:magic_wheel:pass_turn" as any);
    } else {
      window.postMessage({ type: "MAGIC_WHEEL_PASS_TURN" }, "*");
    }
    addLog(`⏭️ [Quản trò] Đổi lượt sang đội kế tiếp`);
  };

  const handleMagicWheelQuickRevealLetter = () => {
    if (adminSocketRef.current?.connected) {
      adminSocketRef.current.emit("admin:magic_wheel:quick_reveal_letter" as any);
    } else {
      window.postMessage({ type: "MAGIC_WHEEL_QUICK_REVEAL" }, "*");
    }
    addLog(`🔤 [Quản trò] Mở nhanh 1 chữ cái trên bàn cờ`);
  };

  const handleMagicWheelTriggerLucky = () => {
    const mw = roomStateRef.current?.magicWheelState;
    if (mw?.currentPuzzle) {
      const p = mw.currentPuzzle;
      const unrevealed: number[] = [];
      for (let i = 0; i < p.secretPhrase.length; i++) {
        if (p.secretPhrase[i] !== " " && !p.revealedIndices.includes(i)) unrevealed.push(i);
      }
      if (unrevealed.length > 0) {
        const randomIdx = unrevealed[Math.floor(Math.random() * unrevealed.length)];
        if (adminSocketRef.current?.connected) {
          adminSocketRef.current.emit("magic_wheel:lucky_pick" as any, { index: randomIdx });
        } else {
          window.postMessage({ type: "MAGIC_WHEEL_LUCKY_PICK", index: randomIdx }, "*");
        }
        addLog(`🎁 [Quản trò] Kích hoạt ô May Mắn mở vị trí #${randomIdx + 1}`);
      }
    }
  };

  const handleMagicWheelDirectSolve = () => {
    const mw = roomStateRef.current?.magicWheelState;
    if (mw?.currentPuzzle) {
      const answer = mw.currentPuzzle.secretPhrase;
      if (adminSocketRef.current?.connected) {
        adminSocketRef.current.emit("magic_wheel:solve_puzzle" as any, { answer });
      } else {
        window.postMessage({ type: "MAGIC_WHEEL_SOLVE_PUZZLE", answer }, "*");
      }
      addLog(`🎯 [Quản trò] Đoán ô chữ chính xác: "${answer}"`);
    }
  };

  const handleMagicWheelRevealAll = () => {
    if (adminSocketRef.current?.connected) {
      adminSocketRef.current.emit("admin:magic_wheel:reveal_all" as any);
    } else {
      window.postMessage({ type: "MAGIC_WHEEL_REVEAL_ALL" }, "*");
    }
    addLog(`💡 [Quản trò] Mở toàn bộ ô chữ bí mật`);
  };

  const lastAdvanceTimestampRef = useRef<number>(0);
  const handleMagicWheelNextRound = () => {
    const now = Date.now();
    if (now - lastAdvanceTimestampRef.current < 800) return;
    lastAdvanceTimestampRef.current = now;

    if (adminSocketRef.current?.connected) {
      adminSocketRef.current.emit("admin:magic_wheel:advance_round" as any);
    } else {
      window.postMessage({ type: "MAGIC_WHEEL_ADVANCE_ROUND" }, "*");
    }
    addLog(`⏩ [Quản trò] Tiến sang vòng kế tiếp`);
  };

  const handleMagicWheelOpenBoard = () => {
    if (adminSocketRef.current?.connected) {
      adminSocketRef.current.emit("admin:magic_wheel:open_board" as any);
    } else {
      window.postMessage({ type: "MAGIC_WHEEL_OPEN_BOARD" }, "*");
    }
    addLog(`⭐ [Quản trò] Mở bảng ô chữ & công bố chủ đề!`);
  };

  const [showSandboxTempTextModal, setShowSandboxTempTextModal] = useState(false);
  const [sandboxTempTextInput, setSandboxTempTextInput] = useState("");

  const handleMagicWheelSetTempText = (text: string) => {
    const trimmed = text.trim().slice(0, 56);
    if (!trimmed) return;
    if (adminSocketRef.current?.connected) {
      adminSocketRef.current.emit("admin:magic_wheel:set_temporary_text" as any, { text: trimmed });
    } else {
      window.postMessage({ type: "MAGIC_WHEEL_SET_TEMPORARY_TEXT", text: trimmed }, "*");
    }
    addLog(`✍️ [Quản trò] Cài đặt chữ hiển thị tạm thời: "${trimmed}"`);
  };

  const handleMagicWheelClearTempText = () => {
    if (adminSocketRef.current?.connected) {
      adminSocketRef.current.emit("admin:magic_wheel:clear_temporary_text" as any);
    } else {
      window.postMessage({ type: "MAGIC_WHEEL_CLEAR_TEMPORARY_TEXT" }, "*");
    }
    addLog(`🗑️ [Quản trò] Đã xóa chữ hiển thị tạm thời`);
  };

  const handleMagicWheelSetDisplayLayout = (layout: "AUTO" | "STACKED" | "FOCUS_WHEEL" | "FOCUS_BOARD") => {
    if (adminSocketRef.current?.connected) {
      adminSocketRef.current.emit("admin:magic_wheel:set_display_layout" as any, { layout });
    } else {
      window.postMessage({ type: "MAGIC_WHEEL_SET_DISPLAY_LAYOUT", layout }, "*");
    }
    const label = layout === "AUTO" ? "Tự động" : layout === "STACKED" ? "Toàn diện Trên-Dưới" : layout === "FOCUS_WHEEL" ? "Focus Nón" : "Focus Bảng";
    addLog(`📺 [Quản trò] Chuyển bố cục Display: ${label}`);
  };

  const handleMagicWheelStartTossUp = () => {
    if (adminSocketRef.current?.connected) {
      adminSocketRef.current.emit("magic_wheel:toss_up_start" as any);
    } else {
      window.postMessage({ type: "MAGIC_WHEEL_TOSS_UP_START" }, "*");
    }
    addLog(`⚡ [Quản trò] Bắt đầu mở các chữ cái vòng đoán nhanh (0.75s/chữ)!`);
  };

  const handleToggleMagicWheelEdition = useCallback((targetEd?: "VIETNAMESE" | "ENGLISH") => {
    const isLocked = roomState?.status !== "LOBBY" || Boolean(matchStarting);
    if (isLocked) return;
    const curEd = roomState?.magicWheelState?.edition || (roomState?.config as any)?.magicWheelEdition || "VIETNAMESE";
    const nextEd: "VIETNAMESE" | "ENGLISH" = targetEd || (curEd === "ENGLISH" ? "VIETNAMESE" : "ENGLISH");
    lastUserEditionChangeTimestampRef.current = Date.now();
    setRoomState((prev) => {
      if (!prev) return prev;
      const mw = prev.magicWheelState ? { ...prev.magicWheelState, edition: nextEd } : prev.magicWheelState;
      const cfg = prev.config ? { ...(prev.config as any), magicWheelEdition: nextEd } : prev.config;
      const next: RoomState = { ...prev, magicWheelState: mw, config: cfg };
      roomStateRef.current = next;
      syncToIframes({ roomState: next, magicWheelState: mw });
      return next;
    });
    if (adminSocketRef.current?.connected) {
      adminSocketRef.current.emit("admin:magic_wheel:set_edition" as any, { edition: nextEd });
    } else {
      window.postMessage({ type: "MAGIC_WHEEL_SET_EDITION", edition: nextEd }, "*");
    }
    addLog(`⚙️ Đã chuyển sang: ${nextEd === "ENGLISH" ? "English" : "Tiếng Việt"}`);
  }, [roomState?.status, roomState?.magicWheelState?.edition, roomState?.config, matchStarting, syncToIframes, addLog]);

  // ── Magic Wheel Bot Automation Timer ──────────────────────────────────────
  const pendingBotWheelTimerRef = useRef<NodeJS.Timeout | null>(null);
  useEffect(() => {
    if (!botAutoEnabled || selectedMode !== "MAGIC_WHEEL") {
      if (pendingBotWheelTimerRef.current) {
        clearTimeout(pendingBotWheelTimerRef.current);
        pendingBotWheelTimerRef.current = null;
      }
      return;
    }

    const mw = roomState?.magicWheelState;
    if (!mw) return;

    const currentTurnTeamId = mw.currentTurnTeamId;
    const activeTesterId = activeTeamIdRef.current || stableTeams[activeTeamIndex]?.id;
    const isBotTurn = currentTurnTeamId && currentTurnTeamId !== activeTesterId;
    if (!isBotTurn) return;

    if (pendingBotWheelTimerRef.current) {
      clearTimeout(pendingBotWheelTimerRef.current);
    }

    if (mw.phase === "SPIN_WAITING" && !mw.isSpinning) {
      pendingBotWheelTimerRef.current = setTimeout(() => {
        handleMagicWheelQuickSpin();
      }, 2000);
    } else if (mw.phase === "ACTION_INPUT" && !mw.isSpinning) {
      pendingBotWheelTimerRef.current = setTimeout(() => {
        const availableLetters = VIETNAMESE_ALPHABET.filter((l) => !mw.guessedLetters.includes(l));
        if (availableLetters.length > 0) {
          const letter = availableLetters[Math.floor(Math.random() * availableLetters.length)];
          if (adminSocketRef.current?.connected) {
            adminSocketRef.current.emit("magic_wheel:guess_letter" as any, { letter });
          } else {
            window.postMessage({ type: "MAGIC_WHEEL_GUESS_LETTER", letter }, "*");
          }
          addLog(`🤖 [Bot ${mw.currentTurnTeamName}] Tự động gọi chữ cái "${letter}"`);
        }
      }, 2500);
    } else if (mw.phase === "REWARD_CHOICE") {
      pendingBotWheelTimerRef.current = setTimeout(() => {
        const cards: ("POINTS_1500" | "FREE_SPIN" | "SHIELD")[] = ["POINTS_1500", "FREE_SPIN", "SHIELD"];
        const chosen = cards[Math.floor(Math.random() * cards.length)];
        if (adminSocketRef.current?.connected) {
          adminSocketRef.current.emit("magic_wheel:reward_select" as any, { cardType: chosen });
        } else {
          window.postMessage({ type: "MAGIC_WHEEL_REWARD_SELECT", cardType: chosen }, "*");
        }
        addLog(`🤖 [Bot ${mw.currentTurnTeamName}] Tự động chọn thẻ quà: ${chosen}`);
      }, 2000);
    } else if (mw.phase === "MYSTERY_CHOICE") {
      pendingBotWheelTimerRef.current = setTimeout(() => {
        const openMystery = Math.random() >= 0.4;
        if (adminSocketRef.current?.connected) {
          adminSocketRef.current.emit("magic_wheel:mystery_decide" as any, { openMystery });
        } else {
          window.postMessage({ type: "MAGIC_WHEEL_MYSTERY_DECIDE", openMystery }, "*");
        }
        addLog(`🤖 [Bot ${mw.currentTurnTeamName}] Tự động chọn ô Bí Mật: ${openMystery ? "Lật Hộp Đỏ" : "Nhận 3.000đ vĩnh viễn"}`);
      }, 2000);
    } else if (mw.phase === "TRADE_CHOICE") {
      pendingBotWheelTimerRef.current = setTimeout(() => {
        const trade = Math.random() >= 0.5;
        const boxIndex = Math.floor(Math.random() * 4);
        if (adminSocketRef.current?.connected) {
          adminSocketRef.current.emit("magic_wheel:trade_decide" as any, { trade, boxIndex });
        } else {
          window.postMessage({ type: "MAGIC_WHEEL_TRADE_DECIDE", trade, boxIndex }, "*");
        }
        addLog(`🤖 [Bot ${mw.currentTurnTeamName}] Tự động quyết định Vòng 3: ${trade ? `Đổi lấy Hộp Quà #${boxIndex + 1}` : "Không Đổi"}`);
      }, 2000);
    }

    return () => {
      if (pendingBotWheelTimerRef.current) {
        clearTimeout(pendingBotWheelTimerRef.current);
      }
    };
  }, [botAutoEnabled, selectedMode, roomState?.magicWheelState]);

  // Mode Specific Handlers
  const handleBuzzUnlock = () => {
    if (isOfflineSandbox) {
      if (currentQuestion) {
        const updatedQ = { ...currentQuestion, buzzUnlocked: true };
        setCurrentQuestion(updatedQ);
        syncToIframes({ currentQuestion: updatedQ });
      }
      addLog("🔔 Chuông đã MỞ KHÓA NGAY LẬP TỨC (0s delay) cho tất cả các đội!");
      return;
    }

    adminSocketRef.current?.emit("admin:buzz:unlock");
    addLog("Admin: Mở chuông cho thí sinh bấm ngay lập tức (admin:buzz:unlock)");
  };

  const handleBuzzStartAnswer = (duration?: number) => {
    const isMC = currentQuestion?.question.type === "MC_SINGLE" || currentQuestion?.question.type === "TRUE_FALSE" || currentQuestion?.question.type === "MC_MULTI";
    const finalDuration = duration && duration > 0 ? duration : (isMC ? 5 : 15);

    if (isOfflineSandbox) {
      if (!currentQuestion) return;
      const endsAt = Date.now() + finalDuration * 1000;
      const updatedQ: QuestionState = {
        ...currentQuestion,
        buzzAnsweringActive: true,
        timerPending: false,
        timerStarted: true,
        timeLimit: finalDuration,
        startedAt: Date.now(),
        endsAt,
        serverTime: Date.now(),
      };
      setCurrentQuestion(updatedQ);
      offlineRemainingRef.current = finalDuration;
      setTimer({ remaining: finalDuration, total: finalDuration, endsAt });
      syncToIframes({
        currentQuestion: updatedQ,
        timer: { remaining: finalDuration, total: finalDuration, endsAt },
      });

      if (offlineTimerRef.current) clearInterval(offlineTimerRef.current);
      offlineTimerRef.current = setInterval(() => {
        const rawRem = Math.max(0, Math.ceil((endsAt - Date.now()) / 1000));
        const rem = Math.min(offlineRemainingRef.current, Math.min(finalDuration, rawRem));
        offlineRemainingRef.current = rem;
        syncTimerToIframes({ remaining: rem, total: finalDuration, endsAt });
        if (rem <= 0) {
          if (offlineTimerRef.current) clearInterval(offlineTimerRef.current);
          offlineTimerRef.current = null;
          syncTimerToIframes({ remaining: 0, total: finalDuration, endsAt: 0 });
        }
      }, 500);
      addLog(`Admin: Bắt đầu ${finalDuration}s trả lời cho đội bấm chuông`);
      return;
    }

    adminSocketRef.current?.emit("admin:buzz:start_answer", { duration: finalDuration });
    addLog(`Admin: Bắt đầu ${finalDuration}s trả lời cho đội bấm chuông`);
  };

  const handleBouncebackOpenSteal = () => {
    if (isOfflineSandbox) {
      addLog("Admin: Mở cửa sổ chuông cướp điểm 5s");
      syncToIframes({ isStealOpen: true });
      return;
    }

    adminSocketRef.current?.emit("admin:bounceback:open_steal");
    addLog("Admin: Mở cửa sổ chuông cướp điểm 5s");
  };

  const handleBouncebackStartStealAnswer = (duration?: number) => {
    const isMC = currentQuestion?.question.type === "MC_SINGLE" || currentQuestion?.question.type === "TRUE_FALSE" || currentQuestion?.question.type === "MC_MULTI";
    const finalDuration = duration && duration > 0 ? duration : (isMC ? 5 : 15);

    if (isOfflineSandbox) {
      if (!currentQuestion) return;
      const endsAt = Date.now() + finalDuration * 1000;
      const updatedQ: QuestionState = {
        ...currentQuestion,
        stealAnsweringActive: true,
        timerPending: false,
        timerStarted: true,
        timeLimit: finalDuration,
        startedAt: Date.now(),
        endsAt,
        serverTime: Date.now(),
      };
      setCurrentQuestion(updatedQ);
      offlineRemainingRef.current = finalDuration;
      setTimer({ remaining: finalDuration, total: finalDuration, endsAt });
      syncToIframes({
        currentQuestion: updatedQ,
        timer: { remaining: finalDuration, total: finalDuration, endsAt },
        stealBuzzed: currentQuestion.stealBuzzedTeamId ? {
          teamId: currentQuestion.stealBuzzedTeamId,
          teamName: currentQuestion.stealBuzzedTeamName || "",
          playerId: "",
          playerName: "",
        } : undefined,
      });

      if (offlineTimerRef.current) clearInterval(offlineTimerRef.current);
      offlineTimerRef.current = setInterval(() => {
        const rawRem = Math.max(0, Math.ceil((endsAt - Date.now()) / 1000));
        const rem = Math.min(offlineRemainingRef.current, Math.min(finalDuration, rawRem));
        offlineRemainingRef.current = rem;
        syncTimerToIframes({ remaining: rem, total: finalDuration, endsAt });
        if (rem <= 0) {
          if (offlineTimerRef.current) clearInterval(offlineTimerRef.current);
          offlineTimerRef.current = null;
          syncTimerToIframes({ remaining: 0, total: finalDuration, endsAt: 0 });
        }
      }, 500);
      addLog(`Admin: Bắt đầu ${finalDuration}s trả lời cướp điểm`);
      return;
    }

    adminSocketRef.current?.emit("admin:bounceback:start_steal_answer", { duration: finalDuration });
    addLog(`Admin: Bắt đầu ${finalDuration}s trả lời cướp điểm`);
  };

  const handleBouncebackJudge = (isCorrect: boolean) => {
    if (isOfflineSandbox) {
      if (offlineTimerRef.current) {
        clearInterval(offlineTimerRef.current);
        offlineTimerRef.current = null;
      }
      if (!currentQuestion) return;

      const qRaw = offlineQuestionsRef.current[offlineQIndexRef.current] || currentQuestion.question;
      const correctOpt = qRaw.options?.find((o: any) => o.isCorrect);
      const correctId = correctOpt ? correctOpt.id : "A";
      const chosenPoints = currentQuestion.selectedPointLevel || currentQuestion.question.points || 20;

      const primaryTeamId = currentQuestion.primaryTeamId || stableTeams[activeTeamIndex]?.id || stableTeams[0]?.id || "t_0";
      const primaryTeamName = currentQuestion.primaryTeamName || stableTeams.find((t) => t.id === primaryTeamId)?.name || "Đội chính";
      const stealTeamId = currentQuestion.stealBuzzedTeamId;
      const stealTeamName = currentQuestion.stealBuzzedTeamName;

      // 1. Phán quyết cho ĐỘI CƯỚP:
      if (stealTeamId) {
        const stealPts = isCorrect ? chosenPoints : -Math.floor(chosenPoints * 0.5);
        const primaryDeduct = isCorrect ? -chosenPoints : 0;

        setRoomState((prev) => {
          if (!prev) return prev;
          const updatedTeams = prev.teams.map((t) => {
            if (t.id === stealTeamId) return { ...t, score: t.score + stealPts };
            if (t.id === primaryTeamId) return { ...t, score: t.score + primaryDeduct };
            return t;
          });
          return { ...prev, teams: updatedTeams };
        });

        const answers = (roomState?.teams || []).map((t) => ({
          teamId: t.id,
          name: t.name,
          answer: t.id === stealTeamId ? [isCorrect ? correctId : "B"] : [],
          isCorrect: t.id === stealTeamId ? isCorrect : false,
          pointsAwarded: t.id === stealTeamId ? stealPts : (t.id === primaryTeamId ? primaryDeduct : 0),
          timeSpent: 2000,
        }));

        setRevealPayload({
          questionId: currentQuestion.question.id,
          correctAnswer: [correctId],
          answers,
        });

        setCurrentQuestion((prev) => prev ? { ...prev, bouncebackAwaitingJudgment: null, isStealPhase: false } : prev);
        syncToIframes({
          revealPayload: { questionId: currentQuestion.question.id, correctAnswer: [correctId], answers },
          isStealOpen: false,
        });

        if (isCorrect) {
          addLog(`⚖️ MC chấm: Đội cướp [${stealTeamName}] ĐÚNG! +${chosenPoints}đ cho cướp, -${chosenPoints}đ cho [${primaryTeamName}]!`);
        } else {
          addLog(`⚖️ MC chấm: Đội cướp [${stealTeamName}] SAI! -${Math.floor(chosenPoints * 0.5)}đ cho cướp, [${primaryTeamName}] giữ nguyên điểm.`);
        }
        return;
      }

      // 2. Phán quyết cho ĐỘI CHÍNH:
      if (isCorrect) {
        setRoomState((prev) => {
          if (!prev) return prev;
          const updatedTeams = prev.teams.map((t) => {
            if (t.id === primaryTeamId) return { ...t, score: t.score + chosenPoints };
            return t;
          });
          return { ...prev, teams: updatedTeams };
        });

        const answers = (roomState?.teams || []).map((t) => ({
          teamId: t.id,
          name: t.name,
          answer: t.id === primaryTeamId ? [correctId] : [],
          isCorrect: t.id === primaryTeamId ? true : false,
          pointsAwarded: t.id === primaryTeamId ? chosenPoints : 0,
          timeSpent: 2000,
        }));

        setRevealPayload({
          questionId: currentQuestion.question.id,
          correctAnswer: [correctId],
          answers,
        });

        setCurrentQuestion((prev) => prev ? { ...prev, bouncebackAwaitingJudgment: null } : prev);
        syncToIframes({
          revealPayload: { questionId: currentQuestion.question.id, correctAnswer: [correctId], answers },
          isStealOpen: false,
        });

        addLog(`⚖️ MC chấm: Đội chính [${primaryTeamName}] ĐÚNG! +${chosenPoints}đ trọn vẹn (không mở cướp).`);
      } else {
        // Đội chính sai: Mở chuông cướp 5s!
        setCurrentQuestion((prev) => prev ? { ...prev, bouncebackAwaitingJudgment: null, isStealPhase: true } : prev);
        syncToIframes({ isStealOpen: true });
        addLog(`⚖️ MC chấm: Đội chính [${primaryTeamName}] SAI! Tự động mở chuông cướp 5s cho các đội khác...`);

        // Countdown 5s
        let steal5s = 5;
        const sTimer = setInterval(() => {
          steal5s--;
          if (steal5s <= 0) {
            clearInterval(sTimer);
            setCurrentQuestion((prev) => {
              if (prev && !prev.stealBuzzedTeamId) {
                handleAdminReveal();
                return { ...prev, isStealPhase: false };
              }
              return prev;
            });
            syncToIframes({ isStealOpen: false });
          }
        }, 1000);
      }
      return;
    }

    adminSocketRef.current?.emit("admin:bounceback:judge", { isCorrect, code });
    addLog(`Admin phán quyết Bounceback: ${isCorrect ? "ĐÚNG" : "SAI"}`);
  };

  const handleBuzzJudge = (isCorrect: boolean) => {
    if (isOfflineSandbox) {
      if (offlineTimerRef.current) {
        clearInterval(offlineTimerRef.current);
        offlineTimerRef.current = null;
      }
      if (!currentQuestion) return;

      const qRaw = offlineQuestionsRef.current[offlineQIndexRef.current] || currentQuestion.question;
      const correctOpt = qRaw.options?.find((o: any) => o.isCorrect);
      const correctId = correctOpt ? correctOpt.id : (qRaw.answer || "A");
      const basePoints = normalizeToThreeLevels(currentQuestion.question.points || 10);
      const effTeamId = currentQuestion.buzzedTeamId;
      const effTeamName = currentQuestion.buzzedTeamName || "Đội bấm chuông";

      if (!effTeamId) return;

      const attemptNum = currentQuestion.buzzAttemptNumber || 1;
      const multiplier = attemptNum === 1 ? 1.5 : attemptNum === 2 ? 1.0 : 0.5;

      if (isCorrect) {
        const awardedPoints = Math.round(basePoints * multiplier);
        setRoomState((prev) => {
          if (!prev) return prev;
          const updatedTeams = prev.teams.map((t) => {
            if (t.id === effTeamId) return { ...t, score: Math.max(0, t.score + awardedPoints) };
            return t;
          });
          return { ...prev, teams: updatedTeams };
        });

        const answers = (roomState?.teams || []).map((t) => ({
          teamId: t.id,
          name: t.name,
          answer: t.id === effTeamId ? [correctId] : [],
          isCorrect: t.id === effTeamId ? true : false,
          pointsAwarded: t.id === effTeamId ? awardedPoints : 0,
          timeSpent: 2000,
        }));

        const payload = {
          questionId: currentQuestion.question.id,
          correctAnswer: [correctId],
          answers,
        };

        setRevealPayload(payload);
        setCurrentQuestion((prev) => prev ? { ...prev, buzzAnsweringActive: false, buzzUnlocked: false } : prev);
        syncToIframes({
          revealPayload: payload,
          currentQuestion: { ...currentQuestion, buzzAnsweringActive: false, buzzUnlocked: false },
        });
        addLog(`⚖️ MC chấm: Đội [${effTeamName}] ĐÚNG! Nhận +${awardedPoints}đ (hệ số x${multiplier})!`);
      } else {
        const penalty = Math.floor(basePoints * 0.5);
        setRoomState((prev) => {
          if (!prev) return prev;
          const updatedTeams = prev.teams.map((t) => {
            if (t.id === effTeamId) return { ...t, score: Math.max(0, t.score - penalty) };
            return t;
          });
          return { ...prev, teams: updatedTeams };
        });

        const disq = new Set(currentQuestion.buzzDisqualifiedTeamIds || []);
        disq.add(effTeamId);
        const disqArray = Array.from(disq);

        const totalTeams = roomState?.teams.length || 4;
        const maxAttempts = totalTeams <= 2 ? 2 : 3;
        const canRetry = attemptNum < maxAttempts && disqArray.length < totalTeams;

        if (canRetry) {
          const nextAttempt = attemptNum + 1;
          const updatedQ: QuestionState = {
            ...currentQuestion,
            buzzedTeamId: undefined,
            buzzedTeamName: undefined,
            buzzAnsweringActive: false,
            buzzUnlocked: true,
            buzzAttemptNumber: nextAttempt,
            buzzDisqualifiedTeamIds: disqArray,
            timerStarted: true,
            timerPending: false,
            timeLimit: 5,
            endsAt: Date.now() + 5000,
          };
          setCurrentQuestion(updatedQ);
          setTimer({ remaining: 5, total: 5, endsAt: Date.now() + 5000 });
          syncToIframes({
            currentQuestion: updatedQ,
            timer: { remaining: 5, total: 5, endsAt: Date.now() + 5000 },
          });

          let rem5s = 5;
          offlineRemainingRef.current = 5;
          offlineTimerRef.current = setInterval(() => {
            rem5s -= 1;
            offlineRemainingRef.current = rem5s;
            if (rem5s <= 0) {
              if (offlineTimerRef.current) {
                clearInterval(offlineTimerRef.current);
                offlineTimerRef.current = null;
              }
              handleAdminReveal();
            } else {
              syncTimerToIframes({ remaining: rem5s, total: 5, endsAt: Date.now() + rem5s * 1000 });
            }
          }, 1000);

          addLog(`⚖️ MC chấm: Đội [${effTeamName}] SAI! Bị trừ -${penalty}đ và bị loại khỏi câu hỏi này. Mở lại chuông 5s cho các đội khác!`);
        } else {
          addLog(`⚖️ MC chấm: Đội [${effTeamName}] SAI! Bị trừ -${penalty}đ. Đã hết lượt bấm chuông, công bố đáp án!`);
          handleAdminReveal();
        }
      }
      return;
    }

    adminSocketRef.current?.emit("admin:buzz:judge" as any, { isCorrect, code });
    addLog(`Admin phán quyết BUZZ: ${isCorrect ? "ĐÚNG" : "SAI"}`);
  };

  const checkGridCaroStreak = (
    cells: any[],
    rows: number,
    cols: number,
    teamId: string,
    targetK: number
  ): any[] | null => {
    if (rows < targetK || cols < targetK || targetK < 3) return null;

    const cellMap = new Map<string, any>();
    cells.forEach((c) => {
      cellMap.set(`${c.row},${c.col}`, c);
    });

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c <= cols - targetK; c++) {
        const streakCells: any[] = [];
        for (let k = 0; k < targetK; k++) {
          const cell = cellMap.get(`${r},${c + k}`);
          if (cell && cell.isCompleted && cell.claimedByTeamId === teamId) {
            streakCells.push(cell);
          } else {
            break;
          }
        }
        if (streakCells.length === targetK) return streakCells;
      }
    }

    for (let c = 0; c < cols; c++) {
      for (let r = 0; r <= rows - targetK; r++) {
        const streakCells: any[] = [];
        for (let k = 0; k < targetK; k++) {
          const cell = cellMap.get(`${r + k},${c}`);
          if (cell && cell.isCompleted && cell.claimedByTeamId === teamId) {
            streakCells.push(cell);
          } else {
            break;
          }
        }
        if (streakCells.length === targetK) return streakCells;
      }
    }

    for (let r = 0; r <= rows - targetK; r++) {
      for (let c = 0; c <= cols - targetK; c++) {
        const streakCells: any[] = [];
        for (let k = 0; k < targetK; k++) {
          const cell = cellMap.get(`${r + k},${c + k}`);
          if (cell && cell.isCompleted && cell.claimedByTeamId === teamId) {
            streakCells.push(cell);
          } else {
            break;
          }
        }
        if (streakCells.length === targetK) return streakCells;
      }
    }

    for (let r = 0; r <= rows - targetK; r++) {
      for (let c = targetK - 1; c < cols; c++) {
        const streakCells: any[] = [];
        for (let k = 0; k < targetK; k++) {
          const cell = cellMap.get(`${r + k},${c - k}`);
          if (cell && cell.isCompleted && cell.claimedByTeamId === teamId) {
            streakCells.push(cell);
          } else {
            break;
          }
        }
        if (streakCells.length === targetK) return streakCells;
      }
    }

    return null;
  };

  const handleAdminBouncebackSelectPoints = (points: 10 | 20 | 30) => {
    if (isOfflineSandbox) {
      handleOfflineBouncebackPointsPicked(points);
      return;
    }

    adminSocketRef.current?.emit("admin:bounceback:select_points", { points });
    addLog(`Admin ép chọn gói ${points} điểm cho câu hỏi`);
  };

  const handleDiceRollManual = () => {
    if (roomState?.diceRaceState && !roomState.diceRaceState.canRollDice) {
      addLog("⚠️ Chưa đủ điều kiện tung xúc xắc: Đội của lượt này cần trả lời đúng câu hỏi hoặc có ô x2!");
      return;
    }

    if (isOfflineSandbox) {
      if (currentQuestion || revealPayload) {
        setCurrentQuestion(null);
        setRevealPayload(null);
        setTimer(null);
        syncToIframes({ currentQuestion: null, revealPayload: null, timer: null });
      }

      const d1 = Math.floor(Math.random() * 6) + 1;
      const d2 = Math.floor(Math.random() * 6) + 1;
      const roll = d1 + d2;
      setRoomState((prev) => {
        if (!prev || !prev.diceRaceState) return prev;
        const curTurnId = prev.diceRaceState.currentTurnTeamId;
        if (!curTurnId) return prev;

        const landingResult = handleDiceRaceLanding({
          diceState: prev.diceRaceState,
          teamId: curTurnId,
          roll,
        });

        const finalPos = landingResult.finalPosition;
        const isExtra = landingResult.grantAnotherRoll;

        const updatedPositions = {
          ...prev.diceRaceState.teamPositions,
          [curTurnId]: {
            ...prev.diceRaceState.teamPositions[curTurnId],
            position: finalPos,
            hasShield: landingResult.hasShield,
            extraRollGranted: isExtra,
          },
        };

        const teamIds = Object.keys(updatedPositions);
        const curIdx = teamIds.indexOf(curTurnId);
        const nextTeamId = isExtra ? curTurnId : teamIds[(curIdx + 1) % teamIds.length];
        const nextTeamName = prev.teams.find((t) => t.id === nextTeamId)?.name;

        // Điểm theo vị trí ô: ô xuất phát #1 = 1 điểm, finalPos 0-indexed => newScore = finalPos + 1
        const newScore = finalPos + 1;
        const updatedTeams = prev.teams.map((t) =>
          t.id === curTurnId ? { ...t, score: newScore } : t
        );
        const updatedPlayers = prev.players.map((p) =>
          p.teamId === curTurnId ? { ...p, score: newScore } : p
        );

        addLog(`🎲 [${prev.diceRaceState.currentTurnTeamName}] ${landingResult.effectMessage}`);

        const nextDiceRaceState: DiceRaceState = {
          ...prev.diceRaceState,
          lastDiceRoll: roll,
          lastDiceValues: [d1, d2],
          rollTimestamp: Date.now(),
          teamPositions: updatedPositions,
          currentTurnTeamId: nextTeamId,
          currentTurnTeamName: nextTeamName,
          canRollDice: isExtra ? true : false,
          extraRollGranted: isExtra,
        };

        let nextStatus = prev.status;
        const hasFinished = finalPos >= prev.diceRaceState.totalTiles - 1;
        if (hasFinished) {
          nextStatus = "FINISHED";
          const sortedTeams = [...updatedTeams].sort((a, b) => b.score - a.score);
          const leaderboard = sortedTeams.map((t, idx) => ({
            rank: idx + 1,
            teamId: t.id,
            name: t.name,
            score: t.score,
            correctAnswers: 0,
            totalAnswers: 0,
          }));
          syncToIframes({ gameEnd: { leaderboard } });
          addLog(`🏆 Đội [${prev.diceRaceState.currentTurnTeamName}] đã cán đích chiến thắng! Trận đấu kết thúc!`);
        }

        const nextRoomState: RoomState = {
          ...prev,
          status: nextStatus,
          teams: updatedTeams,
          players: updatedPlayers,
          diceRaceState: nextDiceRaceState,
        };

        syncToIframes({
          roomState: nextRoomState,
          diceState: nextDiceRaceState,
          scores: [{ teamId: curTurnId, score: newScore, delta: roll }],
        });

        return nextRoomState;
      });
      return;
    }

    adminSocketRef.current?.emit("admin:dice:roll:manual");
    addLog("Admin: Tung xúc xắc thay cho đội hiện tại");
  };

  const handleGridAdvanceNow = () => {
    if (isOfflineSandbox) {
      setCurrentQuestion(null);
      setRevealPayload(null);
      setTimer(null);
      setRoomState((prev) => {
        if (!prev || !prev.gridCaroState) return prev;
        const curGrid = prev.gridCaroState;
        const turnsCompleted = (curGrid.turnsCompleted || 0) + 1;
        const numTeams = Math.max(1, prev.teams.length);
        const currentRound = Math.min(curGrid.maxRounds, Math.floor(turnsCompleted / numTeams) + 1);
        let nextTurnTeamId = curGrid.currentTurnTeamId;
        let nextTurnTeamName = curGrid.currentTurnTeamName;
        if (prev.teams.length > 0) {
          const curIdx = prev.teams.findIndex((t) => t.id === curGrid.currentTurnTeamId);
          const nextIdx = (curIdx + 1) % prev.teams.length;
          nextTurnTeamId = prev.teams[nextIdx].id;
          nextTurnTeamName = prev.teams[nextIdx].name;
        }
        const nextGridState: GridCaroState = {
          ...curGrid,
          selectedCellId: undefined,
          selectedCellAnimation: false,
          selectedCellInfo: undefined,
          questionReady: false,
          turnsCompleted,
          currentRound,
          currentTurnTeamId: nextTurnTeamId,
          currentTurnTeamName: nextTurnTeamName,
        };
        const nextRoomState = { ...prev, gridCaroState: nextGridState };
        roomStateRef.current = nextRoomState;
        syncToIframes({
          roomState: nextRoomState,
          gridCaroState: nextGridState,
          currentQuestion: null,
          revealPayload: null,
          timer: null,
        });
        return nextRoomState;
      });
      addLog("Admin: Quay về bảng ô");
      return;
    }

    adminSocketRef.current?.emit("admin:grid:advance_now");
    addLog("Admin: Quay về bảng ô");
  };

  const handleDiceAdvanceToBoard = () => {
    if (isOfflineSandbox) {
      setCurrentQuestion(null);
      setRevealPayload(null);
      setTimer(null);
      syncToIframes({ currentQuestion: null, revealPayload: null, timer: null });
      setRoomState((prev) => {
        if (!prev) return prev;
        const nextDice = prev.diceRaceState
          ? { ...prev.diceRaceState }
          : undefined;
        return { ...prev, diceRaceState: nextDice };
      });
      addLog("Admin: Đã chuyển sang bàn cờ đường đua!");
      return;
    }

    adminSocketRef.current?.emit("admin:dice:advance_to_board", { code });
    addLog("Admin: Chuyển sang bàn cờ đường đua");
  };

  const handleGridLaunchQuestion = () => {
    if (isOfflineSandbox) {
      handleAdminNext();
      return;
    }

    adminSocketRef.current?.emit("admin:grid:launch_question");
    addLog("Admin: Hiện câu hỏi ô đã chọn");
  };

  const handleGridPreviewStart = () => {
    if (isOfflineSandbox) {
      setRoomState((prev) => prev?.gridCaroState ? { ...prev, gridCaroState: { ...prev.gridCaroState, previewActive: true } } : prev);
      addLog("Admin: Xem độ khó 5s");
      return;
    }

    adminSocketRef.current?.emit("admin:grid:preview:start");
    addLog("Admin: Xem độ khó 5s");
  };

  const handleGridPreviewStop = () => {
    if (isOfflineSandbox) {
      setRoomState((prev) => prev?.gridCaroState ? { ...prev, gridCaroState: { ...prev.gridCaroState, previewActive: false } } : prev);
      addLog("Admin: Dừng xem độ khó");
      return;
    }

    adminSocketRef.current?.emit("admin:grid:preview:stop");
    addLog("Admin: Dừng xem độ khó");
  };

  // Score adjust cheat / manual override
  const handleAdjustScore = (teamId: string, delta?: number, setScore?: number) => {
    if (isOfflineSandbox) {
      setRoomState((prev) => {
        if (!prev) return prev;
        const updatedTeams = prev.teams.map((t) => {
          if (t.id !== teamId) return t;
          const newScore = setScore !== undefined ? Math.max(0, setScore) : Math.max(0, t.score + (delta || 0));
          return { ...t, score: newScore };
        });
        const next = { ...prev, teams: updatedTeams };
        roomStateRef.current = next;
        syncToIframes({ roomState: next });
        return next;
      });
      addLog(`Chỉnh điểm đội ${teamId}: delta=${delta ?? "N/A"}, setScore=${setScore ?? "N/A"}`);
      return;
    }

    adminSocketRef.current?.emit("admin:sandbox:adjust_score" as any, { teamId, delta, setScore, code });
    addLog(`Chỉnh điểm đội ${teamId}: delta=${delta ?? "N/A"}, setScore=${setScore ?? "N/A"}`);
  };

  // ── Auto-advance Tie-Breaker Intro -> Question ───────────────────────────
  useEffect(() => {
    if (sandboxTieBreaker?.status === "INTRO") {
      const t = setTimeout(() => {
        setSandboxTieBreaker((prev) =>
          prev?.status === "INTRO" ? { ...prev, status: "QUESTION_ACTIVE" } : prev
        );
      }, 3500);
      return () => clearTimeout(t);
    }
  }, [sandboxTieBreaker?.status]);

  // ── Toggle Tie-Breaker (Sudden Death) Simulation ─────────────────────────
  const handleToggleTestTieBreaker = () => {
    if (sandboxTieBreaker) {
      setSandboxTieBreaker(null);
      addLog("⚔️ Đã đóng màn hình Test Tie-Breaker");
      return;
    }

    const sortedTeams = [...stableTeams].sort((a, b) => b.score - a.score);
    const topTeams = sortedTeams.length >= 2 ? sortedTeams.slice(0, 2) : stableTeams.slice(0, 2);
    const tiedTeams: TieBreakerTeam[] = topTeams.map((t) => ({
      id: t.id,
      name: t.name,
      color: t.color || "#6366f1",
      avatar: t.avatar,
      score: Math.max(t.score, 100),
    }));

    const mockQuestions = [
      {
        id: "TB_Q1",
        content: "Thủ đô của quốc gia nào được mệnh danh là 'Thành phố Ánh Sáng'?",
        options: [
          { id: "A", text: "Paris (Pháp)" },
          { id: "B", text: "Rome (Ý)" },
          { id: "C", text: "Tokyo (Nhật Bản)" },
          { id: "D", text: "London (Anh)" },
        ],
        correctOptionId: "A",
        explanation: "Thành phố nổi tiếng với tháp Eiffel và dòng sông Seine thơ mộng.",
        timeLimit: 15,
      },
      {
        id: "TB_Q2",
        content: "Đại dương nào có diện tích lớn nhất trên Trái Đất?",
        options: [
          { id: "A", text: "Đại Tây Dương" },
          { id: "B", text: "Thái Bình Dương" },
          { id: "C", text: "Ấn Độ Dương" },
          { id: "D", text: "Bắc Băng Dương" },
        ],
        correctOptionId: "B",
        explanation: "Chiếm khoảng một phần ba bề mặt Trái Đất.",
        timeLimit: 15,
      },
      {
        id: "TB_Q3",
        content: "Bảng tuần hoàn các nguyên tố hóa học đầu tiên do nhà khoa học nào phát minh ra?",
        options: [
          { id: "A", text: "Dmitri Mendeleev" },
          { id: "B", text: "Marie Curie" },
          { id: "C", text: "Albert Einstein" },
          { id: "D", text: "Isaac Newton" },
        ],
        correctOptionId: "A",
        explanation: "Nhà hóa học người Nga sinh năm 1834 phát minh ra bảng tuần hoàn.",
        timeLimit: 15,
      },
    ];

    const initialTB: TieBreakerState = {
      roomId: code || "sandbox_tb",
      roomCode: code || "SANDBOX",
      status: "INTRO",
      tiedTeams,
      questions: mockQuestions,
      questionIndex: 0,
      maxQuestions: 3,
      currentQuestion: mockQuestions[0],
      attemptedTeamIds: [],
    };
    setSandboxTieBreaker(initialTB);
    addLog(`⚔️ Đã kích hoạt mô phỏng Tie-Breaker Đột Tử giữa [${tiedTeams[0]?.name}] và [${tiedTeams[1]?.name}]`);
  };

  // ── Bot / Active Team Manual Actions ────────────────────────────────────────
  const handleWagerLaunchQuestion = () => {
    if (isOfflineSandbox) {
      if (!roomState?.wagerState) return;
      const updatedWager: WagerState = {
        ...roomState.wagerState,
        phase: "QUESTION_PERIOD",
        questionReady: true,
      };
      setRoomState((prev) => prev ? { ...prev, wagerState: updatedWager } : prev);
      const q = offlineQuestionsRef.current[offlineQIndexRef.current] || DEFAULT_OFFLINE_BANK.questions![0];
      if (q) {
        const timeLimit = quantizeOlympiaTimeLimit(q.points || 10, q.timeLimit);
        const winningTeamId = updatedWager.lastWagerTeamId;
        const winningTeam = stableTeams.find((t) => t.id === winningTeamId);
        const qState: QuestionState = {
          question: {
            id: q.id || `q_${offlineQIndexRef.current + 1}`,
            type: q.type || "MC_SINGLE",
            content: q.content,
            options: q.options?.map((o: any) => ({ id: o.id, text: o.text, isCorrect: o.isCorrect })),
            points: q.points || 10,
            timeLimit,
            hint: q.hint,
            order: offlineQIndexRef.current + 1,
          },
          timeLimit,
          startedAt: Date.now(),
          serverTime: Date.now(),
          activeBoosts: [],
          timerPending: true,
          timerStarted: false,
          buzzUnlocked: true,
          buzzUnlockMode: "MANUAL",
          answerSubmissionMode: roomState?.config.answerSubmissionMode || "ALLOW_CHANGE",
          totalParticipantsCount: roomState?.teams.length || 4,
          primaryTeamId: winningTeamId,
          primaryTeamName: winningTeam?.name || updatedWager.autoAssignedTeamName || "Đội cược",
        };
        setCurrentQuestion(qState);
        syncToIframes({ currentQuestion: qState, roomState: { ...roomState, wagerState: updatedWager } });
      }
      addLog("Admin: Mở câu hỏi cược cho thí sinh");
      return;
    }

    adminSocketRef.current?.emit("admin:wager:launch_question");
    addLog("Admin: Mở câu hỏi cược cho thí sinh (admin:wager:launch_question)");
  };
  handleWagerLaunchQuestionRef.current = handleWagerLaunchQuestion;

  const handleForceActiveTeamAnswer = (isCorrect: boolean) => {
    if (!currentQuestion || !currentTeam) return;
    const rawOpts = (adminQuestionDataRef.current?.questionId === currentQuestion.question.id
      ? adminQuestionDataRef.current.options
      : null) || (currentQuestion.question.options as any[]) || [];
    if (rawOpts.length === 0) return;

    const correctOpt = rawOpts.find((o: any) => o.isCorrect) || rawOpts[0];
    const wrongOpts = rawOpts.filter((o: any) => !o.isCorrect);
    const wrongOpt = wrongOpts.length > 0
      ? wrongOpts[0]
      : (rawOpts.find((o: any) => o.id !== correctOpt.id) || rawOpts[rawOpts.length - 1]);
    const opt = isCorrect ? correctOpt : wrongOpt;

    if (isOfflineSandbox) {
      const timeLimit = currentQuestion.timeLimit || 30;
      const remaining = offlineRemainingRef.current !== undefined ? offlineRemainingRef.current : (timer?.remaining ?? timeLimit);
      const timeSpentMs = Math.max(500, (timeLimit - remaining) * 1000);
      const base = getBasePointsForMode(currentQuestion.question.points || 10, selectedMode);
      let awarded = 0;
      if (isCorrect) {
        if (selectedMode === "CLASSIC" || selectedMode === "ELIMINATION") {
          const ratio = Math.max(0, 1 - timeSpentMs / (timeLimit * 1000));
          awarded = Math.round(base * 0.5) + Math.round(base * 0.5 * ratio);
        } else {
          awarded = base;
        }
      }
      offlineAnswersRef.current.set(currentTeam.id, {
        answer: opt.id,
        isCorrect,
        points: awarded,
        timeSpent: timeSpentMs,
      });
      addLog(`[${currentTeam.name}] nộp đáp án: ${isCorrect ? "ĐÚNG" : "SAI"}`);
      return;
    }

    // Direct submit via admin to ensure reliable recording in the backend
    adminSocketRef.current?.emit("admin:submit:answer", {
      questionId: currentQuestion.question.id,
      teamId: currentTeam.id,
      answer: opt.id,
      code,
    });

    playerIframeRef.current?.contentWindow?.postMessage(
      {
        type: "FORCE_TESTER_ACTION",
        action: "answer",
        answer: opt.id,
        isCorrect,
        teamId: currentTeam.id,
        teamIndex: activeTeamIndex,
      },
      "*"
    );
    addLog(`[${currentTeam.name}] nộp đáp án: ${isCorrect ? "ĐÚNG" : "SAI"} (${opt.text || opt.id})`);
  };

  const handleForceActiveTeamBuzz = () => {
    if (!currentTeam) return;

    if (isOfflineSandbox) {
      setCurrentQuestion((prev) => prev ? { ...prev, buzzedTeamId: currentTeam.id, buzzedTeamName: currentTeam.name } : prev);
      addLog(`[${currentTeam.name}] bấm Buzz!`);
      return;
    }

    playerIframeRef.current?.contentWindow?.postMessage(
      {
        type: "FORCE_TESTER_ACTION",
        action: "buzz",
      },
      "*"
    );
    addLog(`[${currentTeam.name}] bấm Buzz qua điện thoại!`);
  };

  const handleForceActiveTeamWager = (amount: number) => {
    if (!currentTeam) return;
    if (roomState?.wagerState?.previousQuestionWagerTeamId === currentTeam.id) {
      addLog(`⚠️ Đội [${currentTeam.name}] đã cược ở câu trước nên tạm nghỉ cược câu này!`);
      return;
    }
    if (isOfflineSandbox) {
      processOfflineWager(currentTeam.id, amount);
      return;
    }

    playerIframeRef.current?.contentWindow?.postMessage(
      {
        type: "FORCE_TESTER_ACTION",
        action: "wager",
        amount,
      },
      "*"
    );
    addLog(`[${currentTeam.name}] cược ${amount}đ qua điện thoại`);
  };

  const handleTriggerAllBotsAnswer = () => {
    if (!currentQuestion) return;
    const rawOpts = (adminQuestionDataRef.current?.questionId === currentQuestion.question.id
      ? adminQuestionDataRef.current.options
      : null) || (currentQuestion.question.options as any[]) || [];
    if (rawOpts.length === 0) return;

    const correctOpt = rawOpts.find((o: any) => o.isCorrect) || rawOpts[0];
    const wrongOpts = rawOpts.filter((o: any) => !o.isCorrect);
    const wrongOpt = wrongOpts.length > 0
      ? wrongOpts[0]
      : (rawOpts.find((o: any) => o.id !== correctOpt.id) || rawOpts[rawOpts.length - 1]);

    if (isOfflineSandbox) {
      (roomState?.teams || []).forEach((t) => {
        if (t.id === (currentTeam?.id || stableTeams[0]?.id)) return;
        const isBotCorrect = Math.random() < 0.75;
        const opt = isBotCorrect ? correctOpt : wrongOpt;
        const isCorrect = isBotCorrect;
        const timeLimit = currentQuestion.timeLimit || 30;
        const botTimeSpentMs = Math.floor(1200 + Math.random() * 3300);
        const base = getBasePointsForMode(currentQuestion.question.points || 10, selectedMode);
        let awarded = 0;
        if (isCorrect) {
          if (selectedMode === "CLASSIC" || selectedMode === "ELIMINATION") {
            const ratio = Math.max(0, 1 - botTimeSpentMs / (timeLimit * 1000));
            awarded = base + Math.round(base * 0.5 * ratio);
          } else {
            awarded = base;
          }
        }
        offlineAnswersRef.current.set(t.id, {
          answer: opt.id,
          isCorrect,
          points: awarded,
          timeSpent: botTimeSpentMs,
        });
        offlineFinalizedActorsRef.current.add(t.id);
        addLog(`🤖 Cho Bot [${t.name}] nộp đáp án: ${opt.text || opt.id}`);
      });
      checkOfflineEarlyCompletion();
      return;
    }

    const humanTeamId = activeTeamIdRef.current || stableTeams[activeTeamIndex]?.id || currentTeam?.id;
    botSocketsRef.current.forEach((sock, bTeamId) => {
      if (bTeamId === humanTeamId) return;
      const isBotCorrect = Math.random() < 0.75;
      const opt = isBotCorrect ? correctOpt : wrongOpt;
      sock.emit("game:answer:submit", {
        questionId: currentQuestion.question.id,
        answer: opt.id,
        teamId: bTeamId,
      });
      sock.emit("game:answer:finalize", {
        questionId: currentQuestion.question.id,
        answer: opt.id,
        teamId: bTeamId,
      });
      const tName = roomState?.teams.find((t) => t.id === bTeamId)?.name;
      addLog(`🤖 Cho Bot [${tName || bTeamId}] nộp & chốt đáp án: ${opt.text || opt.id}`);
    });
  };



  const handleSwitchActiveTeam = (idx: number) => {
    if (activeTeamIndex === idx) return;
    setActiveTeamIndex(idx);
    const targetTeam = stableTeams[idx];
    if (!targetTeam) return;
    activeTeamIdRef.current = targetTeam.id;
    // Chuyển góc nhìn thiết bị thí sinh cục bộ, không tự tiện cướp lượt chơi hay phát âm thanh đổi lượt sang Display
    if (!isOfflineSandbox) {
      adminSocketRef.current?.emit("admin:sandbox:set_active_team", {
        teamId: targetTeam.id,
        teamIndex: idx,
        code,
      });
    }

    const targetName = idx === 0 ? "Bạn (Tester)" : `Bạn (Tester - ${targetTeam.name})`;
    const isQuestionActive = Boolean(currentQuestion && !revealPayload);
    const targetAnswer = isQuestionActive
      ? (isOfflineSandbox
          ? (offlineAnswersRef.current.get(targetTeam.id)?.answer || null)
          : (teamSelectedAnswers[targetTeam.id] || null))
      : null;

    const allAnswers = isQuestionActive
      ? (isOfflineSandbox
          ? Object.fromEntries(
              Array.from(offlineAnswersRef.current.entries()).map(([tid, val]) => [tid, val.answer])
            )
          : teamSelectedAnswers)
      : {};

    playerIframeRef.current?.contentWindow?.postMessage(
      {
        type: "SWITCH_ACTIVE_TEAM",
        teamId: targetTeam.id,
        teamName: targetName,
        teamIndex: idx,
        currentAnswer: targetAnswer,
        allTeamAnswers: allAnswers,
        roomState,
        currentQuestion,
        timer,
        revealPayload,
        payload: {
          teamId: targetTeam.id,
          teamName: targetName,
          teamIndex: idx,
          currentAnswer: targetAnswer,
        },
      },
      "*"
    );
    addLog(`📱 Chuyển thiết bị điện thoại sang điều khiển: [${targetTeam.name}] (Bot đội này tạm dừng)`);
  };

  const handleGrantCard = async () => {
    if (!roomState || !grantTargetTeamId) return;
    const currentModeAllowed = getDefaultAllowedPowerupsForMode((roomState.mode || "CLASSIC") as GameMode);
    if (!currentModeAllowed.includes(grantCardType)) {
      alert(`Thẻ [${grantCardType}] không được phép sử dụng trong chế độ ${roomState.mode}!`);
      return;
    }
    if (isOfflineSandbox) {
      setRoomState((prev) => {
        if (!prev) return prev;
        const newCard = {
          id: `card_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
          type: grantCardType,
          ownerType: "TEAM" as const,
          teamId: grantTargetTeamId,
          used: false,
        };
        const updatedTeams = prev.teams.map((t) =>
          t.id === grantTargetTeamId ? { ...t, cards: [...t.cards, newCard] } : t
        );
        const nextState = { ...prev, teams: updatedTeams };
        roomStateRef.current = nextState;
        syncToIframes({ roomState: nextState });
        return nextState;
      });
      addLog(`Đã cấp thẻ [${grantCardType}] cho Đội ID: ${grantTargetTeamId}`);
      setShowCardModal(false);
      return;
    }

    adminSocketRef.current?.emit("admin:sandbox:grant:card", {
      teamId: grantTargetTeamId,
      cardType: grantCardType,
    });
    addLog(`Đã cấp thẻ [${grantCardType}] cho Đội ID: ${grantTargetTeamId}`);
    setShowCardModal(false);
  };

  const renderQuickMcAction = () => {
    if (matchStarting || questionPrepare) {
      return (
        <button
          type="button"
          onClick={handleSkipPrepare}
          className="px-2 py-0.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-black font-black text-[10px] animate-pulse flex items-center gap-1 shadow cursor-pointer whitespace-nowrap"
          title="Bỏ qua đếm ngược chuẩn bị"
        >
          <span>⚡ Bỏ qua 3s</span>
        </button>
      );
    }
    if (currentQuestion?.timerPending) {
      return (
        <button
          type="button"
          onClick={handleStartTimer}
          className="px-2 py-0.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-black font-black text-[10px] animate-pulse flex items-center gap-1 shadow cursor-pointer whitespace-nowrap"
          title="Bắt đầu tính giờ câu hỏi"
        >
          <span>⏱️ Bắt đầu giờ</span>
        </button>
      );
    }
    if (roomState?.mode === "GRID_CARO" && !currentQuestion && roomState.gridCaroState?.selectedCellId) {
      return (
        <button
          type="button"
          onClick={handleGridLaunchQuestion}
          className="px-2 py-0.5 rounded-lg bg-gradient-to-r from-purple-600 to-cyan-600 text-white font-black text-[10px] animate-pulse flex items-center gap-1 shadow cursor-pointer whitespace-nowrap"
        >
          <span>📖 Hiện câu #{roomState.gridCaroState.selectedCellId}</span>
        </button>
      );
    }
    if (roomState?.mode === "DICE_RACE" && roomState?.diceRaceState?.canRollDice && (!currentQuestion || revealPayload)) {
      return (
        <button
          type="button"
          onClick={handleDiceRollManual}
          className="px-2 py-0.5 rounded-lg bg-gradient-to-r from-amber-400 to-yellow-500 text-black font-black text-[10px] animate-pulse flex items-center gap-1 shadow cursor-pointer whitespace-nowrap"
        >
          <span>🎲 Tung xúc xắc</span>
        </button>
      );
    }
    if (currentQuestion && !revealPayload) {
      return (
        <button
          type="button"
          onClick={handleAdminReveal}
          className="px-2 py-0.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-black text-[10px] animate-pulse flex items-center gap-1 shadow cursor-pointer whitespace-nowrap"
          title="Công bố kết quả câu hỏi"
        >
          <span>👁️ Công bố</span>
        </button>
      );
    }
    if (revealPayload || (!currentQuestion && roomState?.status === "PLAYING")) {
      return (
        <button
          type="button"
          onClick={handleAdminNext}
          className="px-2 py-0.5 rounded-lg bg-gradient-to-r from-purple-600 to-cyan-600 hover:from-purple-500 text-white font-black text-[10px] shadow cursor-pointer whitespace-nowrap flex items-center gap-1"
          title="Chuyển sang câu hỏi kế tiếp"
        >
          <span>⏩ Câu kế</span>
        </button>
      );
    }
    if (!currentQuestion && roomState?.status === "LOBBY") {
      return (
        <button
          type="button"
          onClick={handleAdminNext}
          className="px-2 py-0.5 rounded-lg bg-purple-600 hover:bg-purple-500 text-white font-black text-[10px] shadow cursor-pointer whitespace-nowrap flex items-center gap-1"
          title="Bắt đầu trận đấu"
        >
          <span>🚀 Bắt đầu</span>
        </button>
      );
    }
    return null;
  };

  const isOlympiaIntroStage =
    olympiaState?.stage === "playing" &&
    (Boolean(olympiaState.introTimer) ||
      Boolean(olympiaState.entranceState?.active) ||
      Boolean(olympiaState.introStandby));

  return (
    <div
      className="h-full max-h-full flex flex-col min-h-0 gap-1.5 sm:gap-2 overflow-hidden relative"
      onClick={() => { if (showSettingsDropdown) setShowSettingsDropdown(false); if (showCheatDropdown) setShowCheatDropdown(false); }}
    >
      {/* ── Holographic 3D Arena Mode Launch Transition (110% Screen Wipe) ── */}
      <ArenaModeLaunchTransition
        isOpen={isLaunchingAnim}
        isReady={isLaunchReady}
        mode={launchingMeta?.mode || selectedMode}
        modeName={launchingMeta?.name || selectedMode}
        sourceRect={launchSourceRect}
        onComplete={() => {
          setIsLaunchingAnim(false);
          setIsLaunchReady(false);
          setCreating(false);
        }}
      />

      {/* ── Top Header Controls (Compact Single-Bar, No-Scroll) ─────────────────── */}
      <div className="glass rounded-xl px-2 py-1 border border-white/10 flex items-center justify-between gap-1 shadow-lg shrink-0 bg-[#121424] h-9">
        <div className="flex items-center gap-1 min-w-0 shrink-0">
          <div className="w-6 h-6 rounded-lg bg-gradient-to-br from-purple-600 to-cyan-500 flex items-center justify-center text-xs shadow glow-purple shrink-0">
            🧪
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1 flex-nowrap shrink-0">
              <span className="text-xs font-black text-white whitespace-nowrap">Sandbox</span>
              {isOfflineSandbox && (
                <div className="flex items-center gap-0.5">
                  <span className="text-[9.5px] px-1.5 py-0.2 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/40 font-bold whitespace-nowrap">
                    ⚡ Offline
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      clearSandboxSession();
                      setCode("");
                      setIsOfflineSandbox(false);
                      setRoomState(null);
                      setCurrentQuestion(null);
                    }}
                    className="text-[9.5px] px-1.5 py-0.2 rounded-full bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/40 font-bold whitespace-nowrap hidden lg:flex items-center gap-0.5 transition cursor-pointer"
                    title="Mở phòng online với bộ đề trên máy chủ"
                  >
                    <span>🌐</span>
                    <span>Online</span>
                  </button>
                </div>
              )}
              {code && (
                <div className="flex items-center gap-1 px-1.5 py-0.5 rounded-lg bg-white/5 border border-purple-500/30 text-xs shrink-0">
                  <span className="text-muted-foreground text-[10px]">PIN:</span>
                  <span className="font-mono font-black text-cyan-300 text-xs">{code}</span>
                  <button
                    type="button"
                    onClick={() => setShowQRModal(true)}
                    className="px-1.5 py-0.2 rounded bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-300 border border-cyan-500/40 text-[10px] font-bold flex items-center gap-0.5 transition cursor-pointer"
                    title="Phóng to mã QR phòng cho thí sinh quét"
                  >
                    <span>⛶</span>
                    <span>QR</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const nextLocked = !roomState?.teamsLocked;
                      setRoomState((prev) => (prev ? { ...prev, teamsLocked: nextLocked } : prev));
                      if (adminSocketRef.current?.connected) {
                        adminSocketRef.current.emit("admin:teams:toggle_lock", { code });
                      }
                      syncToIframes({ roomState: { ...(roomStateRef.current || {}), teamsLocked: nextLocked } });
                      addLog(nextLocked ? "🔒 Quản trò đã KHÓA phân đội thí sinh" : "🔓 Quản trò đã MỞ KHÓA phân đội thí sinh");
                    }}
                    className={`px-1.5 py-0.2 rounded text-[10px] font-bold flex items-center gap-0.5 transition cursor-pointer border ${
                      roomState?.teamsLocked
                        ? "bg-amber-500/30 text-amber-300 border-amber-500/50 shadow"
                        : "bg-white/5 hover:bg-white/10 text-slate-300 border-white/20"
                    }`}
                    title={roomState?.teamsLocked ? "Đội hình đang bị KHÓA. Bấm để mở cho thí sinh đổi đội" : "Bấm để KHÓA không cho thí sinh tự ý đổi đội"}
                  >
                    <span>{roomState?.teamsLocked ? "🔒 Khóa" : "🔓 Mở"}</span>
                  </button>
                  <span className="text-purple-300 font-bold hidden sm:inline-flex items-center gap-1 text-[10.5px]">
                    <GameModeIcon mode={roomState?.mode || selectedMode} className="w-3 h-3 drop-shadow-sm" />
                    <span>
                      {effectiveActiveMode === "OLYMPIA"
                        ? `Olympia ${olympiaState?.rulesetId || (roomState?.config as any)?.olympia?.rulesetId || olympiaRulesetId}`
                        : MODE_DISPLAY_NAMES[(roomState?.mode || selectedMode).toUpperCase()] || (roomState?.mode || selectedMode)}
                    </span>
                  </span>
                  <span className={`px-1.5 py-0.2 rounded text-[9px] font-bold ${
                    roomState?.status === "PLAYING" ? "bg-green-500/20 text-green-300" : roomState?.status ? "bg-yellow-500/20 text-yellow-300" : "bg-cyan-500/20 text-cyan-300 animate-pulse"
                  }`}>
                    {roomState?.status === "LOBBY" ? "SẢNH" : roomState?.status === "PLAYING" ? "THI ĐẤU" : roomState?.status === "PAUSED" ? "TẠM DỪNG" : roomState?.status === "FINISHED" ? "KẾT THÚC" : roomState?.status || "KẾT NỐI..."}
                  </span>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Mobile Segmented Viewport Switcher (< lg:) */}
        {code && (
          <div className="flex lg:hidden items-center p-0.5 rounded-xl bg-black/40 border border-white/10 shrink-0">
            <button
              type="button"
              onClick={() => setMobileTab("DISPLAY")}
              className={`px-2 py-1 rounded-lg text-xs font-bold transition flex items-center gap-1 cursor-pointer ${
                mobileTab === "DISPLAY"
                  ? "bg-cyan-600 text-white shadow"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              <span>📺</span>
              <span>Màn chiếu</span>
            </button>
            <button
              type="button"
              onClick={() => setMobileTab("PLAYER")}
              className={`px-2 py-1 rounded-lg text-xs font-bold transition flex items-center gap-1 cursor-pointer ${
                mobileTab === "PLAYER"
                  ? "bg-purple-600 text-white shadow"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              <span>📱</span>
              <span>Thí sinh</span>
            </button>
            <button
              type="button"
              onClick={() => setMobileTab("HOST")}
              className={`px-2 py-1 rounded-lg text-xs font-bold transition flex items-center gap-1 cursor-pointer ${
                mobileTab === "HOST"
                  ? "bg-amber-600 text-white shadow"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              <span>🎛️</span>
              <span>Quản trò</span>
            </button>
          </div>
        )}

        {/* Room Launch or Connected Status Controls */}
        <div className="flex items-center gap-1.5 flex-nowrap shrink-0 justify-end">
          {olympiaSandboxActive ? (
            <button
              type="button"
              onClick={() => { setOlympiaSandboxActive(false); setCode(""); }}
              className="px-2.5 py-1 rounded-lg glass hover:bg-white/10 text-slate-300 hover:text-white text-xs font-bold transition shrink-0 whitespace-nowrap cursor-pointer"
            >
              ✕ Đổi chế độ khác
            </button>
          ) : !code ? (
            <div className="flex items-center gap-1.5 flex-nowrap shrink-0">
              <select
                value={selectedMode}
                onChange={(e) => setSelectedMode(e.target.value as GameMode)}
                className="px-2.5 py-1.5 rounded-lg glass border border-white/20 text-xs font-bold text-white bg-[#151728] focus:outline-none"
              >
                {AVAILABLE_MODES.map((m) => (
                  <option key={m.mode} value={m.mode}>
                    {m.emoji} {m.name} ({m.mode})
                  </option>
                ))}
              </select>

              {selectedMode === "OLYMPIA" && (
                <select
                  value={RULESET_YEAR_BUTTONS.some((b) => b.id === olympiaRulesetId) ? olympiaRulesetId : (CANONICAL_RULESET_MAP[olympiaRulesetId] || "O26")}
                  onChange={(e) => setOlympiaRulesetId(CANONICAL_RULESET_MAP[e.target.value] || e.target.value)}
                  className="px-2 py-1.5 rounded-lg bg-amber-500/20 border border-amber-400/40 text-amber-300 font-bold text-xs focus:outline-none cursor-pointer"
                  title="Chọn mùa / thể thức luật thi đấu Olympia (O13 - O27)"
                >
                  {[...RULESET_YEAR_BUTTONS].reverse().map((btn) => (
                    <option key={btn.id} value={btn.id} className="bg-[#151728] text-white">
                      Mùa {btn.numberLabel} ({btn.fullTitle})
                    </option>
                  ))}
                </select>
              )}

              <select
                value={selectedBankId}
                onChange={(e) => setSelectedBankId(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg glass border border-white/20 text-xs font-medium text-white bg-[#151728] focus:outline-none min-w-[140px] max-w-[200px] truncate"
              >
                {compatibleBanks.length === 0 ? (
                  <option value="">{effectiveActiveMode === "OLYMPIA" ? "🏔️ Đề Thi Olympia Toàn Tập (Mặc định)" : effectiveActiveMode === "MAGIC_WHEEL" ? "🎡 11 Vòng Ô Chữ Tiếng Việt Mặc định" : "📚 Mặc định (25 câu)"}</option>
                ) : (
                  compatibleBanks.map((b) => (
                    <option key={b.id} value={b.id}>
                      {formatCleanBankTitle(b)}
                    </option>
                  ))
                )}
              </select>

              <button
                type="button"
                disabled={creating}
                onClick={() => handleLaunchSandbox()}
                className="px-3 py-1.5 rounded-lg bg-gradient-to-r from-purple-600 to-cyan-600 hover:from-purple-500 hover:to-cyan-500 text-white font-bold text-xs shadow transition active:scale-95 disabled:opacity-50 flex items-center gap-1 whitespace-nowrap cursor-pointer"
              >
                <span>⚡</span>
                <span>{creating ? "Đang tạo..." : "Chạy Sandbox"}</span>
              </button>

              <button
                type="button"
                disabled={ONLINE_ONLY_MODES.has(selectedMode)}
                onClick={handleLaunchOffline}
                className={`px-2.5 py-1.5 rounded-lg glass border font-bold text-xs shadow transition flex items-center gap-1 whitespace-nowrap ${
                  ONLINE_ONLY_MODES.has(selectedMode)
                    ? "border-white/10 text-slate-500 opacity-45 cursor-not-allowed"
                    : "hover:bg-amber-500/20 border-amber-500/40 text-amber-300 active:scale-95 cursor-pointer"
                }`}
                title={
                  ONLINE_ONLY_MODES.has(selectedMode)
                    ? "Chỉ hỗ trợ Online (có chuông/đồng bộ)"
                    : "Chạy mô phỏng trực tiếp trên trình duyệt, không cần máy chủ mạng"
                }
              >
                <span>🔌</span>
                <span>{ONLINE_ONLY_MODES.has(selectedMode) ? "Offline (Chỉ Online)" : "Offline"}</span>
              </button>

              <button
                type="button"
                onClick={() => setShowSettingsDropdown(true)}
                className={`px-2.5 py-1.5 rounded-lg border text-xs font-bold transition flex items-center gap-1 cursor-pointer ${
                  showSettingsDropdown
                    ? "bg-purple-600/30 border-purple-400/50 text-white"
                    : "glass border-white/20 text-slate-300 hover:text-white"
                }`}
                title="Cài đặt chế độ chơi và cấu hình phòng"
              >
                <span>⚙️</span>
                <span>Cài đặt</span>
              </button>

              <form onSubmit={handleConnectExisting} className="flex items-center gap-1 ml-1">
                <input
                  type="text"
                  placeholder="PIN 6 số"
                  value={inputCode}
                  onChange={(e) => setInputCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  className="w-20 px-2 py-1.5 rounded-lg glass border border-white/20 text-center font-mono font-bold text-xs text-white bg-[#151728]"
                />
                <button
                  type="submit"
                  disabled={inputCode.length !== 6}
                  className="px-2.5 py-1.5 rounded-lg glass hover:bg-white/10 text-white font-bold text-xs border border-white/20 disabled:opacity-40 whitespace-nowrap"
                >
                  Gắn
                </button>
              </form>
            </div>
          ) : (
            <>
              {/* Center Section: Primary Smart MC Flow (Desktop only, mobile has Host Tab & Quick MC Button) */}
              {effectiveActiveMode === "OLYMPIA" ? (
                <div className="hidden lg:flex items-center gap-1.5 flex-nowrap shrink-0 justify-center">
                  {(matchStarting || questionPrepare) && (
                    <button
                      type="button"
                      onClick={handleSkipPrepare}
                      className="px-2 py-0.5 rounded bg-gradient-to-r from-amber-500 to-yellow-500 hover:from-amber-400 text-black text-[11px] font-black shadow animate-pulse flex items-center gap-1 whitespace-nowrap cursor-pointer"
                      title="Bỏ qua đếm ngược chuẩn bị"
                    >
                      <span>⚡</span>
                      <span>Bỏ qua ({matchStarting?.seconds ?? questionPrepare?.seconds ?? 5}s)</span>
                    </button>
                  )}
                  {olympiaState?.stage === "lobby" && (
                    <button
                      type="button"
                      onClick={() => sendOlympiaAction("game:start")}
                      className="px-2.5 py-0.5 rounded bg-gradient-to-r from-purple-600 via-indigo-600 to-sky-500 hover:from-purple-500 hover:to-sky-400 text-white text-[11px] font-black shadow animate-pulse flex items-center gap-1 cursor-pointer"
                    >
                      <span>▶</span>
                      <span>Bắt đầu</span>
                    </button>
                  )}
                  {isOlympiaIntroStage &&
                    !olympiaState?.entranceCompleted &&
                    !olympiaState?.entranceState?.active && (
                    <button
                      type="button"
                      onClick={() => sendOlympiaAction("entrance:start")}
                      className="px-2 py-0.5 rounded bg-sky-500/20 hover:bg-sky-500/35 border border-sky-400/50 text-sky-200 text-[11px] font-black shadow flex items-center gap-1 cursor-pointer transition"
                      title="Chào & Giới thiệu 4 thí sinh bước ra sân khấu"
                    >
                      <span>👥</span>
                      <span>Chào sân</span>
                    </button>
                  )}
                  {olympiaState?.stage === "playing" && olympiaState.introTimer && (
                    <button
                      type="button"
                      onClick={() => sendOlympiaAction("intro:skip")}
                      className="px-2 py-0.5 rounded bg-yellow-400 hover:bg-yellow-300 text-slate-950 text-[11px] font-black shadow flex items-center gap-1 cursor-pointer animate-pulse"
                    >
                      <span>⚡</span>
                      <span>Vào Khởi Động</span>
                    </button>
                  )}
                  {olympiaState?.currentRound && (
                    <button
                      type="button"
                      onClick={() => sendOlympiaAction("round:force", { round: olympiaState.currentRound })}
                      className="px-2 py-0.5 rounded bg-cyan-500/20 hover:bg-cyan-500/35 border border-cyan-400/40 text-cyan-200 text-[10.5px] font-bold cursor-pointer transition"
                      title="Nhấn để phát lại Hình hiệu mở đầu phần thi này"
                    >
                      {ROUND_LABELS[olympiaState.currentRound]}
                    </button>
                  )}
                  {olympiaState?.banner && (
                    <button
                      type="button"
                      onClick={() => sendOlympiaAction("banner:skip")}
                      className="px-2 py-0.5 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 text-[10.5px] font-black shadow flex items-center gap-1 cursor-pointer"
                      title="Bỏ qua video intro và vào ngay phần thi"
                    >
                      <span>Bỏ qua Intro ⏭</span>
                    </button>
                  )}
                </div>
              ) : (
                <div className="hidden lg:flex items-center gap-1.5 flex-nowrap shrink-0 justify-center">
                {/* 0a. Skip Countdown (Match Starting or Question Prepare) */}
                {(matchStarting || questionPrepare) && (
                  <button
                    type="button"
                    onClick={handleSkipPrepare}
                    className="px-3 py-1 rounded-lg bg-gradient-to-r from-amber-500 to-yellow-500 hover:from-amber-400 text-black text-xs font-black shadow animate-pulse flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                    title="Bỏ qua đếm ngược chuẩn bị"
                  >
                    <span>⚡</span>
                    <span>
                      Bỏ qua chuẩn bị ({matchStarting?.seconds ?? questionPrepare?.seconds ?? 3}s)
                    </span>
                  </button>
                )}

                {/* 0c. TOURNAMENT Mode Advance */}
                {roomState?.mode === "TOURNAMENT" && (
                  <button
                    type="button"
                    onClick={handleTournamentAdvance}
                    className="px-2.5 py-1 rounded-lg bg-gradient-to-r from-indigo-500 to-purple-600 hover:from-indigo-400 text-white text-xs font-black shadow flex items-center gap-1 whitespace-nowrap cursor-pointer"
                    title="Chuyển sang trận tiếp theo trong nhánh đấu"
                  >
                    <span>{roomState?.tournamentState?.championTeamName ? "👑" : "➡️"}</span>
                    <span>
                      {roomState?.tournamentState?.championTeamName
                        ? `Vô địch: ${roomState.tournamentState.championTeamName}`
                        : "Trận kế (1v1)"}
                    </span>
                  </button>
                )}

                {/* 1. WAGER Mode Launch Question (when bidding ended but question not yet opened) */}
                {roomState?.mode === "WAGER" && roomState?.wagerState?.phase === "QUESTION_PERIOD" && !roomState?.wagerState?.questionReady && (
                  <button
                    type="button"
                    onClick={handleWagerLaunchQuestion}
                    className="px-3 py-1 rounded-lg bg-gradient-to-r from-emerald-500 to-green-600 hover:from-emerald-400 hover:to-green-500 text-white font-black text-xs shadow-lg shadow-emerald-500/30 transition-all active:scale-95 animate-pulse flex items-center gap-1.5 cursor-pointer"
                  >
                    <span>📢</span>
                    <span>Mở câu hỏi cược</span>
                  </button>
                )}

                {/* 1b. WAGER Mode Bailout Grant Button (When any team falls into bailout queue) */}
                {roomState?.mode === "WAGER" && roomState?.wagerState?.bailoutQueue && roomState.wagerState.bailoutQueue.length > 0 && (
                  <button
                    type="button"
                    disabled={roomState.wagerState.currentQuestionBailoutUsed}
                    onClick={() => handleGrantBailout(roomState.wagerState!.bailoutQueue![0].teamId)}
                    className={`px-3 py-1 rounded-lg text-xs font-black shadow flex items-center gap-1.5 whitespace-nowrap transition-all active:scale-95 cursor-pointer ${
                      roomState.wagerState.currentQuestionBailoutUsed
                        ? "bg-slate-700/50 text-slate-400 border border-slate-600/40 cursor-not-allowed opacity-60"
                        : "bg-gradient-to-r from-rose-600 via-pink-600 to-amber-500 hover:from-rose-500 hover:to-amber-400 text-white shadow-rose-500/30 animate-pulse border border-rose-400/50"
                    }`}
                    title={
                      roomState.wagerState.currentQuestionBailoutUsed
                        ? "Đã cấp cứu trợ trong câu này. Đội tiếp theo sẽ được cứu ở câu kế tiếp."
                        : `Cấp trợ cấp hồi sinh cho ${roomState.wagerState.bailoutQueue[0].teamName}`
                    }
                  >
                    <span>🆘</span>
                    <span>
                      {roomState.wagerState.currentQuestionBailoutUsed
                        ? "Đã cứu câu này (Chờ câu sau)"
                        : `Cứu trợ: ${roomState.wagerState.bailoutQueue[0].teamName}`}
                    </span>
                  </button>
                )}

                {/* 2. Start Timer if pending */}
                {currentQuestion?.timerPending && selectedMode !== "MAGIC_WHEEL" && (
                  <button
                    type="button"
                    onClick={handleStartTimer}
                    className="px-3 py-1 rounded-lg bg-gradient-to-r from-amber-500 to-green-500 hover:from-amber-400 text-black text-xs font-black shadow animate-pulse flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <span>⏱️</span>
                    <span>
                      {selectedMode === "BOUNCEBACK" && currentQuestion?.stealBuzzedTeamId
                        ? `Bắt đầu tính giờ cướp (${currentQuestion.stealBuzzedTeamName || "Đội cướp"})`
                        : selectedMode === "BUZZ" && currentQuestion?.buzzedTeamId
                        ? `Bắt đầu tính giờ (${currentQuestion.buzzedTeamName || "Đội chuông"})`
                        : "Bắt đầu tính giờ"}
                    </span>
                  </button>
                )}

                {/* 2b. MAGIC WHEEL Mode Dedicated Top Header Controls */}
                {selectedMode === "MAGIC_WHEEL" && (
                  roomState?.status === "LOBBY" ? (
                    <button
                      type="button"
                      onClick={handleAdminNext}
                      className="px-4 py-1.5 rounded-xl bg-gradient-to-r from-purple-600 via-indigo-600 to-cyan-500 hover:from-purple-500 hover:to-cyan-400 text-white text-xs font-black shadow-lg shadow-purple-500/30 animate-pulse transition active:scale-95 flex items-center gap-1.5 whitespace-nowrap cursor-pointer ring-2 ring-cyan-400 btn-tactile"
                      title="Bắt đầu trận đấu Vòng Quay Trí Tuệ"
                    >
                      <span>🚀</span>
                      <span>Bắt đầu trận</span>
                    </button>
                  ) : roomState?.status === "PLAYING" ? (
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {/* Context-Aware Primary Actions */}
                      {(() => {
                        const mw = roomState?.magicWheelState;
                        const isRoundComplete =
                          mw?.phase === "ROUND_RECAP" ||
                          Boolean(
                            mw?.currentPuzzle?.secretPhrase &&
                            mw?.currentPuzzle?.revealedIndices &&
                            isPuzzleFullyRevealed(mw.currentPuzzle.secretPhrase, mw.currentPuzzle.revealedIndices) &&
                            mw.phase !== "TOSS_UP_BUZZED" &&
                            mw.phase !== "ACTION_INPUT"
                          );

                        if (mw?.boardStage === "EMPTY_56") {
                          return (
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={handleMagicWheelOpenBoard}
                                className="px-3.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs shadow-md transition flex items-center gap-1.5 cursor-pointer active:scale-95 ring-2 ring-amber-300"
                                title="Mở các ô chữ và công bố chủ đề cho tất cả các màn hình"
                              >
                                <span>⭐</span>
                                <span>Mở ô chữ</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setShowSandboxTempTextModal(true)}
                                className="px-2.5 py-1.5 rounded-lg bg-purple-600/30 hover:bg-purple-600/50 border border-purple-400/50 text-purple-200 font-bold text-xs shadow-md transition flex items-center gap-1 cursor-pointer active:scale-95"
                                title="Cài đặt chữ hiển thị tạm thời trên bảng ô chữ"
                              >
                                <span>✍️</span>
                                <span>Chữ tạm thời</span>
                              </button>
                              {mw?.temporaryDisplayActive && (
                                <button
                                  type="button"
                                  onClick={handleMagicWheelClearTempText}
                                  className="px-2 py-1.5 rounded-lg bg-rose-600/30 hover:bg-rose-600/50 border border-rose-400/50 text-rose-200 font-bold text-xs shadow-md transition flex items-center gap-1 cursor-pointer active:scale-95"
                                  title="Xóa chữ hiển thị tạm thời"
                                >
                                  <span>🗑️</span>
                                  <span>Xóa chữ</span>
                                </button>
                              )}
                            </div>
                          );
                        }

                        if (isRoundComplete) {
                          return (
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={handleMagicWheelNextRound}
                                className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs shadow-md transition flex items-center gap-1.5 cursor-pointer active:scale-95 animate-pulse ring-2 ring-emerald-400"
                                title="Đóng ô chữ và chuyển sang vòng tiếp theo"
                              >
                                <span>➡️</span>
                                <span>Đóng ô chữ & Sang vòng tiếp theo</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setShowSandboxTempTextModal(true)}
                                className="px-2.5 py-1.5 rounded-lg bg-purple-600/30 hover:bg-purple-600/50 border border-purple-400/50 text-purple-200 font-bold text-xs shadow-md transition flex items-center gap-1 cursor-pointer active:scale-95"
                                title="Cài đặt chữ hiển thị tạm thời trên bảng ô chữ"
                              >
                                <span>✍️</span>
                                <span>Chữ tạm thời</span>
                              </button>
                              {mw?.temporaryDisplayActive && (
                                <button
                                  type="button"
                                  onClick={handleMagicWheelClearTempText}
                                  className="px-2 py-1.5 rounded-lg bg-rose-600/30 hover:bg-rose-600/50 border border-rose-400/50 text-rose-200 font-bold text-xs shadow-md transition flex items-center gap-1 cursor-pointer active:scale-95"
                                  title="Xóa chữ hiển thị tạm thời"
                                >
                                  <span>🗑️</span>
                                  <span>Xóa chữ</span>
                                </button>
                              )}
                            </div>
                          );
                        }

                        if (mw?.roundStage === "TOSS_UP_1" || mw?.roundStage === "TOSS_UP_2") {
                          return (
                            <>
                              {mw?.phase === "TOSS_UP_READY" && (
                                <button
                                  type="button"
                                  onClick={handleMagicWheelStartTossUp}
                                  className="px-3.5 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white font-black text-xs shadow-md transition flex items-center gap-1.5 cursor-pointer active:scale-95"
                                  title={`Bắt đầu mở các chữ cái ngẫu nhiên (${mw?.edition === "ENGLISH" ? "1.0s" : "0.75s"}/chữ)`}
                                >
                                  <span>▶️</span>
                                  <span>Bắt đầu mở chữ ({mw?.edition === "ENGLISH" ? "1.0s" : "0.75s"})</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={handleMagicWheelQuickRevealLetter}
                                className="px-3 py-1.5 rounded-lg bg-cyan-500/20 border border-cyan-500/40 text-cyan-300 hover:bg-cyan-500/30 font-bold transition text-xs cursor-pointer shadow-sm flex items-center gap-1 active:scale-95"
                                title="Mở một chữ cái tiếp theo"
                              >
                                <span>🔤</span>
                                <span>Mở chữ kế</span>
                              </button>
                              <button
                                type="button"
                                onClick={handleMagicWheelDirectSolve}
                                className="px-3 py-1.5 rounded-lg bg-purple-500/20 border border-purple-500/40 text-purple-300 hover:bg-purple-500/30 font-bold transition text-xs cursor-pointer shadow-sm flex items-center gap-1 active:scale-95"
                                title="Đoán ô chữ chính xác"
                              >
                                <span>🎯</span>
                                <span>Đoán ô chữ</span>
                              </button>
                            </>
                          );
                        }

                        const isGuessingLetter = mw?.phase === "ACTION_INPUT" || mw?.phase === "VOWEL_BUY";
                        const canSpin = !mw?.isSpinning && !isGuessingLetter;

                        return (
                          <>
                            <button
                              type="button"
                              onClick={handleMagicWheelQuickSpin}
                              disabled={!canSpin}
                              className={`px-3 py-1.5 rounded-lg border font-bold transition text-xs flex items-center gap-1 active:scale-95 ${
                                canSpin
                                  ? "bg-amber-500/20 border-amber-500/40 text-amber-300 hover:bg-amber-500/30 cursor-pointer shadow-sm"
                                  : "bg-slate-800/40 border-white/5 text-slate-500 opacity-40 cursor-not-allowed"
                              }`}
                              title={
                                isGuessingLetter
                                  ? "Đang trong lượt đoán chữ — Không thể quay nón cho đến khi đoán chữ xong hoặc MC bấm Qua lượt"
                                  : mw?.isSpinning
                                  ? "Vòng quay đang xoay"
                                  : "Quay nón cho đội hiện tại"
                              }
                            >
                              <span>🎡</span>
                              <span>Quay nón</span>
                            </button>
                            <button
                              type="button"
                              onClick={handleMagicWheelPassTurn}
                              disabled={mw?.isSpinning}
                              className={`px-3 py-1.5 rounded-lg border font-bold transition text-xs flex items-center gap-1 active:scale-95 ${
                                !mw?.isSpinning
                                  ? "bg-rose-500/20 border-rose-500/40 text-rose-300 hover:bg-rose-500/30 cursor-pointer shadow-sm"
                                  : "bg-slate-800/40 border-white/5 text-slate-500 opacity-40 cursor-not-allowed"
                              }`}
                              title="Bỏ qua lượt của đội hiện tại khi họ suy nghĩ quá lâu"
                            >
                              <span>⏭️</span>
                              <span>Qua lượt</span>
                            </button>
                            <button
                              type="button"
                              onClick={handleMagicWheelDirectSolve}
                              className="px-3 py-1.5 rounded-lg bg-purple-500/20 border border-purple-500/40 text-purple-300 hover:bg-purple-500/30 font-bold transition text-xs cursor-pointer shadow-sm flex items-center gap-1 active:scale-95"
                              title="Đoán ô chữ chính xác"
                            >
                              <span>🎯</span>
                              <span>Đoán ô chữ</span>
                            </button>
                          </>
                        );
                      })()}



                      {/* Nút Cài đặt chữ tạm thời trực tiếp trên Topbar */}
                      {(() => {
                        const mw = roomState?.magicWheelState;
                        const isBetweenRounds = mw?.phase === "ROUND_RECAP" || mw?.boardStage === "EMPTY_56";
                        return (
                          <button
                            type="button"
                            onClick={() => setShowSandboxTempTextModal(true)}
                            disabled={!isBetweenRounds}
                            className={`px-2.5 py-1.5 rounded-lg border text-xs font-bold transition flex items-center gap-1 cursor-pointer ${
                              isBetweenRounds
                                ? "bg-purple-900/40 border-purple-400/50 text-purple-200 hover:bg-purple-800/50 shadow-sm"
                                : "bg-slate-800/40 border-white/5 text-slate-500 opacity-40 cursor-not-allowed"
                            }`}
                            title={
                              isBetweenRounds
                                ? "Cài đặt chữ hiển thị thủ công tạm thời trên bảng ô chữ"
                                : "Chỉ được cài đặt chữ tạm thời giữa 2 thời điểm: sau khi công bố đáp án vòng hiện tại, trước khi mở ô chữ vòng kế tiếp"
                            }
                          >
                            <span>✍️</span>
                            <span>Chữ tạm</span>
                          </button>
                        );
                      })()}

                      {/* Dropdown Menu: Công cụ MC (Tập trung toàn bộ phím phụ & xử lý khẩn cấp) */}
                      <div className="relative inline-block">
                        <button
                          type="button"
                          onClick={() => setShowMagicWheelMCDropdown((prev) => !prev)}
                          className={`px-2.5 py-1.5 rounded-lg border text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
                            showMagicWheelMCDropdown
                              ? "bg-slate-700/60 border-amber-400 text-amber-300 shadow-sm"
                              : "bg-slate-800/60 border-white/10 text-slate-300 hover:text-white hover:bg-slate-700/50"
                          }`}
                          title="Công cụ điều phối và xử lý sự cố cho MC"
                        >
                          <span>🛠️</span>
                          <span className="whitespace-nowrap">Công cụ MC</span>
                          <span className="text-[10px] text-muted-foreground">▾</span>
                        </button>

                        {showMagicWheelMCDropdown && (
                          <div
                            className="absolute right-0 top-full mt-1.5 z-50 w-56 rounded-2xl glass border border-white/20 bg-[#151728]/95 backdrop-blur-xl shadow-2xl p-2 flex flex-col gap-1 text-xs"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <div className="flex items-center justify-between px-2 py-1 border-b border-white/10 mb-1">
                              <span className="font-black text-amber-300 text-[11px] uppercase tracking-wider">
                                🛠️ Công cụ MC
                              </span>
                              <button
                                type="button"
                                onClick={() => setShowMagicWheelMCDropdown(false)}
                                className="text-muted-foreground hover:text-white text-xs cursor-pointer"
                              >
                                ✕
                              </button>
                            </div>

                            <button
                              type="button"
                              onClick={() => {
                                handleMagicWheelOpenBoard();
                                setShowMagicWheelMCDropdown(false);
                              }}
                              className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-white/10 text-amber-300 transition cursor-pointer text-left"
                            >
                              <span>⭐</span>
                              <span>Mở lại ô chữ</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                handleMagicWheelPassTurn();
                                setShowMagicWheelMCDropdown(false);
                              }}
                              className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-white/10 text-blue-300 transition cursor-pointer text-left"
                            >
                              <span>⏭️</span>
                              <span>Đổi lượt</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                handleMagicWheelQuickRevealLetter();
                                setShowMagicWheelMCDropdown(false);
                              }}
                              className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-white/10 text-cyan-300 transition cursor-pointer text-left"
                            >
                              <span>🔤</span>
                              <span>Mở nhanh 1 chữ cái</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                handleMagicWheelTriggerLucky();
                                setShowMagicWheelMCDropdown(false);
                              }}
                              className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-white/10 text-emerald-300 transition cursor-pointer text-left"
                            >
                              <span>🎁</span>
                              <span>Kích hoạt ô May Mắn</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                setShowSandboxTempTextModal(true);
                                setShowMagicWheelMCDropdown(false);
                              }}
                              className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-white/10 text-purple-300 transition cursor-pointer text-left"
                            >
                              <span>✍️</span>
                              <span>Cài đặt chữ tạm thời</span>
                            </button>

                            {roomState?.magicWheelState?.temporaryDisplayActive && (
                              <button
                                type="button"
                                onClick={() => {
                                  handleMagicWheelClearTempText();
                                  setShowMagicWheelMCDropdown(false);
                                }}
                                className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-rose-500/20 text-rose-300 transition cursor-pointer text-left"
                              >
                                <span>🗑️</span>
                                <span>Xóa chữ tạm thời</span>
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => {
                                handleMagicWheelNextRound();
                                setShowMagicWheelMCDropdown(false);
                              }}
                              className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-white/10 text-yellow-300 transition cursor-pointer text-left"
                            >
                              <span>⏩</span>
                              <span>Đóng ô chữ & Sang vòng tiếp theo</span>
                            </button>

                            <div className="px-2 py-1 border-t border-white/10 mt-1 mb-1">
                              <span className="font-bold text-[10px] text-slate-400 uppercase tracking-wider block mb-1">
                                📺 Bố cục màn Display
                              </span>
                              <div className="grid grid-cols-2 gap-1 text-[11px]">
                                <button
                                  type="button"
                                  onClick={() => {
                                    handleMagicWheelSetDisplayLayout("AUTO");
                                    setShowMagicWheelMCDropdown(false);
                                  }}
                                  className="px-2 py-1 rounded bg-white/5 hover:bg-white/10 text-slate-300 text-left cursor-pointer"
                                >
                                  🤖 Tự động
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    handleMagicWheelSetDisplayLayout("STACKED");
                                    setShowMagicWheelMCDropdown(false);
                                  }}
                                  className="px-2 py-1 rounded bg-white/5 hover:bg-white/10 text-slate-300 text-left cursor-pointer"
                                >
                                  📺 Toàn diện
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    handleMagicWheelSetDisplayLayout("FOCUS_WHEEL");
                                    setShowMagicWheelMCDropdown(false);
                                  }}
                                  className="px-2 py-1 rounded bg-white/5 hover:bg-white/10 text-slate-300 text-left cursor-pointer"
                                >
                                  🎡 Focus Nón
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    handleMagicWheelSetDisplayLayout("FOCUS_BOARD");
                                    setShowMagicWheelMCDropdown(false);
                                  }}
                                  className="px-2 py-1 rounded bg-white/5 hover:bg-white/10 text-slate-300 text-left cursor-pointer"
                                >
                                  🔤 Focus Bảng
                                </button>
                              </div>
                            </div>

                            <button
                              type="button"
                              onClick={() => {
                                displayIframeRef.current?.contentWindow?.postMessage({ type: "TOGGLE_MAGIC_WHEEL_INTRO" }, "*");
                              }}
                              className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-white/10 text-indigo-300 transition cursor-pointer text-left border-t border-white/10 mt-1 pt-1.5"
                            >
                              <span>🎵</span>
                              <span>Bật/Tắt Nhạc Hiệu Chủ Đề</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                handleMagicWheelRevealAll();
                                setShowMagicWheelMCDropdown(false);
                              }}
                              className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-rose-500/20 text-rose-300 transition cursor-pointer text-left"
                            >
                              <span>💡</span>
                              <span>Mở hết ô chữ (Khẩn cấp)</span>
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  ) : null
                )}

                {/* 3. Core Next / Start / Conclude Button */}
                {roomState?.mode === "GRID_CARO" && roomState?.status === "PLAYING" && !currentQuestion ? null : selectedMode === "MAGIC_WHEEL" ? null : (
                  (() => {
                    const targetTotal = getTargetTotalQuestions(
                      selectedMode,
                      roomState?.config,
                      roomState?.teams.length || 4,
                      offlineQuestionsRef.current.length || 25
                    );
                    const isLimitReached = (offlineQIndexRef.current + 1 >= targetTotal) || (offlineUsedQuestionIdsRef.current.size >= targetTotal);

                    if (roomState?.status === "PLAYING" && revealPayload && isLimitReached) {
                      return (
                        <button
                          type="button"
                          onClick={handleConcludeMatch}
                          className="px-3 py-1 rounded-lg bg-gradient-to-r from-amber-500 via-yellow-400 to-amber-500 text-black text-xs font-black shadow-lg shadow-amber-500/30 border border-yellow-300 animate-pulse transition active:scale-95 flex items-center gap-1.5 whitespace-nowrap cursor-pointer ring-2 ring-yellow-400 btn-tactile"
                          title="Đã thi đủ số câu quy định theo luật, kết thúc và công bố giải"
                        >
                          <span className="text-sm">🏆</span>
                          <span>Tổng kết trận đấu & Trao giải (Đủ {targetTotal} câu)</span>
                        </button>
                      );
                    }

                    if (intermission) {
                      return (
                        <button
                          type="button"
                          onClick={handleAdminNext}
                          className="px-3.5 py-1.5 rounded-lg bg-gradient-to-r from-purple-600 via-indigo-600 to-cyan-500 hover:from-purple-500 hover:to-cyan-400 text-white text-xs font-black shadow-lg shadow-purple-500/30 animate-pulse transition active:scale-95 flex items-center gap-1.5 whitespace-nowrap cursor-pointer ring-2 ring-cyan-400 btn-tactile"
                          title="Vào ngay câu hỏi tiếp theo (0s delay, không chờ 3s)"
                        >
                          <span>🚀</span>
                          <span>Bắt đầu câu hỏi #{intermission.nextQuestionIndex + 1}</span>
                        </button>
                      );
                    }

                    return (
                      <button
                        type="button"
                        onClick={handleAdminNext}
                        className={`px-3 py-1 rounded-lg bg-purple-600 hover:bg-purple-500 text-white text-xs font-black shadow transition active:scale-95 flex items-center gap-1 whitespace-nowrap cursor-pointer btn-tactile ${
                          roomState?.mode === "DICE_RACE" && !currentQuestion && roomState?.status === "PLAYING"
                            ? "animate-pulse ring-2 ring-cyan-400 bg-gradient-to-r from-purple-600 to-cyan-600"
                            : ""
                        }`}
                      >
                        <span>
                          {!currentQuestion && roomState?.status === "LOBBY"
                            ? "🚀 Bắt đầu"
                            : roomState?.mode === "DICE_RACE" && !currentQuestion
                            ? "🎯 Hiện câu hỏi"
                            : revealPayload
                            ? "📊 Bảng điểm / Câu kế"
                            : "⏩ Câu kế"}
                        </span>
                      </button>
                    );
                  })()
                )}

                {/* 4. Reveal Button - Only when question is active and not yet revealed */}
                {currentQuestion && !revealPayload && selectedMode !== "MAGIC_WHEEL" && (
                  <>
                    {roomState?.mode === "BUZZ" && currentQuestion.buzzedTeamId ? (
                      <div className="flex items-center gap-1.5 bg-amber-500/10 border border-amber-500/40 px-2 py-0.5 rounded-lg shadow-sm">
                        <span className="text-[11px] font-black text-amber-300 flex items-center gap-1">
                          🔔 <span className="underline">{currentQuestion.buzzedTeamName || "Đội chuông"}</span>:
                        </span>
                        <button
                          type="button"
                          onClick={() => handleBuzzJudge(true)}
                          className="px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black shadow transition active:scale-95 flex items-center gap-1 cursor-pointer"
                          title="Chấm ĐÚNG (+100% / +150% điểm câu hỏi)"
                        >
                          <span>✓</span>
                          <span>ĐÚNG</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleBuzzJudge(false)}
                          className="px-2.5 py-1 rounded-md bg-rose-600 hover:bg-rose-500 text-white text-xs font-black shadow transition active:scale-95 flex items-center gap-1 cursor-pointer"
                          title="Chấm SAI (-50% điểm câu hỏi & mở lại chuông 5s)"
                        >
                          <span>✗</span>
                          <span>SAI (-50%)</span>
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={handleAdminReveal}
                        className="px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black shadow flex items-center gap-1 whitespace-nowrap cursor-pointer animate-pulse btn-tactile"
                      >
                        <span>👁️</span>
                        <span>Công bố đáp án</span>
                      </button>
                    )}
                  </>
                )}

                {/* 4b. Essay & Manual Grading Modal Trigger */}
                {revealPayload && (
                  <button
                    type="button"
                    onClick={() => setShowEssayModal(true)}
                    className="px-2.5 py-1 rounded-lg bg-emerald-600/30 hover:bg-emerald-600/50 border border-emerald-500/50 text-emerald-300 text-xs font-bold transition flex items-center gap-1 whitespace-nowrap cursor-pointer"
                    title="Chấm điểm câu tự luận hoặc điều chỉnh điểm"
                  >
                    <span>🪄</span>
                    <span>Chấm điểm ({revealPayload.answers?.length ?? 0})</span>
                  </button>
                )}

                {/* 4b2. Manual Score Edit Button (Always available for Admin/MC) */}
                <button
                  type="button"
                  onClick={() => {
                    const teamNames = stableTeams.map((t, i) => `${i + 1}. ${t.name} (${t.score}đ)`).join("\n");
                    const pick = window.prompt(`Chọn số thứ tự đội muốn sửa điểm (1-${stableTeams.length}):\n${teamNames}`);
                    if (pick !== null) {
                      const idx = parseInt(pick, 10) - 1;
                      if (idx >= 0 && idx < stableTeams.length) {
                        const target = stableTeams[idx];
                        const val = window.prompt(`Nhập điểm số mới cho ${target.name} (hiện tại: ${target.score}đ):`, String(target.score));
                        if (val !== null) {
                          const parsed = parseInt(val, 10);
                          if (!isNaN(parsed)) handleAdjustScore(target.id, undefined, Math.max(0, parsed));
                        }
                      }
                    }
                  }}
                  className="px-2.5 py-1 rounded-lg bg-amber-600/30 hover:bg-amber-600/50 border border-amber-500/50 text-amber-300 text-xs font-bold transition flex items-center gap-1 whitespace-nowrap cursor-pointer"
                  title="Chỉnh sửa điểm số thủ công cho bất kỳ đội nào (Đề phòng lỗi)"
                >
                  <span>✏️</span>
                  <span>Sửa điểm</span>
                </button>

                {/* 4b2. Test Tie-Breaker (Sudden Death) */}
                <button
                  type="button"
                  onClick={handleToggleTestTieBreaker}
                  className={`px-2.5 py-1 rounded-lg border text-xs font-bold transition flex items-center gap-1 whitespace-nowrap cursor-pointer ${
                    sandboxTieBreaker
                      ? "bg-red-600 border-red-400 text-white shadow-lg animate-pulse"
                      : "bg-red-600/30 hover:bg-red-600/50 border-red-500/50 text-red-300"
                  }`}
                  title="Kích hoạt mô phỏng câu hỏi phụ đột tử (Sudden Death buzz & Lucky Draw) để phân định ngôi vô địch"
                >
                  <span>⚔️</span>
                  <span>{sandboxTieBreaker ? "Đang thử câu hỏi phụ" : "Thử câu hỏi phụ"}</span>
                </button>

                {/* 4b3. Magic Wheel Edition Switcher (1-Click trên Top Bar Sandbox) */}
                {roomState?.mode === "MAGIC_WHEEL" && (
                  (() => {
                    const isMagicWheelLocked = roomState.status !== "LOBBY" || Boolean(matchStarting);
                    return (
                      <button
                        type="button"
                        disabled={isMagicWheelLocked}
                        onClick={() => handleToggleMagicWheelEdition()}
                        className={`px-3 py-1 rounded-lg border text-xs font-black transition flex items-center gap-1.5 whitespace-nowrap shadow-md ${
                          isMagicWheelLocked ? "opacity-40 cursor-not-allowed" : "cursor-pointer"
                        } ${
                          (roomState.magicWheelState?.edition || (roomState.config as any)?.magicWheelEdition) === "ENGLISH"
                            ? "bg-gradient-to-r from-blue-600 via-indigo-600 to-cyan-600 border-cyan-400 text-white shadow-cyan-500/30"
                            : "bg-gradient-to-r from-red-600 via-amber-600 to-yellow-600 border-amber-400 text-white shadow-amber-500/30"
                        }`}
                        title={
                          isMagicWheelLocked
                            ? "🔒 Đã khóa: Chỉ được đổi luật/ngôn ngữ trước khi bấm đếm 5s khởi động!"
                            : "Nhấn để đổi giữa Tiếng Việt và English"
                        }
                      >
                        <span className="text-sm">{(roomState.magicWheelState?.edition || (roomState.config as any)?.magicWheelEdition) === "ENGLISH" ? "🇺🇸" : "🇻🇳"}</span>
                        <span>{(roomState.magicWheelState?.edition || (roomState.config as any)?.magicWheelEdition) === "ENGLISH" ? "English" : "Tiếng Việt"}</span>
                        <span className="text-[10px] opacity-80 bg-white/20 px-1 rounded">{isMagicWheelLocked ? "🔒 Đã khóa" : "⇄ Đổi"}</span>
                      </button>
                    );
                  })()
                )}

                {/* 4c. MC Direct Answer Submission Trigger */}
                {currentQuestion && !revealPayload && currentQuestion.question.options && (
                  <button
                    type="button"
                    onClick={() => setShowDirectAnswerModal(true)}
                    className="px-2.5 py-1 rounded-lg bg-purple-600/30 hover:bg-purple-600/50 border border-purple-500/50 text-purple-300 text-xs font-bold transition flex items-center gap-1 whitespace-nowrap cursor-pointer"
                    title="MC nộp đáp án A/B/C/D trực tiếp hộ bất kỳ đội nào"
                  >
                    <span>🎙️</span>
                    <span>MC nộp hộ</span>
                  </button>
                )}

                {/* 4d. MC Cheat Sheet Quick Toggle */}
                {currentQuestion && adminQuestionData && adminQuestionData.questionId === currentQuestion.question.id && (
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => setShowMcCheatSheet((prev) => !prev)}
                      className="px-2.5 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-300 text-xs font-bold transition flex items-center gap-1 whitespace-nowrap cursor-pointer shadow-sm"
                      title="Xem nhanh phao đáp án và lời giải MC"
                    >
                      <span>🔑</span>
                      <span>Phao đáp án</span>
                    </button>
                    {showMcCheatSheet && (
                      <>
                        <div
                          className="fixed inset-0 z-40 bg-black/30 backdrop-blur-[1px]"
                          onClick={() => setShowMcCheatSheet(false)}
                        />
                        <div className="absolute top-full mt-1.5 left-0 sm:left-auto sm:right-0 w-84 max-w-[90vw] p-3 rounded-2xl bg-[#151728]/98 border border-amber-500/50 shadow-2xl backdrop-blur-xl z-50 text-xs space-y-2 animate-fade-in text-white text-left ring-1 ring-amber-400/20">
                          <div className="flex items-center justify-between border-b border-amber-500/20 pb-1.5">
                            <div className="flex items-center gap-1.5 font-black text-amber-300">
                              <span>🔑</span>
                              <span>Phao đáp án & Lời giải MC</span>
                            </div>
                            <button
                              type="button"
                              onClick={() => setShowMcCheatSheet(false)}
                              className="text-slate-400 hover:text-white text-xs px-1.5 py-0.5 rounded hover:bg-white/10 cursor-pointer"
                            >
                              ✕
                            </button>
                          </div>
                          <div className="space-y-1.5 max-h-[60vh] overflow-y-auto pr-1">
                            <div className="flex items-start gap-1.5">
                              <span className="font-semibold text-amber-200 shrink-0">Đáp án chuẩn:</span>
                              <span className="font-bold text-emerald-300">
                                {(() => {
                                  if (adminQuestionData.options && Array.isArray(adminQuestionData.options)) {
                                    const correctOpts = adminQuestionData.options.filter((o: any) => o.isCorrect);
                                    if (correctOpts.length > 0) return correctOpts.map((o: any) => o.text).join(", ");
                                  }
                                  if (adminQuestionData.answer) {
                                    return Array.isArray(adminQuestionData.answer)
                                      ? adminQuestionData.answer.join(", ")
                                      : String(adminQuestionData.answer);
                                  }
                                  return "Chưa có đáp án cấu hình";
                                })()}
                              </span>
                            </div>
                            {(adminQuestionData.explanation || currentQuestion.question.hint) && (
                              <div className="flex items-start gap-1.5">
                                <span className="font-semibold text-amber-200 shrink-0">💡 Giải thích MC:</span>
                                <span className="text-amber-100/90 leading-relaxed text-[11px]">
                                  {adminQuestionData.explanation || currentQuestion.question.hint}
                                </span>
                              </div>
                            )}
                          </div>
                        </div>
                      </>
                    )}
                  </div>
                )}

                {/* 5. Early Stop */}
                {currentQuestion && !revealPayload && (
                  <button
                    type="button"
                    onClick={handleAdminStopEarly}
                    disabled={Boolean(timer && timer.remaining <= 0)}
                    className="px-2 py-1 rounded-lg bg-rose-600/30 hover:bg-rose-600/50 border border-rose-500/40 text-rose-300 text-xs font-bold transition flex items-center gap-1 whitespace-nowrap cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed shadow-sm"
                    title="Dừng thời gian câu hỏi ngay lập tức"
                  >
                    <span>⏹️</span>
                    <span>Dừng sớm</span>
                  </button>
                )}

                {/* 6. Skip 1s */}
                {currentQuestion && !revealPayload && timer && timer.remaining > 1 && (
                  <button
                    type="button"
                    onClick={handleSkipTimerToOneSecond}
                    title="Giảm thời gian đếm ngược còn 1s"
                    className="px-2 py-1 rounded-lg glass hover:bg-white/10 border border-white/20 text-yellow-300 text-xs font-bold transition flex items-center gap-1 whitespace-nowrap cursor-pointer"
                  >
                    <span>⚡</span>
                    <span>Tua 1s</span>
                  </button>
                )}

                {/* Mode specific additions */}
                {roomState?.mode === "BUZZ" && currentQuestion && (
                  <>
                    {!currentQuestion.buzzUnlocked && (
                      <button
                        type="button"
                        onClick={handleBuzzUnlock}
                        className="px-2 py-1 rounded-lg bg-yellow-500 hover:bg-yellow-400 text-black text-xs font-black shadow animate-pulse flex items-center gap-1 whitespace-nowrap cursor-pointer"
                      >
                        <span>🔔</span>
                        <span>Mở chuông</span>
                      </button>
                    )}
                    {currentQuestion.buzzedTeamId && (
                      <div className="flex items-center gap-1">
                        {currentQuestion.question.type === "MC_SINGLE" || currentQuestion.question.type === "TRUE_FALSE" || currentQuestion.question.type === "MC_MULTI" ? (
                          <button
                            type="button"
                            onClick={() => handleBuzzStartAnswer(5)}
                            className="px-2 py-1 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-black shadow flex items-center gap-1 whitespace-nowrap cursor-pointer"
                          >
                            <span>⏱️ 5s</span>
                          </button>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => handleBuzzStartAnswer(10)}
                              className="px-1.5 py-1 rounded-lg bg-cyan-700 hover:bg-cyan-600 text-white text-[11px] font-bold shadow whitespace-nowrap cursor-pointer"
                            >
                              10s
                            </button>
                            <button
                              type="button"
                              onClick={() => handleBuzzStartAnswer(15)}
                              className="px-2 py-1 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-black shadow whitespace-nowrap cursor-pointer"
                            >
                              15s ⭐
                            </button>
                            <button
                              type="button"
                              onClick={() => handleBuzzStartAnswer(20)}
                              className="px-1.5 py-1 rounded-lg bg-cyan-700 hover:bg-cyan-600 text-white text-[11px] font-bold shadow whitespace-nowrap cursor-pointer"
                            >
                              20s
                            </button>
                          </>
                        )}
                      </div>
                    )}
                  </>
                )}

                {roomState?.mode === "BOUNCEBACK" && currentQuestion && (
                  <>
                    {currentQuestion.bouncebackSelectPhase && (
                      <div className="flex items-center gap-1 bg-blue-500/20 border border-blue-500/40 px-1 py-0.5 rounded-lg">
                        <span className="text-[10px] font-bold text-blue-300">Gói:</span>
                        {([10, 20, 30] as const).map((pts) => (
                          <button
                            key={pts}
                            type="button"
                            onClick={() => handleAdminBouncebackSelectPoints(pts)}
                            className="px-1.5 py-0.5 rounded bg-blue-600 hover:bg-blue-500 text-white text-[10px] font-black shadow transition active:scale-95 cursor-pointer"
                          >
                            {pts}đ
                          </button>
                        ))}
                      </div>
                    )}
                    {!revealPayload && (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleBouncebackJudge(true)}
                          className="px-2 py-1 rounded-lg bg-green-600 hover:bg-green-500 text-white text-xs font-black shadow flex items-center gap-1 whitespace-nowrap active:scale-95 cursor-pointer"
                        >
                          <span>✓ {currentQuestion.stealBuzzedTeamId ? "CƯỚP ĐÚNG" : "ĐÚNG"}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleBouncebackJudge(false)}
                          className="px-2 py-1 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-black shadow flex items-center gap-1 whitespace-nowrap active:scale-95 cursor-pointer"
                        >
                          <span>✗ {currentQuestion.stealBuzzedTeamId ? "CƯỚP SAI" : "SAI"}</span>
                        </button>
                      </div>
                    )}
                    {!currentQuestion.stealBuzzedTeamId && !currentQuestion.isStealPhase && !revealPayload && (
                      <button
                        type="button"
                        onClick={handleBouncebackOpenSteal}
                        className="px-2 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-black text-xs font-black shadow flex items-center gap-1 whitespace-nowrap cursor-pointer"
                      >
                        <span>🔔 Mở cướp 5s</span>
                      </button>
                    )}
                    {currentQuestion.stealBuzzedTeamId && (
                      <button
                        type="button"
                        onClick={() => handleBouncebackStartStealAnswer(5)}
                        className="px-2 py-1 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-black shadow flex items-center gap-1 whitespace-nowrap cursor-pointer"
                      >
                        <span>⏱️ Cho cướp 5s</span>
                      </button>
                    )}
                  </>
                )}

                {roomState?.mode === "GRID_CARO" && (
                  <>
                    {!currentQuestion && roomState.gridCaroState?.selectedCellId && (
                      <button
                        type="button"
                        onClick={handleGridLaunchQuestion}
                        className="px-2.5 py-1 rounded-lg bg-gradient-to-r from-purple-600 to-cyan-600 text-white text-xs font-black shadow animate-pulse flex items-center gap-1 whitespace-nowrap cursor-pointer"
                      >
                        <span>📖 Hiện câu #{roomState.gridCaroState.selectedCellId}</span>
                      </button>
                    )}
                    {!currentQuestion && !roomState.gridCaroState?.previewActive && !roomState.gridCaroState?.selectedCellId && (
                      <button
                        type="button"
                        onClick={handleGridPreviewStart}
                        className="px-2 py-1 rounded-lg glass hover:bg-white/10 border border-purple-500/40 text-purple-300 text-xs font-bold transition flex items-center gap-1 whitespace-nowrap cursor-pointer"
                      >
                        <span>👁️ Xem độ khó</span>
                      </button>
                    )}
                    {!currentQuestion && roomState.gridCaroState?.previewActive && (
                      <button
                        type="button"
                        onClick={handleGridPreviewStop}
                        className="px-2 py-1 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-bold transition flex items-center gap-1 whitespace-nowrap cursor-pointer"
                      >
                        <span>🙈 Lật úp</span>
                      </button>
                    )}
                    {revealPayload && (
                      <button
                        type="button"
                        onClick={handleGridAdvanceNow}
                        className="px-2 py-1 rounded-lg bg-gradient-to-r from-purple-600 to-cyan-600 text-white text-xs font-black shadow flex items-center gap-1 whitespace-nowrap cursor-pointer"
                      >
                        <span>🏁 Về bảng ô</span>
                      </button>
                    )}
                  </>
                )}

                {roomState?.mode === "DICE_RACE" && (
                  <>
                    {roomState?.diceRaceState?.canRollDice && (!currentQuestion || revealPayload) && (
                      <button
                        type="button"
                        onClick={handleDiceRollManual}
                        className="px-2.5 py-1 rounded-lg bg-gradient-to-r from-amber-400 to-yellow-500 hover:from-amber-300 text-black text-xs font-black shadow flex items-center gap-1 whitespace-nowrap animate-pulse cursor-pointer shadow-amber-500/30"
                      >
                        <span>🎲 Tung xúc xắc</span>
                      </button>
                    )}
                    {revealPayload && (
                      <button
                        type="button"
                        onClick={handleDiceAdvanceToBoard}
                        className="px-2.5 py-1 rounded-lg bg-gradient-to-r from-amber-500 to-yellow-500 hover:from-amber-400 text-black text-xs font-black shadow flex items-center gap-1 whitespace-nowrap animate-pulse cursor-pointer"
                      >
                        <span>🗺️ Về bàn cờ</span>
                      </button>
                    )}
                  </>
                )}

                </div>
              )}

              {/* Right Section: Studio Utilities */}
              <div className="flex items-center gap-1 shrink-0 justify-end">
                {/* Consolidated Utilities Dropdown */}
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setShowUtilitiesDropdown(!showUtilitiesDropdown)}
                    className={`px-2 py-0.5 rounded border text-[11px] font-bold transition flex items-center gap-1 cursor-pointer ${
                      showUtilitiesDropdown
                        ? "bg-purple-600/30 border-purple-400/50 text-white shadow-sm"
                        : "glass border-white/10 text-muted-foreground hover:text-white"
                    }`}
                    title="Tiện ích hỗ trợ quản lý phòng và bot"
                  >
                    <span>🛠️</span>
                    <span className="whitespace-nowrap">Tiện ích</span>
                    <span className="text-[9px] text-muted-foreground">▾</span>
                  </button>

                  {showUtilitiesDropdown && (
                    <div
                      className="absolute right-0 top-full mt-1 z-50 w-52 rounded-xl glass border border-white/20 bg-[#151728]/95 backdrop-blur-xl shadow-2xl p-1.5 flex flex-col gap-0.5 text-xs"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="flex items-center justify-between px-2 py-1 border-b border-white/10 mb-0.5">
                        <span className="font-black text-white text-[11px] uppercase tracking-wider">🛠️ Tiện ích phòng</span>
                        <button
                          type="button"
                          onClick={() => setShowUtilitiesDropdown(false)}
                          className="text-muted-foreground hover:text-white text-xs cursor-pointer"
                        >
                          ✕
                        </button>
                      </div>

                      {/* Bot Auto */}
                      <button
                        type="button"
                        onClick={() => setBotAutoEnabled(!botAutoEnabled)}
                        className="w-full flex items-center justify-between px-2 py-1 rounded hover:bg-white/10 transition cursor-pointer text-left text-xs"
                      >
                        <span className="flex items-center gap-1.5 text-slate-200">
                          <span>🤖</span> Bot tự động
                        </span>
                        <span className={`text-[9px] font-black px-1.5 py-0.2 rounded ${
                          botAutoEnabled ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/30" : "bg-white/10 text-slate-400"
                        }`}>
                          {botAutoEnabled ? "BẬT" : "TẮT"}
                        </span>
                      </button>

                      {/* Trigger All Bots */}
                      <button
                        type="button"
                        onClick={() => {
                          handleTriggerAllBotsAnswer();
                          setShowUtilitiesDropdown(false);
                        }}
                        disabled={!currentQuestion || !!revealPayload || Boolean(timer && timer.remaining <= 0)}
                        className="w-full flex items-center justify-between px-2 py-1 rounded hover:bg-white/10 transition cursor-pointer text-left text-xs disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        <span className="flex items-center gap-1.5 text-slate-200">
                          <span>⚡</span> Bot nộp bài ngay
                        </span>
                        <span className="text-[9px] text-muted-foreground">Trigger</span>
                      </button>

                      {/* Auto-Timer */}
                      <button
                        type="button"
                        onClick={() => {
                          if (roomState) updateConfig("autoTimerStart", !roomState.config.autoTimerStart);
                        }}
                        disabled={!roomState}
                        className="w-full flex items-center justify-between px-2 py-1 rounded hover:bg-white/10 transition cursor-pointer text-left text-xs disabled:opacity-40"
                      >
                        <span className="flex items-center gap-1.5 text-slate-200">
                          <span>⏱️</span> Đếm tự động
                        </span>
                        <span className={`text-[9px] font-black px-1.5 py-0.2 rounded ${
                          roomState?.config.autoTimerStart ? "bg-cyan-500/20 text-cyan-300 border border-cyan-500/30" : "bg-white/10 text-slate-400"
                        }`}>
                          {roomState?.config.autoTimerStart ? "BẬT" : "TẮT"}
                        </span>
                      </button>

                      <div className="h-px bg-white/10 my-0.5" />

                      {/* Rules */}
                      <button
                        type="button"
                        onClick={() => {
                          setShowRulesModal(true);
                          setShowUtilitiesDropdown(false);
                        }}
                        className="w-full flex items-center gap-1.5 px-2 py-1 rounded hover:bg-white/10 text-cyan-300 transition cursor-pointer text-left text-xs"
                      >
                        <span>📖</span>
                        <span>Luật chơi</span>
                      </button>

                      {/* Grant Card */}
                      <button
                        type="button"
                        onClick={() => {
                          if (roomState?.teams && roomState.teams.length > 0) {
                            setGrantTargetTeamId(roomState.teams[0].id);
                          }
                          const currentModeAllowed = getDefaultAllowedPowerupsForMode((roomState?.mode || "CLASSIC") as GameMode);
                          if (!currentModeAllowed.includes(grantCardType)) {
                            setGrantCardType(currentModeAllowed[0] || "FIFTY_FIFTY");
                          }
                          setShowCardModal(true);
                          setShowUtilitiesDropdown(false);
                        }}
                        className="w-full flex items-center gap-1.5 px-2 py-1 rounded hover:bg-white/10 text-purple-300 transition cursor-pointer text-left text-xs"
                      >
                        <span>🃏</span>
                        <span>Cấp thẻ bổ trợ</span>
                      </button>

                      {/* Logs */}
                      <button
                        type="button"
                        onClick={() => {
                          setShowLogsModal(true);
                          setShowUtilitiesDropdown(false);
                        }}
                        className="w-full flex items-center justify-between px-2 py-1 rounded hover:bg-white/10 text-amber-300 transition cursor-pointer text-left text-xs"
                      >
                        <span className="flex items-center gap-1.5">
                          <span>📜</span>
                          <span>Nhật ký</span>
                        </span>
                        <span className="text-[9px] px-1.5 py-0.2 rounded bg-white/10 text-slate-300">
                          {botLogs.length}
                        </span>
                      </button>
                    </div>
                  )}
                </div>

                {/* Settings Dropdown */}
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setShowSettingsDropdown(!showSettingsDropdown)}
                    className={`px-2 py-0.5 rounded border text-[11px] font-bold transition flex items-center gap-0.5 shrink-0 cursor-pointer ${
                      showSettingsDropdown
                        ? "bg-slate-500/30 border-slate-400/50 text-white"
                        : "glass border-white/10 text-muted-foreground hover:text-white"
                    }`}
                    title="Cài đặt nâng cao cho chế độ hiện tại"
                  >
                    <span>⚙️</span>
                    <span className="whitespace-nowrap">Cài đặt</span>
                  </button>
                </div>

                {/* Delete Room */}
                <button
                  type="button"
                  onClick={() => handleDeleteSandboxRoom(code)}
                  title="Xóa hoàn toàn phòng Sandbox này khỏi máy và máy chủ"
                  className="px-2 py-0.5 rounded glass border border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/25 text-rose-300 text-[11px] font-bold transition shrink-0 whitespace-nowrap cursor-pointer"
                >
                  🗑️ Xóa
                </button>

                {/* Olympia Season Switcher Button in Header Bar */}
                {effectiveActiveMode === "OLYMPIA" && (
                  <button
                    type="button"
                    onClick={() => setShowOlympiaSeasonModal(true)}
                    title="Đổi mùa thi đấu & Quý O22 toàn cuộc thi (O13 - O27)"
                    className="px-2 py-0.5 rounded glass border border-amber-500/40 bg-amber-500/15 hover:bg-amber-500/30 text-amber-300 text-[11px] font-bold transition shrink-0 whitespace-nowrap cursor-pointer flex items-center gap-0.5 shadow-sm"
                  >
                    <span>🏔️</span>
                    <span>
                      {(() => {
                        const rsId = olympiaState?.rulesetId || (roomState?.config as any)?.olympia?.rulesetId || olympiaRulesetId;
                        const qVal = olympiaState?.o22Quarter ?? olympiaO22Quarter;
                        return rsId === "O22" ? `O22 · ${qVal === 3 ? "Q3-CKN" : `Q${qVal}`}` : rsId;
                      })()}
                    </span>
                  </button>
                )}

                {/* Exit / Switch Room */}
                <button
                  type="button"
                  onClick={handleExitSandboxRoom}
                  title="Thoát khỏi phòng hiện tại để chọn hoặc tạo phòng khác"
                  className="px-2 py-0.5 rounded glass hover:bg-white/10 text-slate-300 hover:text-white text-[11px] font-bold transition shrink-0 whitespace-nowrap cursor-pointer"
                >
                  ✕ Đổi phòng
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      {/* ── Studio Main Area (100% Fit Screen) ───────────────────────── */}
      {olympiaSandboxActive ? (
        <div className="flex-1 min-h-0 overflow-hidden">
          <OlympiaSandboxStudio selectedBankId={selectedBankId} onExit={() => { setOlympiaSandboxActive(false); setCode(""); }} />
        </div>
      ) : !code ? (
        <div className="flex-1 overflow-y-auto min-h-0 p-3 sm:p-5 lg:p-6 space-y-6 animate-pull-from-left">
          {/* ── Top Hero Banner ── */}
          <div className="text-center space-y-3 max-w-3xl mx-auto">
            <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-cyan-500/10 border border-cyan-500/30 text-cyan-300 text-xs font-bold shadow-sm">
              <span className="text-base">🧪</span>
              <span>Phòng thử nghiệm · Môi trường thử nghiệm độc lập trên máy của bạn</span>
            </div>
            <h1 className="text-2xl sm:text-3xl lg:text-4xl font-black text-white tracking-tight">
              Chọn chế độ trò chơi thử nghiệm
            </h1>
            <p className="text-xs sm:text-sm text-slate-400 max-w-2xl mx-auto leading-relaxed">
              Hệ thống tích hợp Màn chiếu hội trường ở trên và Điện thoại thí sinh ở dưới. Bạn có thể tự do tùy chỉnh số đội và tên đội mong muốn để kiểm thử toàn diện.
            </p>
          </div>

          {/* ── Sandbox Team Setup Bar ── */}
          <div className="max-w-5xl mx-auto glass rounded-2xl p-3 sm:p-4 border border-purple-500/25 bg-[#121424]/90 space-y-3">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-2">
                <span className="text-base">👥</span>
                <div>
                  <h3 className="text-xs sm:text-sm font-bold text-purple-300">
                    Cấu hình Đội thi đấu ({sandboxCustomTeams.length} đội)
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    Tùy chỉnh số lượng đội (2 đến 8 đội) và đặt tên đội mong muốn cho Sandbox
                  </p>
                </div>
              </div>

              {/* Quick team count selector: Số đội: 2 3 4 5 6 7 8 */}
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-xs font-semibold text-slate-300">Số đội:</span>
                {[2, 3, 4, 5, 6, 7, 8].map((cnt) => (
                  <button
                    key={cnt}
                    type="button"
                    onClick={() => handleSetSandboxTeamCount(cnt)}
                    className={`w-7 h-7 sm:w-8 sm:h-8 rounded-lg text-xs font-bold border transition flex items-center justify-center cursor-pointer ${
                      sandboxCustomTeams.length === cnt
                        ? "bg-purple-500/30 border-purple-400 text-purple-200 ring-2 ring-purple-400/50 shadow-md"
                        : "glass border-white/10 text-slate-400 hover:text-white hover:bg-white/10"
                    }`}
                  >
                    {cnt}
                  </button>
                ))}
              </div>
            </div>

            {(selectedMode === "OLYMPIA" || selectedMode === "MAGIC_WHEEL") && (
              <div className="p-2 rounded-xl bg-blue-500/15 border border-blue-500/30 text-blue-300 text-xs flex items-center gap-2">
                <span>ℹ️</span>
                <span>Chế độ {selectedMode === "OLYMPIA" ? "Olympia" : "Vòng quay trí tuệ"} giới hạn cố định từ 2 đến 8 đội/thí sinh.</span>
              </div>
            )}

            {sandboxCustomTeams.length > 8 && selectedMode !== "CLASSIC" && selectedMode !== "OLYMPIA" && selectedMode !== "MAGIC_WHEEL" && (
              <div className="p-2 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-300 text-xs flex items-center gap-2">
                <span>⚠️</span>
                <span>Hệ thống không khuyến khích quá 8 đội để đảm bảo thời lượng trận đấu và trải nghiệm tốt nhất.</span>
              </div>
            )}

            {/* Editable Team Names List */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
              {sandboxCustomTeams.map((team, idx) => {
                const effGender = team.gender ?? (idx % 2 === 0 ? "female" : "male");
                return (
                <div key={idx} className="flex items-center gap-1.5 p-2 rounded-xl bg-black/40 border border-white/10">
                  <span className="w-3 h-3 rounded-full shrink-0 shadow-sm" style={{ backgroundColor: team.color }} />
                  <input
                    type="text"
                    value={team.name}
                    onChange={(e) => handleUpdateSandboxTeamName(idx, e.target.value)}
                    className="flex-1 min-w-0 bg-transparent text-xs font-bold text-white focus:outline-none focus:ring-1 focus:ring-purple-400 rounded px-1"
                    placeholder={`Đội ${idx + 1}`}
                  />
                  {effectiveActiveMode === "OLYMPIA" && (
                    <button
                      type="button"
                      onClick={() => handleToggleSandboxTeamGender(idx)}
                      className={`text-[10px] font-bold px-1.5 py-0.5 rounded border shrink-0 cursor-pointer transition ${
                        effGender === "female"
                          ? "bg-pink-500/20 border-pink-400/50 text-pink-200 hover:bg-pink-500/35"
                          : "bg-sky-500/20 border-sky-400/50 text-sky-200 hover:bg-sky-500/35"
                      }`}
                      title="Đổi giới tính mẫu 3D thí sinh (Nam / Nữ)"
                    >
                      {effGender === "female" ? "♀ Nữ" : "♂ Nam"}
                    </button>
                  )}
                  {idx === 0 ? (
                    <span className="text-[9px] font-bold text-cyan-300 px-1 py-0.5 rounded bg-cyan-500/20 shrink-0">Bạn</span>
                  ) : (
                    <span className="text-[9px] font-bold text-purple-300 px-1 py-0.5 rounded bg-purple-500/20 shrink-0">Bot</span>
                  )}
                </div>
                );
              })}
            </div>
          </div>

          {/* ── Floating Control & Config Bar ── */}
          <div className="glass rounded-2xl p-3 sm:p-4 border border-white/15 bg-[#121424]/90 backdrop-blur-xl max-w-5xl mx-auto shadow-2xl flex flex-col md:flex-row items-center justify-between gap-3 sm:gap-4 sticky top-0 z-20">
            {/* Left: Quiz Bank Picker */}
            <div className="flex items-center gap-2.5 w-full md:w-auto flex-wrap">
              <span className="text-xs font-bold text-slate-400 shrink-0 hidden sm:inline">📚 Bộ đề:</span>
              <select
                value={selectedBankId}
                onChange={(e) => setSelectedBankId(e.target.value)}
                className="flex-1 md:w-64 px-3 py-2 rounded-xl glass border border-white/20 text-xs font-bold text-white bg-[#151728] focus:outline-none focus:ring-2 focus:ring-purple-400 truncate cursor-pointer"
              >
                {compatibleBanks.length === 0 ? (
                  <option value="">{effectiveActiveMode === "OLYMPIA" ? "🏔️ Đề Thi Olympia Toàn Tập (Mặc định)" : effectiveActiveMode === "MAGIC_WHEEL" ? "🎡 11 Vòng Ô Chữ Tiếng Việt Tiêu Chuẩn" : "📚 Bộ đề mẫu Đa chế độ (25 câu)"}</option>
                ) : (
                  compatibleBanks.map((b) => (
                    <option key={b.id} value={b.id}>
                      {formatCleanBankTitle(b)}
                    </option>
                  ))
                )}
              </select>

              {/* 🏔️ MÙA THI OLYMPIA (O13 - O27) */}
              {selectedMode === "OLYMPIA" && (
                <div className="flex items-center gap-1.5 animate-fade-in">
                  <span className="text-xs font-bold text-amber-400 shrink-0 flex items-center gap-1">
                    <span>🏔️</span>
                    <span className="hidden sm:inline">Mùa thi:</span>
                  </span>
                  <select
                    value={RULESET_YEAR_BUTTONS.some((b) => b.id === olympiaRulesetId) ? olympiaRulesetId : (CANONICAL_RULESET_MAP[olympiaRulesetId] || "O26")}
                    onChange={(e) => setOlympiaRulesetId(CANONICAL_RULESET_MAP[e.target.value] || e.target.value)}
                    className="px-2.5 py-2 rounded-xl bg-gradient-to-r from-amber-500/25 to-yellow-500/15 border-2 border-amber-400/60 text-amber-300 font-black text-xs focus:outline-none focus:ring-2 focus:ring-amber-400 cursor-pointer shadow-lg shadow-amber-500/20"
                    title="Chọn mùa / thể thức luật thi đấu Olympia (O13 - O27)"
                  >
                    {[...RULESET_YEAR_BUTTONS].reverse().map((btn) => (
                      <option key={btn.id} value={btn.id} className="bg-[#151728] text-white">
                        Mùa {btn.numberLabel} ({btn.fullTitle})
                      </option>
                    ))}
                  </select>
                  <select
                    value={String(olympiaChpLimit)}
                    onChange={(e) => setOlympiaChpLimit(e.target.value === "unlimited" ? "unlimited" : 3)}
                    className="px-2 py-2 rounded-xl bg-amber-950/60 border border-amber-400/50 text-cyan-300 font-black text-xs focus:outline-none cursor-pointer"
                    title="Số câu vòng Câu hỏi phụ (độc lập với mùa thi; không giới hạn áp dụng từ O27)"
                  >
                    <option value="3" className="bg-[#151728] text-white">CHP: 3 câu</option>
                    <option value="unlimited" className="bg-[#151728] text-white">CHP: ∞ Không giới hạn</option>
                  </select>
                </div>
              )}

              {/* 🎵 Nhạc hiệu mở đầu khi tạo phòng */}
              <label
                className="flex items-center gap-1.5 px-2.5 py-2 rounded-xl bg-white/5 border border-white/10 hover:bg-white/10 text-xs text-slate-300 font-bold cursor-pointer transition select-none shadow-sm"
                title="Mặc định phát nhạc hiệu mở đầu chương trình trên màn hình Chiếu (Display) khi tạo phòng"
              >
                <input
                  type="checkbox"
                  checked={sandboxPlayIntroOnCreate}
                  onChange={(e) => setSandboxPlayIntroOnCreate(e.target.checked)}
                  className="rounded border-white/30 text-amber-500 focus:ring-0 cursor-pointer w-3.5 h-3.5"
                />
                <span className="text-[11px] text-amber-300 flex items-center gap-1">
                  <span>🎵</span>
                  <span className="hidden sm:inline">Nhạc mở đầu</span>
                </span>
              </label>
            </div>

            {/* Center: Connect PIN form */}
            <form onSubmit={handleConnectExisting} className="flex items-center gap-1.5 w-full md:w-auto justify-end">
              <input
                type="text"
                placeholder="PIN 6 số"
                value={inputCode}
                onChange={(e) => setInputCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                className="w-24 px-3 py-2 rounded-xl glass border border-white/20 text-center font-mono font-bold text-xs text-white bg-[#151728] focus:outline-none focus:border-cyan-400"
              />
              <button
                type="submit"
                disabled={inputCode.length !== 6}
                className="px-3 py-2 rounded-xl glass hover:bg-white/10 text-white font-bold text-xs border border-white/20 disabled:opacity-40 whitespace-nowrap cursor-pointer transition active:scale-95"
              >
                Gắn PIN
              </button>
            </form>

            {/* Right: Master Launch Buttons (Unified 3D Cyber Buttons) */}
            <div className="flex items-center gap-3 w-full md:w-auto justify-end flex-wrap">
              <button
                type="button"
                disabled={creating}
                onClick={() => handleLaunchSandbox()}
                className="btn-3d-cyber-purple flex-1 sm:flex-initial px-5 py-2.5 text-xs sm:text-sm flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap disabled:opacity-50"
              >
                <span>⚡</span>
                <span>{creating ? "Đang chuẩn bị..." : `Khởi chạy Online: ${selectedMode}`}</span>
              </button>

              <button
                type="button"
                disabled={ONLINE_ONLY_MODES.has(selectedMode)}
                onClick={handleLaunchOffline}
                className={`btn-3d-cyber-cyan px-4 py-2.5 text-xs sm:text-sm flex items-center justify-center gap-1.5 whitespace-nowrap ${
                  ONLINE_ONLY_MODES.has(selectedMode)
                    ? "opacity-45 cursor-not-allowed grayscale"
                    : "cursor-pointer"
                }`}
                title={
                  ONLINE_ONLY_MODES.has(selectedMode)
                    ? "Chỉ hỗ trợ Online (có chuông/đồng bộ)"
                    : "Chạy mô phỏng trực tiếp trên trình duyệt, không cần mạng hay máy chủ"
                }
              >
                <span>🔌</span>
                <span>{ONLINE_ONLY_MODES.has(selectedMode) ? "Chỉ hỗ trợ Online" : "Chạy Offline"}</span>
              </button>
            </div>
          </div>

          {/* ── Locally Saved Sandbox Rooms Bar ── */}
          {localSandboxRooms.length > 0 && (
            <div className="max-w-5xl mx-auto glass rounded-2xl p-3 sm:p-4 border border-cyan-500/25 bg-[#121629]/85 space-y-2.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2">
                  <span className="text-sm">💾</span>
                  <span className="text-xs font-bold text-cyan-300">
                    Phòng Sandbox đang lưu trên máy ({localSandboxRooms.length})
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleDeleteAllLocalSandboxRooms}
                  className="px-2.5 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 text-rose-300 text-[11px] font-bold transition cursor-pointer"
                >
                  🧹 Xóa tất cả ({localSandboxRooms.length})
                </button>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                {localSandboxRooms.map((item) => (
                  <div
                    key={item.code}
                    className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white/5 border border-white/10 text-xs"
                  >
                    <span className="font-mono font-black text-cyan-300">{item.code}</span>
                    <span className="text-slate-300 font-semibold">{item.mode}</span>
                    <button
                      type="button"
                      onClick={() => {
                        if (item.isOffline || item.code === "OFFLINE") {
                          setSelectedMode(item.mode || "CLASSIC");
                          setIsOfflineSandbox(true);
                          startOfflineSandbox(item.mode || "CLASSIC", selectedBankId);
                        } else {
                          setCode(item.code);
                          setIsOfflineSandbox(false);
                          saveSandboxSession(item.code, false, item.mode, undefined, item.hostKey, item.name);
                          connectAdminSocket(item.code);
                        }
                      }}
                      className="px-2 py-0.5 rounded-md bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 font-bold text-[11px] transition cursor-pointer"
                    >
                      ▶ Mở
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteSandboxRoom(item.code)}
                      className="px-2 py-0.5 rounded-md bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 font-bold text-[11px] transition cursor-pointer"
                      title="Xóa phòng này"
                    >
                      🗑️ Xóa
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* ── Visual Mode Cards Grid (9 Modes) ── */}
          <div className="max-w-5xl mx-auto pb-4">
            <div className="flex items-center justify-between mb-3 px-1">
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold text-slate-400 uppercase tracking-wider">Danh sách chế độ:</span>
                <span className="text-xs font-mono font-bold px-2 py-0.5 rounded-full bg-purple-500/20 text-purple-300 border border-purple-500/30">
                  {AVAILABLE_MODES.length} Chế độ
                </span>
              </div>
              <span className="text-xs text-slate-400 hidden sm:inline">
                💡 Nhấp vào thẻ để chọn & xem chi tiết · Nhấp đúp để khởi chạy ngay
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5">
              {AVAILABLE_MODES.map((m, mIdx) => {
                const isSelected = selectedMode === m.mode;
                return (
                  <div
                    key={m.mode}
                    onClick={() => setSelectedMode(m.mode)}
                    onDoubleClick={() => handleLaunchSandbox(m.mode)}
                    style={{
                      animationDelay: `${mIdx * 45}ms`,
                      boxShadow: isSelected ? `0 0 35px -5px ${m.accentColor}80, 0 12px 25px -5px rgba(0,0,0,0.8)` : undefined,
                    }}
                    className={`rounded-2xl p-4 sm:p-5 border transition-all duration-300 cursor-pointer relative overflow-hidden group flex flex-col justify-between animate-card-stagger ${
                      isSelected
                        ? `bg-gradient-to-br from-[#1e2246] via-[#141833] to-[#0d1024] border-2 border-cyan-300 ${m.glowClass} scale-[1.02] shadow-2xl ring-1 ring-cyan-400/50`
                        : "bg-gradient-to-br from-[#15182e]/80 to-[#0e1022]/90 border-purple-500/20 hover:border-cyan-400/50 hover:bg-[#1a1e38]/80 hover:scale-[1.01]"
                    }`}
                  >
                    {/* Top holographic light line when selected */}
                    {isSelected ? (
                      <div
                        className={`absolute top-0 left-0 right-0 h-1 bg-gradient-to-r ${m.gradient} shadow-[0_0_12px_#22d3ee]`}
                      />
                    ) : (
                      <div className="absolute top-0 left-4 right-4 h-[1px] bg-gradient-to-r from-transparent via-purple-500/30 to-transparent" />
                    )}

                    <div>
                      {/* Header: Emoji box + Category badge */}
                      <div className="flex items-start justify-between gap-2 mb-3">
                        <div
                          id={`mode-card-icon-${m.mode}`}
                          className={`w-12 h-12 rounded-2xl bg-gradient-to-tr ${m.gradient} flex items-center justify-center p-2 shadow-xl group-hover:scale-110 transition-transform duration-300 shrink-0 ring-2 ring-white/15 relative ${
                            isSelected ? "scale-105 ring-cyan-400" : ""
                          }`}
                        >
                          <GameModeIcon mode={m.mode} className="w-full h-full drop-shadow-md" />
                        </div>
                        <div className="flex flex-col items-end gap-1">
                          <span className="text-[10px] px-2.5 py-0.5 rounded-full bg-white/10 text-slate-200 border border-white/20 font-bold uppercase tracking-wider backdrop-blur-md">
                            {m.badge}
                          </span>
                          {isSelected && (
                            <span className="text-[10px] px-2.5 py-0.5 rounded-full bg-cyan-500/20 text-cyan-300 border border-cyan-400/60 font-black flex items-center gap-1.5 shadow-[0_0_10px_rgba(6,182,212,0.4)]">
                              <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-ping" />
                              <span>ONLINE</span>
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Title & Mode code */}
                      <div className="mb-1.5">
                        <h3 className="text-base sm:text-lg font-black text-white group-hover:text-cyan-300 transition-colors flex items-center gap-1.5">
                          <span>{m.name}</span>
                        </h3>
                        <span className="text-[10px] text-cyan-400 font-mono font-bold tracking-wide">
                          Arena Mode
                        </span>
                      </div>

                      {/* Tagline */}
                      <p className="text-xs text-slate-300 leading-relaxed min-h-[36px] line-clamp-2 mb-3 font-medium">
                        {m.tagline}
                      </p>

                      {/* Feature Chips */}
                      <div className="flex items-center gap-1.5 flex-wrap mb-3">
                        {m.perks.map((p, pIdx) => (
                          <span
                            key={pIdx}
                            className="text-[10px] px-2 py-0.5 rounded-md bg-white/5 border border-purple-500/20 text-slate-300 font-semibold"
                          >
                            • {p}
                          </span>
                        ))}
                      </div>

                      {/* 🏔️ Olympia Season Selector directly on the Olympia Card */}
                      {m.mode === "OLYMPIA" && (
                        <div
                          className="mb-3 p-2 rounded-xl bg-gradient-to-r from-amber-950/60 to-yellow-950/40 border border-amber-500/40 flex items-center justify-between gap-2 shadow-inner"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <span className="text-[11px] font-black text-amber-300 flex items-center gap-1 shrink-0">
                            <span>🏔️</span>
                            <span>Mùa giải:</span>
                          </span>
                          <select
                            value={RULESET_YEAR_BUTTONS.some((b) => b.id === olympiaRulesetId) ? olympiaRulesetId : (CANONICAL_RULESET_MAP[olympiaRulesetId] || "O26")}
                            onChange={(e) => setOlympiaRulesetId(CANONICAL_RULESET_MAP[e.target.value] || e.target.value)}
                            className="px-2 py-1 rounded-lg bg-[#151728] border border-amber-400/50 text-amber-300 font-bold text-xs focus:outline-none cursor-pointer flex-1 min-w-0"
                            title="Chọn mùa thi Olympia"
                          >
                            {[...RULESET_YEAR_BUTTONS].reverse().map((btn) => (
                              <option key={btn.id} value={btn.id} className="bg-[#151728] text-white">
                                {btn.fullTitle}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                    </div>

                    {/* Bottom Card Footer */}
                    <div className="pt-3 border-t border-white/10 flex items-center justify-between text-xs">
                      <span className={`text-[11px] font-bold ${isSelected ? "text-cyan-300" : "text-slate-500 group-hover:text-slate-300"}`}>
                        {isSelected ? "⚡ Sẵn sàng khởi chạy" : "Nhấp để chọn"}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedMode(m.mode);
                          handleLaunchSandbox(m.mode);
                        }}
                        className={`px-3.5 py-1.5 rounded-lg text-xs font-black transition flex items-center gap-1.5 cursor-pointer ${
                          isSelected
                            ? "btn-3d-cyber-purple text-white shadow-lg"
                            : "glass text-slate-300 hover:text-white hover:bg-white/15 border border-white/15"
                        }`}
                      >
                        <span>Chạy</span>
                        <span>➔</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* ── Interactive Mode Showcase & Quick Action Drawer ── */}
            {(() => {
              const currentMeta = AVAILABLE_MODES.find((m) => m.mode === selectedMode) || AVAILABLE_MODES[0];
              return (
                <div key={selectedMode} className="mt-6 glass rounded-3xl p-5 sm:p-6 border-2 border-white/20 bg-[#121424]/95 shadow-2xl animate-zoom-in-center relative overflow-hidden">
                  <div className={`absolute top-0 left-0 right-0 h-1.5 bg-gradient-to-r ${currentMeta.gradient}`} />
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
                    <div className="flex items-start gap-4">
                      <div className={`w-14 h-14 sm:w-16 sm:h-16 rounded-2xl bg-gradient-to-tr ${currentMeta.gradient} flex items-center justify-center text-3xl shadow-xl shrink-0 ring-4 ring-white/10`}>
                        {currentMeta.emoji}
                      </div>
                      <div className="space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className="text-lg sm:text-xl font-black text-white">{currentMeta.name}</h3>
                          <span className="text-[10px] px-2.5 py-0.5 rounded-full bg-cyan-500/20 text-cyan-300 border border-cyan-500/30 font-bold uppercase">
                            {currentMeta.badge}
                          </span>
                        </div>
                        <p className="text-xs text-slate-300 max-w-xl leading-relaxed">
                          {currentMeta.tagline}
                        </p>
                        <div className="flex items-center gap-2 flex-wrap pt-1">
                          {currentMeta.perks.map((p, pI) => (
                            <span key={pI} className="text-[11px] px-2.5 py-0.5 rounded-lg bg-white/10 text-white font-medium border border-white/10">
                              ✓ {p}
                            </span>
                          ))}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-3 shrink-0 self-end lg:self-center flex-wrap">
                      <button
                        type="button"
                        disabled={creating}
                        onClick={() => handleLaunchSandbox(currentMeta.mode)}
                        className="px-6 py-3 rounded-2xl bg-gradient-to-r from-purple-600 via-indigo-600 to-cyan-500 hover:from-purple-500 hover:to-cyan-400 text-white font-black text-xs sm:text-sm shadow-xl transition-all transform hover:scale-105 active:scale-95 disabled:opacity-50 flex items-center gap-2 cursor-pointer glow-neon-purple whitespace-nowrap"
                      >
                        <span>⚡</span>
                        <span>Khởi chạy Online ({currentMeta.mode})</span>
                      </button>
                      <button
                        type="button"
                        disabled={ONLINE_ONLY_MODES.has(currentMeta.mode)}
                        onClick={handleLaunchOffline}
                        className={`px-5 py-3 rounded-2xl glass border font-bold text-xs sm:text-sm shadow-lg transition-all flex items-center gap-1.5 whitespace-nowrap ${
                          ONLINE_ONLY_MODES.has(currentMeta.mode)
                            ? "border-white/10 text-slate-500 opacity-45 cursor-not-allowed"
                            : "hover:bg-amber-500/20 border-amber-500/40 text-amber-300 hover:scale-105 active:scale-95 cursor-pointer glow-neon-amber"
                        }`}
                        title={
                          ONLINE_ONLY_MODES.has(currentMeta.mode)
                            ? "Chỉ hỗ trợ Online (có chuông/đồng bộ)"
                            : "Chạy mô phỏng trực tiếp trên trình duyệt (0ms)"
                        }
                      >
                        <span>🔌</span>
                        <span>{ONLINE_ONLY_MODES.has(currentMeta.mode) ? "Chỉ hỗ trợ Online" : "Chạy Offline (0ms)"}</span>
                      </button>
                    </div>
                  </div>

                  {/* 🏔️ Olympia Ruleset Year Buttons Strip */}
                  {currentMeta.mode === "OLYMPIA" && (
                    <div className="w-full mt-4 pt-4 border-t border-amber-500/30 flex flex-col gap-2.5 animate-fade-in">
                      <div className="flex items-center justify-between flex-wrap gap-2">
                        <span className="text-xs font-black text-amber-300 uppercase tracking-wider flex items-center gap-1.5">
                          <span>🏔️</span>
                          <span>Chọn thể thức luật mùa thi Olympia:</span>
                        </span>
                        <span className="text-xs font-bold text-yellow-300 bg-amber-500/25 px-3 py-0.5 rounded-full border border-amber-400/50 shadow-sm">
                          {RULESET_YEAR_BUTTONS.find((b) => b.id === olympiaRulesetId)?.fullTitle || `Olympia ${olympiaRulesetId}`}
                        </span>
                      </div>
                      <div className="grid grid-cols-5 sm:grid-cols-9 gap-1.5">
                        {RULESET_YEAR_BUTTONS.map((btnItem) => {
                          const active = olympiaRulesetId === btnItem.id;
                          return (
                            <button
                              key={btnItem.id}
                              type="button"
                              title={btnItem.fullTitle}
                              onClick={() => setOlympiaRulesetId(btnItem.id)}
                              className={`rounded-xl py-2.5 px-1 border text-center font-black text-xs sm:text-sm transition cursor-pointer ${
                                active
                                  ? "border-amber-400 bg-gradient-to-b from-amber-400/30 to-yellow-500/20 text-yellow-300 shadow-lg shadow-amber-500/30 ring-2 ring-amber-400/50 scale-[1.03]"
                                  : "border-white/15 bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white"
                              }`}
                            >
                              {btnItem.numberLabel}
                            </button>
                          );
                        })}
                      </div>
                      <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-white/10 text-xs">
                        <span className="font-bold text-amber-200/90">❓ Giới hạn Câu hỏi phụ (độc lập mùa thi):</span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setOlympiaChpLimit(3)}
                            className={`px-2.5 py-1 rounded-lg border text-[11px] font-black cursor-pointer transition ${
                              olympiaChpLimit === 3
                                ? "border-amber-400 bg-amber-400 text-slate-950 shadow"
                                : "border-white/15 bg-white/5 text-slate-300 hover:bg-white/10"
                            }`}
                          >
                            🔒 3 câu
                          </button>
                          <button
                            type="button"
                            onClick={() => setOlympiaChpLimit("unlimited")}
                            className={`px-2.5 py-1 rounded-lg border text-[11px] font-black cursor-pointer transition ${
                              olympiaChpLimit === "unlimited"
                                ? "border-cyan-400 bg-cyan-400 text-slate-950 shadow"
                                : "border-white/15 bg-white/5 text-slate-300 hover:bg-white/10"
                            }`}
                          >
                            ♾️ Không giới hạn (O27+)
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}
          </div>
        </div>
      ) : effectiveActiveMode === "OLYMPIA" ? (
        /* ══════════════════════════════════════════════════════════════════
           OLYMPIA STUDIO FIT-TO-SCREEN DASHBOARD (100% Khung nhìn, Không cuộn trang)
           Cột trái: Màn hình Chiếu (trên) + Điện thoại thí sinh (dưới)
           Cột phải: Bàn điều khiển Olympia Host Console (full height)
           ══════════════════════════════════════════════════════════════════ */
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row gap-2 overflow-hidden animate-loaded-reveal pb-14 lg:pb-0 h-full">
          {/* CỘT TRÁI (Studio Left: Màn hình chiếu TV 3D + Thí sinh) */}
          <div className="w-full lg:w-[48%] xl:w-[50%] h-full flex flex-col gap-1.5 min-h-0 shrink-0">
            {/* 1. Màn hình Chiếu Trường Quay (Aspect 16:9) */}
            <div className="flex-[0.88] min-h-[170px] glass rounded-2xl border border-white/10 overflow-hidden flex flex-col shadow-2xl bg-black">
              <div className="bg-[#151728] px-3 py-1.5 border-b border-white/10 flex items-center justify-between text-xs font-bold text-slate-300 shrink-0">
                <div className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-cyan-400 animate-pulse shadow-[0_0_8px_#22d3ee]" />
                  <span className="text-white font-black tracking-wide text-xs">
                    📺 MÀN HÌNH HIỂN THỊ TRƯỜNG QUAY (TRỰC TIẾP 3D)
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      unlockOlympiaTTS();
                      const current = isTtsEnabled();
                      const next = !current;
                      setTtsEnabled(next);
                      try {
                        window.postMessage({ type: "SET_TTS", enabled: next }, "*");
                        displayIframeRef.current?.contentWindow?.postMessage({ type: "SET_TTS", enabled: next }, "*");
                      } catch {}
                      if (next) {
                        speakTTS("Đã bật giọng đọc MC tự động");
                      } else {
                        cancelTTS();
                      }
                      setTtsVer((v) => v + 1);
                    }}
                    className={`px-2 py-0.5 rounded-lg border text-[11px] font-black transition flex items-center gap-1 cursor-pointer ${
                      isTtsEnabled()
                        ? "bg-cyan-500/20 text-cyan-300 border-cyan-400/50 shadow-[0_0_8px_rgba(34,211,238,0.3)]"
                        : "bg-white/5 text-slate-400 border-white/10 hover:bg-white/10"
                    }`}
                    title="Bật/Tắt chế độ đọc câu hỏi tự động (TTS tiếng Việt)"
                  >
                    <span>🎙️</span>
                    <span>{isTtsEnabled() ? "TTS: BẬT" : "TTS: TẮT"}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      unlockOlympiaTTS();
                      playTestMCVoices();
                    }}
                    className="px-2 py-0.5 rounded-lg border border-amber-400/50 bg-amber-500/20 text-amber-200 hover:bg-amber-500/30 text-[11px] font-black transition flex items-center gap-1 cursor-pointer"
                    title="Nghe thử giọng đọc luân phiên 2 MC (Khánh Vy & Ngọc Huy)"
                  >
                    <span>📢</span>
                    <span>Thử 2 MC</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowTtsManagerModal(true)}
                    className="px-2 py-0.5 rounded-lg border border-purple-400/50 bg-purple-600/25 text-purple-200 hover:bg-purple-600/40 text-[11px] font-black transition flex items-center gap-1 cursor-pointer shadow-sm"
                    title="Mở bảng Quản lý kịch bản & Mô hình giọng nói TTS (TTS Manager)"
                  >
                    <span>🎛️</span>
                    <span>TTS MANAGER</span>
                  </button>

                  <Link
                    href={`/olympia/display/${code}`}
                    target="_blank"
                    className="bg-cyan-500/20 text-cyan-300 hover:bg-cyan-500/35 hover:text-white px-2.5 py-0.5 rounded-lg border border-cyan-400/50 flex items-center gap-1 text-[11px] font-black transition shadow-[0_0_8px_rgba(34,211,238,0.2)]"
                    title="Mở toàn màn hình trường quay 3D trong tab riêng biệt"
                  >
                    <span>🚀 Mở Full Tab 3D</span>
                    <span>↗</span>
                  </Link>
                </div>
              </div>
              <div
                className="flex-1 min-h-0 bg-[#0c0d18] relative overflow-hidden flex flex-col"
                onPointerDownCapture={forwardUnlock}
              >
                <ScaledDisplayFrame
                  key={code}
                  iframeRef={displayIframeRef}
                  src={`/olympia/display/${code}?sandbox=1&perf=light&audio=1&ruleset=${initialDisplayRulesetForCode}&season=${RULESETS[initialDisplayRulesetForCode as RulesetId]?.audioSeason || "O26"}`}
                  title="Display Viewport"
                  allow="autoplay *; fullscreen *; camera; microphone; display-capture"
                  onLoad={() => forwardUnlock(true)}
                />
              </div>
            </div>

            {/* Thanh Cài đặt + Ticker Bar */}
            <div className="flex items-center justify-between gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setShowGlobalSettingsModal(true)}
                className="group flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#12162a]/90 hover:bg-[#1c2242] border border-cyan-500/30 hover:border-cyan-400 text-xs text-slate-300 hover:text-white shadow-md backdrop-blur-md transition-all active:scale-95 cursor-pointer shrink-0"
              >
                <span className="font-semibold text-[11px] text-slate-300 group-hover:text-cyan-200">
                  ⚙️ Cài đặt
                </span>
              </button>
              <div className="glass rounded-xl px-2.5 py-1 border border-white/10 text-xs bg-[#121424] flex items-center justify-between flex-1 min-w-0 shadow-lg">
                <div className="flex items-center gap-2 min-w-0 flex-1 mr-2">
                  <span className="w-2 h-2 rounded-full bg-cyan-400 animate-pulse shrink-0" />
                  <span className="font-mono text-[10px] text-slate-200 truncate">
                    {botLogs[0] || "Phòng Sandbox sẵn sàng · Đang kết nối hiển thị trường quay..."}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setShowLogsModal(true)}
                  className="px-2 py-0.5 rounded glass hover:bg-white/10 text-cyan-300 text-[10px] font-bold shrink-0 transition cursor-pointer"
                >
                  📜 ({botLogs.length})
                </button>
              </div>
            </div>

            {/* 2. Khung Điện thoại Thí sinh (Cô lập trong React.memo để đổi tab TS1..TS8 không re-render toàn trang Sandbox) */}
            <SandboxOlympiaPlayerPanel
              code={code}
              teams={sandboxCustomTeams}
              autoTurnSignal={olympiaAutoTurnSignal}
              olympiaSocketRef={olympiaSocketRef}
              botsMasterEnabled={olympiaBots.botsMasterEnabled}
              autoJudgeAndStrategy={olympiaBots.autoJudgeAndStrategy}
              autoHostEnabled={olympiaBots.autoHostEnabled}
              setAutoHostEnabled={olympiaBots.setAutoHostEnabled}
              autoHostStatus={olympiaBots.autoHostStatus}
              waitingForHuman={olympiaBots.waitingForHuman}
              isLobbyStage={olympiaState?.stage === "lobby" || Boolean(olympiaState?.introStandby)}
              onSkipCeremony={olympiaBots.skipOpeningCeremony}
              enabledBotCount={olympiaBots.enabledBotCount}
              botProfiles={olympiaBots.profiles}
              mentalStates={olympiaBots.mentalStates}
              latestBotSpeech={olympiaBots.latestBotSpeech}
              onDismissBotSpeech={olympiaBots.dismissBotSpeech}
              onOpenBotModal={() => setShowOlympiaBotModal(true)}
              onQuickGradeAction={sendOlympiaAction}
            />
          </div>

          {/* CỘT PHẢI (Studio Right: Bàn điều khiển Host Console toàn quyền) */}
          <div className="flex-1 h-full min-h-0 flex flex-col glass rounded-2xl border border-white/10 overflow-hidden bg-slate-950 shadow-2xl">
            <div className="bg-[#151728] px-3 py-1.5 border-b border-white/10 flex items-center justify-between text-xs font-bold text-slate-300 shrink-0">
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-yellow-400 animate-pulse shadow-[0_0_8px_#facc15]" />
                <span className="text-white font-black tracking-wide">
                  🎙️ BÀN ĐIỀU KHIỂN OLYMPIA (HOST CONSOLE)
                </span>
              </div>
              <a
                href={`/olympia/host/${code}?key=${olympiaHostKey}`}
                target="_blank"
                rel="noreferrer"
                className="text-cyan-400 hover:text-cyan-300 hover:underline flex items-center gap-1 text-[11px] font-bold"
              >
                <span>Mở tab riêng</span>
                <span>↗</span>
              </a>
            </div>
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
              <HostConsole key={code} code={code} hostKey={olympiaHostKey} isSandbox={true} />
            </div>
          </div>
        </div>
      ) : (
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row gap-1.5 sm:gap-2 overflow-hidden animate-loaded-reveal pb-14 lg:pb-0">
          {/* ══════════════════════════════════════════════════════════════════
              CỘT TRÁI (Cockpit): Màn hình Chiếu Trường Quay + Nhật ký + Chọn Đội & Thử nghiệm
             ══════════════════════════════════════════════════════════════════ */}
          <div
            className={`flex-col gap-1.5 overflow-hidden animate-slide-in-left ${
              mobileTab === "HOST"
                ? "hidden lg:flex"
                : mobileTab === "PLAYER"
                ? "flex shrink-0 order-2 lg:order-none"
                : "flex flex-1 min-h-0"
            } ${
              sandboxViewMode === "PHONE_FOCUS"
                ? "lg:w-[380px] xl:w-[440px] lg:flex-none lg:h-full lg:min-h-0"
                : "lg:flex-1 lg:min-w-0 lg:h-full lg:min-h-0"
            }`}
          >
            {/* Display Card + Settings/Ticker */}
            <div className={`${mobileTab === "DISPLAY" ? "flex" : "hidden lg:flex"} flex-1 min-h-0 flex-col gap-1.5 overflow-hidden`}>
              {/* Viewport Card: Display Iframe */}
              <div className="flex-1 min-h-0 glass rounded-2xl border border-white/10 overflow-hidden flex flex-col shadow-2xl bg-black">
                {/* Card Header */}
                <div className="bg-[#151728] px-3 py-1.5 border-b border-white/10 flex items-center justify-between text-xs font-bold text-slate-300 shrink-0">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-2.5 h-2.5 rounded-full bg-cyan-400 animate-pulse shadow-[0_0_8px_#22d3ee] shrink-0" />
                    <span className="text-white font-black tracking-wide truncate">
                      📺 MÀN HÌNH HIỂN THỊ TRƯỜNG QUAY (TRỰC TIẾP 3D)
                    </span>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-cyan-500/20 text-cyan-300 border border-cyan-500/30 hidden xl:inline shrink-0">
                      Trực tiếp 3D
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {/* Sandbox Multi-View Mode Switcher */}
                    <div className="hidden sm:flex items-center gap-1 bg-[#090b14] p-0.5 rounded-lg border border-white/10">
                      <button
                        type="button"
                        onClick={() => setSandboxViewMode("BALANCED")}
                        className={`px-2 py-0.5 rounded text-[10px] font-bold transition cursor-pointer ${
                          sandboxViewMode === "BALANCED"
                            ? "bg-cyan-500/30 text-cyan-200 border border-cyan-400/50 shadow"
                            : "text-slate-400 hover:text-white"
                        }`}
                        title="Chia đôi không gian cân bằng (Màn chiếu + Điện thoại)"
                      >
                        Cân bằng
                      </button>
                      <button
                        type="button"
                        onClick={() => setSandboxViewMode("PHONE_FOCUS")}
                        className={`px-2 py-0.5 rounded text-[10px] font-bold transition cursor-pointer flex items-center gap-1 ${
                          sandboxViewMode === "PHONE_FOCUS"
                            ? "bg-purple-600 text-white shadow ring-1 ring-purple-400"
                            : "text-slate-400 hover:text-white"
                        }`}
                        title="Phóng to Điện thoại thí sinh để test dễ dàng"
                      >
                        <span>📱</span>
                        <span>Phóng to ĐT</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setSandboxViewMode("DISPLAY_FOCUS")}
                        className={`px-2 py-0.5 rounded text-[10px] font-bold transition cursor-pointer flex items-center gap-1 ${
                          sandboxViewMode === "DISPLAY_FOCUS"
                            ? "bg-cyan-600 text-white shadow ring-1 ring-cyan-400"
                            : "text-slate-400 hover:text-white"
                        }`}
                        title="Chỉ xem Màn chiếu trường quay"
                      >
                        <span>📺</span>
                        <span>Màn chiếu</span>
                      </button>
                    </div>

                    <Link
                      href={`/display/${code}?sandbox=1&standalone=1`}
                      target="_blank"
                      className="text-cyan-400 hover:text-cyan-300 hover:underline flex items-center gap-1 text-[11px] font-bold"
                    >
                      <span>Mở tab riêng</span>
                      <span>↗</span>
                    </Link>
                  </div>
                </div>

                {/* Viewport Content */}
                <div
                  className="flex-1 min-h-0 bg-[#0c0d18] relative overflow-hidden flex flex-col"
                  onPointerDownCapture={forwardUnlock}
                >
                  <iframe
                    key={code}
                    ref={displayIframeRef}
                    src={`/display/${code}?sandbox=1`}
                    title="Display Viewport"
                    className="w-full h-full border-0 bg-black"
                    allow="autoplay *; fullscreen *; camera; microphone; display-capture"
                    onLoad={() => {
                      forwardUnlock();
                      if (isOfflineSandbox) {
                        syncToIframes();
                      }
                    }}
                  />
                </div>
              </div>

              {/* Bottom Controls Bar: Cài đặt & Pháp lý + Live Ticker */}
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-1.5 shrink-0">
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setShowGlobalSettingsModal(true)}
                    className="group flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#12162a]/90 hover:bg-[#1c2242] border border-cyan-500/30 hover:border-cyan-400 text-xs text-slate-300 hover:text-white shadow-md backdrop-blur-md transition-all active:scale-95 cursor-pointer"
                    title="Cài đặt hệ thống (Âm thanh, Đồ họa, Ngôn ngữ, Toàn màn hình)"
                  >
                    <span className="w-3.5 h-3.5 rounded-full bg-cyan-500/20 text-cyan-400 flex items-center justify-center shrink-0">
                      <svg className="w-2.5 h-2.5 group-hover:rotate-45 transition-transform" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                      </svg>
                    </span>
                    <span className="font-semibold text-[11px] text-slate-300 group-hover:text-cyan-200">
                      Cài đặt
                    </span>
                  </button>
                  <FloatingLegalButton />
                </div>

                {/* Live Bot Event Logs (Compact Single-line Ticker Bar) */}
                <div className="glass rounded-xl px-2.5 py-1 border border-white/10 text-xs bg-[#121424] flex items-center justify-between flex-1 min-w-0 shadow-lg">
                  <div className="flex items-center gap-2 min-w-0 flex-1 mr-2">
                    <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${botAutoEnabled ? "bg-emerald-400 animate-pulse glow-neon-emerald" : "bg-cyan-400 animate-pulse glow-neon-cyan"}`} />
                    <span className="font-bold text-slate-400 text-[10px] sm:text-[11px] shrink-0 uppercase tracking-wider hidden sm:inline">Bản tin trực tiếp:</span>
                    <span
                      key={botLogs[0] || "initial"}
                      className="font-mono text-[10px] sm:text-[11px] text-slate-200 truncate animate-ticker-slide"
                    >
                      {botLogs[0] || "Phòng Sandbox sẵn sàng · Đang kết nối hiển thị trường quay..."}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowLogsModal(true)}
                    className="px-2 py-0.5 rounded glass hover:bg-white/10 text-cyan-300 text-[10px] sm:text-[11px] font-bold shrink-0 transition btn-tactile cursor-pointer"
                  >
                    📜 Nhật ký ({botLogs.length})
                  </button>
                </div>
              </div>
            </div>

            {/* Chọn Đội & Bàn Phím Thử Nghiệm / Điều Khiển Nhanh */}
            <div
              className={`${
                sandboxViewMode === "DISPLAY_FOCUS" ? "lg:hidden " : ""
              }${
                mobileTab === "PLAYER" ? "flex" : "hidden lg:flex"
              } flex-col gap-1 shrink-0`}
            >
              <div className="glass rounded-xl px-2 py-1 border border-white/10 bg-[#121424] shrink-0 flex items-center gap-1.5">
                <span className="text-[10px] font-bold text-slate-400 whitespace-nowrap shrink-0 hidden sm:inline">📱 Chọn Đội:</span>
                <div className="flex items-center gap-1.5 flex-1 overflow-x-auto no-scrollbar py-0.5">
                  {stableTeams.map((t: TeamState, idx: number) => {
                    const isActive = activeTeamIndex === idx;
                    const teamPopups = scorePopups.filter((p) => p.teamId === t.id);
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => handleSwitchActiveTeam(idx)}
                        className={`relative px-1.5 py-0.5 rounded-lg text-left border transition flex flex-col justify-center gap-0.5 cursor-pointer btn-tactile shrink-0 sm:flex-1 sm:max-w-[130px] min-w-[96px] ${
                          isActive
                            ? "bg-purple-600/30 border-purple-500 shadow ring-1 ring-purple-400/50"
                            : "glass border-white/10 hover:border-white/30 text-slate-300"
                        }`}
                      >
                        {teamPopups.map((p) => (
                          <span
                            key={p.id}
                            className={`absolute -top-3.5 right-1 z-30 font-black text-[10px] px-1.5 py-0.2 rounded-full shadow-lg animate-score-float pointer-events-none whitespace-nowrap ${
                              p.delta > 0
                                ? "bg-emerald-500 text-white shadow-emerald-500/50"
                                : "bg-rose-500 text-white shadow-rose-500/50"
                            }`}
                          >
                            {p.text}
                          </span>
                        ))}
                        <div className="flex items-center gap-1.5 min-w-0 w-full">
                          <span className="w-2 h-2 rounded-full shrink-0" style={{ background: t.color }} />
                          <span className="font-bold text-[10.5px] truncate text-white leading-tight">{t.name}</span>
                        </div>
                        <div className="flex items-center justify-between gap-1 w-full text-[9.5px] leading-tight">
                          <span className="font-mono font-bold text-cyan-300 shrink-0">
                            {((t.score || 0) + (roomState?.mode === "MAGIC_WHEEL" && roomState?.magicWheelState?.phase !== "ROUND_RECAP" ? (roomState?.magicWheelState?.roundScores?.[t.id] || 0) : 0)).toLocaleString()}đ
                          </span>
                          {roomState?.mode === "MAGIC_WHEEL" && (roomState?.magicWheelState?.roundScores?.[t.id] || 0) > 0 ? (
                            <span className="text-[8.5px] font-mono px-1 py-0.2 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 font-bold shrink-0">
                              +{(roomState.magicWheelState?.roundScores?.[t.id] || 0).toLocaleString()}đ
                            </span>
                          ) : null}
                          {roomState?.mode === "MYSTERY_QUEST" && roomState?.mysteryQuestState?.currentTurnTeamId === t.id && roomState.mysteryQuestState.phase !== "TURN_SUMMARY" && (roomState.mysteryQuestState.potPoints || 0) > 0 ? (
                            <span className="text-yellow-400 font-extrabold text-[8.5px] shrink-0">
                              (+{roomState.mysteryQuestState.potPoints}đ)
                            </span>
                          ) : null}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="bg-[#151728] rounded-xl px-2 sm:px-2.5 py-1 border border-white/10 flex items-center justify-between gap-1 sm:gap-2 shrink-0 overflow-x-auto no-scrollbar">
                {/* Active Team Identity Badge */}
                <div className="flex items-center gap-1 sm:gap-1.5 min-w-0 shrink-0 relative">
                  <span className="w-2.5 h-2.5 rounded-full shrink-0 animate-pulse" style={{ background: currentTeam?.color || "#a855f7" }} />
                  <span className="font-black text-xs text-white truncate max-w-[75px] sm:max-w-[120px]">
                    {activeTeamIndex === 0 ? "Bạn (Tester)" : currentTeam?.name || "Đội"}
                  </span>
                  <div className="relative inline-flex items-center">
                    <span className="px-1.5 py-0.2 rounded font-mono font-bold text-[10px] bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 shrink-0 flex items-center gap-1">
                      <span>{(((currentTeam?.score ?? 0)) + (roomState?.mode === "MAGIC_WHEEL" && currentTeam?.id && roomState?.magicWheelState?.phase !== "ROUND_RECAP" ? (roomState?.magicWheelState?.roundScores?.[currentTeam.id] || 0) : 0)).toLocaleString()}đ</span>
                      {roomState?.mode === "MAGIC_WHEEL" && currentTeam?.id && (roomState?.magicWheelState?.roundScores?.[currentTeam.id] || 0) > 0 ? (
                        <span className="text-[9px] font-mono px-1 py-0.2 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 font-bold">
                          Vòng: {(roomState.magicWheelState?.roundScores?.[currentTeam.id] || 0).toLocaleString()}đ
                        </span>
                      ) : null}
                      {roomState?.mode === "MYSTERY_QUEST" && roomState?.mysteryQuestState?.currentTurnTeamId === currentTeam?.id && roomState.mysteryQuestState.phase !== "TURN_SUMMARY" && (roomState.mysteryQuestState.potPoints || 0) > 0 ? (
                        <span className="text-yellow-400 font-extrabold ml-0.5">(+{roomState.mysteryQuestState.potPoints}đ)</span>
                      ) : null}
                    </span>
                    {scorePopups.filter((p) => p.teamId === currentTeam?.id).map((p) => (
                      <span
                        key={p.id}
                        className={`absolute -top-3.5 left-1/2 -translate-x-1/2 z-30 font-black text-[11px] px-1.5 py-0.2 rounded-full shadow-lg animate-score-float pointer-events-none whitespace-nowrap ${
                          p.delta > 0
                            ? "bg-emerald-500 text-white shadow-emerald-500/50"
                            : "bg-rose-500 text-white shadow-rose-500/50"
                        }`}
                      >
                        {p.text}
                      </span>
                    ))}
                  </div>
                </div>

                {/* Quick Test Controls */}
                <div className="flex items-center gap-1 shrink-0">
                  {selectedMode === "MAGIC_WHEEL" ? null : (
                    <>
                      <button
                        type="button"
                        onClick={() => handleForceActiveTeamAnswer(true)}
                        className="px-1.5 sm:px-2 py-0.5 rounded-lg bg-green-500/20 border border-green-500/40 text-green-300 hover:bg-green-500/30 font-bold transition text-[10px] btn-tactile cursor-pointer shadow-sm"
                        title="Giả lập đội này chọn đáp án đúng"
                      >
                        ✓ Đúng
                      </button>
                      <button
                        type="button"
                        onClick={() => handleForceActiveTeamAnswer(false)}
                        className="px-1.5 sm:px-2 py-0.5 rounded-lg bg-red-500/20 border border-red-500/40 text-red-300 hover:bg-red-500/30 font-bold transition text-[10px] btn-tactile cursor-pointer shadow-sm"
                        title="Giả lập đội này chọn đáp án sai"
                      >
                        ✗ Sai
                      </button>
                      <button
                        type="button"
                        onClick={handleForceActiveTeamBuzz}
                        className="px-1.5 sm:px-2 py-0.5 rounded-lg bg-yellow-500/20 border border-yellow-500/40 text-yellow-300 hover:bg-yellow-500/30 font-bold transition text-[10px] btn-tactile cursor-pointer shadow-sm"
                        title="Giả lập đội này bấm chuông"
                      >
                        ⚡ Buzz
                      </button>
                      {currentQuestion && !revealPayload && currentQuestion.question.options && (
                        <button
                          type="button"
                          onClick={() => {
                            if (currentTeam) setDirectAnswerTargetTeamId(currentTeam.id);
                            setShowDirectAnswerModal(true);
                          }}
                          className="px-1.5 sm:px-2 py-0.5 rounded-lg bg-purple-500/20 border border-purple-500/40 text-purple-300 hover:bg-purple-500/30 font-bold transition text-[10px] btn-tactile cursor-pointer shadow-sm hidden sm:inline-block"
                          title="MC nộp đáp án trực tiếp cho đội này hoặc đội khác"
                        >
                          🎙️ MC nộp
                        </button>
                      )}
                    </>
                  )}

                  {/* Score Cheat Dropdown (Fixed Floating Popover) */}
                  <div className="relative">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        const rect = e.currentTarget.getBoundingClientRect();
                        setCheatMenuPos({
                          top: rect.bottom + 4,
                          right: Math.max(8, window.innerWidth - rect.right),
                        });
                        setShowCheatDropdown((prev) => !prev);
                      }}
                      className="px-1.5 sm:px-2 py-0.5 rounded-lg glass border border-white/20 text-slate-300 hover:text-white font-bold transition text-[10px] flex items-center gap-0.5 btn-tactile cursor-pointer"
                      title="Chỉnh điểm nhanh cho đội này"
                    >
                      <span>Thử nghiệm</span>
                      <span>▾</span>
                    </button>

                    {showCheatDropdown && currentTeam && (
                      <>
                        <div
                          className="fixed inset-0 z-[9998]"
                          onClick={(e) => {
                            e.stopPropagation();
                            setShowCheatDropdown(false);
                          }}
                        />
                        <div
                          className="fixed z-[9999] p-1.5 rounded-xl glass border border-white/25 bg-[#151728]/98 shadow-2xl flex flex-col gap-1 w-32 text-[10px] animate-scale-in"
                          style={{
                            top: `${cheatMenuPos.top}px`,
                            right: `${cheatMenuPos.right}px`,
                          }}
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="px-2 py-0.5 text-[9px] font-bold text-slate-400 border-b border-white/10 uppercase tracking-wider truncate">
                            {currentTeam.name}
                          </div>
                          <button
                            type="button"
                            onClick={() => { handleAdjustScore(currentTeam.id, 10); setShowCheatDropdown(false); }}
                            className="px-2 py-1 rounded bg-green-500/15 hover:bg-green-500/25 text-green-300 text-left font-mono font-bold transition cursor-pointer"
                          >
                            +10 điểm
                          </button>
                          <button
                            type="button"
                            onClick={() => { handleAdjustScore(currentTeam.id, 20); setShowCheatDropdown(false); }}
                            className="px-2 py-1 rounded bg-green-500/15 hover:bg-green-500/25 text-green-300 text-left font-mono font-bold transition cursor-pointer"
                          >
                            +20 điểm
                          </button>
                          <button
                            type="button"
                            onClick={() => { handleAdjustScore(currentTeam.id, -10); setShowCheatDropdown(false); }}
                            className="px-2 py-1 rounded bg-red-500/15 hover:bg-red-500/25 text-red-300 text-left font-mono font-bold transition cursor-pointer"
                          >
                            -10 điểm
                          </button>
                          <button
                            type="button"
                            onClick={() => { handleAdjustScore(currentTeam.id, -20); setShowCheatDropdown(false); }}
                            className="px-2 py-1 rounded bg-red-500/15 hover:bg-red-500/25 text-red-300 text-left font-mono font-bold transition cursor-pointer"
                          >
                            -20 điểm
                          </button>
                          <button
                            type="button"
                            onClick={() => { handleAdjustScore(currentTeam.id, undefined, 0); setShowCheatDropdown(false); }}
                            className="px-2 py-1 rounded bg-yellow-500/15 hover:bg-yellow-500/25 text-yellow-300 text-left font-mono font-bold transition cursor-pointer"
                          >
                            Set 0 điểm
                          </button>
                          <button
                            type="button"
                            onClick={() => { handleAdjustScore(currentTeam.id, undefined, 50); setShowCheatDropdown(false); }}
                            className="px-2 py-1 rounded bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 text-left font-mono font-bold transition cursor-pointer"
                          >
                            Set 50 điểm
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setShowCheatDropdown(false);
                              const val = window.prompt(`Nhập điểm số chính xác cho ${currentTeam.name}:`, String(currentTeam.score));
                              if (val !== null) {
                                const parsed = parseInt(val, 10);
                                if (!isNaN(parsed)) handleAdjustScore(currentTeam.id, undefined, Math.max(0, parsed));
                              }
                            }}
                            className="px-2 py-1 rounded bg-amber-500/20 hover:bg-amber-500/35 text-amber-300 text-left font-bold border border-amber-500/40 transition cursor-pointer"
                          >
                            ✏️ Nhập điểm...
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* ══════════════════════════════════════════════════════════════════
              CỘT PHẢI: Khung Điện thoại Thí sinh toàn chiều cao (Desktop Side-by-Side)
             ══════════════════════════════════════════════════════════════════ */}
          <div
            className={`flex-col min-h-0 overflow-hidden animate-slide-in-up ${
              mobileTab === "PLAYER" ? "flex flex-1 order-1 lg:order-none" : "hidden lg:flex"
            } ${
              sandboxViewMode === "DISPLAY_FOCUS"
                ? "lg:hidden"
                : sandboxViewMode === "PHONE_FOCUS"
                ? "lg:flex-1 lg:min-w-0 lg:h-full"
                : "lg:w-[390px] xl:w-[430px] 2xl:w-[460px] lg:shrink-0 lg:h-full"
            }`}
          >
            <div className="w-full flex-1 flex flex-col min-h-0 glass rounded-2xl border border-white/10 overflow-hidden shadow-2xl bg-[#0b0c16]">
              {/* Thanh tiêu đề thiết bị */}
              <div className="bg-[#151728] px-2.5 py-1.5 border-b border-white/10 flex items-center justify-between gap-1.5 shrink-0">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="w-2.5 h-2.5 rounded-full shrink-0 animate-pulse" style={{ background: currentTeam?.color || "#a855f7" }} />
                  <span className="font-black text-xs text-white truncate max-w-[140px]">
                    {activeTeamIndex === 0 ? "Bạn (Tester)" : currentTeam?.name || "Đội"}
                  </span>
                  <span className="px-1.5 py-0.2 rounded font-mono font-bold text-[10px] bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 shrink-0">
                    {`${(((currentTeam?.score ?? 0)) + (roomState?.mode === "MAGIC_WHEEL" && currentTeam?.id && roomState?.magicWheelState?.phase !== "ROUND_RECAP" ? (roomState?.magicWheelState?.roundScores?.[currentTeam.id] || 0) : 0)).toLocaleString()}đ`}
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-[10px] text-slate-400 font-medium hidden sm:inline">📱 Điện thoại thí sinh</span>
                  <Link
                    href={`/play/${code}?sandbox=1&playerId=sb_${code}_t0&teamIndex=0&standalone=1`}
                    target="_blank"
                    className="text-purple-400 hover:text-purple-300 hover:underline flex items-center gap-0.5 text-[10px] font-bold"
                  >
                    <span>Mở tab</span>
                    <span>↗</span>
                  </Link>
                </div>
              </div>

              <div className="flex-1 min-h-0 bg-[#0f0f1a]">
                <iframe
                  key={code}
                  ref={playerIframeRef}
                  src={`/play/${code}?sandbox=1&playerId=sb_${code}_t0&teamIndex=0&name=${encodeURIComponent("Bạn (Tester)")}`}
                  allow="autoplay; camera; microphone"
                  onLoad={() => {
                    if (isOfflineSandbox) {
                      syncToIframes();
                    }
                    const targetTeam = stableTeams[activeTeamIndex] || stableTeams[0];
                    if (targetTeam) {
                      const tName = activeTeamIndex === 0 ? "Bạn (Tester)" : `Bạn (Tester - ${targetTeam.name})`;
                      const isQuestionActive = Boolean(currentQuestion && !revealPayload);
                      const targetAnswer = isQuestionActive
                        ? (isOfflineSandbox
                            ? (offlineAnswersRef.current.get(targetTeam.id)?.answer || null)
                            : (teamSelectedAnswers[targetTeam.id] || null))
                        : null;
                      const allAnswers = isQuestionActive
                        ? (isOfflineSandbox
                            ? Object.fromEntries(
                                Array.from(offlineAnswersRef.current.entries()).map(([tid, val]) => [tid, val.answer])
                              )
                            : teamSelectedAnswers)
                        : {};
                      playerIframeRef.current?.contentWindow?.postMessage(
                        {
                          type: "SWITCH_ACTIVE_TEAM",
                          teamId: targetTeam.id,
                          teamName: tName,
                          teamIndex: activeTeamIndex,
                          currentAnswer: targetAnswer,
                          allTeamAnswers: allAnswers,
                          roomState,
                          currentQuestion,
                          timer,
                          revealPayload,
                          payload: {
                            teamId: targetTeam.id,
                            teamName: tName,
                            teamIndex: activeTeamIndex,
                            currentAnswer: targetAnswer,
                          },
                        },
                        "*"
                      );
                    }
                  }}
                  title="Player Viewport"
                  className="w-full h-full border-0"
                />
              </div>
            </div>
          </div>

{/* ══════════════════════════════════════════════════════════════════
              DEDICATED MOBILE HOST CONTROL PANEL (Screen < lg when mobileTab === "HOST")
             ══════════════════════════════════════════════════════════════════ */}
          <div
            className={`flex-col min-h-0 h-full gap-2.5 overflow-y-auto no-scrollbar p-1 pb-16 animate-slide-in-up landscape:col-span-1 lg:hidden ${
              mobileTab === "HOST" ? "flex" : "hidden"
            }`}
          >
            {/* Host Overview Card */}
            <div className="glass rounded-2xl border border-white/15 p-3.5 bg-[#121426] shadow-xl flex flex-col gap-2.5 shrink-0">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-amber-500 to-purple-600 flex items-center justify-center text-sm shadow">
                    🎛️
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-sm font-black text-white flex items-center gap-1.5">
                      <span>Bảng Quản Trò Di Động</span>
                    </h3>
                    <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                      <span>Mã:</span>
                      <span className="font-mono font-black text-cyan-300">{code}</span>
                      <span>·</span>
                      <span className="font-semibold text-purple-300 flex items-center gap-1">
                        <GameModeIcon mode={roomState?.mode || selectedMode} className="w-3.5 h-3.5" />
                        <span>{MODE_DISPLAY_NAMES[(roomState?.mode || selectedMode).toUpperCase()] || (roomState?.mode || selectedMode)}</span>
                      </span>
                    </div>
                  </div>
                </div>

                <span className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider shrink-0 ${
                  roomState?.status === "PLAYING"
                    ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40"
                    : roomState?.status === "LOBBY"
                    ? "bg-amber-500/20 text-amber-300 border border-amber-500/40"
                    : "bg-cyan-500/20 text-cyan-300 border border-cyan-500/40"
                }`}>
                  {roomState?.status === "LOBBY" ? "SẢNH CHỜ" : roomState?.status === "PLAYING" ? "ĐANG THI ĐẤU" : roomState?.status === "PAUSED" ? "TẠM DỪNG" : roomState?.status === "FINISHED" ? "KẾT THÚC" : roomState?.status || "KẾT NỐI"}
                </span>
              </div>

              {/* Quick utility pill buttons */}
              <div className="flex items-center gap-1.5 flex-wrap pt-1 border-t border-white/10">
                <button
                  type="button"
                  onClick={() => setShowRulesModal(true)}
                  className="px-2.5 py-1 rounded-xl glass hover:bg-white/10 border border-white/15 text-slate-200 text-xs font-bold flex items-center gap-1 transition active:scale-95 cursor-pointer"
                >
                  <span>📖</span>
                  <span>Luật chơi</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowQRModal(true)}
                  className="px-2.5 py-1 rounded-xl glass hover:bg-white/10 border border-cyan-500/30 text-cyan-300 text-xs font-bold flex items-center gap-1 transition active:scale-95 cursor-pointer"
                >
                  <span>⛶</span>
                  <span>Mã QR</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowGlobalSettingsModal(true)}
                  className="px-2.5 py-1 rounded-xl glass hover:bg-white/10 border border-purple-500/30 text-purple-300 text-xs font-bold flex items-center gap-1 transition active:scale-95 cursor-pointer"
                >
                  <span>⚙️</span>
                  <span>Cài đặt</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowLogsModal(true)}
                  className="px-2.5 py-1 rounded-xl glass hover:bg-white/10 border border-white/15 text-slate-300 text-xs font-bold flex items-center gap-1 transition active:scale-95 cursor-pointer ml-auto"
                >
                  <span>📜</span>
                  <span>Nhật ký ({botLogs.length})</span>
                </button>
              </div>
            </div>

            {/* Primary Action Card (Big Touch Buttons) */}
            <div className="glass rounded-2xl border border-white/15 p-3.5 bg-[#121426] shadow-xl flex flex-col gap-3 shrink-0">
              <h4 className="text-xs font-black uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                <span>⚡</span>
                <span>Thao tác điều khiển chính</span>
              </h4>

              {/* Lobby Start Action */}
              {roomState?.status === "LOBBY" && (
                <button
                  type="button"
                  onClick={handleAdminNext}
                  className="w-full py-3.5 px-4 rounded-xl bg-gradient-to-r from-purple-600 via-indigo-600 to-cyan-500 hover:from-purple-500 hover:to-cyan-400 text-white font-black text-sm shadow-xl shadow-purple-600/30 active:scale-95 transition flex items-center justify-center gap-2 cursor-pointer ring-2 ring-cyan-400/50"
                >
                  <span className="text-lg">🚀</span>
                  <span>BẮT ĐẦU TRẬN ĐẤU</span>
                </button>
              )}

              {/* Skip Countdown / Prepare */}
              {(matchStarting || questionPrepare) && (
                <button
                  type="button"
                  onClick={handleSkipPrepare}
                  className="w-full py-3 px-4 rounded-xl bg-gradient-to-r from-amber-500 to-yellow-500 hover:from-amber-400 text-black font-black text-xs shadow-lg animate-pulse active:scale-95 transition flex items-center justify-center gap-2 cursor-pointer"
                >
                  <span className="text-base">⚡</span>
                  <span>BỎ QUA CHUẨN BỊ ({matchStarting?.seconds ?? questionPrepare?.seconds ?? 3}s)</span>
                </button>
              )}

              {/* Timer Pending Button */}
              {currentQuestion?.timerPending && selectedMode !== "MAGIC_WHEEL" && (
                <button
                  type="button"
                  onClick={handleStartTimer}
                  className="w-full py-3 px-4 rounded-xl bg-gradient-to-r from-amber-500 to-green-500 hover:from-amber-400 text-black font-black text-xs shadow-lg animate-pulse active:scale-95 transition flex items-center justify-center gap-2 cursor-pointer"
                >
                  <span className="text-base">⏱️</span>
                  <span>BẮT ĐẦU TÍNH GIỜ</span>
                </button>
              )}

              {/* General Modes: Next Question / Phase */}
              {roomState?.status === "PLAYING" && selectedMode !== "MAGIC_WHEEL" && (
                <div className="flex flex-col gap-2">
                  {currentQuestion && !revealPayload && (
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={handleAdminReveal}
                        className="py-2.5 px-3 rounded-xl bg-gradient-to-r from-emerald-600 to-green-600 hover:from-emerald-500 hover:to-green-500 text-white font-black text-xs shadow-lg active:scale-95 transition flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <span>👁️</span>
                        <span>Công bố đáp án</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleTriggerAllBotsAnswer}
                        className="py-2.5 px-3 rounded-xl bg-purple-600/30 hover:bg-purple-600/50 border border-purple-500/40 text-purple-200 font-bold text-xs shadow active:scale-95 transition flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <span>🤖</span>
                        <span>Bot trả lời ngay</span>
                      </button>
                    </div>
                  )}

                  {revealPayload && (
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setShowEssayModal(true)}
                        className="py-2.5 px-3 rounded-xl bg-emerald-600/30 hover:bg-emerald-600/50 border border-emerald-500/50 text-emerald-300 font-bold text-xs shadow active:scale-95 transition flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <span>🪄</span>
                        <span>Chấm điểm ({revealPayload.answers?.length ?? 0})</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleConcludeMatch}
                        className="py-2.5 px-3 rounded-xl bg-amber-500/25 hover:bg-amber-500/40 border border-amber-400/50 text-amber-300 font-bold text-xs shadow active:scale-95 transition flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <span>🏆</span>
                        <span>Tổng kết trận</span>
                      </button>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={handleAdminNext}
                    className="w-full py-3 px-4 rounded-xl bg-gradient-to-r from-cyan-600 to-blue-600 hover:from-cyan-500 hover:to-blue-500 text-white font-black text-xs shadow-lg active:scale-95 transition flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <span>➡️</span>
                    <span>
                      {roomState?.mode === "DICE_RACE" && !currentQuestion
                        ? "🎯 HIỆN CÂU HỎI"
                        : revealPayload
                        ? "📊 BẢNG ĐIỂM / CÂU TIẾP THEO"
                        : "CÂU TIẾP THEO / TIẾP TỤC VÒNG"}
                    </span>
                  </button>
                </div>
              )}

              {/* Current Question Preview in Host Panel */}
              {currentQuestion && selectedMode !== "MAGIC_WHEEL" && (
                <div className="p-2.5 rounded-xl bg-[#0c0d18] border border-cyan-500/25 space-y-1.5">
                  <div className="flex items-center justify-between text-[10px] font-bold text-cyan-300">
                    <span>📖 Câu hỏi hiện tại</span>
                    <span>{currentQuestion.question.points || 10}đ</span>
                  </div>
                  <p className="text-xs font-semibold text-white leading-snug line-clamp-3">
                    {currentQuestion.question.content}
                  </p>
                  {currentQuestion.question.options && currentQuestion.question.options.length > 0 && (
                    <div className="grid grid-cols-1 gap-1 pt-1">
                      {currentQuestion.question.options.map((opt, idx) => {
                        const isCorrectOpt = Boolean(
                          (opt as { isCorrect?: boolean }).isCorrect ||
                            adminQuestionData?.options?.find(
                              (ao: any) => ao.id === opt.id || ao.text === opt.text
                            )?.isCorrect
                        );
                        return (
                          <div
                            key={opt.id || idx}
                            className={`px-2 py-1 rounded-lg text-[11px] border ${
                              isCorrectOpt
                                ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-300 font-bold"
                                : "bg-white/5 border-white/5 text-slate-300"
                            }`}
                          >
                            {String.fromCharCode(65 + idx)}. {opt.text}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* MAGIC WHEEL Actions Grid */}
              {selectedMode === "MAGIC_WHEEL" && roomState?.status === "PLAYING" && (() => {
                const mwState = roomState?.magicWheelState;
                return (
                <div className="grid grid-cols-2 gap-2">
                  {(mwState?.roundStage === "TOSS_UP_1" || mwState?.roundStage === "TOSS_UP_2") ? (
                    <>
                      {mwState?.phase === "TOSS_UP_READY" && (
                        <button
                          type="button"
                          onClick={handleMagicWheelStartTossUp}
                          className="col-span-2 py-2.5 px-3 rounded-xl bg-gradient-to-r from-cyan-600 to-blue-600 text-white font-black text-xs shadow active:scale-95 transition flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <span>▶️</span>
                          <span>Bắt đầu mở chữ ({mwState?.edition === "ENGLISH" ? "1.0s" : "0.75s"})</span>
                        </button>
                      )}
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={handleMagicWheelQuickSpin}
                        className="py-2.5 px-3 rounded-xl bg-gradient-to-r from-purple-600 to-indigo-600 text-white font-black text-xs shadow active:scale-95 transition flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <span>🎡</span>
                        <span>Quay nón</span>
                      </button>

                      <button
                        type="button"
                        onClick={handleMagicWheelPassTurn}
                        className="py-2.5 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-white/10 text-slate-200 font-bold text-xs shadow active:scale-95 transition flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <span>⏭️</span>
                        <span>Đổi lượt</span>
                      </button>
                    </>
                  )}

                  <button
                    type="button"
                    onClick={handleMagicWheelQuickRevealLetter}
                    className="py-2.5 px-3 rounded-xl bg-gradient-to-r from-cyan-600 to-blue-600 text-white font-black text-xs shadow active:scale-95 transition flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <span>🔤</span>
                    <span>Mở chữ kế</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleMagicWheelDirectSolve}
                    className="py-2.5 px-3 rounded-xl bg-gradient-to-r from-amber-600 to-orange-600 text-white font-black text-xs shadow active:scale-95 transition flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <span>🏆</span>
                    <span>Đoán đúng từ</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleMagicWheelOpenBoard}
                    className="py-2 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-white/10 text-cyan-300 font-bold text-xs shadow active:scale-95 transition flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <span>🟩</span>
                    <span>Mở ô chữ</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleMagicWheelRevealAll}
                    className="py-2 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-white/10 text-yellow-300 font-bold text-xs shadow active:scale-95 transition flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <span>✨</span>
                    <span>Mở toàn bộ</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleMagicWheelNextRound}
                    className="py-2 px-3 rounded-xl bg-gradient-to-r from-emerald-600 to-green-600 text-white font-black text-xs shadow active:scale-95 transition flex items-center justify-center gap-1.5 cursor-pointer col-span-2"
                  >
                    <span>⏩</span>
                    <span>SANG VÒNG TIẾP THEO</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowSandboxTempTextModal(true)}
                    className="py-2 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-white/10 text-purple-300 font-bold text-xs shadow active:scale-95 transition flex items-center justify-center gap-1.5 cursor-pointer col-span-2"
                  >
                    <span>💬</span>
                    <span>Nhập chữ thông báo tạm thời</span>
                  </button>
                </div>
                );
              })()}

              {/* WAGER Mode Actions */}
              {roomState?.mode === "WAGER" && roomState?.wagerState?.phase === "QUESTION_PERIOD" && !roomState?.wagerState?.questionReady && (
                <button
                  type="button"
                  onClick={handleWagerLaunchQuestion}
                  className="w-full py-3 px-4 rounded-xl bg-gradient-to-r from-emerald-500 to-green-600 text-white font-black text-xs shadow-lg animate-pulse active:scale-95 transition flex items-center justify-center gap-2 cursor-pointer"
                >
                  <span>📢</span>
                  <span>MỞ CÂU HỎI CƯỢC</span>
                </button>
              )}

              {roomState?.mode === "WAGER" && roomState?.wagerState?.bailoutQueue && roomState.wagerState.bailoutQueue.length > 0 && !roomState.wagerState.currentQuestionBailoutUsed && (
                <button
                  type="button"
                  onClick={() => handleGrantBailout(roomState.wagerState!.bailoutQueue![0].teamId)}
                  className="w-full py-2.5 px-4 rounded-xl bg-gradient-to-r from-rose-600 to-amber-500 text-white font-black text-xs shadow-lg animate-pulse active:scale-95 transition flex items-center justify-center gap-2 cursor-pointer"
                >
                  <span>🆘</span>
                  <span>CỨU TRỢ: {roomState.wagerState.bailoutQueue[0].teamName}</span>
                </button>
              )}

              {/* TOURNAMENT Mode Action */}
              {roomState?.mode === "TOURNAMENT" && (
                <button
                  type="button"
                  onClick={handleTournamentAdvance}
                  className="w-full py-2.5 px-4 rounded-xl bg-gradient-to-r from-indigo-500 to-purple-600 text-white font-black text-xs shadow active:scale-95 transition flex items-center justify-center gap-2 cursor-pointer"
                >
                  <span>{roomState?.tournamentState?.championTeamName ? "👑" : "➡️"}</span>
                  <span>{roomState?.tournamentState?.championTeamName ? `Vô địch: ${roomState.tournamentState.championTeamName}` : "Chuyển trận kế (1v1)"}</span>
                </button>
              )}
            </div>

            {/* Team Scores & Quick Adjustment Card */}
            <div className="glass rounded-2xl border border-white/15 p-3.5 bg-[#121426] shadow-xl flex flex-col gap-2.5 shrink-0">
              <h4 className="text-xs font-black uppercase tracking-wider text-slate-300 flex items-center justify-between">
                <span className="flex items-center gap-1.5">
                  <span>📊</span>
                  <span>Bảng điểm & Chỉnh điểm thủ công</span>
                </span>
                <span className="text-[10px] text-slate-400 font-mono">{stableTeams.length} đội</span>
              </h4>

              <div className="flex flex-col gap-2">
                {stableTeams.map((t) => (
                  <div key={t.id} className="p-2.5 rounded-xl bg-[#0c0d18] border border-white/10 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="w-3 h-3 rounded-full shrink-0" style={{ background: t.color }} />
                      <div className="min-w-0">
                        <p className="text-xs font-black text-white truncate">{t.name}</p>
                        <p className="text-[11px] font-mono font-bold text-cyan-300">{t.score.toLocaleString()}đ</p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleAdjustScore(t.id, 10)}
                        className="px-2 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 text-[10px] font-black border border-emerald-500/30 transition active:scale-95 cursor-pointer"
                        title="Cộng 10 điểm"
                      >
                        +10
                      </button>
                      <button
                        type="button"
                        onClick={() => handleAdjustScore(t.id, 20)}
                        className="px-2 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 text-[10px] font-black border border-emerald-500/30 transition active:scale-95 cursor-pointer"
                        title="Cộng 20 điểm"
                      >
                        +20
                      </button>
                      <button
                        type="button"
                        onClick={() => handleAdjustScore(t.id, -10)}
                        className="px-2 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 text-[10px] font-black border border-rose-500/30 transition active:scale-95 cursor-pointer"
                        title="Trừ 10 điểm"
                      >
                        -10
                      </button>
                      <button
                        type="button"
                        onClick={() => handleAdjustScore(t.id, undefined, 0)}
                        className="px-1.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white text-[10px] font-bold border border-white/10 transition active:scale-95 cursor-pointer"
                        title="Về 0 điểm"
                      >
                        0
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Simulator Utilities Card */}
            <div className="glass rounded-2xl border border-white/15 p-3.5 bg-[#121426] shadow-xl flex flex-col gap-2.5 shrink-0">
              <h4 className="text-xs font-black uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                <span>🛠️</span>
                <span>Tiện ích Sandbox</span>
              </h4>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setBotAutoEnabled((prev) => !prev)}
                  className={`py-2 px-3 rounded-xl border text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer ${
                    botAutoEnabled
                      ? "bg-emerald-500/20 border-emerald-500/40 text-emerald-300"
                      : "bg-slate-800 border-white/10 text-slate-400"
                  }`}
                >
                  <span>🤖</span>
                  <span>Bot: {botAutoEnabled ? "Bật" : "Tắt"}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setShowCardModal(true)}
                  className="py-2 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-white/10 text-purple-300 text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <span>🃏</span>
                  <span>Cấp Power-up</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    if (confirm("Bạn có chắc chắn muốn đặt lại hoặc đổi phòng Sandbox khác?")) {
                      clearSandboxSession();
                      setCode("");
                      setIsOfflineSandbox(false);
                      setRoomState(null);
                      setCurrentQuestion(null);
                    }
                  }}
                  className="py-2 px-3 rounded-xl bg-rose-600/20 hover:bg-rose-600/30 border border-rose-500/30 text-rose-300 text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer col-span-2"
                >
                  <span>🔄</span>
                  <span>Đổi hoặc làm mới phòng</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── Fixed Mobile Bottom Navigation Bar (Screens < lg) ── */}
      {code && (
        <div className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-[#0e101f]/95 backdrop-blur-xl border-t border-white/10 px-3 py-1.5 flex items-center justify-around shadow-2xl safe-area-bottom">
          <button
            type="button"
            onClick={() => setMobileTab("DISPLAY")}
            className={`flex-1 py-1.5 px-2 rounded-xl flex flex-col items-center justify-center gap-0.5 transition cursor-pointer ${
              mobileTab === "DISPLAY"
                ? "bg-cyan-500/20 text-cyan-300 border border-cyan-400/40 shadow-[0_0_12px_rgba(6,182,212,0.3)] font-bold"
                : "text-slate-400 hover:text-white"
            }`}
          >
            <span className="text-base leading-none">📺</span>
            <span className="text-[10.5px] font-bold tracking-wide">Màn chiếu</span>
          </button>

          <button
            type="button"
            onClick={() => setMobileTab("PLAYER")}
            className={`flex-1 py-1.5 px-2 rounded-xl flex flex-col items-center justify-center gap-0.5 transition cursor-pointer ${
              mobileTab === "PLAYER"
                ? "bg-purple-500/20 text-purple-300 border border-purple-400/40 shadow-[0_0_12px_rgba(168,85,247,0.3)] font-bold"
                : "text-slate-400 hover:text-white"
            }`}
          >
            <span className="text-base leading-none">📱</span>
            <span className="text-[10.5px] font-bold tracking-wide">Thí sinh</span>
          </button>

          <button
            type="button"
            onClick={() => setMobileTab("HOST")}
            className={`flex-1 py-1.5 px-2 rounded-xl flex flex-col items-center justify-center gap-0.5 transition cursor-pointer ${
              mobileTab === "HOST"
                ? "bg-amber-500/20 text-amber-300 border border-amber-400/40 shadow-[0_0_12px_rgba(245,158,11,0.3)] font-bold"
                : "text-slate-400 hover:text-white"
            }`}
          >
            <span className="text-base leading-none">🎛️</span>
            <span className="text-[10.5px] font-bold tracking-wide">Quản trò</span>
          </button>
        </div>
      )}

      <RoomQRCodeModal
        isOpen={showQRModal}
        onClose={() => setShowQRModal(false)}
        roomCode={code}
        roomTitle={(roomState as any)?.title || (roomState as any)?.name || "Phòng Sandbox"}
        teams={roomState?.teams}
      />

      {/* ── Debug Card Grant Modal ────────────────────────────────────────── */}
      {showCardModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-fade-in"
          onClick={() => setShowCardModal(false)}
        >
          <div
            className="w-full max-w-md glass rounded-3xl border border-white/20 p-5 flex flex-col gap-4 shadow-2xl bg-[#121324]/95 text-white"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-white/10 pb-2">
              <h3 className="text-base font-black flex items-center gap-2">
                <span>🃏</span>
                <span>Cấp thẻ hỗ trợ cho Đội (Debug Card)</span>
              </h3>
              <button
                onClick={() => setShowCardModal(false)}
                className="w-7 h-7 rounded-lg glass hover:bg-white/10 flex items-center justify-center text-muted-foreground hover:text-white"
              >
                ✕
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block text-muted-foreground font-bold mb-1">Chọn Đội nhận thẻ:</label>
                <select
                  value={grantTargetTeamId}
                  onChange={(e) => setGrantTargetTeamId(e.target.value)}
                  className="w-full px-3 py-1.5 rounded-xl glass border border-white/20 text-white bg-[#151728] focus:outline-none"
                >
                  {(roomState?.teams || []).map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} (Điểm: {t.score})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-muted-foreground font-bold mb-1">
                  Chọn loại thẻ Power-up ({roomState?.mode || "CLASSIC"}):
                </label>
                <div className="grid grid-cols-2 gap-1.5 max-h-48 overflow-y-auto pr-1">
                  {(() => {
                    const currentModeAllowed = getDefaultAllowedPowerupsForMode((roomState?.mode || "CLASSIC") as GameMode);
                    return (Object.keys(CARD_METADATA) as CardType[]).map((cType) => {
                      const meta = CARD_METADATA[cType];
                      const isSupported = currentModeAllowed.includes(cType);
                      const active = grantCardType === cType;
                      return (
                        <button
                          key={cType}
                          type="button"
                          disabled={!isSupported}
                          onClick={() => setGrantCardType(cType)}
                          className={`p-2 rounded-xl border text-left flex items-center gap-2 transition ${
                            !isSupported
                              ? "opacity-30 cursor-not-allowed border-red-500/20 bg-red-950/10 text-slate-500"
                              : active
                              ? "bg-purple-600/30 border-purple-500 text-white font-bold"
                              : "glass border-white/10 text-slate-300 hover:text-white hover:bg-white/5"
                          }`}
                        >
                          <span className={`text-lg ${!isSupported ? "grayscale opacity-50" : ""}`}>{meta.emoji}</span>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between">
                              <p className="truncate font-semibold text-[11px]">{meta.nameVi}</p>
                              {!isSupported && (
                                <span className="text-[9px] px-1 py-0.2 rounded bg-red-500/20 text-red-300 font-bold border border-red-500/30">
                                  Khóa
                                </span>
                              )}
                            </div>
                            <p className="text-[10px] text-muted-foreground truncate">
                              {!isSupported ? `Không thuộc mode ${roomState?.mode}` : meta.summaryVi}
                            </p>
                          </div>
                        </button>
                      );
                    });
                  })()}
                </div>
              </div>
            </div>

            <div className="flex gap-2 pt-2 border-t border-white/10">
              <button
                type="button"
                onClick={handleGrantCard}
                className="flex-1 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-bold text-xs transition"
              >
                Xác nhận cấp thẻ ngay
              </button>
              <button
                type="button"
                onClick={() => setShowCardModal(false)}
                className="px-4 py-2 rounded-xl glass hover:bg-white/10 text-slate-300 font-bold text-xs transition"
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Bot Logs Full Modal ─────────────────────────────────────────── */}
      {showLogsModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-fade-in"
          onClick={() => setShowLogsModal(false)}
        >
          <div
            className="w-full max-w-2xl glass rounded-3xl border border-white/20 p-5 flex flex-col gap-3 shadow-2xl bg-[#121324]/95 text-white max-h-[80vh]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-white/10 pb-2">
              <h3 className="text-base font-black flex items-center gap-2">
                <span>📜</span>
                <span>Toàn bộ nhật ký Bot ảo & Sự kiện ({botLogs.length})</span>
              </h3>
              <button
                onClick={() => setShowLogsModal(false)}
                className="w-7 h-7 rounded-lg glass hover:bg-white/10 flex items-center justify-center text-muted-foreground hover:text-white"
              >
                ✕
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto space-y-1.5 font-mono text-xs text-slate-300 pr-1 p-2 rounded-xl bg-black/40 border border-white/5">
              {botLogs.length === 0 ? (
                <p className="text-slate-500 text-center py-4">Chưa có nhật ký sự kiện nào.</p>
              ) : (
                botLogs.map((log, i) => (
                  <div key={i} className="py-0.5 border-b border-white/5 last:border-0 leading-relaxed">
                    {log}
                  </div>
                ))
              )}
            </div>

            <div className="flex justify-between items-center pt-1 border-t border-white/10">
              <button
                type="button"
                onClick={() => setBotLogs([])}
                className="px-3 py-1.5 rounded-lg glass hover:bg-red-500/20 text-red-400 font-bold text-xs transition"
              >
                Xóa sạch logs
              </button>
              <button
                type="button"
                onClick={() => setShowLogsModal(false)}
                className="px-4 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 text-white font-bold text-xs transition"
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Essay / Manual Grading Modal ─────────────────────────────────── */}
      {showEssayModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-fade-in"
          onClick={() => setShowEssayModal(false)}
        >
          <div
            className="w-full max-w-2xl glass rounded-3xl border border-white/20 p-5 flex flex-col gap-4 shadow-2xl bg-[#121324]/95 text-white max-h-[85vh]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-white/10 pb-2">
              <h3 className="text-base font-black flex items-center gap-2">
                <span>✏️</span>
                <span>Chấm điểm tự luận & Thủ công</span>
              </h3>
              <button
                onClick={() => setShowEssayModal(false)}
                className="w-7 h-7 rounded-lg glass hover:bg-white/10 flex items-center justify-center text-muted-foreground hover:text-white"
              >
                ✕
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto space-y-3 pr-1">
              {(!revealPayload || !revealPayload.answers || revealPayload.answers.length === 0) ? (
                <div className="text-center py-8 text-slate-400">
                  <p className="text-2xl mb-2">📝</p>
                  <p>Chưa có câu trả lời nào được nộp hoặc chưa nhấn [Công bố].</p>
                  <p className="text-xs text-slate-500 mt-1">Khi công bố kết quả, các bài làm của thí sinh sẽ hiển thị tại đây để MC chấm điểm.</p>
                </div>
              ) : (
                revealPayload.answers.map((ans: any, idx: number) => {
                  const itemKey = ans.id || ans.teamId || ans.playerId || `ans_${idx}`;
                  const currentScore = essayGradingScores[itemKey] ?? (ans.pointsAwarded ?? 10);

                  return (
                    <div
                      key={itemKey}
                      className="p-3 rounded-2xl glass border border-white/10 bg-black/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 mb-1">
                          <span className="font-black text-sm text-cyan-300">{ans.name || `Đội ${idx + 1}`}</span>
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                              ans.isCorrect === true
                                ? "bg-green-500/20 text-green-300 border border-green-500/30"
                                : ans.isCorrect === false
                                ? "bg-red-500/20 text-red-300 border border-red-500/30"
                                : "bg-amber-500/20 text-amber-300 border border-amber-500/30"
                            }`}
                          >
                            {ans.isCorrect === true ? "✓ Đúng" : ans.isCorrect === false ? "✗ Sai" : "⏳ Chờ chấm"}
                          </span>
                          <span className="text-[11px] font-mono text-slate-400">
                            Hiện có: {ans.pointsAwarded ?? 0}đ
                          </span>
                        </div>
                        <p className="text-xs text-slate-200 bg-white/5 p-2 rounded-xl font-mono break-words">
                          {Array.isArray(ans.answer) ? ans.answer.join(", ") : String(ans.answer || "(Trống)")}
                        </p>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <input
                          type="number"
                          min={0}
                          max={100}
                          value={currentScore}
                          onChange={(e) =>
                            setEssayGradingScores((prev) => ({
                              ...prev,
                              [itemKey]: Number(e.target.value),
                            }))
                          }
                          className="w-16 px-2 py-1.5 rounded-xl glass border border-white/20 text-white font-mono font-bold text-xs bg-[#0f0f1a] text-center focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => handleScoreManual(ans.id || "", currentScore, ans.teamId, ans.playerId)}
                          className="px-3 py-1.5 rounded-xl bg-gradient-to-r from-emerald-600 to-green-600 hover:from-emerald-500 hover:to-green-500 text-white font-bold text-xs transition active:scale-95 shadow-sm"
                        >
                          Lưu điểm
                        </button>
                        <div className="flex flex-col gap-1">
                          <button
                            type="button"
                            onClick={() => handleScoreManual(ans.id || "", 10, ans.teamId, ans.playerId)}
                            className="px-1.5 py-0.5 rounded bg-green-500/20 hover:bg-green-500/30 text-green-300 text-[10px] font-bold"
                          >
                            +10đ
                          </button>
                          <button
                            type="button"
                            onClick={() => handleScoreManual(ans.id || "", 0, ans.teamId, ans.playerId)}
                            className="px-1.5 py-0.5 rounded bg-red-500/20 hover:bg-red-500/30 text-red-300 text-[10px] font-bold"
                          >
                            0đ
                          </button>
                        </div>
                        {/* Quick Two-way Verdict Overrides */}
                        <div className="flex flex-col gap-1">
                          <button
                            type="button"
                            onClick={() => handleOverrideVerdict(ans.teamId, true, ans.id, ans.playerId)}
                            className="px-2 py-0.5 rounded bg-emerald-600/80 hover:bg-emerald-500 text-white text-[10px] font-bold flex items-center justify-center gap-1 shadow-sm transition active:scale-95"
                            title="MC Duyệt Đúng: Chuyển thành Đúng, cộng điểm chuẩn và mở khóa hành động tiếp theo"
                          >
                            <span>⚖️ Đúng</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleOverrideVerdict(ans.teamId, false, ans.id, ans.playerId)}
                            className="px-2 py-0.5 rounded bg-rose-600/80 hover:bg-rose-500 text-white text-[10px] font-bold flex items-center justify-center gap-1 shadow-sm transition active:scale-95"
                            title="MC Chấm Sai: Chuyển thành Sai và thu hồi điểm"
                          >
                            <span>❌ Sai</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <div className="flex justify-end pt-2 border-t border-white/10">
              <button
                type="button"
                onClick={() => setShowEssayModal(false)}
                className="px-4 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-bold text-xs transition"
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── MC Direct Answer Submission Modal ─────────────────────────────── */}
      {showDirectAnswerModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-fade-in"
          onClick={() => setShowDirectAnswerModal(false)}
        >
          <div
            className="w-full max-w-lg glass rounded-3xl border border-white/20 p-5 flex flex-col gap-4 shadow-2xl bg-[#121324]/95 text-white max-h-[85vh]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-white/10 pb-2">
              <h3 className="text-base font-black flex items-center gap-2">
                <span>🎙️</span>
                <span>MC chọn đáp án trực tiếp</span>
              </h3>
              <button
                onClick={() => setShowDirectAnswerModal(false)}
                className="w-7 h-7 rounded-lg glass hover:bg-white/10 flex items-center justify-center text-muted-foreground hover:text-white"
              >
                ✕
              </button>
            </div>

            {/* Question preview */}
            <div className="p-3 rounded-2xl glass border border-purple-500/30 bg-purple-950/20">
              <p className="text-[10px] font-bold uppercase tracking-wider text-purple-300 mb-1">
                Câu hỏi hiện tại ({currentQuestion?.question.points || 10}đ)
              </p>
              <p className="text-xs font-semibold text-white leading-relaxed line-clamp-2">
                {currentQuestion?.question.content || "Chưa có câu hỏi"}
              </p>
            </div>

            {/* Phao đáp án & Lời giải MC */}
            {adminQuestionData && currentQuestion && (adminQuestionData.questionId === currentQuestion.question.id) && (
              <div className="p-3 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-xs space-y-1.5 animate-slide-up">
                <div className="flex items-center gap-1.5 font-bold text-amber-300">
                  <span>🔑</span>
                  <span>Phao đáp án & Lời giải MC</span>
                </div>
                <div className="pt-1.5 border-t border-amber-500/20 space-y-1">
                  <div className="flex items-start gap-1.5">
                    <span className="font-semibold text-amber-200 shrink-0">Đáp án chuẩn:</span>
                    <span className="font-bold text-emerald-300">
                      {(() => {
                        if (adminQuestionData.options && Array.isArray(adminQuestionData.options)) {
                          const correctOpts = adminQuestionData.options.filter((o: any) => o.isCorrect);
                          if (correctOpts.length > 0) return correctOpts.map((o: any) => o.text).join(", ");
                        }
                        if (adminQuestionData.answer) {
                          return Array.isArray(adminQuestionData.answer)
                            ? adminQuestionData.answer.join(", ")
                            : String(adminQuestionData.answer);
                        }
                        return "Chưa có đáp án cấu hình";
                      })()}
                    </span>
                  </div>
                  {(adminQuestionData.explanation || currentQuestion.question.hint) && (
                    <div className="flex items-start gap-1.5">
                      <span className="font-semibold text-amber-200 shrink-0">💡 Giải thích MC:</span>
                      <span className="text-amber-100/90 leading-relaxed text-[11px]">
                        {adminQuestionData.explanation || currentQuestion.question.hint}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Target Team Selection */}
            <div>
              <label className="block text-[11px] font-bold text-slate-400 mb-1.5">
                1. Chọn đội để MC nộp đáp án:
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                {(roomState?.teams || []).map((t) => {
                  const isTarget = (directAnswerTargetTeamId || currentTeam?.id) === t.id;
                  const chosenOpt = teamSelectedAnswers[t.id];
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setDirectAnswerTargetTeamId(t.id)}
                      className={`p-2 rounded-xl text-left border transition flex flex-col gap-0.5 cursor-pointer ${
                        isTarget
                          ? "bg-purple-600/40 border-purple-400 ring-2 ring-purple-400/50"
                          : "glass border-white/10 hover:border-white/30 text-slate-300"
                      }`}
                    >
                      <div className="flex items-center gap-1.5">
                        <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: t.color }} />
                        <span className="font-bold text-xs truncate text-white">{t.name}</span>
                      </div>
                      <div className="flex items-center justify-between text-[10px]">
                        <span className="text-cyan-300 font-mono">{t.score}đ</span>
                        {chosenOpt && (
                          <span className="font-black text-amber-300 px-1 rounded bg-amber-500/20">
                            [{chosenOpt}]
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Option Selection */}
            <div>
              <label className="block text-[11px] font-bold text-slate-400 mb-1.5">
                2. Bấm chọn phương án cho đội được chọn:
              </label>
              {currentQuestion?.question.options ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {currentQuestion.question.options.map((opt, i) => {
                    const activeTeamId = directAnswerTargetTeamId || currentTeam?.id || roomState?.teams[0]?.id || "";
                    const isSelected = teamSelectedAnswers[activeTeamId] === opt.id;
                    const labels = ["A", "B", "C", "D", "E", "F"];
                    const isCheatCorrect = Boolean(
                      adminQuestionData?.questionId === currentQuestion.question.id && (
                        adminQuestionData?.options?.some((o: any) => o.id === opt.id && o.isCorrect) ||
                        adminQuestionData?.answer === opt.id ||
                        (Array.isArray(adminQuestionData?.answer) && adminQuestionData.answer.includes(opt.id))
                      )
                    );

                    let btnStyle = "glass border-white/15 hover:border-purple-400 hover:bg-white/5 text-white";
                    if (isSelected) {
                      btnStyle = "bg-emerald-500/20 border-emerald-400 text-emerald-300 ring-1 ring-emerald-400 shadow-md";
                    } else if (isCheatCorrect) {
                      btnStyle = "border-amber-500/50 bg-amber-500/10 text-amber-200 hover:border-amber-400";
                    }

                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => handleAdminSubmitDirectAnswer(activeTeamId, opt.id)}
                        className={`p-3 rounded-2xl border text-left transition flex items-center gap-2.5 cursor-pointer active:scale-95 ${btnStyle}`}
                      >
                        <span className={`w-6 h-6 rounded-lg flex items-center justify-center font-black text-xs shrink-0 ${
                          isSelected
                            ? "bg-emerald-500 text-black"
                            : isCheatCorrect
                            ? "bg-amber-400 text-black font-black"
                            : "bg-white/10 text-cyan-300"
                        }`}>
                          {labels[i] || i + 1}
                        </span>
                        <span className="text-xs font-medium flex-1 truncate">{opt.text}</span>
                        {isSelected && <span className="text-emerald-400 text-xs font-bold shrink-0">✓ Đã nộp</span>}
                        {isCheatCorrect && !isSelected && (
                          <span className="px-1.5 py-0.5 rounded bg-amber-400 text-black text-[10px] font-black uppercase tracking-wider shrink-0">
                            🔑 Chuẩn
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <p className="text-xs text-slate-400 text-center py-4 glass rounded-xl">
                  Câu hỏi này không có các lựa chọn A/B/C/D trắc nghiệm.
                </p>
              )}
            </div>

            <div className="flex justify-between items-center pt-2 border-t border-white/10">
              <span className="text-[11px] text-slate-400">
                💡 MC có thể chọn nhiều đội lần lượt mà không cần tắt hộp thoại.
              </span>
              <button
                type="button"
                onClick={() => setShowDirectAnswerModal(false)}
                className="px-4 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-bold text-xs transition"
              >
                Xong
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Tie-Breaker (Sudden Death) Overlay ───────────────────────────── */}
      {sandboxTieBreaker && (
        <TieBreakerOverlay
          role="ADMIN"
          tieBreaker={sandboxTieBreaker}
          playerTeamId={activeTeamIdRef.current || stableTeams[activeTeamIndex]?.id}
          onClose={() => setSandboxTieBreaker(null)}
          onBuzz={() => {
            const currentTId = activeTeamIdRef.current || stableTeams[activeTeamIndex]?.id || stableTeams[0]?.id;
            const currentT = stableTeams.find((t) => t.id === currentTId) || stableTeams[0];
            setSandboxTieBreaker((prev) => {
              if (!prev) return null;
              return {
                ...prev,
                status: "BUZZER_LOCKED",
                buzzedTeamId: currentT.id,
                buzzedTeamName: currentT.name,
                buzzedTeamColor: currentT.color || "#6366f1",
              };
            });
            addLog(`🔔 [Tie-Breaker] Đội ${currentT.name} đã bấm chuông giành quyền!`);
          }}
          onAnswer={(optionId) => {
            setSandboxTieBreaker((prev) => {
              if (!prev || !prev.currentQuestion) return null;
              const isCorrect = prev.currentQuestion.correctOptionId === optionId;
              if (isCorrect) {
                const champName = prev.buzzedTeamName || prev.tiedTeams[0]?.name || "Quán Quân";
                const champId = prev.buzzedTeamId || prev.tiedTeams[0]?.id;
                addLog(`🎉 [Tie-Breaker] Đội ${champName} trả lời chính xác -> ĐOẠT NGÔI QUÁN QUÂN!`);
                return {
                  ...prev,
                  status: "COMPLETED",
                  championTeamId: champId,
                  championTeamName: champName,
                };
              } else {
                addLog(`❌ [Tie-Breaker] ${prev.buzzedTeamName || "Đội"} trả lời sai câu hỏi phụ.`);
                const newAttempted = [...prev.attemptedTeamIds, prev.buzzedTeamId!].filter(Boolean);
                if (newAttempted.length >= prev.tiedTeams.length) {
                  if (prev.questionIndex + 1 < prev.maxQuestions) {
                    const nextIdx = prev.questionIndex + 1;
                    return {
                      ...prev,
                      status: "QUESTION_ACTIVE",
                      questionIndex: nextIdx,
                      currentQuestion: prev.questions?.[nextIdx],
                      buzzedTeamId: undefined,
                      buzzedTeamName: undefined,
                      buzzedTeamColor: undefined,
                      attemptedTeamIds: [],
                    };
                  } else {
                    return {
                      ...prev,
                      status: "LUCKY_DRAW",
                      luckyDraw: {
                        envelopes: [
                          { id: 1, isOpened: false, isChampion: false },
                          { id: 2, isOpened: false, isChampion: true },
                          { id: 3, isOpened: false, isChampion: false },
                        ],
                      },
                    };
                  }
                }
                return {
                  ...prev,
                  status: "QUESTION_ACTIVE",
                  buzzedTeamId: undefined,
                  buzzedTeamName: undefined,
                  buzzedTeamColor: undefined,
                  attemptedTeamIds: newAttempted,
                };
              }
            });
          }}
          onLuckyPick={(envId) => {
            setSandboxTieBreaker((prev) => {
              if (!prev || !prev.luckyDraw) return null;
              const currentTId = activeTeamIdRef.current || stableTeams[activeTeamIndex]?.id || stableTeams[0]?.id;
              const currentT = stableTeams.find((t) => t.id === currentTId) || stableTeams[0];
              const updatedEnvelopes = prev.luckyDraw.envelopes.map((env) =>
                env.id === envId
                  ? { ...env, isOpened: true, pickedByTeamId: currentT.id, pickedByTeamName: currentT.name }
                  : env
              );
              const chosen = updatedEnvelopes.find((e) => e.id === envId);
              if (chosen?.isChampion) {
                addLog(`👑 [Tie-Breaker Bốc thăm] Đội ${currentT.name} bốc trúng Vương Miện Quán Quân!`);
                return {
                  ...prev,
                  status: "COMPLETED",
                  championTeamId: currentT.id,
                  championTeamName: currentT.name,
                  luckyDraw: { envelopes: updatedEnvelopes },
                };
              } else {
                const otherT = prev.tiedTeams.find((t) => t.id !== currentT.id) || prev.tiedTeams[0];
                addLog(`🥈 [Tie-Breaker Bốc thăm] Đội ${currentT.name} bốc Á Quân. Quán Quân thuộc về ${otherT.name}!`);
                return {
                  ...prev,
                  status: "COMPLETED",
                  championTeamId: otherT.id,
                  championTeamName: otherT.name,
                  luckyDraw: { envelopes: updatedEnvelopes },
                };
              }
            });
          }}
          onAdminAction={(action, winnerTeamId) => {
            if (adminSocketRef.current?.connected && code) {
              adminSocketRef.current.emit("admin:tie_breaker:advance" as any, { code, action, winnerTeamId });
            }
            if (action === "NEXT_QUESTION") {
              setSandboxTieBreaker((prev) => {
                if (!prev) return null;
                const nextIdx = prev.questionIndex + 1;
                if (nextIdx < prev.maxQuestions) {
                  return {
                    ...prev,
                    status: "QUESTION_ACTIVE",
                    questionIndex: nextIdx,
                    currentQuestion: prev.questions?.[nextIdx],
                    buzzedTeamId: undefined,
                    buzzedTeamName: undefined,
                    buzzedTeamColor: undefined,
                    attemptedTeamIds: [],
                  };
                } else {
                  return {
                    ...prev,
                    status: "LUCKY_DRAW",
                    luckyDraw: {
                      envelopes: [
                        { id: 1, isOpened: false, isChampion: false },
                        { id: 2, isOpened: false, isChampion: true },
                        { id: 3, isOpened: false, isChampion: false },
                      ],
                    },
                  };
                }
              });
            } else if (action === "START_LUCKY_DRAW") {
              setSandboxTieBreaker((prev) => {
                if (!prev) return null;
                return {
                  ...prev,
                  status: "LUCKY_DRAW",
                  luckyDraw: {
                    envelopes: [
                      { id: 1, isOpened: false, isChampion: false },
                      { id: 2, isOpened: false, isChampion: true },
                      { id: 3, isOpened: false, isChampion: false },
                    ],
                  },
                };
              });
            } else if (action === "FORCE_CHAMPION") {
              setSandboxTieBreaker((prev) => {
                if (!prev) return null;
                const target = prev.tiedTeams.find((t) => t.id === winnerTeamId) || prev.tiedTeams[0];
                return {
                  ...prev,
                  status: "COMPLETED",
                  championTeamId: target.id,
                  championTeamName: target.name,
                };
              });
            }
          }}
        />
      )}

      {/* ── Modal: Cài đặt chữ hiển thị tạm thời trên bảng ô chữ Chiếc Nón Kỳ Diệu ── */}
      {showSandboxTempTextModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fade-in">
          <div className="w-full max-w-lg p-5 rounded-2xl bg-[#121829] border-2 border-purple-400/60 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-white/10 pb-2.5">
              <div className="flex items-center gap-2">
                <span className="text-2xl">✍️</span>
                <div>
                  <h4 className="font-black text-base text-purple-300">
                    CÀI ĐẶT CHỮ HIỂN THỊ TẠM THỜI (SANDBOX)
                  </h4>
                  <p className="text-[11px] text-slate-300">
                    Chỉ có hiệu lực giữa 2 thời điểm: sau khi giải xong ô chữ vòng hiện tại và trước khi mở ô chữ vòng kế tiếp
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowSandboxTempTextModal(false)}
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-slate-300 flex items-center justify-center cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-bold text-slate-300 mb-1">
                  Nội dung hiển thị (tối đa 56 ký tự):
                </label>
                <textarea
                  value={sandboxTempTextInput}
                  onChange={(e) => setSandboxTempTextInput(e.target.value.toUpperCase().slice(0, 56))}
                  rows={2}
                  placeholder="Nhập nội dung cần hiển thị trên bảng ô chữ..."
                  className="w-full p-3 rounded-xl bg-slate-900 border border-purple-500/40 text-purple-200 font-black tracking-wider text-sm focus:outline-none focus:border-purple-400 resize-none uppercase"
                />
                <div className="flex justify-between items-center text-[10px] text-slate-400 mt-1">
                  <span>
                    Độ dài: <strong className="text-purple-300">{sandboxTempTextInput.length}/56</strong> ký tự
                  </span>
                  <span>
                    Tự động căn đều trên khung 14 cột × 4 hàng
                  </span>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-400 mb-1.5">
                  Mẫu thông điệp có sẵn:
                </label>
                <div className="grid grid-cols-2 gap-1.5">
                  {[
                    "CHÚC MỪNG CHIẾN THẮNG",
                    "VÒNG TIẾP THEO SẮP BẮT ĐẦU",
                    "GIẢI LAO NGHỈ TAY",
                    "XIN CẢM ƠN NHÀ TÀI TRỢ",
                  ].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setSandboxTempTextInput(preset)}
                      className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-purple-900/40 border border-white/10 hover:border-purple-400/50 text-slate-200 hover:text-purple-200 text-xs font-semibold text-left transition truncate cursor-pointer"
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between border-t border-white/10 pt-3">
              <div>
                {roomState?.magicWheelState?.temporaryDisplayActive && (
                  <button
                    type="button"
                    onClick={() => {
                      handleMagicWheelClearTempText();
                      setShowSandboxTempTextModal(false);
                    }}
                    className="px-3 py-1.5 rounded-xl bg-rose-600/30 hover:bg-rose-600/50 border border-rose-400/50 text-rose-200 text-xs font-bold transition cursor-pointer"
                  >
                    🗑️ Xóa chữ trên bảng
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowSandboxTempTextModal(false)}
                  className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 text-slate-300 text-xs font-bold transition cursor-pointer"
                >
                  Đóng
                </button>
                <button
                  type="button"
                  disabled={!sandboxTempTextInput.trim()}
                  onClick={() => {
                    if (!sandboxTempTextInput.trim()) return;
                    handleMagicWheelSetTempText(sandboxTempTextInput.trim());
                    setShowSandboxTempTextModal(false);
                  }}
                  className={`px-4 py-1.5 rounded-xl text-xs font-black shadow-lg transition cursor-pointer ${
                    sandboxTempTextInput.trim()
                      ? "bg-gradient-to-r from-purple-600 to-indigo-600 text-white hover:brightness-110 active:scale-95"
                      : "bg-slate-700 text-slate-400 opacity-50 cursor-not-allowed"
                  }`}
                >
                  ✨ Hiển thị lên bảng
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── Game Mode Rules Modal ─────────────────────────────────────────── */}
      <GameModeRulesModal
        mode={roomState?.mode || selectedMode}
        isOpen={showRulesModal}
        onClose={() => setShowRulesModal(false)}
      />

      {/* ── Olympia TTS Script Manager Modal ───────────────────────────────── */}
      <TtsManagerModal
        isOpen={showTtsManagerModal}
        onClose={() => setShowTtsManagerModal(false)}
        currentScripts={olympiaState?.customTtsScripts}
        onSave={(updated) => sendOlympiaAction("tts:updateScripts", { scripts: updated })}
        onReset={() => sendOlympiaAction("tts:resetScripts")}
      />

      {/* ── Modal: Chọn & Đổi mùa thi đấu Olympia (O13 - O27) ── */}
      {showOlympiaSeasonModal && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center p-3 sm:p-4 bg-black/80 backdrop-blur-sm animate-fade-in"
          onClick={() => setShowOlympiaSeasonModal(false)}
        >
          <div
            className="w-full max-w-lg max-h-[88vh] overflow-y-auto rounded-2xl border-2 border-amber-400/60 bg-[#0f172a] shadow-2xl p-5 flex flex-col gap-4 text-xs"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-white/10 pb-2.5">
              <div className="flex items-center gap-2">
                <span className="text-2xl">🏔️</span>
                <div>
                  <h4 className="font-black text-base text-amber-300 uppercase tracking-wide">
                    Đổi Mùa Thi Đấu Olympia
                  </h4>
                  <p className="text-[11px] text-slate-300">
                    Hot-reload thể thức và bộ luật thi đấu ngay trong phòng (O13 - O27)
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowOlympiaSeasonModal(false)}
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-slate-300 flex items-center justify-center cursor-pointer transition"
              >
                ✕
              </button>
            </div>

            <div className="space-y-3">
              <p className="text-xs text-slate-300">
                Mùa thi hiện tại:{" "}
                <strong className="text-amber-300">
                  {RULESET_YEAR_BUTTONS.find((b) => b.id === (olympiaState?.rulesetId || (roomState?.config as any)?.olympia?.rulesetId || olympiaRulesetId))?.fullTitle || `Olympia ${olympiaRulesetId}`}
                </strong>
              </p>
              <div className="grid grid-cols-3 sm:grid-cols-3 gap-2 pt-1">
                {RULESET_YEAR_BUTTONS.map((btnItem) => {
                  const currentId = olympiaState?.rulesetId || (roomState?.config as any)?.olympia?.rulesetId || olympiaRulesetId;
                  const active = currentId === btnItem.id;
                  return (
                    <button
                      key={btnItem.id}
                      type="button"
                      onClick={() => handleSelectOlympiaRuleset(btnItem.id)}
                      className={`p-2.5 rounded-xl border text-left font-bold transition cursor-pointer flex flex-col justify-between gap-1 ${
                        active
                          ? "border-amber-400 bg-amber-400/25 text-amber-200 shadow-[0_0_12px_rgba(245,158,11,0.3)] ring-1 ring-amber-400"
                          : "border-white/10 bg-white/5 text-slate-200 hover:bg-white/10 hover:border-amber-400/40"
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-black text-sm text-amber-300">Mùa {btnItem.numberLabel}</span>
                        {active && <span className="text-xs text-emerald-400 font-bold">✓ Đang chọn</span>}
                      </div>
                      <span className="text-[11px] text-slate-300 line-clamp-1">{btnItem.fullTitle}</span>
                    </button>
                  );
                })}
              </div>
              {(olympiaState?.rulesetId || (roomState?.config as any)?.olympia?.rulesetId || olympiaRulesetId) === "O22" && (
                <div className="rounded-xl border border-amber-500/40 bg-amber-950/35 p-3 space-y-2">
                  <div className="flex items-center justify-between flex-wrap gap-1">
                    <span className="text-xs font-black text-amber-300 uppercase">⚡ Chọn Quý / Luật Olympia 22 (toàn cuộc thi):</span>
                    <span className="text-[11px] text-amber-200/90">
                      {(() => {
                        const qVal = olympiaState?.o22Quarter ?? olympiaO22Quarter;
                        return qVal === 1
                          ? "KĐ 30-60-90s · Sai khóa câu sau · VĐ 2 câu (20/40đ)"
                          : qVal === 2
                          ? "KĐ 60-60-90s · Sai khóa câu sau · VĐ 3 câu (20/30đ)"
                          : "KĐ 60-60-90s · Sai trừ 5đ không khóa · VĐ 3 câu (20/30đ)";
                      })()}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {([
                      { q: 1 as const, label: "⚡ Quý 1 (30s · 20/40đ)" },
                      { q: 2 as const, label: "⏱️ Quý 2 (60s · 20/30đ)" },
                      { q: 3 as const, label: "🎯 Quý 3-CKN (-5đ)" },
                    ]).map((opt) => {
                      const qVal = olympiaState?.o22Quarter ?? olympiaO22Quarter;
                      const isActiveQ = qVal === opt.q;
                      return (
                        <button
                          key={opt.q}
                          type="button"
                          onClick={() => handleSelectOlympiaO22Quarter(opt.q, true)}
                          className={`py-2 px-2 rounded-lg border text-xs font-black transition cursor-pointer ${
                            isActiveQ
                              ? "bg-amber-400 text-slate-950 border-amber-300 shadow"
                              : "bg-white/5 text-slate-300 border-white/15 hover:bg-white/10"
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
              <div className="pt-2 text-[11px] text-amber-400/80 italic">
                * Thể thức thi đấu sẽ được cập nhật trực tiếp trên toàn bộ máy chủ và các màn hình mà không bị thoát phòng.
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── Global Settings Modal ─────────────────────────────────────────── */}
      
      {/* ── Global/Room Settings Modal (Accessible anytime) ── */}
      {showSettingsDropdown && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center p-3 sm:p-4 bg-black/75 backdrop-blur-sm animate-fade-in"
          onClick={() => setShowSettingsDropdown(false)}
        >
          <div
            className="w-full max-w-lg max-h-[88vh] overflow-y-auto rounded-2xl glass border border-white/20 bg-[#151728]/98 shadow-2xl p-4 flex flex-col gap-3 text-xs"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-white/10 pb-2 mb-1">
              <span className="font-black text-white text-sm flex items-center gap-2">
                <span>⚙️</span>
                <span>Cài đặt phòng thi — {roomState?.mode || selectedMode}</span>
              </span>
              <button
                type="button"
                onClick={() => setShowSettingsDropdown(false)}
                className="w-7 h-7 rounded-full bg-white/10 hover:bg-white/20 text-slate-300 flex items-center justify-center cursor-pointer transition text-xs font-bold"
              >
                ✕
              </button>
            </div>

            {/* If room is running, show full room settings */}
            {roomState ? (
              <>
                {/* 🏔️ Olympia Ruleset Configuration in Running Room */}
                {roomState.mode === "OLYMPIA" && (
                  <div className="p-3 rounded-xl bg-gradient-to-r from-amber-950/60 to-yellow-950/40 border border-amber-500/40 space-y-2 mb-2 shadow-inner">
                    <div className="flex items-center justify-between">
                      <span className="font-black text-amber-300 text-xs flex items-center gap-1">
                        <span>🏔️</span>
                        <span>MÙA THI ĐẤU OLYMPIA</span>
                      </span>
                      <span className="text-[10px] text-amber-300 font-bold bg-amber-500/20 px-2 py-0.5 rounded border border-amber-500/30">
                        {RULESET_YEAR_BUTTONS.find((b) => b.id === (olympiaState?.rulesetId || (roomState.config as any)?.olympia?.rulesetId || olympiaRulesetId))?.fullTitle || `Mùa ${olympiaRulesetId}`}
                      </span>
                    </div>
                    <p className="text-[10px] text-slate-300">
                      Phòng thi Olympia hiện tại đang sử dụng bộ luật: <strong className="text-amber-300">{RULESET_YEAR_BUTTONS.find((b) => b.id === (olympiaState?.rulesetId || (roomState.config as any)?.olympia?.rulesetId || olympiaRulesetId))?.fullTitle}</strong>.
                    </p>
                    <div className="grid grid-cols-5 sm:grid-cols-9 gap-1 pt-1">
                      {RULESET_YEAR_BUTTONS.map((btnItem) => {
                        const active = (olympiaState?.rulesetId || (roomState.config as any)?.olympia?.rulesetId || olympiaRulesetId) === btnItem.id;
                        return (
                          <button
                            key={btnItem.id}
                            type="button"
                            title={btnItem.fullTitle}
                            onClick={() => {
                              handleSelectOlympiaRuleset(btnItem.id);
                              if (btnItem.id !== "O22") setShowSettingsDropdown(false);
                            }}
                            className={`py-1.5 px-1 rounded-lg border text-center font-black text-xs transition cursor-pointer ${
                              active
                                ? "border-amber-400 bg-amber-400/30 text-amber-300 shadow ring-1 ring-amber-400"
                                : "border-white/10 bg-white/5 text-slate-300 hover:bg-white/10"
                            }`}
                          >
                            {btnItem.numberLabel}
                          </button>
                        );
                      })}
                    </div>
                    {(olympiaState?.rulesetId || (roomState.config as any)?.olympia?.rulesetId || olympiaRulesetId) === "O22" && (
                      <div className="pt-2 border-t border-amber-500/30 space-y-1.5">
                        <div className="text-[10px] font-black text-amber-300 uppercase">⚡ Chọn Quý / Luật Olympia 22:</div>
                        <div className="grid grid-cols-3 gap-1">
                          {([
                            { q: 1 as const, label: "Q1 (30s · 20/40đ)" },
                            { q: 2 as const, label: "Q2 (60s · 20/30đ)" },
                            { q: 3 as const, label: "Q3-CKN (-5đ)" },
                          ]).map((opt) => {
                            const activeQ = (olympiaState?.o22Quarter ?? olympiaO22Quarter) === opt.q;
                            return (
                              <button
                                key={opt.q}
                                type="button"
                                onClick={() => {
                                  handleSelectOlympiaO22Quarter(opt.q);
                                  setShowSettingsDropdown(false);
                                }}
                                className={`py-1 px-1.5 rounded-lg border text-[10px] font-black transition cursor-pointer ${
                                  activeQ
                                    ? "bg-amber-400 text-slate-950 border-amber-300"
                                    : "bg-white/5 text-slate-300 border-white/10 hover:bg-white/10"
                                }`}
                              >
                                {opt.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                    <span className="text-[9px] text-amber-400 block italic">
                      * Nhấn vào một mùa để chuyển đổi thể thức thi đấu ngay tại chỗ mà không bị thoát phòng.
                    </span>

                    {/* 🏆 Kiểu Tổng Kết Điểm (Summary Mode) */}
                    <div className="pt-2 border-t border-amber-500/30 space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="font-black text-amber-300 text-[11px] flex items-center gap-1">
                          <span>🏆</span>
                          <span>KIỂU TỔNG KẾT ĐIỂM (SUMMARY)</span>
                        </span>
                        <span className="text-[10px] text-amber-300 font-bold bg-amber-500/20 px-2 py-0.5 rounded border border-amber-500/30">
                          {(olympiaState?.summaryMode ?? "cinematic_o27") === "cinematic_o27" ? "Kiểu mới O27" : "Đồ họa truyền thống"}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-1.5 p-1 rounded-lg bg-black/50 border border-white/10">
                        <button
                          type="button"
                          onClick={() => {
                            sendOlympiaAction("summary:setMode", { mode: "cinematic_o27" });
                          }}
                          className={`py-1.5 px-2 rounded-md font-black text-[11px] flex items-center justify-center gap-1 transition cursor-pointer ${
                            (olympiaState?.summaryMode ?? "cinematic_o27") === "cinematic_o27"
                              ? "bg-gradient-to-r from-amber-600 to-yellow-600 text-slate-950 font-black shadow-md border border-amber-400"
                              : "text-slate-400 hover:text-white"
                          }`}
                        >
                          <span>🎥</span>
                          <span>Kiểu mới O27 (Cận cảnh 3D)</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            sendOlympiaAction("summary:setMode", { mode: "graphic" });
                          }}
                          className={`py-1.5 px-2 rounded-md font-black text-[11px] flex items-center justify-center gap-1 transition cursor-pointer ${
                            olympiaState?.summaryMode === "graphic"
                              ? "bg-gradient-to-r from-amber-600 to-yellow-600 text-slate-950 font-black shadow-md border border-amber-400"
                              : "text-slate-400 hover:text-white"
                          }`}
                        >
                          <span>📊</span>
                          <span>Đồ họa (Bảng điểm 2D)</span>
                        </button>
                      </div>
                      <p className="text-[10px] text-slate-300 leading-normal">
                        {(olympiaState?.summaryMode ?? "cinematic_o27") === "cinematic_o27"
                          ? "• Kiểu mới O27: Máy quay tự động cận cảnh từng thí sinh từ điểm thấp nhất đến cao nhất (0.75x -> 1.25x), dừng ngắm rồi chuyển tiếp."
                          : "• Đồ họa truyền thống: Chuyển về toàn cảnh CAM 10 và hiện bảng đồ họa xếp hạng toàn màn hình."}
                      </p>
                    </div>
                  </div>
                )}
                      

                      {/* 🎡 Magic Wheel Edition & Rules Configuration */}
                      {roomState.mode === "MAGIC_WHEEL" && (() => {
                        const isMagicWheelLocked = roomState.status !== "LOBBY" || Boolean(matchStarting);
                        return (
                          <div className="p-2.5 rounded-xl bg-purple-950/40 border border-purple-500/30 space-y-2 mb-1">
                            <div className="flex items-center justify-between">
                              <span className="font-black text-amber-300 text-[11px] flex items-center gap-1">
                                <span>🎡</span>
                                <span>PHIÊN BẢN LUẬT CHƠI</span>
                              </span>
                              <span className="text-[10px] text-purple-300 font-bold">
                                {roomState.magicWheelState?.edition === "ENGLISH" ? "English" : "Tiếng Việt"}
                              </span>
                            </div>

                            {isMagicWheelLocked && (
                              <div className="text-[10px] text-amber-300 font-bold bg-amber-500/10 border border-amber-500/30 px-2 py-1 rounded">
                                🔒 Đã khóa: Chỉ được đổi thể lệ/ngôn ngữ trước khi bấm đếm 5s khởi động!
                              </div>
                            )}

                            {/* Edition Segmented Switch */}
                            <div className="grid grid-cols-2 gap-1.5 p-1 rounded-lg bg-black/50 border border-white/10">
                              <button
                                type="button"
                                disabled={isMagicWheelLocked}
                                onClick={() => handleToggleMagicWheelEdition("VIETNAMESE")}
                                className={`py-1.5 px-2 rounded-md font-black text-[11px] flex items-center justify-center gap-1 transition ${
                                  isMagicWheelLocked ? "opacity-40 cursor-not-allowed" : "cursor-pointer"
                                } ${
                                  (roomState.magicWheelState?.edition || (roomState.config as any)?.magicWheelEdition || "VIETNAMESE") === "VIETNAMESE"
                                    ? "bg-gradient-to-r from-red-600 to-amber-600 text-white shadow-md border border-amber-400"
                                    : "text-slate-400 hover:text-white"
                                }`}
                              >
                                <span>🇻🇳</span>
                                <span>Tiếng Việt</span>
                              </button>
                              <button
                                type="button"
                                disabled={isMagicWheelLocked}
                                onClick={() => handleToggleMagicWheelEdition("ENGLISH")}
                                className={`py-1.5 px-2 rounded-md font-black text-[11px] flex items-center justify-center gap-1 transition ${
                                  isMagicWheelLocked ? "opacity-40 cursor-not-allowed" : "cursor-pointer"
                                } ${
                                  (roomState.magicWheelState?.edition || (roomState.config as any)?.magicWheelEdition) === "ENGLISH"
                                    ? "bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-md border border-cyan-400"
                                    : "text-slate-400 hover:text-white"
                                }`}
                              >
                                <span>🇺🇸</span>
                                <span>English</span>
                              </button>
                            </div>

                            {/* Rule differences description */}
                            <div className="text-[10px] text-slate-300 leading-relaxed bg-black/30 p-2 rounded-lg border border-white/5 space-y-1">
                              {(roomState.magicWheelState?.edition || "VIETNAMESE") === "VIETNAMESE" ? (
                                <>
                                  <p className="text-amber-200 font-bold">• Luật Tiếng Việt:</p>
                                  <p className="text-slate-300">29 chữ cái, quay được cả nguyên âm & phụ âm. Có ô Thêm Lượt riêng trên nón (dùng lượt thêm vẫn được Đoán ô chữ hoặc Quay tiếp). Đoán sai 3 lần hoặc giải sai từ khóa bị <strong className="text-rose-400">LOẠI KHỎI VÒNG</strong>. Vòng 3 bắt buộc mở hết tất cả chữ cái. Giải ô chữ chuẩn dấu tiếng Việt.</p>
                                </>
                              ) : (
                                <>
                                  <p className="text-cyan-200 font-bold">• Luật Tiếng Anh (Wheel of Fortune):</p>
                                  <p className="text-slate-300">26 chữ cái (A-Z), quay chỉ đoán phụ âm, mua nguyên âm 250đ. Thẻ Free Spin đặt trên ô $500, khi dùng thẻ Free Spin bắt buộc phải quay nón (chưa được đoán ô chữ ngay). Báo No more consonants khi hết phụ âm. Đoán/giải sai <strong className="text-emerald-400">CHỈ MẤT LƯỢT</strong> (không bị loại, giữ điểm vòng). Vòng ĐB mở sẵn R,S,T,L,N,E.</p>
                                </>
                              )}
                            </div>

                            {/* English Preset Selection (When English is selected) */}
                            {roomState.magicWheelState?.edition === "ENGLISH" && (
                              <div className="space-y-1 pt-1 border-t border-white/10">
                                <span className="text-cyan-300 text-[10px] font-bold block">Gói đề mẫu tiếng Anh (Thematic Preset):</span>
                                <div className="grid grid-cols-2 gap-1 text-[10px]">
                                  {[
                                    { id: "SET_1", label: "🇻🇳 Vietnam Heritage" },
                                    { id: "SET_2", label: "🗽 Global Wonders" },
                                    { id: "SET_3", label: "🥠 Classic Idioms" },
                                    { id: "RANDOM_MIX", label: "🎲 Trộn ngẫu nhiên" },
                                  ].map((p) => {
                                    const isCur = (roomState.magicWheelState?.englishPreset || "RANDOM_MIX") === p.id;
                                    return (
                                      <button
                                        key={p.id}
                                        type="button"
                                        disabled={isMagicWheelLocked}
                                        onClick={() => {
                                          if (isMagicWheelLocked) return;
                                          if (adminSocketRef.current?.connected) {
                                            adminSocketRef.current.emit("admin:magic_wheel:set_english_preset" as any, { preset: p.id });
                                            adminSocketRef.current.emit("magic_wheel:set_english_preset" as any, { preset: p.id });
                                          }
                                          window.postMessage({ type: "MAGIC_WHEEL_SET_ENGLISH_PRESET", preset: p.id }, "*");
                                          addLog(`⚙️ Đã chọn gói đề tiếng Anh: ${p.label}`);
                                        }}
                                        className={`py-1 px-1.5 rounded text-left truncate font-bold border transition ${
                                          isMagicWheelLocked ? "opacity-40 cursor-not-allowed" : "cursor-pointer"
                                        } ${
                                          isCur
                                            ? "bg-cyan-600/40 border-cyan-400 text-cyan-200"
                                            : "glass border-white/10 text-slate-400 hover:text-white"
                                        }`}
                                      >
                                        {p.label}
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>
                            )}

                          {/* Blackout Guessed Letters Toggle */}
                          <div className="flex items-center justify-between gap-2 pt-1 border-t border-white/10">
                            <div>
                              <span className="text-slate-300 block text-[11px]">Bôi đen chữ cái đã đoán</span>
                              <span className="text-[9px] text-slate-400">
                                {roomState.magicWheelState?.blackoutGuessedLetters === false
                                  ? "Giữ sáng phím, cảnh báo khi click lại"
                                  : "Gạch mờ phím chữ đã đoán"}
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                const curVal = roomState.magicWheelState?.blackoutGuessedLetters !== false;
                                const nextVal = !curVal;
                                if (adminSocketRef.current?.connected) {
                                  adminSocketRef.current.emit("admin:magic_wheel:set_blackout_guessed" as any, { enabled: nextVal });
                                  adminSocketRef.current.emit("magic_wheel:set_blackout_guessed" as any, { enabled: nextVal });
                                }
                                window.postMessage({ type: "MAGIC_WHEEL_SET_BLACKOUT_GUESSED", enabled: nextVal }, "*");
                                addLog(`⚙️ Bôi đen chữ đã đoán: ${nextVal ? "BẬT" : "TẮT"}`);
                              }}
                              className={`px-2 py-0.5 rounded font-bold text-[10px] border transition cursor-pointer ${
                                roomState.magicWheelState?.blackoutGuessedLetters === false
                                  ? "bg-slate-700 border-slate-500 text-slate-300"
                                  : "bg-emerald-600 border-emerald-400 text-white"
                              }`}
                            >
                              {roomState.magicWheelState?.blackoutGuessedLetters === false ? "TẮT" : "BẬT"}
                            </button>
                          </div>
                        </div>
                      );
                    })()}

                      {/* Penalty for wrong */}
                      <label className="flex items-center justify-between cursor-pointer gap-2">
                        <span className="text-slate-300">Trừ điểm khi sai</span>
                        <button
                          type="button"
                          onClick={() => updateConfig("penaltyForWrong", !roomState.config.penaltyForWrong)}
                          className={`w-10 h-5 rounded-full border transition-all relative ${roomState.config.penaltyForWrong ? "bg-red-500 border-red-400" : "bg-slate-700 border-slate-500"}`}
                        >
                          <span className={`absolute top-0.5 w-4 h-4 rounded-full bg-white shadow transition-all ${roomState.config.penaltyForWrong ? "left-5" : "left-0.5"}`} />
                        </button>
                      </label>

                      {/* Time bonus */}
                      <label className="flex items-center justify-between cursor-pointer gap-2">
                        <span className="text-slate-300">Bonus thời gian còn lại</span>
                        <button
                          type="button"
                          onClick={() => updateConfig("timeBonusEnabled", !roomState.config.timeBonusEnabled)}
                          className={`w-10 h-5 rounded-full border transition-all relative ${roomState.config.timeBonusEnabled ? "bg-emerald-500 border-emerald-400" : "bg-slate-700 border-slate-500"}`}
                        >
                          <span className={`absolute top-0.5 w-4 h-4 rounded-full bg-white shadow transition-all ${roomState.config.timeBonusEnabled ? "left-5" : "left-0.5"}`} />
                        </button>
                      </label>

                      {/* Answer submission mode */}
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-slate-300">Chế độ trả lời</span>
                        <select
                          value={roomState.config.answerSubmissionMode || "ALLOW_CHANGE"}
                          onChange={(e) => updateConfig("answerSubmissionMode", e.target.value as any)}
                          className="px-2 py-0.5 rounded-lg glass border border-white/20 text-white text-[11px] bg-[#0f0f1a] focus:outline-none"
                        >
                          <option value="ALLOW_CHANGE">Cho phép đổi</option>
                          <option value="SINGLE_SUBMIT">Bấm 1 lần duy nhất</option>
                        </select>
                      </div>

                      {/* Auto-timer (duplicate for settings panel) */}
                      <label className="flex items-center justify-between cursor-pointer gap-2">
                        <span className="text-slate-300">Đếm ngược tự động</span>
                        <button
                          type="button"
                          onClick={() => updateConfig("autoTimerStart", !roomState.config.autoTimerStart)}
                          className={`w-10 h-5 rounded-full border transition-all relative ${roomState.config.autoTimerStart ? "bg-cyan-500 border-cyan-400" : "bg-slate-700 border-slate-500"}`}
                        >
                          <span className={`absolute top-0.5 w-4 h-4 rounded-full bg-white shadow transition-all ${roomState.config.autoTimerStart ? "left-5" : "left-0.5"}`} />
                        </button>
                      </label>

                      {/* Penalty points */}
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-slate-300">Mức trừ điểm</span>
                        <input
                          type="number"
                          min={0}
                          max={50}
                          value={roomState.config.penaltyPoints ?? 10}
                          onChange={(e) => updateConfig("penaltyPoints", Number(e.target.value))}
                          className="w-16 px-2 py-0.5 rounded-lg glass border border-white/20 text-white text-[11px] bg-[#0f0f1a] focus:outline-none text-right"
                        />
                      </div>

                      {roomState.mode === "WAGER" && (
                        <>
                          {/* Wager Betting Duration Setting */}
                          <div className="flex items-center justify-between gap-2 pt-1 border-t border-white/10">
                            <span className="text-slate-300">Thời gian cược</span>
                            <div className="flex items-center gap-1 flex-wrap justify-end">
                              {[10, 15, 20, 30, 45].map((sec) => (
                                <button
                                  key={sec}
                                  type="button"
                                  onClick={() => updateConfig("wagerTimeSeconds", sec)}
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-bold border transition cursor-pointer ${
                                    (roomState.config.wagerTimeSeconds ?? 15) === sec
                                      ? "bg-amber-500/30 border-amber-400 text-amber-300"
                                      : "glass border-white/10 text-slate-400 hover:text-white"
                                  }`}
                                >
                                  {sec}s
                                </button>
                              ))}
                            </div>
                          </div>

                          {/* Wager Max Bet Cap Multiplier (Cố định 5 mức chia hết cho 5: x1.0 - x3.0) */}
                          <div className="flex items-center justify-between gap-2 pt-1 border-t border-white/10">
                            <span className="text-slate-300">Trần cược</span>
                            <div className="flex items-center gap-1 flex-wrap justify-end">
                              {[1, 1.5, 2, 2.5, 3].map((mult) => (
                                <button
                                  key={mult}
                                  type="button"
                                  onClick={() => updateConfig("wagerMultiplierCap", mult)}
                                  className={`px-2 py-0.5 rounded text-[10px] font-bold border transition cursor-pointer ${
                                    (roomState.config.wagerMultiplierCap ?? 2.5) === mult
                                      ? "bg-amber-500/30 border-amber-400 text-amber-300 ring-1 ring-amber-400/50"
                                      : "glass border-white/10 text-slate-400 hover:text-white"
                                  }`}
                                >
                                  x{mult}
                                </button>
                              ))}
                            </div>
                          </div>

                          {/* Wager Rounds Per Team */}
                          <div className="flex items-center justify-between gap-2 pt-1 border-t border-white/10">
                            <span className="text-slate-300">Số vòng thi/đội</span>
                            <div className="flex items-center gap-1">
                              {[1, 2, 3].map((r) => (
                                <button
                                  key={r}
                                  type="button"
                                  onClick={() => updateConfig("wagerRoundsPerTeam", r)}
                                  className={`px-2 py-0.5 rounded text-[10px] font-bold border transition cursor-pointer ${
                                    (roomState.config.wagerRoundsPerTeam ?? 2) === r
                                      ? "bg-amber-500/30 border-amber-400 text-amber-300"
                                      : "glass border-white/10 text-slate-400 hover:text-white"
                                  }`}
                                >
                                  {r} vòng
                                </button>
                              ))}
                            </div>
                          </div>

                          <div className="flex items-center justify-between gap-2 pt-1 border-t border-white/10">
                            <span className="text-slate-300">Giới hạn cứu trợ</span>
                            <div className="flex items-center gap-1">
                              {[1, 2, 3].map((limit) => (
                                <button
                                  key={limit}
                                  type="button"
                                  onClick={() => handleSetBailoutLimit(limit)}
                                  className={`px-2 py-0.5 rounded text-[10px] font-bold border transition cursor-pointer ${
                                    (roomState.config.wagerBailoutLimit ?? 1) === limit
                                      ? "bg-amber-500/30 border-amber-400 text-amber-300"
                                      : "glass border-white/10 text-slate-400 hover:text-white"
                                  }`}
                                >
                                  {limit} lần
                                </button>
                              ))}
                            </div>
                          </div>
                        </>
                      )}

                      {/* Bounceback Rounds (Cycles) */}
                      {roomState.mode === "BOUNCEBACK" && (
                        <div className="flex items-center justify-between gap-2 pt-1 border-t border-white/10">
                          <span className="text-slate-300">Số vòng thi/đội</span>
                          <div className="flex items-center gap-1">
                            {[1, 2].map((cycles) => (
                              <button
                                key={cycles}
                                type="button"
                                onClick={() => updateConfig("bouncebackCycles", cycles)}
                                className={`px-2 py-0.5 rounded text-[10px] font-bold border transition cursor-pointer ${
                                  (roomState.config.bouncebackCycles ?? 1) === cycles
                                    ? "bg-cyan-500/30 border-cyan-400 text-cyan-300"
                                    : "glass border-white/10 text-slate-400 hover:text-white"
                                }`}
                              >
                                {cycles} vòng
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Dice Race Max Questions Limit */}
                      {roomState.mode === "DICE_RACE" && (
                        <div className="flex items-center justify-between gap-2 pt-1 border-t border-white/10">
                          <span className="text-slate-300">Giới hạn câu đua</span>
                          <div className="flex items-center gap-1 flex-wrap justify-end">
                            {[8, 12, 16, 0].map((qLimit) => (
                              <button
                                key={qLimit}
                                type="button"
                                onClick={() => updateConfig("diceRaceMaxQuestions", qLimit)}
                                className={`px-1.5 py-0.5 rounded text-[10px] font-bold border transition cursor-pointer ${
                                  (roomState.config.diceRaceMaxQuestions ?? 0) === qLimit
                                    ? "bg-indigo-500/30 border-indigo-400 text-indigo-300"
                                    : "glass border-white/10 text-slate-400 hover:text-white"
                                }`}
                              >
                                {qLimit === 0 ? "Hết đề" : `${qLimit}c`}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Universal Match Max Questions (Tất cả các mode) */}
                      {(() => {
                        const isTeamMultipleMode = ["MYSTERY_QUEST", "WAGER", "BOUNCEBACK"].includes(roomState.mode);
                        const teamsCount = Math.max(1, roomState.teams.length || 4);
                        const currentMaxQ = roomState.config.matchMaxQuestions ?? 0;
                        const turnsPerTeam = currentMaxQ > 0 ? Math.floor(currentMaxQ / teamsCount) : 0;

                        const presetList = isTeamMultipleMode
                          ? [teamsCount * 1, teamsCount * 2, teamsCount * 3, teamsCount * 4, teamsCount * 5, 0]
                          : [5, 10, 12, 15, 20, 25, 0];

                        const handleSaveCustomMaxQuestions = (rawVal: number | string) => {
                          const num = Number(rawVal);
                          if (!rawVal || isNaN(num) || num <= 0) {
                            updateConfig("matchMaxQuestions", 0);
                            setCustomMaxQuestionsInput("");
                            return;
                          }
                          if (isTeamMultipleMode) {
                            const turns = Math.max(1, Math.round(num / teamsCount));
                            const snapped = turns * teamsCount;
                            updateConfig("matchMaxQuestions", snapped);
                            setCustomMaxQuestionsInput(String(snapped));
                            if (snapped !== num) {
                              addLog(`⚙️ Đã làm tròn số câu thành ${snapped} (${turns} lượt/đội × ${teamsCount} đội) cho chế độ ${roomState.mode}`);
                            }
                          } else {
                            updateConfig("matchMaxQuestions", num);
                            setCustomMaxQuestionsInput(String(num));
                          }
                        };

                        return (
                          <div className="space-y-1.5 pt-1.5 border-t border-white/10">
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-1.5">
                                <span className="text-slate-300 font-bold">Tổng số câu hỏi</span>
                                <span className={`text-[9px] font-bold px-1.5 py-0.2 rounded-full border ${
                                  isTeamMultipleMode
                                    ? "bg-amber-500/20 text-amber-300 border-amber-500/30"
                                    : "bg-indigo-500/20 text-indigo-300 border border-indigo-500/30"
                                }`}>
                                  {isTeamMultipleMode ? `Bội số ${teamsCount} đội` : "Tất cả mode"}
                                </span>
                              </div>

                              {/* Numeric Input Field */}
                              <div className="flex items-center gap-1">
                                <input
                                  type="number"
                                  min={isTeamMultipleMode ? teamsCount : 1}
                                  step={isTeamMultipleMode ? teamsCount : 1}
                                  placeholder={isTeamMultipleMode ? `Bội ${teamsCount}` : "Số câu"}
                                  value={customMaxQuestionsInput}
                                  onChange={(e) => setCustomMaxQuestionsInput(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter") {
                                      handleSaveCustomMaxQuestions(customMaxQuestionsInput);
                                    }
                                  }}
                                  className="w-16 px-1.5 py-0.5 rounded-lg glass border border-white/20 text-white text-[11px] bg-[#0f0f1a] focus:outline-none text-right font-mono"
                                  title={isTeamMultipleMode ? `Nhập số câu (tự động làm tròn theo bội số ${teamsCount})` : "Nhập số câu hỏi tùy ý"}
                                />
                                <button
                                  type="button"
                                  onClick={() => handleSaveCustomMaxQuestions(customMaxQuestionsInput)}
                                  className="px-2 py-0.5 rounded bg-purple-600 hover:bg-purple-500 text-white text-[10px] font-bold transition active:scale-95 cursor-pointer"
                                  title="Lưu số câu hỏi"
                                >
                                  Lưu
                                </button>
                              </div>
                            </div>

                            {/* Preset Buttons */}
                            <div className="flex items-center gap-1 flex-wrap justify-end">
                              {presetList.map((qCount) => {
                                const isCurrent = currentMaxQ === qCount;
                                const label = qCount === 0
                                  ? "Hết đề"
                                  : isTeamMultipleMode
                                  ? `${qCount}c (${qCount / teamsCount}v)`
                                  : `${qCount}c`;
                                return (
                                  <button
                                    key={qCount}
                                    type="button"
                                    onClick={() => {
                                      updateConfig("matchMaxQuestions", qCount);
                                      setCustomMaxQuestionsInput(qCount === 0 ? "" : String(qCount));
                                    }}
                                    className={`px-1.5 py-0.5 rounded text-[10px] font-bold border transition cursor-pointer ${
                                      isCurrent
                                        ? "bg-purple-500/30 border-purple-400 text-purple-300"
                                        : "glass border-white/10 text-slate-400 hover:text-white"
                                    }`}
                                  >
                                    {label}
                                  </button>
                                );
                              })}
                            </div>

                            {/* Helper hint for modes requiring team multiples */}
                            {isTeamMultipleMode && (
                              <div className="text-[10px] text-amber-400/90 flex items-center justify-between">
                                <span>⚠️ Bắt buộc là bội số của {teamsCount} đội</span>
                                <span className="font-mono text-cyan-300 font-bold">
                                  {currentMaxQ > 0 ? `${turnsPerTeam} lượt/đội (${currentMaxQ}c)` : "Toàn bộ bộ đề"}
                                </span>
                              </div>
                            )}
                          </div>
                        );
                      })()}

                      {/* Initial Team Score */}
                      <div className="flex items-center justify-between gap-2 pt-1 border-t border-white/10">
                        <span className="text-slate-300">Điểm ban đầu</span>
                        <div className="flex items-center gap-1">
                          <input
                            type="number"
                            min={0}
                            max={1000}
                            value={initialTeamScoreInput}
                            onChange={(e) => setInitialTeamScoreInput(Number(e.target.value))}
                            className="w-16 px-2 py-0.5 rounded-lg glass border border-white/20 text-white text-[11px] bg-[#0f0f1a] focus:outline-none text-right"
                          />
                          <button
                            type="button"
                            onClick={() => handleSetAllTeamsInitialScores(initialTeamScoreInput)}
                            className="px-2 py-0.5 rounded bg-purple-600 hover:bg-purple-500 text-white text-[10px] font-bold transition active:scale-95 cursor-pointer"
                          >
                            Set
                          </button>
                        </div>
                      </div>

                      {/* Powerup Card Lock / Unlock & Shuffle (Not used in Olympia) */}
                      {roomState?.mode !== "OLYMPIA" && selectedMode !== "OLYMPIA" && (
                        <div className="flex items-center justify-between gap-2 pt-1 border-t border-white/10">
                          <span className="text-slate-300">Thẻ hỗ trợ</span>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleToggleCards(!cardsLocked)}
                              className={`px-2 py-0.5 rounded text-[10px] font-bold border transition cursor-pointer ${
                                cardsLocked
                                  ? "bg-red-500/30 border-red-400 text-red-300"
                                  : "glass border-white/20 text-slate-300 hover:text-white"
                              }`}
                            >
                              {cardsLocked ? "🔒 Đã khóa" : "🔓 Mở"}
                            </button>
                            <button
                              type="button"
                              onClick={handleShuffleCards}
                              className="px-2 py-0.5 rounded glass border border-white/20 text-slate-300 hover:text-white text-[10px] font-bold transition cursor-pointer"
                              title="Xáo lại kho bài chia cho các đội"
                            >
                              🔀 Xáo bài
                            </button>
                          </div>
                        </div>
                      )}

                      {/* Clean offline participants */}
                      <div className="flex items-center justify-between gap-2 pt-1 border-t border-white/10">
                        <span className="text-slate-300">Dọn dẹp offline</span>
                        <button
                          type="button"
                          onClick={handleCleanOfflinePlayers}
                          className="px-2 py-0.5 rounded glass border border-amber-500/30 text-amber-300 hover:bg-amber-500/20 text-[10px] font-bold transition cursor-pointer"
                          title="Xóa thí sinh mất kết nối"
                        >
                          🧹 Xóa offline
                        </button>
                      </div>

                      {/* Assign Quiz Bank selector */}
                      <div className="flex flex-col gap-1 pt-1 border-t border-white/10">
                        <span className="text-slate-300 text-[10px]">Đổi bộ đề đang gán:</span>
                        <select
                          value={selectedBankId}
                          onChange={(e) => handleAssignQuizBank(e.target.value)}
                          className="w-full px-2 py-1 rounded-lg glass border border-white/20 text-white text-[10px] bg-[#0f0f1a] focus:outline-none truncate"
                        >
                          {compatibleBanks.length === 0 ? (
                            <option value="">{effectiveActiveMode === "MAGIC_WHEEL" ? "🎡 11 Vòng Ô Chữ Tiếng Việt Mặc định" : "📚 Mặc định (25 câu)"}</option>
                          ) : (
                            compatibleBanks.map((b) => (
                              <option key={b.id} value={b.id}>
                                {formatCleanBankTitle(b)}
                              </option>
                            ))
                          )}
                        </select>
                      </div>

                      {/* Team Configuration inside Settings */}
                      <div className="space-y-1.5 pt-1.5 border-t border-white/10">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-slate-300 font-bold">Số đội:</span>
                          <div className="flex items-center gap-1">
                            {[2, 3, 4, 5, 6, 7, 8].map((cnt) => (
                              <button
                                key={cnt}
                                type="button"
                                onClick={() => handleSetSandboxTeamCount(cnt)}
                                className={`px-1.5 py-0.5 rounded text-[10px] font-bold border transition cursor-pointer ${
                                  sandboxCustomTeams.length === cnt
                                    ? "bg-purple-500/30 border-purple-400 text-purple-200"
                                    : "glass border-white/10 text-slate-400 hover:text-white"
                                }`}
                              >
                                {cnt}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-1.5 pt-1 max-h-36 overflow-y-auto no-scrollbar">
                          {sandboxCustomTeams.map((team, idx) => {
                            const effGender = team.gender ?? (idx % 2 === 0 ? "female" : "male");
                            return (
                            <div key={idx} className="flex items-center gap-1.5 p-1 rounded-lg bg-black/40 border border-white/10">
                              <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: team.color }} />
                              <input
                                type="text"
                                value={team.name}
                                onChange={(e) => handleUpdateSandboxTeamName(idx, e.target.value)}
                                className="flex-1 min-w-0 bg-transparent text-[10px] font-bold text-white focus:outline-none"
                              />
                              {effectiveActiveMode === "OLYMPIA" && (
                                <button
                                  type="button"
                                  onClick={() => handleToggleSandboxTeamGender(idx)}
                                  className={`text-[9px] font-bold px-1 py-0.2 rounded border shrink-0 cursor-pointer ${
                                    effGender === "female"
                                      ? "bg-pink-500/20 border-pink-400/50 text-pink-200"
                                      : "bg-sky-500/20 border-sky-400/50 text-sky-200"
                                  }`}
                                  title="Đổi giới tính mẫu 3D (Nam/Nữ)"
                                >
                                  {effGender === "female" ? "♀" : "♂"}
                                </button>
                              )}
                            </div>
                            );
                          })}
                        </div>

                        <button
                          type="button"
                          onClick={() => {
                            setShowSettingsDropdown(false);
                            if (isOfflineSandbox) {
                              startOfflineSandbox(roomState.mode, selectedBankId);
                            } else {
                              handleLaunchSandbox(roomState.mode);
                            }
                          }}
                          className="w-full mt-1 py-1 rounded-lg bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 text-white font-bold text-[10px] shadow transition flex items-center justify-center gap-1 cursor-pointer"
                        >
                          <span>🔄</span>
                          <span>Áp dụng & Chạy lại với cấu hình đội này</span>
                        </button>
                      </div>
              </>
            ) : (
              /* If room is not yet started, show pre-launch configuration */
              <div className="space-y-3.5">
                <div className="p-3 rounded-xl bg-purple-950/40 border border-purple-500/30 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-purple-200">Chế độ đang chọn:</span>
                    <span className="font-mono font-bold text-cyan-300">{selectedMode}</span>
                  </div>
                  <p className="text-[11px] text-slate-300">
                    Bạn có thể tùy chỉnh danh sách đội thi và bộ đề bên dưới trước khi tạo phòng.
                  </p>
                </div>

                {/* 🏔️ Olympia Ruleset Selector in Pre-launch Settings Modal */}
                {selectedMode === "OLYMPIA" && (
                  <div className="p-3 rounded-xl bg-gradient-to-r from-amber-950/60 to-yellow-950/40 border border-amber-500/40 space-y-2 shadow-inner">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-amber-300 text-xs flex items-center gap-1.5">
                        <span>🏔️</span>
                        <span>MÙA THI ĐẤU OLYMPIA</span>
                      </span>
                      <span className="text-xs font-bold text-yellow-300 bg-amber-500/25 px-2.5 py-0.5 rounded border border-amber-500/40">
                        {RULESET_YEAR_BUTTONS.find((b) => b.id === olympiaRulesetId)?.fullTitle || `Mùa ${olympiaRulesetId}`}
                      </span>
                    </div>
                    <p className="text-[10px] text-slate-300">
                      Chọn bộ luật của năm thi Olympia bạn muốn mô phỏng trong Sandbox:
                    </p>
                    <div className="grid grid-cols-5 sm:grid-cols-9 gap-1 pt-1">
                      {RULESET_YEAR_BUTTONS.map((btnItem) => {
                        const active = olympiaRulesetId === btnItem.id;
                        return (
                          <button
                            key={btnItem.id}
                            type="button"
                            title={btnItem.fullTitle}
                            onClick={() => setOlympiaRulesetId(btnItem.id)}
                            className={`py-1.5 px-1 rounded-lg border text-center font-black text-xs transition cursor-pointer ${
                              active
                                ? "border-amber-400 bg-amber-400/30 text-amber-300 shadow ring-1 ring-amber-400 scale-105"
                                : "border-white/10 bg-white/5 text-slate-300 hover:bg-white/10"
                            }`}
                          >
                            {btnItem.numberLabel}
                          </button>
                        );
                      })}
                    </div>
                    {olympiaRulesetId === "O22" && (
                      <div className="pt-2 border-t border-amber-500/30 space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-amber-300 text-[11px]">⚡ Chọn Quý Olympia 22:</span>
                          <span className="text-[10px] text-amber-200/80">
                            {olympiaO22Quarter === 1
                              ? "KĐ 30/60/90s · VĐ 2 câu (20/40đ)"
                              : olympiaO22Quarter === 2
                              ? "KĐ 60/60/90s · VĐ 3 câu (20/30đ)"
                              : "KĐ 60/60/90s (-5đ) · VĐ 3 câu (20/30đ)"}
                          </span>
                        </div>
                        <div className="grid grid-cols-3 gap-1">
                          {([
                            { q: 1 as const, label: "Q1 (30s · 20/40đ)" },
                            { q: 2 as const, label: "Q2 (60s · 20/30đ)" },
                            { q: 3 as const, label: "Q3-CKN (-5đ)" },
                          ]).map((opt) => (
                            <button
                              key={opt.q}
                              type="button"
                              onClick={() => setOlympiaO22Quarter(opt.q)}
                              className={`py-1 px-1.5 rounded-lg border text-[10px] font-black transition cursor-pointer ${
                                olympiaO22Quarter === opt.q
                                  ? "bg-amber-400 text-slate-950 border-amber-300"
                                  : "bg-white/5 text-slate-300 border-white/10 hover:bg-white/10"
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/10 text-xs">
                      <span className="font-bold text-amber-200">❓ Câu hỏi phụ (độc lập mùa):</span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setOlympiaChpLimit(3)}
                          className={`px-2.5 py-1 rounded-lg border text-[11px] font-black cursor-pointer ${
                            olympiaChpLimit === 3 ? "border-amber-400 bg-amber-400 text-slate-950" : "border-white/15 bg-white/5 text-slate-300"
                          }`}
                        >
                          3 câu
                        </button>
                        <button
                          type="button"
                          onClick={() => setOlympiaChpLimit("unlimited")}
                          className={`px-2.5 py-1 rounded-lg border text-[11px] font-black cursor-pointer ${
                            olympiaChpLimit === "unlimited" ? "border-cyan-400 bg-cyan-400 text-slate-950" : "border-white/15 bg-white/5 text-slate-300"
                          }`}
                        >
                          ∞ Không giới hạn
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {/* Team Configuration */}
                <div className="space-y-2 pt-2 border-t border-white/10">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-200 font-bold">Số đội:</span>
                    <div className="flex items-center gap-1">
                      {[2, 3, 4, 5, 6, 7, 8].map((cnt) => (
                        <button
                          key={cnt}
                          type="button"
                          onClick={() => handleSetSandboxTeamCount(cnt)}
                          className={`px-2 py-0.5 rounded text-[11px] font-bold border transition cursor-pointer ${
                            sandboxCustomTeams.length === cnt
                              ? "bg-purple-500/30 border-purple-400 text-purple-200"
                              : "glass border-white/10 text-slate-400 hover:text-white"
                          }`}
                        >
                          {cnt}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5 pt-1 max-h-40 overflow-y-auto no-scrollbar">
                    {sandboxCustomTeams.map((team, idx) => (
                      <div key={idx} className="flex items-center gap-1.5 p-1.5 rounded-lg bg-black/40 border border-white/10">
                        <span className="w-3 h-3 rounded-full shrink-0" style={{ backgroundColor: team.color }} />
                        <input
                          type="text"
                          value={team.name}
                          onChange={(e) => handleUpdateSandboxTeamName(idx, e.target.value)}
                          className="flex-1 bg-transparent text-[11px] font-bold text-white focus:outline-none"
                          placeholder={`Đội ${idx + 1}`}
                        />
                      </div>
                    ))}
                  </div>
                </div>

                {/* Assign Quiz Bank */}
                <div className="space-y-1 pt-2 border-t border-white/10">
                  <span className="text-slate-200 font-bold text-xs block">Ngân hàng câu hỏi:</span>
                  <select
                    value={selectedBankId}
                    onChange={(e) => setSelectedBankId(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg glass border border-white/20 text-white text-xs bg-[#0f0f1a] focus:outline-none"
                  >
                    {compatibleBanks.length === 0 ? (
                      <option value="">{effectiveActiveMode === "MAGIC_WHEEL" ? "🎡 11 Vòng Ô Chữ Tiếng Việt Mặc định" : "📚 Mặc định (25 câu)"}</option>
                    ) : (
                      compatibleBanks.map((b) => (
                        <option key={b.id} value={b.id}>
                          {formatCleanBankTitle(b)}
                        </option>
                      ))
                    )}
                  </select>
                </div>

                <div className="pt-3 border-t border-white/10 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowSettingsDropdown(false)}
                    className="px-4 py-2 rounded-xl glass hover:bg-white/10 text-slate-300 font-bold text-xs transition cursor-pointer"
                  >
                    Đóng
                  </button>
                  <button
                    type="button"
                    disabled={ONLINE_ONLY_MODES.has(selectedMode)}
                    onClick={() => {
                      setShowSettingsDropdown(false);
                      handleLaunchOffline();
                    }}
                    className={`px-4 py-2 rounded-xl glass border font-bold text-xs transition ${
                      ONLINE_ONLY_MODES.has(selectedMode)
                        ? "border-white/10 text-slate-500 opacity-45 cursor-not-allowed"
                        : "hover:bg-amber-500/20 border-amber-500/40 text-amber-300 cursor-pointer"
                    }`}
                    title={
                      ONLINE_ONLY_MODES.has(selectedMode)
                        ? "Chỉ hỗ trợ Online (có chuông/đồng bộ)"
                        : "Chạy mô phỏng trực tiếp trên trình duyệt"
                    }
                  >
                    {ONLINE_ONLY_MODES.has(selectedMode) ? "🔌 Chỉ hỗ trợ Online" : "🔌 Chạy Offline"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowSettingsDropdown(false);
                      handleLaunchSandbox(selectedMode);
                    }}
                    className="px-5 py-2 rounded-xl bg-gradient-to-r from-purple-600 to-cyan-600 hover:from-purple-500 hover:to-cyan-500 text-white font-bold text-xs shadow-lg transition cursor-pointer"
                  >
                    ⚡ Khởi chạy Online
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      <GlobalSettingsModal
        isOpen={showGlobalSettingsModal}
        onClose={() => setShowGlobalSettingsModal(false)}
      />

      <OlympiaBotConfigModal
        open={showOlympiaBotModal}
        onClose={() => setShowOlympiaBotModal(false)}
        seatNames={
          olympiaState?.seats?.map((s, i) => s.name || sandboxCustomTeams[i]?.name || `Thí sinh ${i + 1}`) ??
          sandboxCustomTeams.map((t, i) => t.name || `Thí sinh ${i + 1}`)
        }
        botsMasterEnabled={olympiaBots.botsMasterEnabled}
        setBotsMasterEnabled={olympiaBots.setBotsMasterEnabled}
        autoJudgeAndStrategy={olympiaBots.autoJudgeAndStrategy}
        setAutoJudgeAndStrategy={olympiaBots.setAutoJudgeAndStrategy}
        autoHostEnabled={olympiaBots.autoHostEnabled}
        setAutoHostEnabled={olympiaBots.setAutoHostEnabled}
        profiles={olympiaBots.profiles}
        mentalStates={olympiaBots.mentalStates}
        updateProfile={olympiaBots.updateProfile}
        setSeatTier={olympiaBots.setSeatTier}
        applyRoomPreset={olympiaBots.applyRoomPreset}
      />
    </div>
  );
}


const SandboxOlympiaPlayerPanel = memo(function SandboxOlympiaPlayerPanel({
  code,
  teams,
  autoTurnSignal,
  olympiaSocketRef,
  botsMasterEnabled,
  autoJudgeAndStrategy,
  autoHostEnabled,
  setAutoHostEnabled,
  autoHostStatus,
  waitingForHuman,
  isLobbyStage,
  onSkipCeremony,
  enabledBotCount,
  botProfiles,
  mentalStates,
  latestBotSpeech,
  onDismissBotSpeech,
  onOpenBotModal,
  onQuickGradeAction,
}: {
  code: string;
  teams: { name: string; color: string }[];
  autoTurnSignal: { key: string; seat: number } | null;
  olympiaSocketRef: MutableRefObject<Socket<any, any> | null>;
  botsMasterEnabled: boolean;
  autoJudgeAndStrategy: boolean;
  autoHostEnabled: boolean;
  setAutoHostEnabled: (v: boolean) => void;
  autoHostStatus: string;
  waitingForHuman: boolean;
  isLobbyStage: boolean;
  onSkipCeremony: () => void;
  enabledBotCount: number;
  botProfiles: OlympiaBotProfile[];
  mentalStates: Record<number, BotMentalState>;
  latestBotSpeech: BotSpeechAnnouncement | null;
  onDismissBotSpeech: () => void;
  onOpenBotModal: () => void;
  onQuickGradeAction: (type: string, extra?: Record<string, unknown>) => void;
}) {
  const [activeSeat, setActiveSeat] = useState<number>(0);
  const [isAutoFollow, setIsAutoFollow] = useState<boolean>(true);
  const manualPinnedRef = useRef<boolean>(false);
  const [randomBuzzNotice, setRandomBuzzNotice] = useState<{ text: string; ok: boolean } | null>(null);
  const randomBuzzTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const seatCount = Math.min(8, Math.max(2, teams.length || 4));

  useEffect(() => {
    if (activeSeat >= seatCount) {
      setActiveSeat(seatCount - 1);
    }
  }, [seatCount, activeSeat]);

  useEffect(() => {
    if (!autoTurnSignal) return;
    if (!manualPinnedRef.current) {
      setActiveSeat(autoTurnSignal.seat);
    }
  }, [autoTurnSignal]);

  const handleRandomBuzz = useCallback(() => {
    const sock = olympiaSocketRef.current;
    if (!sock) {
      setRandomBuzzNotice({ text: "Chưa kết nối phòng Olympia", ok: false });
      return;
    }
    sock.emit(
      "action",
      { type: "sandbox:randomBuzz" },
      (res: { ok?: boolean; error?: string; seatId?: number; seatName?: string } | undefined) => {
        if (randomBuzzTimerRef.current) {
          clearTimeout(randomBuzzTimerRef.current);
          randomBuzzTimerRef.current = null;
        }
        if (res?.ok && res.seatId != null) {
          const label = res.seatName || teams[res.seatId]?.name || `Thí sinh ${res.seatId + 1}`;
          setRandomBuzzNotice({ text: `🔔 TS${res.seatId + 1} (${label}) vừa bấm chuông!`, ok: true });
        } else {
          setRandomBuzzNotice({ text: res?.error || "Không thể bấm chuông lúc này", ok: false });
        }
        randomBuzzTimerRef.current = setTimeout(() => {
          setRandomBuzzNotice(null);
          randomBuzzTimerRef.current = null;
        }, 3000);
      }
    );
  }, [olympiaSocketRef, teams]);

  const activeName = teams[activeSeat]?.name || `Thí sinh ${activeSeat + 1}`;

  return (
    <div className="flex-[1.15] min-h-[250px] flex flex-col glass rounded-2xl border border-white/10 overflow-hidden shadow-2xl bg-[#0b0c16]">
      <div className="bg-[#151728] px-2 py-0.5 border-b border-white/10 flex items-center justify-between gap-1.5 shrink-0 flex-wrap">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="w-2.5 h-2.5 rounded-full shrink-0 animate-pulse bg-sky-400" />
          <span className="font-black text-xs text-white truncate">{activeName}</span>
        </div>
        <div className="flex items-center gap-2">
          {randomBuzzNotice && (
            <span
              className={`px-2 py-0.5 rounded text-[10px] font-bold whitespace-nowrap ${
                randomBuzzNotice.ok
                  ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40"
                  : "bg-rose-500/20 text-rose-300 border border-rose-500/40"
              }`}
            >
              {randomBuzzNotice.text}
            </span>
          )}
          <button
            type="button"
            onClick={onOpenBotModal}
            title="Cấu hình Bot AI tự chơi (cấp độ thông minh, tâm lý, bản lĩnh & tủ môn)"
            className={`px-2 py-0.5 rounded border text-[10px] font-black transition cursor-pointer whitespace-nowrap flex items-center gap-1 ${
              botsMasterEnabled && enabledBotCount > 0
                ? "bg-cyan-500/25 hover:bg-cyan-500/40 text-cyan-100 border-cyan-400/60 shadow-[0_0_10px_rgba(34,211,238,0.25)]"
                : "bg-white/10 hover:bg-white/20 text-slate-200 border-white/15"
            }`}
          >
            <span>🤖</span>
            <span>
              {botsMasterEnabled && enabledBotCount > 0
                ? `Bot AI (${enabledBotCount}/${seatCount})${autoJudgeAndStrategy ? " ⚡" : ""}`
                : "Bot AI: Tắt"}
            </span>
          </button>
          {botsMasterEnabled && (
            <button
              type="button"
              onClick={() => setAutoHostEnabled(!autoHostEnabled)}
              title="Bật/Tắt Tự động điều hành trận (mở câu, bấm giờ đồng bộ TTS, chấm VCNV/Tăng Tốc, tự dừng chờ lượt Người thật)"
              className={`px-2 py-0.5 rounded border text-[10px] font-black transition cursor-pointer whitespace-nowrap flex items-center gap-1 ${
                autoHostEnabled
                  ? "bg-emerald-500/25 hover:bg-emerald-500/40 text-emerald-100 border-emerald-400/60"
                  : "bg-white/10 hover:bg-white/20 text-slate-300 border-white/15"
              }`}
            >
              <span>🎬</span>
              <span>{autoHostEnabled ? "Auto-Host: BẬT" : "Auto-Host: Tắt"}</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleRandomBuzz}
            title="Chọn ngẫu nhiên 1 thí sinh hợp lệ và bấm chuông ngay"
            className="px-2 py-0.5 rounded bg-amber-500/20 hover:bg-amber-500/35 text-amber-200 border border-amber-400/40 text-[10px] font-black transition cursor-pointer whitespace-nowrap"
          >
            🎲 Chuông ngẫu nhiên
          </button>
          <span className="text-[10px] text-slate-400 font-medium hidden sm:inline">📱 Thiết bị Thí sinh</span>
          <a
            href={`/olympia/play/${code}?seat=${activeSeat}&name=${encodeURIComponent(activeName)}`}
            target="_blank"
            rel="noreferrer"
            className="text-cyan-400 hover:text-cyan-300 text-[10px] font-bold underline whitespace-nowrap"
          >
            Mở tab riêng ↗
          </a>
        </div>
      </div>

      <div className="flex items-center gap-1 px-2 py-0.5 bg-black/40 border-b border-white/10 shrink-0 overflow-x-auto text-xs no-scrollbar">
        <span className="text-[10px] text-slate-400 font-bold shrink-0">Thí sinh:</span>
        {Array.from({ length: seatCount }, (_, sIdx) => {
          const tName = teams[sIdx]?.name || `Ghế ${sIdx + 1}`;
          const bp = botProfiles[sIdx];
          const isBotSeat = Boolean(botsMasterEnabled && bp?.enabled);
          const moodIcon = isBotSeat
            ? BOT_MOOD_META[mentalStates[sIdx]?.mood ?? "calm"].icon
            : "";
          const tierShort = isBotSeat ? BOT_TIER_PRESETS[bp.tier].shortLabel : "";
          return (
            <button
              key={sIdx}
              type="button"
              onClick={() => {
                setActiveSeat(sIdx);
                manualPinnedRef.current = true;
                setIsAutoFollow(false);
              }}
              title={
                isBotSeat
                  ? `${tName} — Bot AI (${BOT_TIER_PRESETS[bp.tier].label})`
                  : `${tName} — Người thật`
              }
              className={`px-2 py-0.5 rounded text-[11px] font-bold transition cursor-pointer whitespace-nowrap flex items-center gap-1 ${
                activeSeat === sIdx
                  ? "bg-sky-500 text-slate-950 font-black shadow"
                  : isBotSeat
                  ? "bg-cyan-500/15 text-cyan-100 border border-cyan-400/30 hover:bg-cyan-500/25"
                  : "bg-white/10 text-slate-300 hover:bg-white/20"
              }`}
            >
              {isBotSeat && <span className="text-[10px]">🤖</span>}
              <span>{tName}</span>
              {isBotSeat && (
                <span
                  className={`text-[9px] px-1 rounded ${
                    activeSeat === sIdx
                      ? "bg-slate-950/20 text-slate-950"
                      : "bg-black/40 text-cyan-200"
                  }`}
                >
                  {moodIcon} {tierShort}
                </span>
              )}
            </button>
          );
        })}
        <button
          type="button"
          title={
            isAutoFollow
              ? "Đang tự động bám theo thí sinh đến lượt thi. Bấm để ghim tab hiện tại"
              : "Đang ghim tab thủ công. Bấm để tự bám theo lượt thi"
          }
          onClick={() => {
            const next = !isAutoFollow;
            setIsAutoFollow(next);
            manualPinnedRef.current = !next;
          }}
          className={`ml-auto px-2 py-0.5 rounded text-[10px] font-bold transition cursor-pointer flex items-center gap-1 shrink-0 ${
            isAutoFollow
              ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 hover:bg-emerald-500/30"
              : "bg-amber-500/20 text-amber-300 border border-amber-500/40 hover:bg-amber-500/30"
          }`}
        >
          {isAutoFollow ? "🎯 Theo lượt" : "📌 Ghim tab"}
        </button>
      </div>

      {/* Live Auto-Host Status Bar */}
      {botsMasterEnabled && autoHostEnabled && autoHostStatus && (
        <div
          className={`px-2 py-0.5 border-b text-[10.5px] font-bold flex items-center justify-between gap-1.5 shrink-0 ${
            waitingForHuman
              ? "bg-amber-950/50 border-amber-400/40 text-amber-200"
              : "bg-emerald-950/35 border-emerald-400/30 text-emerald-200"
          }`}
        >
          <span className="flex items-center gap-1 min-w-0 truncate">
            <span className="shrink-0">{waitingForHuman ? "⏸️" : "🎬"}</span>
            <span className="truncate">Auto-Host: {autoHostStatus}</span>
          </span>
          <div className="flex items-center gap-1 shrink-0">
            {isLobbyStage && (
              <button
                type="button"
                onClick={onSkipCeremony}
                className="px-1.5 py-0.5 rounded bg-cyan-600/40 hover:bg-cyan-500/60 border border-cyan-400/50 text-[10px] font-black text-cyan-100 cursor-pointer whitespace-nowrap"
                title="Bỏ qua hoạt cảnh mở màn & chào sân để vào thẳng vòng 1"
              >
                ⏭ Bỏ qua lễ nghi
              </button>
            )}
            <button
              type="button"
              onClick={() => setAutoHostEnabled(false)}
              className="px-1.5 py-0.2 rounded bg-black/30 hover:bg-black/50 text-[10px] font-bold text-slate-200 cursor-pointer whitespace-nowrap"
            >
              Tạm dừng
            </button>
          </div>
        </div>
      )}

      {/* Live Bot Oral Answer Speech Bubble (compact single line to maximize PlayerPad viewport) */}
      {latestBotSpeech && (
        <div className="px-2 py-0.5 bg-gradient-to-r from-[#0e1f3d] via-[#102549] to-[#0e1f3d] border-b border-cyan-400/40 flex items-center justify-between gap-1.5 shrink-0 overflow-x-auto no-scrollbar">
          <div className="flex items-center gap-1 text-[10.5px] min-w-0 whitespace-nowrap">
            <span className="px-1 py-0.2 rounded bg-cyan-500/25 border border-cyan-400/40 text-cyan-200 font-black text-[9.5px] shrink-0">
              🤖 {latestBotSpeech.seatName}
            </span>
            <span
              className={`px-1 py-0.2 rounded-full border text-[9.5px] font-bold shrink-0 ${
                BOT_MOOD_META[latestBotSpeech.mood].badgeClass
              }`}
            >
              {BOT_MOOD_META[latestBotSpeech.mood].icon} {BOT_MOOD_META[latestBotSpeech.mood].label}
            </span>
            <span className="text-slate-300 font-semibold shrink-0">
              ({latestBotSpeech.roundLabel}):
            </span>
            <span className="font-black text-amber-300 truncate max-w-[180px] sm:max-w-[260px]">
              &ldquo;{latestBotSpeech.spokenAnswer}&rdquo;
            </span>
            <span
              className={`text-[9.5px] font-bold px-1 py-0.2 rounded shrink-0 ${
                latestBotSpeech.isCorrect
                  ? "bg-emerald-500/20 text-emerald-300"
                  : "bg-rose-500/20 text-rose-300"
              }`}
            >
              {latestBotSpeech.isCorrect ? "Khớp" : "Sai"}
            </span>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {!latestBotSpeech.autoGraded && latestBotSpeech.correctAction && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    onQuickGradeAction(
                      latestBotSpeech.correctAction!.type,
                      latestBotSpeech.correctAction!.payload
                    );
                    onDismissBotSpeech();
                  }}
                  className="px-1.5 py-0.2 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-[9.5px] font-black cursor-pointer"
                >
                  ✓ Đúng
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (latestBotSpeech.wrongAction) {
                      onQuickGradeAction(
                        latestBotSpeech.wrongAction.type,
                        latestBotSpeech.wrongAction.payload
                      );
                    }
                    onDismissBotSpeech();
                  }}
                  className="px-1.5 py-0.2 rounded bg-rose-600 hover:bg-rose-500 text-white text-[9.5px] font-black cursor-pointer"
                >
                  ✗ Sai
                </button>
              </>
            )}
            <button
              type="button"
              onClick={onDismissBotSpeech}
              className="px-1 py-0.2 rounded bg-white/10 hover:bg-white/20 text-slate-300 text-[9.5px] font-bold cursor-pointer"
              title="Ẩn thông báo"
            >
              ✕
            </button>
          </div>
        </div>
      )}

      <div className="flex-1 min-h-0 bg-[#0f0f1a] relative overflow-y-auto overflow-x-hidden">
        <PlayerPad
          code={code}
          initialSeat={activeSeat}
          initialName={activeName}
          isSandbox={true}
          embedded={true}
        />
      </div>
    </div>
  );
});
