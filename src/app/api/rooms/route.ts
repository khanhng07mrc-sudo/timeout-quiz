import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { generateRoomCode, generateInviteUrl, generateCardDeck } from "@/lib/utils";
import {
  verifyAdminRequest,
  getCurrentUserFromRequest,
  generateHostKey,
  sanitizeInput,
} from "@/lib/security";
import { getDefaultAllowedPowerupsForMode, distributeCategorizedCardsToTeams } from "@/lib/game-engine/powerups";
import { calculateModeDerivedConfig } from "@/lib/game-engine/question-allocator";
import { ensureQuizBankExists } from "@/lib/quiz-bank-seeder";
import { setOfflineRoom } from "@/lib/olympia/offline-room-store";

const DEFAULT_CONFIG = {
  powerupEnabled: true,
  powerupOwnerType: "TEAM",
  powerupCountPerTeam: 2,
  powerupCountShared: 0,
  maxHandSize: 3,
  sharedPowerupTeamQuota: 2,
  sharedPowerupProbability: 0.10,
  allowedPowerups: ["FIFTY_FIFTY", "DOUBLE", "FREEZE", "ATTACK", "SKIP", "TIME_PLUS", "SHIELD", "STEAL", "PENALTY", "SCORE_X2"],
  timeBonusEnabled: true,
  penaltyForWrong: false,
  penaltyPoints: 5,
  maxTeams: 20,
  buzzMode: false,
  eliminationRounds: 3,
  bouncebackQuestionsPerTurn: 1,
  bouncebackCycles: 1,
  answerMethod: "DEVICE",
  eliminationDeepScoring: true,
  eliminationIntervalQuestions: 3,
  // Tournament defaults
  tournamentQuestionsPerMatch: 3,
  // Grid Caro defaults
  gridRows: 4,
  gridCols: 4,
  gridStreakTargetK: 3,
  gridCaroEnabled: true,
  gridCaroBonusPoints: 30,
  gridPreviewDuration: 5,
  // Dice Race defaults
  diceTrackTotalTiles: 30,
  // Wager defaults
  wagerTimeSeconds: 15,
  wagerMinAllowance: 50,
  // Buzz defaults
  buzzUnlockMode: "AUTO",
  buzzAutoDelay: 3,
  // Answer submission & timer control defaults
  answerSubmissionMode: "ALLOW_CHANGE",
  autoTimerStart: false,
  initialTeamScore: 0,
  mysteryQuestTurnsPerTeam: 2,
  matchMaxQuestions: 0,
};

// In-memory cache for verified host IDs to eliminate redundant WAN queries
const verifiedHostIds = new Set<string>();

export async function POST(req: NextRequest) {
  if (!verifyAdminRequest(req)) {
    return NextResponse.json({ error: "Yêu cầu quyền Quản trị viên (Unauthorized)" }, { status: 401 });
  }

  try {
    const user = getCurrentUserFromRequest(req);
    const body = await req.json();
    const { name, quizBankId: rawQuizBankId, mode, teamMode, config, teams } = body;
    let quizBankId: string | null = null;
    try {
      quizBankId = rawQuizBankId ? (await ensureQuizBankExists(rawQuizBankId)) : null;
    } catch {
      quizBankId = rawQuizBankId || null;
    }
    let effectiveHostId = user?.userId || body.hostId || "demo-host-id";

    if (!name) {
      return NextResponse.json({ error: "Vui lòng nhập tên phòng thi" }, { status: 400 });
    }

    // Ensure host User record exists in DB (matching by id or email to avoid synthetic id FK mismatches)
    const hostLookupEmail = user?.email?.trim().toLowerCase();
    try {
      const existingHost = await prisma.user.findFirst({
        where: {
          OR: [
            { id: effectiveHostId },
            ...(hostLookupEmail ? [{ email: hostLookupEmail }] : []),
          ],
        },
      });
      if (existingHost) {
        effectiveHostId = existingHost.id;
        verifiedHostIds.add(effectiveHostId);
      } else {
        const createdHost = await prisma.user.upsert({
          where: { email: hostLookupEmail || `${effectiveHostId}@quizorra.com` },
          update: {},
          create: {
            id: effectiveHostId,
            name: user?.name || "Quizorra Host",
            email: hostLookupEmail || `${effectiveHostId}@quizorra.com`,
            role: user?.role || "USER",
          },
        });
        effectiveHostId = createdHost.id;
        verifiedHostIds.add(effectiveHostId);
      }
    } catch {
      verifiedHostIds.add(effectiveHostId);
    }

    const targetMode = mode ?? "CLASSIC";
    const defaultModeAllowed = getDefaultAllowedPowerupsForMode(targetMode);
    const mergedConfig = {
      ...DEFAULT_CONFIG,
      allowedPowerups: defaultModeAllowed,
      ...config,
      isSandbox: false,
    };
    if (config?.allowedPowerups && Array.isArray(config.allowedPowerups)) {
      const filtered = config.allowedPowerups.filter((c: any) => defaultModeAllowed.includes(c));
      mergedConfig.allowedPowerups = filtered.length > 0 ? filtered : defaultModeAllowed;
    }
    if (targetMode === "MYSTERY_QUEST") {
      mergedConfig.powerupEnabled = false;
      mergedConfig.allowedPowerups = [];
    }

    // Auto-synchronize derived configurations if matchMaxQuestions is provided
    if (config?.matchMaxQuestions && Number(config.matchMaxQuestions) > 0) {
      const numTeams = Array.isArray(teams) && teams.length > 0 ? teams.length : 4;
      const maxQ = Number(config.matchMaxQuestions);
      const derived = calculateModeDerivedConfig(targetMode, maxQ, numTeams);
      if (derived.mysteryQuestTurnsPerTeam) mergedConfig.mysteryQuestTurnsPerTeam = derived.mysteryQuestTurnsPerTeam;
      if (derived.wagerRoundsPerTeam) mergedConfig.wagerRoundsPerTeam = derived.wagerRoundsPerTeam;
      if (derived.bouncebackCycles) mergedConfig.bouncebackCycles = derived.bouncebackCycles;
      if (derived.eliminationIntervalQuestions) mergedConfig.eliminationIntervalQuestions = derived.eliminationIntervalQuestions;
      if (derived.tournamentQuestionsPerMatch) mergedConfig.tournamentQuestionsPerMatch = derived.tournamentQuestionsPerMatch;
      if (derived.gridMaxQuestions) mergedConfig.gridMaxQuestions = derived.gridMaxQuestions;
      if (derived.diceRaceMaxQuestions) mergedConfig.diceRaceMaxQuestions = derived.diceRaceMaxQuestions;
      mergedConfig.matchMaxQuestions = derived.matchMaxQuestions;
    }

    // ── Strict Validation for GRID_CARO ──────────────────────────────────────────
    if (mode === "GRID_CARO") {
      if (!quizBankId) {
        return NextResponse.json(
          { error: "Chế độ GRID_CARO bắt buộc phải chọn một bộ câu hỏi!" },
          { status: 400 }
        );
      }

      const quizBank = await prisma.quizBank.findUnique({
        where: { id: quizBankId },
        include: { questions: true },
      });

      if (!quizBank || quizBank.questions.length === 0) {
        return NextResponse.json(
          { error: "Bộ câu hỏi đã chọn không có câu hỏi nào!" },
          { status: 400 }
        );
      }

      const gridRows = Number(mergedConfig.gridRows) || 4;
      const gridCols = Number(mergedConfig.gridCols) || 4;
      const totalCells = gridRows * gridCols;

      const easyCells = Number(mergedConfig.gridEasyCells) || Math.floor(totalCells / 3);
      const medCells = Number(mergedConfig.gridMediumCells) || Math.floor(totalCells / 3);
      const hardCells = Number(mergedConfig.gridHardCells) || (totalCells - easyCells - medCells);

      if (easyCells + medCells + hardCells !== totalCells) {
        return NextResponse.json(
          {
            error: `Tổng số ô các độ khó (${easyCells} Dễ + ${medCells} TB + ${hardCells} Khó = ${easyCells + medCells + hardCells}) không khớp kích thước bàn cờ (${gridRows}×${gridCols} = ${totalCells} ô)!`,
          },
          { status: 400 }
        );
      }

      if (quizBank.questions.length < totalCells) {
        return NextResponse.json(
          {
            error: `Kho câu hỏi không đủ số lượng cho bàn cờ ${gridRows}×${gridCols} (${totalCells} ô)! Hiện kho chỉ có ${quizBank.questions.length} câu. Vui lòng bổ sung thêm câu hỏi!`,
          },
          { status: 400 }
        );
      }
    }

    // Generate unique PIN
    let code = generateRoomCode();
    try {
      let attempts = 0;
      while (attempts < 10) {
        const existing = await prisma.room.findUnique({ where: { code } });
        if (!existing) break;
        code = generateRoomCode();
        attempts++;
      }
    } catch {}

    const inviteUrl = targetMode === "OLYMPIA"
      ? `${process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000"}/olympia/play/${code}`
      : generateInviteUrl(code);
    const hostKey = generateHostKey();

    const initialTeamScore = (mode ?? "CLASSIC") === "DICE_RACE" ? 1 : Math.max(0, Number(mergedConfig.initialTeamScore) || 0);
    const teamsCreateData = (teams && Array.isArray(teams))
      ? teams.map((team: any) => ({
          name: sanitizeInput(team.name, 50),
          color: team.color ?? "#6366f1",
          score: initialTeamScore,
        }))
      : [];

    let room: any;
    try {
      room = await prisma.room.create({
        data: {
          code,
          name: sanitizeInput(name, 100),
          hostId: effectiveHostId,
          hostKey,
          quizBankId: quizBankId || null,
          mode: mode ?? "CLASSIC",
          teamMode: teamMode ?? "INDIVIDUAL",
          status: "LOBBY",
          config: mergedConfig,
          inviteUrl,
          ...(teamsCreateData.length > 0 ? { teams: { create: teamsCreateData } } : {}),
        },
        include: {
          teams: { select: { id: true, name: true } },
        },
      });
    } catch (createErr: any) {
      if (String(createErr).includes("GameMode") || String(createErr).includes("22P02")) {
        const fallbackMode = mode ?? "CLASSIC";
        await prisma.$executeRawUnsafe(`ALTER TYPE "GameMode" ADD VALUE IF NOT EXISTS '${fallbackMode}'`).catch(() => {});
        room = await prisma.room.create({
          data: {
            code,
            name: sanitizeInput(name, 100),
            hostId: effectiveHostId,
            hostKey,
            quizBankId: quizBankId || null,
            mode: fallbackMode,
            teamMode: teamMode ?? "INDIVIDUAL",
            status: "LOBBY",
            config: mergedConfig,
            inviteUrl,
            ...(teamsCreateData.length > 0 ? { teams: { create: teamsCreateData } } : {}),
          },
          include: {
            teams: { select: { id: true, name: true } },
          },
        });
      } else {
        const offlineTeams = teamsCreateData.map((t: any, idx: number) => ({
          id: `team_${code}_${idx}`,
          name: t.name,
          color: t.color,
          roomId: `room_${code}`,
          score: t.score,
        }));
        room = setOfflineRoom({
          id: `room_${code}`,
          code,
          name: sanitizeInput(name, 100),
          hostId: effectiveHostId,
          hostKey,
          quizBankId: quizBankId || null,
          mode: mode ?? "CLASSIC",
          teamMode: teamMode ?? "INDIVIDUAL",
          status: "LOBBY",
          config: mergedConfig,
          inviteUrl,
          createdAt: new Date().toISOString(),
          teams: offlineTeams,
          players: [],
          powerupCards: [],
        });
      }
    }

    // Generate power-up cards in a single batch query
    if (mergedConfig.powerupEnabled && !String(room.id || "").startsWith("room_")) {
      const allowedTypes = mergedConfig.allowedPowerups as string[];
      if (mergedConfig.powerupOwnerType === "SHARED") {
        const deck = generateCardDeck(allowedTypes, mergedConfig.powerupCountShared);
        await prisma.powerupCard.createMany({
          data: deck.map((type) => ({
            type: type as any,
            ownerType: "SHARED",
            roomId: room.id,
          })),
        });
      } else if (room.teams && room.teams.length > 0) {
        const teamIds = room.teams.map((t: any) => t.id);
        const cardsMap = distributeCategorizedCardsToTeams(
          teamIds,
          allowedTypes as any,
          mergedConfig.powerupCountPerTeam || 2,
          mergedConfig.sharedPowerupTeamQuota
        );
        const allCards: any[] = [];
        for (const team of room.teams) {
          const cards = cardsMap.get(team.id) || [];
          for (const cardType of cards) {
            allCards.push({
              type: cardType as any,
              ownerType: "TEAM",
              teamId: team.id,
              roomId: room.id,
            });
          }
        }
        if (allCards.length > 0) {
          await prisma.powerupCard.createMany({ data: allCards });
        }
      }
    }

    return NextResponse.json({ room, hostKey }, { status: 201 });
  } catch (err) {
    console.error("[POST /api/rooms]", err);
    return NextResponse.json({ error: "Lỗi tạo phòng thi" }, { status: 500 });
  }
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const isPublicDisplay = searchParams.get("public") === "1";

  if (!isPublicDisplay && !verifyAdminRequest(req)) {
    return NextResponse.json({ error: "Yêu cầu quyền Quản trị viên (Unauthorized)" }, { status: 401 });
  }

  try {
    const hostId = searchParams.get("hostId");
    const filter = (searchParams.get("filter") || searchParams.get("type") || "all").toLowerCase();
    const user = getCurrentUserFromRequest(req);

    if (isPublicDisplay) {
      const rooms = await prisma.room.findMany({
        orderBy: { createdAt: "desc" },
        take: 16,
        select: {
          id: true,
          code: true,
          name: true,
          status: true,
          mode: true,
          teamMode: true,
          createdAt: true,
          _count: { select: { players: true, teams: true } },
        },
      });
      return NextResponse.json({ rooms });
    }

    const sandboxNameConditions = [
      { name: { startsWith: "[Sandbox]" } },
      { name: { contains: "Sandbox" } },
      { code: { startsWith: "sb_" } },
    ];

    let baseWhere: any = undefined;
    if (user && user.userId !== "master-admin") {
      baseWhere = {
        OR: [
          { hostId: user.userId },
          { hostId: "demo-host-id" },
          ...sandboxNameConditions,
          ...(hostId && hostId !== "demo-host-id" && hostId !== user.userId ? [{ hostId }] : []),
        ],
      };
    } else if (hostId && hostId !== "demo-host-id") {
      baseWhere = {
        OR: [
          { hostId },
          ...sandboxNameConditions,
        ],
      };
    }

    const filterConditions: any[] = [];
    if (filter === "official") {
      filterConditions.push({
        NOT: {
          OR: sandboxNameConditions,
        },
      });
    } else if (filter === "sandbox") {
      filterConditions.push({
        OR: sandboxNameConditions,
      });
    }

    let whereClause: any = undefined;
    if (baseWhere && filterConditions.length > 0) {
      whereClause = {
        AND: [baseWhere, ...filterConditions],
      };
    } else if (baseWhere) {
      whereClause = baseWhere;
    } else if (filterConditions.length > 0) {
      whereClause = { AND: filterConditions };
    }

    const rooms = await prisma.room.findMany({
      where: whereClause,
      orderBy: { createdAt: "desc" },
      include: {
        _count: { select: { players: true, teams: true } },
        quizBank: { select: { title: true } },
      },
    });

    return NextResponse.json({ rooms });
  } catch (err) {
    console.error("[GET /api/rooms]", err);
    return NextResponse.json({ error: "Lỗi tải danh sách phòng" }, { status: 500 });
  }
}

