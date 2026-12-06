/**
 * Process-local in-memory room fallback store used ONLY when Prisma/PostgreSQL
 * is unavailable or unconfigured (e.g. offline sandbox/local verification).
 * Shared across Route Handlers and Socket.IO via `globalThis` so created
 * rooms, hostKeys, and user-selected quiz banks are never lost or reverted to
 * default sample sets.
 */

export interface OfflineRoomRecord {
  id: string;
  code: string;
  name: string;
  hostId: string;
  hostKey: string;
  quizBankId: string | null;
  mode: string;
  teamMode: string;
  status: string;
  config: Record<string, any>;
  inviteUrl: string;
  createdAt?: string;
  teams?: Array<{
    id: string;
    name: string;
    color: string;
    roomId: string;
    score: number;
    players?: any[];
    powerupCards?: any[];
  }>;
  players?: Array<{
    id: string;
    name: string;
    roomId: string;
    teamId?: string;
    isHost: boolean;
    score: number;
  }>;
  powerupCards?: any[];
  quizBank?: { title: string; id: string; _count?: { questions: number } } | null;
}

const STORE_SYMBOL = "__quizorraOfflineRooms" as const;

function getStore(): Map<string, OfflineRoomRecord> {
  const g = globalThis as unknown as {
    [STORE_SYMBOL]?: Map<string, OfflineRoomRecord>;
  };
  if (!g[STORE_SYMBOL]) {
    g[STORE_SYMBOL] = new Map<string, OfflineRoomRecord>();
  }
  return g[STORE_SYMBOL]!;
}

export function setOfflineRoom(room: OfflineRoomRecord): OfflineRoomRecord {
  getStore().set(room.code, room);
  return room;
}

export function getOfflineRoom(code: string): OfflineRoomRecord | null {
  return getStore().get(code) ?? null;
}

export function updateOfflineRoom(
  code: string,
  patch: Partial<OfflineRoomRecord>
): OfflineRoomRecord | null {
  const existing = getStore().get(code);
  if (!existing) return null;
  const next: OfflineRoomRecord = { ...existing, ...patch };
  getStore().set(code, next);
  return next;
}

export function deleteOfflineRoom(code: string): boolean {
  return getStore().delete(code);
}
