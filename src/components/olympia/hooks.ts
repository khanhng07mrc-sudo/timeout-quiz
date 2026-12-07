"use client";

import { startTransition, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";
import type { OlympiaState, TimerState } from "@/lib/olympia/types";
import { getEntranceScheduleOffsetsMs } from "@/lib/olympia/entrance-geometry";
import {
  CONTESTANT_INTRO_DURATION_SEC,
  buildOrGetContestantIntroUrl,
  getCachedContestantIntroUrl,
} from "@/lib/olympia/contestant-audio-extender";
import { RULESETS } from "@/lib/olympia/rulesets";
import {
  applyChannelRoutingGraph,
  createChannelRoutingGraph,
  getStoredOlympiaAudioChannel,
  resolveOlympiaAudioChannelUrl,
  type ChannelRoutingGraph,
  type OlympiaAudioChannel,
} from "@/lib/olympia/audio-channel";

export const OLYMPIA_AUDIO_CACHE_NAME = "olympia-audio-v2";
export const OLYMPIA_AUDIO_ASSET_VERSION = "20261205b";

export function withOlympiaAudioVersion(url: string): string {
  if (!url || !url.startsWith("/olympia-audio/")) return url;
  if (url.includes("?v=")) return url;
  const sep = url.includes("?") ? "&" : "?";
  return `${url}${sep}v=${OLYMPIA_AUDIO_ASSET_VERSION}`;
}

/**
 * Safely release an HTMLAudioElement WITHOUT assigning src = "".
 * Assigning src = "" re-runs the media load algorithm and fires an `error` event; if the element still has
 * an onerror handler that resets src again this creates an infinite error loop (observed: 160k events / 1.5s)
 * that starves the media pipeline and silences every cue. Handlers are detached first, then the src attribute is removed.
 */
export function disposeAudioElement(a: HTMLAudioElement | null | undefined): void {
  if (!a) return;
  try {
    a.onerror = null;
    a.onended = null;
    a.pause();
    a.removeAttribute("src");
    a.load();
  } catch {}
}

export function isPriorityInstantCue(sound?: string): boolean {
  if (!sound) return false;
  const clean = sound.split("?")[0];
  return /(?:^|\/)(?:bell_ring|correct|wrong|hope_star|star_of_hope)(?:\.mp3)?$/.test(clean);
}

type FastCueListener = (cue: NonNullable<OlympiaState["cue"]>, state: OlympiaState) => void;
const fastCueListeners = new Set<FastCueListener>();
const dispatchedFastCueIds = new Set<number>();
const ramSfxBufferCache = new Map<string, AudioBuffer>();
const ramSfxFetchPending = new Set<string>();
let sharedDecodeCtx: AudioContext | null = null;

function getSharedDecodeAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
  if (!AudioContextClass) return null;
  if (!sharedDecodeCtx || sharedDecodeCtx.state === "closed") {
    try {
      sharedDecodeCtx = new AudioContextClass();
    } catch {
      return null;
    }
  }
  return sharedDecodeCtx;
}

export type OlympiaRole = "host" | "display" | "player";

export interface JoinInfo {
  ok: boolean;
  error?: string;
  seatId?: number;
  status?: "approved" | "pending";
  audioSeason?: string;
  rulesetId?: string;
  state?: OlympiaState;
}

interface Options {
  code: string;
  role: OlympiaRole;
  hostKey?: string;
  name?: string;
  token?: string;
  seatId?: number;
  school?: string;
  enabled?: boolean;
  persistToSession?: boolean;
}

export function useOlympiaSocket({
  code,
  role,
  hostKey,
  name,
  token,
  seatId,
  school,
  enabled = true,
  persistToSession = true,
}: Options) {
  const cacheKeyState = `olympia_state_${code}_${role}`;
  const cacheKeyJoin = `olympia_join_${code}_${role}`;

  const [state, setState] = useState<OlympiaState | null>(() => {
    if (typeof window === "undefined" || !code) return null;
    try {
      const raw = sessionStorage.getItem(cacheKeyState);
      if (raw) {
        const parsed = JSON.parse(raw) as OlympiaState;
        if (parsed && parsed.code === code) return parsed;
      }
    } catch {}
    return null;
  });

  const [join, setJoin] = useState<JoinInfo | null>(() => {
    if (typeof window === "undefined" || !code) return null;
    try {
      const raw = sessionStorage.getItem(cacheKeyJoin);
      if (raw) {
        const parsed = JSON.parse(raw) as JoinInfo;
        if (parsed && parsed.ok) return parsed;
      }
    } catch {}
    return null;
  });

  const [connected, setConnected] = useState(false);
  const [kickedMessage, setKickedMessage] = useState<string | null>(null);
  const socketRef = useRef<Socket | null>(null);
  const offsetRef = useRef(0);
  const versionRef = useRef(-1);
  const joinedRef = useRef(false);
  const latestStateRef = useRef<OlympiaState | null>(null);
  const persistTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastFastCueIdRef = useRef<number | null>(null);
  const pendingVisualTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const joinPayloadRef = useRef({ name, token, seatId, school, cacheKeyJoin });
  joinPayloadRef.current = { name, token, seatId, school, cacheKeyJoin };
  const doJoinRef = useRef<(() => void) | null>(null);

  const persistState = useCallback(
    (s: OlympiaState) => {
      latestStateRef.current = s;
      setState(s);
      if (persistToSession && typeof window !== "undefined" && code) {
        if (persistTimerRef.current) clearTimeout(persistTimerRef.current);
        persistTimerRef.current = setTimeout(() => {
          persistTimerRef.current = null;
          const snap = latestStateRef.current;
          if (!snap) return;
          try {
            sessionStorage.setItem(cacheKeyState, JSON.stringify(snap));
          } catch {}
        }, 400);
      }
    },
    [cacheKeyState, code, persistToSession]
  );

  useEffect(() => {
    if (!enabled || !code) return;
    joinedRef.current = false;
    const socket = io("/olympia", {
      transports: ["websocket", "polling"],
      reconnection: true,
      reconnectionDelay: 300,
      reconnectionDelayMax: 1500,
      timeout: 8000,
    });
    socketRef.current = socket;

    let timeSynced = false;
    const doJoin = () => {
      if (!socket.connected) return;
      const { name: curName, token: curToken, seatId: curSeatId, school: curSchool, cacheKeyJoin: curCacheKeyJoin } =
        joinPayloadRef.current;
      if (!timeSynced) {
        timeSynced = true;
        const t0 = Date.now();
        socket.emit("time:sync", t0, (r: { serverTime: number }) => {
          const t1 = Date.now();
          offsetRef.current = r.serverTime + (t1 - t0) / 2 - t1;
        });
      }
      socket.emit("join", { code, role, key: hostKey, name: curName, token: curToken, seatId: curSeatId, school: curSchool }, (res: JoinInfo) => {
        if (!res) return;
        joinedRef.current = true;
        const { state: initialState, ...joinMeta } = res;
        setJoin(joinMeta);
        if (persistToSession && typeof window !== "undefined" && joinMeta.ok) {
          try {
            sessionStorage.setItem(curCacheKeyJoin, JSON.stringify(joinMeta));
          } catch {}
        }
        if (initialState && initialState.version !== versionRef.current) {
          versionRef.current = initialState.version;
          if (initialState.cue) {
            lastFastCueIdRef.current = initialState.cue.id;
          }
          persistState(initialState);
        }
      });
    };
    doJoinRef.current = doJoin;

    socket.on("connect", () => {
      setConnected(true);
      joinedRef.current = false;
      doJoin();
    });
    socket.on("disconnect", () => {
      setConnected(false);
      joinedRef.current = false;
    });
    socket.on("kicked", (data: { message?: string }) => {
      setKickedMessage(data?.message || "Bạn đã bị Quản trò mời ra khỏi phòng thi.");
    });
    socket.on("state", (s: OlympiaState) => {
      joinedRef.current = true;
      versionRef.current = s.version;

      if (pendingVisualTimerRef.current) {
        clearTimeout(pendingVisualTimerRef.current);
        pendingVisualTimerRef.current = null;
      }

      const cue = s.cue;
      const isPriorityCue =
        Boolean(cue && cue.kind !== "stop" && isPriorityInstantCue(cue.sound)) &&
        lastFastCueIdRef.current !== null &&
        cue!.id !== lastFastCueIdRef.current;

      if (cue) {
        lastFastCueIdRef.current = cue.id;
      }

      if (isPriorityCue && cue) {
        // PHASE 1 (0ms): Trigger priority audio (buzzer / verdict SFX) immediately before React render
        fastCueListeners.forEach((listener) => {
          try {
            listener(cue, s);
          } catch {}
        });

        // PHASE 2 (~28ms / 1-2 frames): Defer visual signal state update so audio plays with zero CPU contention
        pendingVisualTimerRef.current = setTimeout(() => {
          pendingVisualTimerRef.current = null;
          startTransition(() => {
            persistState(s);
          });
        }, 28);
        return;
      }

      persistState(s);
    });

    if (socket.connected) {
      setConnected(true);
      doJoin();
    }

    // Fast auto-retry if join ack hasn't arrived within 1.5s while connected
    const retryTimer = setInterval(() => {
      if (socket.connected && !joinedRef.current) {
        doJoin();
      }
    }, 1500);

    // Contestant session persistence: reconnect if disconnected, or finish join if not yet acknowledged.
    // IMPORTANT: Do NOT re-emit `join` on routine iframe/window focus clicks when already connected & joined,
    // otherwise clicking the buzzer button inside an iframe triggers a redundant state re-hydration hitch!
    const handleResume = () => {
      if (typeof document !== "undefined" && document.visibilityState === "visible") {
        if (!socket.connected) {
          socket.connect();
        } else if (!joinedRef.current) {
          doJoin();
        }
      }
    };
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", handleResume);
    }
    if (typeof window !== "undefined") {
      window.addEventListener("focus", handleResume);
    }

    return () => {
      clearInterval(retryTimer);
      if (pendingVisualTimerRef.current) {
        clearTimeout(pendingVisualTimerRef.current);
        pendingVisualTimerRef.current = null;
      }
      if (persistTimerRef.current) {
        clearTimeout(persistTimerRef.current);
        persistTimerRef.current = null;
        if (typeof window !== "undefined" && code && latestStateRef.current) {
          try {
            sessionStorage.setItem(cacheKeyState, JSON.stringify(latestStateRef.current));
          } catch {}
        }
      }
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", handleResume);
      }
      if (typeof window !== "undefined") {
        window.removeEventListener("focus", handleResume);
      }
      doJoinRef.current = null;
      socket.disconnect();
      socketRef.current = null;
    };
  }, [code, role, hostKey, enabled, cacheKeyState, persistState]);

  // Re-join in place on the existing Socket.IO connection when seatId / name / token changes (zero reconnect lag)
  const prevSeatIdentityRef = useRef<string | null>(null);
  useEffect(() => {
    const idKey = `${seatId ?? ""}|${token ?? ""}|${name ?? ""}|${school ?? ""}`;
    if (prevSeatIdentityRef.current === null) {
      prevSeatIdentityRef.current = idKey;
      return;
    }
    if (prevSeatIdentityRef.current === idKey) return;
    prevSeatIdentityRef.current = idKey;
    if (socketRef.current?.connected && doJoinRef.current) {
      joinedRef.current = false;
      doJoinRef.current();
    }
  }, [seatId, token, name, school]);

  const emit = useCallback(
    (event: string, payload?: unknown): Promise<{ ok: boolean; error?: string }> =>
      new Promise((resolve) => {
        const s = socketRef.current;
        if (!s) return resolve({ ok: false, error: "Chưa kết nối" });
        s.emit(event, payload ?? {}, (res: { ok: boolean; error?: string }) => resolve(res ?? { ok: true }));
      }),
    []
  );

  const serverNow = useCallback(() => Date.now() + offsetRef.current, []);
  return { state, join, connected, emit, serverNow, kickedMessage };
}

/** Remaining ms for a server timer, ticking locally. */
export function useCountdown(timer: TimerState | null | undefined, serverNow: () => number): number {
  const [, force] = useState(0);
  const running = !!timer && timer.startedAt != null;
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => force((n) => n + 1), 250);
    return () => clearInterval(id);
  }, [running]);
  if (!timer) return 0;
  if (timer.startedAt == null) return timer.remainingMs;
  return Math.max(0, timer.remainingMs - (serverNow() - timer.startedAt));
}

const BGM_CROSSFADE_MS = 1500;

export { CONTESTANT_INTRO_DURATION_SEC };
export const INTRO_CROSSFADE_WINDOW_SEC = 2.0;
export const INTRO_CROSSFADE_WINDOW_MS = 2000;
export const CONTEST_INTRO_DURATION_SEC = 18.55;
export const CONTEST_INTRO_TRIGGER_SEC = 16.55; // CONTEST_INTRO_DURATION_SEC - INTRO_CROSSFADE_WINDOW_SEC

export const isCountdownTrack = (sound: string): boolean => {
  if (!sound) return false;
  const clean = sound.split("?")[0].replace(/\.mp3$/, "");
  return (
    /(?:(?:^|\/)(?:\d+s(?:_tick|_steal|_practice)?|tick_\d+s))$/.test(clean) ||
    /(?:10s_tick|15s_tick|20s_tick|30s_tick|40s_tick|5s_steal|20s_practice|30s_practice|40s_practice|60s_practice|60s|30s|90s)$/.test(clean)
  );
};

export const isLoopingBgm = (sound: string): boolean =>
  /kd_bgm_[12]$/.test(sound) || /loop/.test(sound);

export const isIntroOrMusicTrack = (sound: string): boolean =>
  /(?:show_intro|contest_intro|contestant_intro|ending_music|summary|prize_award)$/.test(sound);

export const isRoundLeadTrack = (sound?: string): boolean => {
  if (!sound) return false;
  const clean = sound.split("?")[0].replace(/\.mp3$/, "");
  return /(?:^|\/)(?:section_intro|start_round)$/.test(clean);
};

export const isStartRoundCancelTrigger = (sound?: string): boolean => {
  if (!sound) return false;
  const clean = sound.split("?")[0].replace(/\.mp3$/, "");
  return (
    /(?:^|\/)(?:ready|open_question|show_row|choose_row|show_question|on_stage|choose_package|finish_turn)$/.test(clean) ||
    isCountdownTrack(clean) ||
    /kd_bgm_[123]$/.test(clean)
  );
};

export const isIntroSeamlessLoopTrack = (sound: string): boolean => {
  if (!sound) return false;
  const clean = sound.split("?")[0].replace(/\.mp3$/, "");
  return /(?:^|\/)(?:show_intro|contest_intro)$/.test(clean);
};

/** Extends/loops contestant_intro seamlessly only when entrance duration exceeds the 27.562s track (N >= 5) */
export const shouldLoopContestantIntro = (sound: string, seatCount: number): boolean => {
  if (!sound) return false;
  const normalized = sound.split("?")[0].replace(/\.mp3$/, "");
  if (!/(?:^|\/)contestant_intro$/.test(normalized)) return false;
  return seatCount >= 5 && calculateRequiredIntroLoops(seatCount, CONTESTANT_INTRO_DURATION_SEC) >= 2;
};

export const calculateEntranceDuration = (seatCount: number): number => {
  const n = Math.max(1, Math.floor(seatCount));
  return getEntranceScheduleOffsetsMs(n).totalDurationSec;
};

export const calculateRequiredIntroLoops = (
  seatCount: number,
  trackDuration: number = CONTEST_INTRO_DURATION_SEC,
  crossfadeWindow: number = INTRO_CROSSFADE_WINDOW_SEC
): number => {
  const totalDuration = calculateEntranceDuration(seatCount);
  const effectivePerLoop = Math.max(0.1, trackDuration - crossfadeWindow);
  if (totalDuration <= trackDuration - crossfadeWindow) {
    return 1;
  }
  return 1 + Math.ceil((totalDuration - (trackDuration - crossfadeWindow)) / effectivePerLoop);
};

export interface IntroAudioInstanceRecord {
  id: number;
  src: string;
  volume: number;
  currentTime: number;
  duration: number;
  state: "SPAWNED" | "FADING_IN" | "PLAYING" | "FADING_OUT" | "PAUSED" | "DISPOSED";
}

export class SeamlessIntroAudioLoopSimulator {
  public instances: IntroAudioInstanceRecord[] = [];
  public currentInstanceIndex = -1;
  public totalSimulatedTime = 0;
  public crossfadeWindowSec: number;
  public trackDurationSec: number;
  public triggerTimeSec: number;
  public isStopped = false;
  public events: { time: number; type: string; detail: any }[] = [];

  constructor(
    trackDuration: number = CONTEST_INTRO_DURATION_SEC,
    crossfadeWindow: number = INTRO_CROSSFADE_WINDOW_SEC
  ) {
    this.trackDurationSec = trackDuration;
    this.crossfadeWindowSec = crossfadeWindow;
    this.triggerTimeSec = Math.max(0, trackDuration - crossfadeWindow);
  }

  public start(src: string = "/olympia-audio/O26/6_NhacKhac/contest_intro.mp3"): IntroAudioInstanceRecord {
    const inst: IntroAudioInstanceRecord = {
      id: 1,
      src,
      volume: 0.85,
      currentTime: 0,
      duration: this.trackDurationSec,
      state: "PLAYING",
    };
    this.instances.push(inst);
    this.currentInstanceIndex = 0;
    this.events.push({ time: 0, type: "START", detail: { instanceId: 1 } });
    return inst;
  }

  private stepSubTick(dt: number): void {
    if (this.isStopped) return;
    this.totalSimulatedTime += dt;
    const current = this.instances[this.currentInstanceIndex];
    if (!current || current.state === "DISPOSED" || current.state === "PAUSED") return;

    // Advance current time
    current.currentTime += dt;

    // Check if trigger reached and next instance not yet spawned
    if (
      current.currentTime >= this.triggerTimeSec - 1e-4 &&
      this.instances.length === this.currentInstanceIndex + 1
    ) {
      // Spawn next instance
      const nextId = this.instances.length + 1;
      const nextInst: IntroAudioInstanceRecord = {
        id: nextId,
        src: current.src,
        volume: 0.0,
        currentTime: 0,
        duration: this.trackDurationSec,
        state: "FADING_IN",
      };
      this.instances.push(nextInst);
      current.state = "FADING_OUT";
      this.events.push({
        time: this.totalSimulatedTime,
        type: "CROSSFADE_START",
        detail: { fadingOutId: current.id, fadingInId: nextId },
      });
    }

    // Handle crossfade volume updates
    if (this.instances.length > this.currentInstanceIndex + 1) {
      const fadingOut = current;
      const fadingIn = this.instances[this.currentInstanceIndex + 1];

      const crossfadeElapsed = fadingOut.currentTime - this.triggerTimeSec;
      const progress = Math.min(1.0, Math.max(0.0, crossfadeElapsed / this.crossfadeWindowSec));

      fadingOut.volume = Math.max(0, 0.85 * (1.0 - progress));
      fadingIn.volume = Math.min(0.85, 0.85 * progress);
      fadingIn.currentTime = crossfadeElapsed;

      if (progress >= 1.0 - 1e-4) {
        fadingOut.state = "DISPOSED";
        fadingOut.volume = 0;
        fadingIn.state = "PLAYING";
        fadingIn.volume = 0.85;
        this.currentInstanceIndex++;
        this.events.push({
          time: this.totalSimulatedTime,
          type: "CROSSFADE_COMPLETE",
          detail: { activeId: fadingIn.id, retiredId: fadingOut.id },
        });
      }
    }
  }

  public step(deltaSec: number): void {
    if (this.isStopped) return;
    const subTick = 0.05;
    let remaining = deltaSec;
    while (remaining > 0.00001 && !this.isStopped) {
      const dt = Math.min(subTick, remaining);
      this.stepSubTick(dt);
      remaining -= dt;
    }
  }

  public fadeOutAndStop(durationSec: number = 1.0): void {
    this.isStopped = true;
    const active = this.instances.filter((i) => i.state !== "DISPOSED" && i.state !== "PAUSED");
    active.forEach((inst) => {
      inst.state = "DISPOSED";
      inst.volume = 0;
    });
    this.events.push({
      time: this.totalSimulatedTime,
      type: "FADE_OUT_STOP",
      detail: { durationSec, stoppedCount: active.length },
    });
  }
}

const sfxAudioCache = new Map<string, HTMLAudioElement>();
const VALID_PREWARM_SEASONS = new Set(["O13-21", "O22", "O23", "O24-25", "O26"]);
const prewarmedUrlSet = new Set<string>();
const prewarmInFlight = new Map<string, Promise<void>>();
let activePrewarmRunId = 0;
let activePrewarmCancel: (() => void) | null = null;

function normalizePrewarmSeason(season: string = "O26"): string {
  if (season === "O20") return "O13-21";
  return VALID_PREWARM_SEASONS.has(season) ? season : "O26";
}

export function getPrewarmBuzzerUrls(
  season: string = "O26",
  channel: OlympiaAudioChannel = getStoredOlympiaAudioChannel()
): string[] {
  const effectiveSeason = normalizePrewarmSeason(season);
  const rawList = [
    // Priority instant cues first (bell_ring, correct, wrong, star_of_hope)
    `/olympia-audio/${effectiveSeason}/1_KhoiDong/bell_ring.mp3`,
    `/olympia-audio/${effectiveSeason}/2_VuotChuongNgaiVat/bell_ring.mp3`,
    `/olympia-audio/${effectiveSeason}/4_VeDich/bell_ring.mp3`,
    `/olympia-audio/${effectiveSeason}/5_CauHoiPhu/bell_ring.mp3`,
    `/olympia-audio/${effectiveSeason}/1_KhoiDong/correct.mp3`,
    `/olympia-audio/${effectiveSeason}/1_KhoiDong/wrong.mp3`,
    `/olympia-audio/${effectiveSeason}/2_VuotChuongNgaiVat/correct.mp3`,
    `/olympia-audio/${effectiveSeason}/2_VuotChuongNgaiVat/wrong.mp3`,
    `/olympia-audio/${effectiveSeason}/3_TangToc/correct.mp3`,
    `/olympia-audio/${effectiveSeason}/3_TangToc/wrong.mp3`,
    `/olympia-audio/${effectiveSeason}/4_VeDich/correct.mp3`,
    `/olympia-audio/${effectiveSeason}/4_VeDich/wrong.mp3`,
    `/olympia-audio/${effectiveSeason}/4_VeDich/star_of_hope.mp3`,
    // Short round transition / prompt cues (cached safely via CacheStorage without flooding HTMLAudio decoders)
    `/olympia-audio/${effectiveSeason}/6_NhacKhac/section_intro.mp3`,
    `/olympia-audio/${effectiveSeason}/1_KhoiDong/start_round.mp3`,
    `/olympia-audio/${effectiveSeason}/1_KhoiDong/ready.mp3`,
    `/olympia-audio/${effectiveSeason}/1_KhoiDong/open_question.mp3`,
    `/olympia-audio/${effectiveSeason}/1_KhoiDong/finish_turn.mp3`,
    `/olympia-audio/${effectiveSeason}/2_VuotChuongNgaiVat/start_round.mp3`,
    `/olympia-audio/${effectiveSeason}/2_VuotChuongNgaiVat/choose_row.mp3`,
    `/olympia-audio/${effectiveSeason}/3_TangToc/start_round.mp3`,
    `/olympia-audio/${effectiveSeason}/3_TangToc/show_question.mp3`,
    `/olympia-audio/${effectiveSeason}/3_TangToc/show_answer.mp3`,
    `/olympia-audio/${effectiveSeason}/4_VeDich/start_round.mp3`,
    `/olympia-audio/${effectiveSeason}/4_VeDich/open_question.mp3`,
  ];
  return Array.from(
    new Set(rawList.map((u) => withOlympiaAudioVersion(resolveOlympiaAudioChannelUrl(u, channel))))
  );
}

let staleAudioCachePruned = false;

function prewarmSfx(url: string): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  const versionedUrl = withOlympiaAudioVersion(url);
  const existing = prewarmInFlight.get(versionedUrl);
  if (existing) return existing;

  const task = (async () => {
    try {
      let response: Response | null = null;
      let cache: Cache | null = null;

      if ("caches" in window) {
        try {
          cache = await caches.open(OLYMPIA_AUDIO_CACHE_NAME);
          if (!staleAudioCachePruned) {
            staleAudioCachePruned = true;
            void caches.delete("olympia-audio-v1").catch(() => {});
            try {
              const cachedKeys = await cache.keys();
              for (const req of cachedKeys) {
                if (!req.url.includes(`v=${OLYMPIA_AUDIO_ASSET_VERSION}`)) {
                  void cache.delete(req);
                }
              }
            } catch {}
          }
          const matched = await cache.match(versionedUrl);
          if (matched && matched.ok) {
            response = matched;
          }
        } catch {}
      }

      if (!response) {
        const netRes = await fetch(versionedUrl);
        if (!netRes.ok) return;
        if (cache) {
          try {
            await cache.put(versionedUrl, netRes.clone());
          } catch {}
        }
        response = netRes;
      }

      if (isPriorityInstantCue(versionedUrl) && !ramSfxBufferCache.has(versionedUrl) && !ramSfxFetchPending.has(versionedUrl)) {
        ramSfxFetchPending.add(versionedUrl);
        try {
          const buf = await response.arrayBuffer();
          const ctx = getSharedDecodeAudioContext();
          if (ctx) {
            const decoded = await ctx.decodeAudioData(buf);
            if (decoded) {
              ramSfxBufferCache.set(versionedUrl, decoded);
            }
          }
        } catch {} finally {
          ramSfxFetchPending.delete(versionedUrl);
        }
      }

      // Only hold pooled <audio preload="auto"> elements for short instant SFX (bell/correct/wrong/star_of_hope)
      // to keep browser media decoder slots completely free for round intro video & gameplay countdown tracks.
      if (isPriorityInstantCue(versionedUrl) && !sfxAudioCache.has(versionedUrl)) {
        try {
          const a = new Audio(versionedUrl);
          a.crossOrigin = "anonymous";
          a.preload = "auto";
          sfxAudioCache.set(versionedUrl, a);
        } catch {}
      }
      prewarmedUrlSet.add(versionedUrl);
    } catch {} finally {
      prewarmInFlight.delete(versionedUrl);
    }
  })();

  prewarmInFlight.set(versionedUrl, task);
  return task;
}

export function prewarmBuzzerSounds(season: string = "O26") {
  if (typeof window === "undefined") return;
  const pendingUrls = getPrewarmBuzzerUrls(season).filter((u) => !prewarmedUrlSet.has(u));
  if (pendingUrls.length === 0) return;

  activePrewarmCancel?.();
  const runId = ++activePrewarmRunId;
  let cancelled = false;
  let delayTimer: ReturnType<typeof setTimeout> | null = null;
  let idleHandle: number | null = null;

  const cancel = () => {
    cancelled = true;
    if (delayTimer) {
      clearTimeout(delayTimer);
      delayTimer = null;
    }
    if (idleHandle !== null && typeof (window as any).cancelIdleCallback === "function") {
      try {
        (window as any).cancelIdleCallback(idleHandle);
      } catch {}
      idleHandle = null;
    }
  };
  activePrewarmCancel = cancel;

  const waitDelayOrIdle = (ms: number, useIdle: boolean) =>
    new Promise<void>((resolve) => {
      if (cancelled || runId !== activePrewarmRunId) {
        resolve();
        return;
      }
      delayTimer = setTimeout(() => {
        delayTimer = null;
        if (cancelled || runId !== activePrewarmRunId) {
          resolve();
          return;
        }
        if (useIdle && typeof (window as any).requestIdleCallback === "function") {
          idleHandle = (window as any).requestIdleCallback(
            () => {
              idleHandle = null;
              resolve();
            },
            { timeout: 1200 }
          );
        } else {
          resolve();
        }
      }, ms);
    });

  void (async () => {
    // Phase 1 (0ms eager prewarm): decode critical priority SFX (bell_ring, correct, wrong, star_of_hope)
    // immediately so the very first buzz in Khởi Động plays via RAM AudioBuffer with zero stutter.
    const priorityUrls = pendingUrls.filter((u) => isPriorityInstantCue(u));
    const secondaryUrls = pendingUrls.filter((u) => !isPriorityInstantCue(u));
    const FIRST_EAGER_COUNT = priorityUrls.length;
    if (FIRST_EAGER_COUNT > 0) {
      await Promise.allSettled(priorityUrls.slice(0, FIRST_EAGER_COUNT).map((url) => prewarmSfx(url)));
    }
    const BATCH_SIZE = 3;
    for (let i = FIRST_EAGER_COUNT; i < priorityUrls.length; i += BATCH_SIZE) {
      if (cancelled || runId !== activePrewarmRunId) return;
      await Promise.allSettled(priorityUrls.slice(i, i + BATCH_SIZE).map((url) => prewarmSfx(url)));
      await waitDelayOrIdle(25, false);
    }

    // Phase 2 (deferred idle prewarm): non-priority round cues & music tracks
    if (secondaryUrls.length > 0) {
      await waitDelayOrIdle(350, true);
      for (let i = 0; i < secondaryUrls.length; i += BATCH_SIZE) {
        if (cancelled || runId !== activePrewarmRunId) return;
        await Promise.allSettled(secondaryUrls.slice(i, i + BATCH_SIZE).map((url) => prewarmSfx(url)));
        if (i + BATCH_SIZE < secondaryUrls.length) {
          await waitDelayOrIdle(60, false);
        }
      }
    }
    if (activePrewarmCancel === cancel) {
      activePrewarmCancel = null;
    }
  })();
}

if (typeof window !== "undefined") {
  (window as any).__OLYMPIA_UNLOCK_AUDIO__ = (window as any).__OLYMPIA_UNLOCK_AUDIO__ || (() => {});
}

/** Plays server "cue" events. Missing files fall back to O26, then fail silently. */
export function useOlympiaAudio(
  state: OlympiaState | null,
  audioSeason: string | undefined,
  enabled: boolean,
  channel?: "both" | "left" | "right"
) {
  // Deterministically resolve audio season from state.rulesetId first, then param, then "O26"
  const resolvedSeason =
    (state?.rulesetId && RULESETS[state.rulesetId]?.audioSeason) ||
    audioSeason ||
    "O26";

  const lastCue = useRef<number | null>(null);
  const entranceActiveRef = useRef<boolean>(false);
  entranceActiveRef.current = Boolean(state?.entranceState?.active);
  const lastSeasonRef = useRef<string | null>(null);
  const hasPlayedIntroLobbyRef = useRef(false);
  const pendingShowIntroRef = useRef(false); // set when show_intro fired before audioSeason arrived
  const bgm = useRef<HTMLAudioElement | null>(null);
  const activeBgmSet = useRef<Set<HTMLAudioElement>>(new Set());
  const activeRoundLeadAudioSet = useRef<Set<HTMLAudioElement>>(new Set());
  const activeFadeTimers = useRef<Set<ReturnType<typeof setInterval>>>(new Set());
  const activeAudioSet = useRef<Set<HTMLAudioElement>>(new Set());
  const activeIntroTimers = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
  const activeIntroCleanups = useRef<Set<() => void>>(new Set());
  const audioCtxRef = useRef<AudioContext | null>(null);
  // WeakMap cache: reuse existing MediaElementAudioSourceNode per element
  const mediaSourceMap = useRef<WeakMap<HTMLAudioElement, MediaElementAudioSourceNode>>(new WeakMap());
  // Persistent WebAudio routing graph per element for uninterrupted, click-free real-time channel switching
  const pannerGraphMap = useRef<
    WeakMap<HTMLAudioElement, ChannelRoutingGraph & { source: MediaElementAudioSourceNode }>
  >(new WeakMap());
  const fastRoutingGraphRef = useRef<ChannelRoutingGraph | null>(null);
  const pendingCueRef = useRef<(() => void) | null>(null);
  const isAudioUnlockedRef = useRef(false);
  const isBgmPausedExplicitlyRef = useRef(false);
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const isContestantDuckRef = useRef(false);
  const isMcDuckRef = useRef(false);
  const getDuckGain = useCallback(
    () => (isContestantDuckRef.current || isMcDuckRef.current ? 0.62 : 1.0),
    []
  );

  // Smooth crossfade BGM ducking (~220ms gentle dip to 62%, ~420ms fade back up) while contestant or MC speaks
  useEffect(() => {
    if (typeof window === "undefined") return;
    const rampAudioVolume = (a: HTMLAudioElement, targetVol: number, durationMs: number) => {
      const prevRaf = (a as any).__duckRafId;
      if (typeof prevRaf === "number") {
        cancelAnimationFrame(prevRaf);
      }
      const startVol = a.volume;
      const clampedTarget = Math.max(0, Math.min(1, targetVol));
      if (Math.abs(clampedTarget - startVol) < 0.005 || durationMs <= 0) {
        a.volume = clampedTarget;
        return;
      }
      const startAt = performance.now();
      const step = (now: number) => {
        const t = Math.min(1, (now - startAt) / durationMs);
        // Smooth cubic ease-out
        const eased = 1 - Math.pow(1 - t, 3);
        try {
          a.volume = Math.max(0, Math.min(1, startVol + (clampedTarget - startVol) * eased));
        } catch {
          return;
        }
        if (t < 1) {
          (a as any).__duckRafId = requestAnimationFrame(step);
        } else {
          delete (a as any).__duckRafId;
        }
      };
      (a as any).__duckRafId = requestAnimationFrame(step);
    };

    const applyGlobalDuck = () => {
      const shouldDuck = isContestantDuckRef.current || isMcDuckRef.current;
      const factor = shouldDuck ? 0.62 : 1.0;
      const targets = new Set<HTMLAudioElement>();
      if (bgm.current) targets.add(bgm.current);
      activeBgmSet.current.forEach((a) => targets.add(a));
      activeAudioSet.current.forEach((a) => {
        if (a.src && (isCountdownTrack(a.src) || isIntroOrMusicTrack(a.src) || (a as any).__isManualBgm)) {
          targets.add(a);
        }
      });
      targets.forEach((a) => {
        try {
          if (typeof (a as any).__baseVol !== "number") {
            const seed = a.volume > 0.05 ? (shouldDuck && (a as any).__wasDucked ? a.volume / 0.62 : a.volume) : 0.85;
            (a as any).__baseVol = Math.min(1, Math.max(0.1, seed));
          }
          (a as any).__wasDucked = shouldDuck;
          const base = (a as any).__baseVol as number;
          const nextVol = Math.max(0.04, Math.min(1, base * factor));
          rampAudioVolume(a, nextVol, shouldDuck ? 220 : 420);
        } catch {
          // ignore
        }
      });
    };

    const onContestantDuck = (e: Event) => {
      isContestantDuckRef.current = Boolean((e as CustomEvent)?.detail?.active);
      applyGlobalDuck();
    };
    const onTtsSpeaker = (e: Event) => {
      isMcDuckRef.current = Boolean((e as CustomEvent)?.detail?.speaker);
      applyGlobalDuck();
    };
    const onWinMsg = (e: MessageEvent) => {
      if (e.data?.type === "OLYMPIA_TTS_SPEAKER") {
        isMcDuckRef.current = Boolean(e.data.speaker);
        applyGlobalDuck();
      }
    };
    window.addEventListener("olympia:contestant-duck", onContestantDuck);
    window.addEventListener("olympia:tts-speaker", onTtsSpeaker);
    window.addEventListener("message", onWinMsg);
    return () => {
      window.removeEventListener("olympia:contestant-duck", onContestantDuck);
      window.removeEventListener("olympia:tts-speaker", onTtsSpeaker);
      window.removeEventListener("message", onWinMsg);
    };
  }, []);

  const getAudioContext = useCallback(() => {
    const shared = getSharedDecodeAudioContext();
    if (!shared) return null;
    audioCtxRef.current = shared;
    if (shared.state === "suspended") {
      shared.resume().catch(() => {});
    }
    return shared;
  }, []);

  /** Dừng và dọn dẹp triệt để 100% tất cả BGM đang phát lẫn các bài hát đang fade-out ngầm */
  const killAllBgmAudio = useCallback(() => {
    pendingCueRef.current = null;
    isBgmPausedExplicitlyRef.current = false;
    activeFadeTimers.current.forEach((t) => clearInterval(t));
    activeFadeTimers.current.clear();

    activeIntroTimers.current.forEach((t) => clearTimeout(t));
    activeIntroTimers.current.clear();
    activeIntroCleanups.current.forEach((cleanup) => {
      try {
        cleanup();
      } catch {}
    });
    activeIntroCleanups.current.clear();

    activeBgmSet.current.forEach((a) => {
      try {
        a.pause();
        a.currentTime = 0;
        disposeAudioElement(a);
      } catch {}
    });
    activeBgmSet.current.clear();

    // Clean up any countdown or BGM audio that might be in activeAudioSet
    activeAudioSet.current.forEach((a) => {
      if (a.src && (isCountdownTrack(a.src) || isIntroOrMusicTrack(a.src))) {
        try {
          a.pause();
          a.currentTime = 0;
          disposeAudioElement(a);
        } catch {}
        activeAudioSet.current.delete(a);
      }
    });

    if (bgm.current) {
      try {
        bgm.current.pause();
        bgm.current.currentTime = 0;
        disposeAudioElement(bgm.current);
      } catch {}
      bgm.current = null;
    }
  }, []);

  const fadeOutAndStopBgm = useCallback((durationMs: number = 1200) => {
    const toFade = Array.from(activeBgmSet.current);
    if (bgm.current && !toFade.includes(bgm.current)) toFade.push(bgm.current);
    if (toFade.length === 0) return;

    const steps = 20;
    const stepMs = Math.max(15, Math.floor(durationMs / steps));
    let step = 0;
    const timer = setInterval(() => {
      step++;
      const factor = Math.max(0, 1 - step / steps);
      toFade.forEach((a) => {
        // Skip elements that were already replaced as active bgm.current by a newer cue
        if (a === bgm.current && step > 1 && factor <= 0) return;
        try {
          a.volume = a.volume * factor;
        } catch {}
      });
      if (step >= steps) {
        clearInterval(timer);
        activeFadeTimers.current.delete(timer);
        // Dispose ONLY the captured old fade targets, never killing newly started bgm.current!
        toFade.forEach((a) => {
          if (bgm.current === a) {
            bgm.current = null;
          }
          try {
            a.pause();
            a.currentTime = 0;
            disposeAudioElement(a);
          } catch {}
          activeBgmSet.current.delete(a);
          activeAudioSet.current.delete(a);
        });
      }
    }, stepMs);
    activeFadeTimers.current.add(timer);
  }, []);

  const stopBgm = useCallback(
    (immediate: boolean = false) => {
      if (immediate) killAllBgmAudio();
      else fadeOutAndStopBgm(1200);
    },
    [killAllBgmAudio, fadeOutAndStopBgm]
  );

  /** Crossfade to a new BGM element. Với Countdown audio thì phát ngay lập tức không fade-in từ 0. */
  const crossfadeToBgm = useCallback(
    (
      newAudio: HTMLAudioElement,
      durationMs: number,
      immediate: boolean = false,
      fadeOldOnly: boolean = false,
      allowSameSrc: boolean = false
    ) => {
      const old = bgm.current;
      const isIntroTrackLoop = isIntroSeamlessLoopTrack(newAudio.src);
      const permitSameSrc = allowSameSrc || isIntroTrackLoop;

      // Nếu cùng nguồn âm thanh đang phát thì bỏ qua không lặp lại; nếu là seamless crossfade loop thì cho phép old !== newAudio cùng src
      if (old && !old.ended && (old === newAudio || (!permitSameSrc && old.src === newAudio.src))) {
        isBgmPausedExplicitlyRef.current = false;
        if (old.paused && !old.ended) {
          old.play().catch(() => {});
        }
        return;
      }

      // Dừng dứt điểm các track nhạc cũ trước đó nếu đang fade dở dang
      activeBgmSet.current.forEach((a) => {
        if (a !== old && a !== newAudio) {
          try {
            a.pause();
            a.currentTime = 0;
            disposeAudioElement(a);
          } catch {}
          activeBgmSet.current.delete(a);
        }
      });

      activeBgmSet.current.add(newAudio);
      bgm.current = newAudio;
      isBgmPausedExplicitlyRef.current = false;

      const targetVol = 0.85;
      (newAudio as any).__baseVol = targetVol;
      const effectiveTargetVol = () => Math.max(0.04, Math.min(1, targetVol * getDuckGain()));

      const isNewContestIntro = Boolean(newAudio.src && (newAudio.src.includes("contest_intro") || newAudio.src.includes("contestant_intro")));
      const isOldShowIntro = Boolean(old && old.src && old.src.includes("show_intro"));
      const cutOldImmediately = immediate || (isNewContestIntro && isOldShowIntro);

      if (cutOldImmediately) {
        // Countdown track hoặc bắt đầu trận đấu (contest_intro thay thế show_intro): ngắt ngay track nhạc cũ và phát âm lượng đầy đủ ngay lập tức
        if (old && !old.paused) {
          try {
            old.pause();
            old.currentTime = 0;
            disposeAudioElement(old);
          } catch {}
          activeBgmSet.current.delete(old);
        }
        // Đồng thời dọn dẹp triệt để bất kỳ track show_intro nào còn sót trong activeBgmSet
        if (isNewContestIntro) {
          activeBgmSet.current.forEach((a) => {
            if (a !== newAudio && a.src && a.src.includes("show_intro")) {
              try {
                a.pause();
                a.currentTime = 0;
                disposeAudioElement(a);
              } catch {}
              activeBgmSet.current.delete(a);
            }
          });
        }
        newAudio.volume = effectiveTargetVol();
        newAudio.play().catch((err) => {
          if (err && err.name === "NotAllowedError") {
            pendingCueRef.current = () => {
              if (newAudio.volume === 0) newAudio.volume = effectiveTargetVol();
              newAudio.play().catch(() => {});
            };
          }
        });
        return;
      }

      newAudio.volume = fadeOldOnly ? effectiveTargetVol() : 0;
      newAudio.play().then(() => {
        if (!fadeOldOnly) {
          // Fade in new audio (dành riêng cho nhạc nền ambient) while respecting active duck gain
          const steps = 20;
          const stepMs = Math.max(15, Math.floor(durationMs / steps));
          const volStep = targetVol / steps;
          let step = 0;
          const fadeInTimer = setInterval(() => {
            step++;
            const newVol = Math.min(targetVol, volStep * step);
            try {
              (newAudio as any).__baseVol = targetVol;
              newAudio.volume = Math.max(0.04, Math.min(1, newVol * getDuckGain()));
            } catch {}
            if (
              step >= steps ||
              newVol >= targetVol ||
              bgm.current !== newAudio ||
              !activeBgmSet.current.has(newAudio)
            ) {
              clearInterval(fadeInTimer);
              activeFadeTimers.current.delete(fadeInTimer);
            }
          }, stepMs);
          activeFadeTimers.current.add(fadeInTimer);
        }
      }).catch((err) => {
        if (err && err.name === "NotAllowedError") {
          pendingCueRef.current = () => {
            if (newAudio.volume === 0) newAudio.volume = effectiveTargetVol();
            newAudio.play().catch(() => {});
          };
        }
      });

      if (old && !old.paused) {
        activeBgmSet.current.add(old);
        const steps = 20;
        const stepMs = Math.max(15, Math.floor(durationMs / steps));
        const startVol = old.volume;
        const volStep = startVol / steps;
        let step = 0;
        const fadeTimer = setInterval(() => {
          step++;
          const newVol = Math.max(0, startVol - volStep * step);
          try {
            old.volume = newVol;
          } catch {}
          if (step >= steps || newVol <= 0 || !activeBgmSet.current.has(old)) {
            clearInterval(fadeTimer);
            activeFadeTimers.current.delete(fadeTimer);
            try {
              old.pause();
              old.currentTime = 0;
              disposeAudioElement(old);
            } catch {}
            activeBgmSet.current.delete(old);
          }
        }, stepMs);
        activeFadeTimers.current.add(fadeTimer);
      }

      if (fadeOldOnly) {
        return;
      }
    },
    [getDuckGain]
  );

  const pauseBgm = useCallback(() => {
    isBgmPausedExplicitlyRef.current = true;
    if (bgm.current && !bgm.current.paused) {
      bgm.current.pause();
    }
  }, []);

  const resumeBgm = useCallback(() => {
    isBgmPausedExplicitlyRef.current = false;
    if (bgm.current && bgm.current.paused) {
      bgm.current.play().catch(() => {});
    }
  }, []);

  const connectPanner = useCallback(
    (a: HTMLAudioElement, panOverride?: "both" | "left" | "right") => {
      const activePan =
        panOverride ||
        getStoredOlympiaAudioChannel() ||
        channel ||
        "both";
      // Dedicated 3-channel MP3 files (_left/_right/base) already carry balanced/duplicated L/R natively;
      // keep native HTMLAudio output unless already wired through WebAudio or playing a single-file fallback (e.g. fandom/).
      if (activePan === "both" && !pannerGraphMap.current.has(a)) {
        return;
      }
      if (!pannerGraphMap.current.has(a)) {
        const srcUrl = a.currentSrc || a.getAttribute("src") || a.src || "";
        if (/_(?:left|right)\.mp3(?:$|\?)/i.test(srcUrl)) {
          return;
        }
        if (/\/olympia-audio\/(?!fandom\/).*\.mp3(?:$|\?)/i.test(srcUrl)) {
          return;
        }
      }
      const ctx = getAudioContext();
      if (!ctx) return;
      try {
        let graph = pannerGraphMap.current.get(a);
        if (!graph) {
          // Reuse or create MediaElementAudioSourceNode
          let source: MediaElementAudioSourceNode;
          if (mediaSourceMap.current.has(a)) {
            source = mediaSourceMap.current.get(a)!;
          } else {
            source = ctx.createMediaElementSource(a);
            mediaSourceMap.current.set(a, source);
          }

          const routing = createChannelRoutingGraph(ctx);
          source.connect(routing.input);

          graph = {
            source,
            ...routing,
          };
          pannerGraphMap.current.set(a, graph);
        }

        // Apply real-time channel routing with a smooth 15ms clickless ramp (zero audio interruption)
        applyChannelRoutingGraph(ctx, graph, activePan, 0.015);
      } catch {
        // Fallback: already connected or not supported
      }
    },
    [channel, getAudioContext]
  );

  const stopRoundLeadTracks = useCallback((filter: "all" | "section_intro" | "start_round" = "all") => {
    activeRoundLeadAudioSet.current.forEach((a) => {
      const src = a.src || "";
      const matchFilter =
        filter === "all" ||
        (filter === "section_intro" && src.includes("section_intro")) ||
        (filter === "start_round" && src.includes("start_round"));
      if (!matchFilter) return;
      try {
        a.pause();
        a.currentTime = 0;
        disposeAudioElement(a);
      } catch {}
      activeRoundLeadAudioSet.current.delete(a);
      activeAudioSet.current.delete(a);
    });
  }, []);

  const registerActive = useCallback((a: HTMLAudioElement) => {
    activeAudioSet.current.add(a);
    const cleanup = () => {
      activeAudioSet.current.delete(a);
      activeRoundLeadAudioSet.current.delete(a);
    };
    a.addEventListener("ended", cleanup, { once: true });
    a.addEventListener("error", cleanup, { once: true });
  }, []);

  const setupIntroSeamlessLoop = useCallback(
    (currentAudio: HTMLAudioElement, forceLoop: boolean = false, remainingLoops: number = 999) => {
      if (remainingLoops <= 0) return;
      if (!forceLoop && !isIntroSeamlessLoopTrack(currentAudio.src)) return;

      let hasCrossfaded = false;
      let timeupdateHandler: (() => void) | null = null;
      let metaHandler: (() => void) | null = null;
      let endedHandler: (() => void) | null = null;
      let playHandler: (() => void) | null = null;
      let timer: ReturnType<typeof setTimeout> | null = null;

      const cleanup = () => {
        if (timer) {
          clearTimeout(timer);
          activeIntroTimers.current.delete(timer);
          timer = null;
        }
        if (timeupdateHandler) {
          currentAudio.removeEventListener("timeupdate", timeupdateHandler);
          timeupdateHandler = null;
        }
        if (metaHandler) {
          currentAudio.removeEventListener("loadedmetadata", metaHandler);
          metaHandler = null;
        }
        if (endedHandler) {
          currentAudio.removeEventListener("ended", endedHandler);
          endedHandler = null;
        }
        if (playHandler) {
          currentAudio.removeEventListener("play", playHandler);
          playHandler = null;
        }
        activeIntroCleanups.current.delete(cleanup);
      };

      activeIntroCleanups.current.add(cleanup);

      const doCrossfade = () => {
        if (hasCrossfaded) return;
        if (remainingLoops <= 0) {
          cleanup();
          return;
        }
        if (
          (currentAudio.src.includes("contestant_intro") ||
            (currentAudio as any).__olympiaTrackId === "6_NhacKhac/contestant_intro") &&
          !entranceActiveRef.current
        ) {
          cleanup();
          return;
        }
        // Verify currentAudio is still the current active BGM and not paused/stopped intentionally
        if (
          bgm.current !== currentAudio ||
          (currentAudio.paused && !currentAudio.ended) ||
          !activeBgmSet.current.has(currentAudio)
        ) {
          cleanup();
          return;
        }
        hasCrossfaded = true;
        cleanup();

        // Spawn secondary audio instance with identical track
        const nextAudio = new Audio(currentAudio.src);
        nextAudio.loop = false;
        connectPanner(nextAudio);
        registerActive(nextAudio);

        // Recursively arm seamless predictive crossfade loop on the new instance with decremented counter
        if (remainingLoops - 1 > 0) {
          setupIntroSeamlessLoop(nextAudio, forceLoop, remainingLoops - 1);
        }

        // Perform smooth 2.0s crossfade
        crossfadeToBgm(nextAudio, INTRO_CROSSFADE_WINDOW_MS, false, false, true);
      };

      const fallbackDuration =
        currentAudio.src.includes("contestant_intro") ||
        (currentAudio as any).__olympiaTrackId === "6_NhacKhac/contestant_intro"
          ? CONTESTANT_INTRO_DURATION_SEC
          : currentAudio.src.includes("show_intro")
          ? (currentAudio.src.includes("/O22/") ? 32.14 : 37.1)
          : CONTEST_INTRO_DURATION_SEC;

      const armTimer = () => {
        if (hasCrossfaded) return;
        const d = currentAudio.duration;
        const totalDuration =
          !isNaN(d) && isFinite(d) && d > 0 ? d : fallbackDuration;
        const triggerTime = Math.max(0, totalDuration - INTRO_CROSSFADE_WINDOW_SEC);
        const cur = currentAudio.currentTime || 0;
        const delayMs = Math.max(0, Math.round((triggerTime - cur) * 1000));

        if (timer) {
          clearTimeout(timer);
          activeIntroTimers.current.delete(timer);
        }

        timer = setTimeout(() => {
          activeIntroTimers.current.delete(timer!);
          timer = null;
          doCrossfade();
        }, delayMs);
        activeIntroTimers.current.add(timer);
      };

      timeupdateHandler = () => {
        if (hasCrossfaded) return;
        const d = currentAudio.duration;
        const totalDuration =
          !isNaN(d) && isFinite(d) && d > 0 ? d : fallbackDuration;
        const triggerTime = Math.max(0, totalDuration - INTRO_CROSSFADE_WINDOW_SEC);
        if (currentAudio.currentTime >= triggerTime) {
          doCrossfade();
        }
      };

      currentAudio.addEventListener("timeupdate", timeupdateHandler);
      endedHandler = () => {
        if (!hasCrossfaded) doCrossfade();
      };
      currentAudio.addEventListener("ended", endedHandler, { once: true });
      playHandler = () => {
        if (!hasCrossfaded) armTimer();
      };
      currentAudio.addEventListener("play", playHandler);

      if (isNaN(currentAudio.duration) || !isFinite(currentAudio.duration) || currentAudio.duration <= 0) {
        metaHandler = () => {
          armTimer();
        };
        currentAudio.addEventListener("loadedmetadata", metaHandler, { once: true });
      }
      armTimer();
    },
    [crossfadeToBgm, connectPanner, registerActive]
  );

  // Global unlock handler for browser autoplay policies & AudioContext resumption
  const unlockAudio = useCallback(() => {
    const ctx = getAudioContext();
    const needsCtxResume = Boolean(ctx && ctx.state === "suspended");
    const needsBgmResume = Boolean(
      bgm.current && bgm.current.paused && !bgm.current.ended && !isBgmPausedExplicitlyRef.current
    );
    const hasPendingCue = Boolean(pendingCueRef.current);

    if (isAudioUnlockedRef.current && !needsCtxResume && !needsBgmResume && !hasPendingCue) {
      return;
    }

    if (ctx && !isAudioUnlockedRef.current) {
      if (needsCtxResume) {
        ctx.resume().catch(() => {});
      }
      try {
        const buffer = ctx.createBuffer(1, 1, 22050);
        const source = ctx.createBufferSource();
        source.buffer = buffer;
        source.connect(ctx.destination);
        source.onended = () => {
          try {
            source.disconnect();
          } catch {}
        };
        source.start(0);
      } catch {}
    } else if (needsCtxResume && ctx) {
      ctx.resume().catch(() => {});
    }

    isAudioUnlockedRef.current = true;
    if (needsBgmResume && bgm.current) {
      if (bgm.current.volume === 0) {
        bgm.current.volume = 0.85;
      }
      bgm.current.play().catch(() => {});
    }
    if (hasPendingCue && pendingCueRef.current) {
      const p = pendingCueRef.current;
      pendingCueRef.current = null;
      try {
        p();
      } catch {}
    }
  }, [getAudioContext]);

  // Synchronously attach global unlock method on window for immediate access
  if (typeof window !== "undefined") {
    (window as any).__OLYMPIA_UNLOCK_AUDIO__ = unlockAudio;
  }

  // Expose global unlock method on window for direct same-origin invocations
  useEffect(() => {
    if (typeof window !== "undefined") {
      (window as any).__OLYMPIA_UNLOCK_AUDIO__ = unlockAudio;
    }
  }, [unlockAudio]);

  // Lắng nghe tín hiệu mở khóa từ parent window (UNLOCK_AUDIO) và tương tác người dùng
  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleMsg = (e: MessageEvent) => {
      if (e.data?.type === "UNLOCK_AUDIO") {
        unlockAudio();
      }
    };
    const handleInteraction = () => {
      unlockAudio();
    };
    window.addEventListener("message", handleMsg);
    window.addEventListener("pointerdown", handleInteraction, { passive: true });
    window.addEventListener("keydown", handleInteraction, { passive: true });
    return () => {
      window.removeEventListener("message", handleMsg);
      window.removeEventListener("pointerdown", handleInteraction);
      window.removeEventListener("keydown", handleInteraction);
    };
  }, [unlockAudio]);

  // Tự động khởi tạo AudioContext + kênh routing fast-path khi mount và enabled, đồng thời pre-warm buzzer audio
  useEffect(() => {
    if (enabled) {
      const ctx = getAudioContext();
      if (ctx && !fastRoutingGraphRef.current) {
        try {
          fastRoutingGraphRef.current = createChannelRoutingGraph(ctx);
        } catch {}
      }
      prewarmBuzzerSounds(resolvedSeason);
    }
  }, [enabled, getAudioContext, resolvedSeason]);

  // Dừng toàn bộ âm thanh khi audio bị tắt (enabled = false)
  useEffect(() => {
    if (!enabled) {
      pendingCueRef.current = null;
      stopRoundLeadTracks("all");
      stopBgm(true);
      activeAudioSet.current.forEach((a) => {
        try {
          a.pause();
          a.currentTime = 0;
        } catch {}
      });
      activeAudioSet.current.clear();
    }
  }, [enabled, stopBgm, stopRoundLeadTracks]);

  // Dọn sạch âm thanh lead/intro mùa cũ khi đổi mùa thi đấu (system:setRuleset)
  const prevAudioSeasonEffectRef = useRef<string>(resolvedSeason);
  useEffect(() => {
    if (prevAudioSeasonEffectRef.current !== resolvedSeason) {
      prevAudioSeasonEffectRef.current = resolvedSeason;
      pendingCueRef.current = null;
      stopRoundLeadTracks("all");
      stopBgm(true);
    }
  }, [resolvedSeason, stopBgm, stopRoundLeadTracks]);

  // Lắng nghe sự kiện đổi chế độ kênh âm thanh (Đều 2 bên / Lệch trái / Lệch phải) để cập nhật panner tức thì (nội bộ và liên tab)
  useEffect(() => {
    if (typeof window === "undefined") return;
    const updateChannelRouting = (newChannel: "both" | "left" | "right") => {
      const syncAudioElementChannel = (a: HTMLAudioElement) => {
        try {
          const rawSrc = a.getAttribute("src") || a.src || "";
          if (rawSrc.startsWith("blob:")) {
            connectPanner(a, newChannel);
            return;
          }
          const pathOnly = rawSrc.startsWith("http") ? new URL(rawSrc).pathname : rawSrc;
          const nextUrl = withOlympiaAudioVersion(resolveOlympiaAudioChannelUrl(pathOnly, newChannel));
          if (nextUrl && nextUrl !== rawSrc && !pannerGraphMap.current.has(a)) {
            const resumeTime = Number.isFinite(a.currentTime) ? a.currentTime : 0;
            const wasPlaying = !a.paused && !a.ended;
            a.src = nextUrl;
            if (resumeTime > 0) {
              try { a.currentTime = resumeTime; } catch {}
            }
            if (wasPlaying) {
              void a.play().catch(() => {});
            }
          } else {
            connectPanner(a, newChannel);
          }
        } catch {}
      };
      activeAudioSet.current.forEach(syncAudioElementChannel);
      activeBgmSet.current.forEach(syncAudioElementChannel);
      if (bgm.current) {
        syncAudioElementChannel(bgm.current);
      }
      // Pre-warm instant SFX for newly selected channel
      void getPrewarmBuzzerUrls(resolvedSeason, newChannel).slice(0, 14).forEach((u) => {
        void prewarmSfx(u);
      });
    };

    const handleChannelChange = (e: Event) => {
      const customEvent = e as CustomEvent<{ channel: "both" | "left" | "right" }>;
      const newChannel =
        customEvent.detail?.channel ||
        (localStorage.getItem("olympia_audio_channel") as any) ||
        "both";
      updateChannelRouting(newChannel);
    };

    const handleStorage = (e: StorageEvent) => {
      if (e.key === "olympia_audio_channel" && e.newValue) {
        updateChannelRouting(e.newValue as "both" | "left" | "right");
      }
    };

    window.addEventListener("olympia_audio_channel_change", handleChannelChange);
    window.addEventListener("storage", handleStorage);
    let bc: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== "undefined") {
        bc = new BroadcastChannel("quizorra_olympia_audio_ctrl");
        bc.onmessage = (ev) => {
          const d = ev.data;
          if (!d) return;
          if (d.type === "SET_CHANNEL" && (d.channel === "both" || d.channel === "left" || d.channel === "right")) {
            window.dispatchEvent(new CustomEvent("olympia_audio_channel_change", { detail: { channel: d.channel } }));
          } else if (d.type === "STOP_ALL" || d.type === "STOP_TRACK") {
            killAllBgmAudio();
            activeAudioSet.current.forEach((el) => disposeAudioElement(el));
            activeAudioSet.current.clear();
          } else if (d.type === "PLAY_TRACK" && enabledRef.current && d.folder && d.id) {
            // Only the active DisplayScreen audio engine acknowledges & plays once so Audio Manager never plays 2x
            try {
              bc?.postMessage({ type: "PLAY_ACK", reqId: d.reqId, id: d.id });
            } catch {}
            killAllBgmAudio();
            activeAudioSet.current.forEach((el) => disposeAudioElement(el));
            activeAudioSet.current.clear();

            const ctx = getAudioContext();
            if (ctx && ctx.state === "suspended") {
              ctx.resume().catch(() => {});
            }

            const startManualPlay = (folderName: string, allowO26Fallback: boolean) => {
              const targetChannel = d.channel || getStoredOlympiaAudioChannel() || "both";
              const manualUrl = withOlympiaAudioVersion(
                resolveOlympiaAudioChannelUrl(`/olympia-audio/${folderName}/${d.id}.mp3`, targetChannel)
              );
              const manualAudio = new Audio(manualUrl);
              manualAudio.crossOrigin = "anonymous";
              (manualAudio as any).__baseVol = 0.92;
              (manualAudio as any).__isManualBgm = Boolean(d.isBgm);
              manualAudio.volume = Math.max(0.04, Math.min(1, 0.92 * (d.isBgm ? getDuckGain() : 1)));
              connectPanner(manualAudio, targetChannel);
              activeAudioSet.current.add(manualAudio);
              if (d.isBgm) {
                activeBgmSet.current.add(manualAudio);
                bgm.current = manualAudio;
              }
              const notifyDone = () => {
                activeAudioSet.current.delete(manualAudio);
                activeBgmSet.current.delete(manualAudio);
                if (bgm.current === manualAudio) bgm.current = null;
                try {
                  bc?.postMessage({ type: "PLAY_ENDED", reqId: d.reqId, id: d.id });
                } catch {}
              };
              manualAudio.onended = notifyDone;
              manualAudio.onerror = () => {
                if (!manualAudio.getAttribute("src")) return;
                activeAudioSet.current.delete(manualAudio);
                activeBgmSet.current.delete(manualAudio);
                if (bgm.current === manualAudio) bgm.current = null;
                disposeAudioElement(manualAudio);
                if (allowO26Fallback && folderName !== "O26") {
                  startManualPlay("O26", false);
                } else {
                  notifyDone();
                }
              };
              manualAudio.play().catch(() => {
                if (allowO26Fallback && folderName !== "O26") {
                  disposeAudioElement(manualAudio);
                  startManualPlay("O26", false);
                } else {
                  notifyDone();
                }
              });
            };
            startManualPlay(String(d.folder), true);
          }
        };
      }
    } catch {}
    return () => {
      window.removeEventListener("olympia_audio_channel_change", handleChannelChange);
      window.removeEventListener("storage", handleStorage);
      try { bc?.close(); } catch {}
    };
  }, [connectPanner, getAudioContext, getDuckGain, killAllBgmAudio]);

  // Tự động khôi phục BGM mượt mà khi quay lại tab / focus cửa sổ, không khởi động lại bài hát
  useEffect(() => {
    if (typeof document === "undefined") return;
    const handleVisibility = () => {
      if (document.visibilityState === "visible" && enabled) {
        if (bgm.current && bgm.current.paused && !bgm.current.ended && !isBgmPausedExplicitlyRef.current) {
          bgm.current.play().catch(() => {});
        }
        if (audioCtxRef.current && audioCtxRef.current.state === "suspended") {
          audioCtxRef.current.resume().catch(() => {});
        }
      }
    };
    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("focus", handleVisibility);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("focus", handleVisibility);
    };
  }, [enabled]);

  // Audio-First Fast-Path (0ms): Plays pre-decoded RAM AudioBuffer immediately when socket packet arrives,
  // before React reconciles and paints the visual buzzer/verdict state (~28ms later).
  useEffect(() => {
    if (!enabled) return;
    const handleFastCue: FastCueListener = (cue) => {
      if (!cue || cue.kind === "stop" || !cue.sound) return;
      if (state?.manualAudioMode && !cue.isManual) return;
      if (dispatchedFastCueIds.has(cue.id)) return;
      dispatchedFastCueIds.add(cue.id);
      lastCue.current = cue.id;

      if (
        cue.sound.endsWith("bell_ring") &&
        !cue.sound.includes("KhoiDong") &&
        !cue.sound.includes("VuotChuongNgaiVat") &&
        !cue.sound.includes("VeDich")
      ) {
        pauseBgm();
      }

      const season = resolvedSeason;
      const activePan =
        (typeof window !== "undefined"
          ? (localStorage.getItem("olympia_audio_channel") as any)
          : null) ||
        channel ||
        cue.pan ||
        "both";
      const basePrimaryRaw = `/olympia-audio/${season}/${cue.sound}.mp3`;
      const baseFallbackRaw = `/olympia-audio/O26/${cue.sound}.mp3`;
      const primaryUrl = withOlympiaAudioVersion(resolveOlympiaAudioChannelUrl(basePrimaryRaw, activePan));
      const fallbackUrl = withOlympiaAudioVersion(resolveOlympiaAudioChannelUrl(baseFallbackRaw, activePan));
      const stereoPrimaryUrl = withOlympiaAudioVersion(basePrimaryRaw);

      const ctx = getAudioContext();
      const allowO26Fallback = season === "O26";
      const directVariantBuffer =
        ramSfxBufferCache.get(primaryUrl) ||
        (allowO26Fallback ? ramSfxBufferCache.get(fallbackUrl) : undefined);
      const buffer =
        directVariantBuffer ||
        (activePan !== "both" ? ramSfxBufferCache.get(stereoPrimaryUrl) : undefined);
      const bufferChannelToApply = directVariantBuffer ? "both" : activePan;

      if (ctx && buffer) {
        if (ctx.state === "suspended") {
          void ctx.resume().catch(() => {});
        }
        try {
          const srcNode = ctx.createBufferSource();
          srcNode.buffer = buffer;
          if (cue.playbackRate && cue.playbackRate > 0) {
            srcNode.playbackRate.value = cue.playbackRate;
          }
          const gainNode = ctx.createGain();
          gainNode.gain.value = 0.85;
          srcNode.connect(gainNode);

          if (!fastRoutingGraphRef.current) {
            fastRoutingGraphRef.current = createChannelRoutingGraph(ctx);
          }
          gainNode.connect(fastRoutingGraphRef.current.input);
          applyChannelRoutingGraph(ctx, fastRoutingGraphRef.current, bufferChannelToApply, 0.005);
          srcNode.onended = () => {
            try {
              srcNode.disconnect();
              gainNode.disconnect();
            } catch {}
          };
          srcNode.start(0);
          if (!directVariantBuffer && !ramSfxBufferCache.has(primaryUrl)) {
            void prewarmSfx(primaryUrl);
          }
          return;
        } catch {}
      }

      // Trigger background buffer decode if missing so subsequent buzzes always hit RAM 0ms fast-path
      if (!ramSfxBufferCache.has(primaryUrl)) {
        void prewarmSfx(primaryUrl);
      }

      // Fallback to prewarmed HTMLAudioElement; avoid cloneNode() quirks when busy
      const cached = sfxAudioCache.get(primaryUrl) || (allowO26Fallback ? sfxAudioCache.get(fallbackUrl) : undefined);
      const a =
        cached && (cached.paused || cached.ended)
          ? cached
          : new Audio(primaryUrl);
      a.crossOrigin = "anonymous";
      a.currentTime = 0;
      a.volume = 0.85;
      if (cue.playbackRate && cue.playbackRate > 0) {
        a.playbackRate = cue.playbackRate;
        (a as any).preservesPitch = false;
        (a as any).mozPreservesPitch = false;
        (a as any).webkitPreservesPitch = false;
      }
      if (activePan !== "both") {
        connectPanner(a, activePan);
      }
      registerActive(a);
      a.play().catch(() => {});
    };

    fastCueListeners.add(handleFastCue);
    return () => {
      fastCueListeners.delete(handleFastCue);
    };
  }, [enabled, resolvedSeason, audioSeason, state?.rulesetId, channel, getAudioContext, pauseBgm, connectPanner, registerActive, state?.manualAudioMode]);

  useEffect(() => {
    const cue = state?.cue;
    if (!cue) return;
    if (state?.manualAudioMode && !cue.isManual && cue.kind !== "stop") {
      lastCue.current = cue.id;
      return;
    }
    if (dispatchedFastCueIds.has(cue.id)) {
      lastCue.current = cue.id;
      return;
    }
    const isIntroTrackEarly = isIntroOrMusicTrack(cue.sound);
    const isBgmCueEarly = cue.kind === "bgm" || isIntroTrackEarly;
    const isSameLobbyIntroDifferentSeason = Boolean(
      lastCue.current === cue.id &&
      cue.sound === "6_NhacKhac/show_intro" &&
      state?.stage === "lobby" &&
      lastSeasonRef.current &&
      lastSeasonRef.current !== resolvedSeason
    );

    if (lastCue.current == null || isSameLobbyIntroDifferentSeason) {
      lastCue.current = cue.id;
      lastSeasonRef.current = resolvedSeason;
      // Nếu là âm thanh mở đầu khi tạo phòng ở sảnh chờ (show_intro), cho phép phát đúng 1 lần duy nhất trên lần sync đầu tiên (hoặc khi season thực khác sessionStorage cache)
      if (cue.sound === "6_NhacKhac/show_intro" && state.stage === "lobby" && (!hasPlayedIntroLobbyRef.current || isSameLobbyIntroDifferentSeason)) {
        if (!enabled || (!audioSeason && !state?.rulesetId)) {
          // audioSeason chưa đến hoặc audio chưa bật → đánh dấu chờ, sẽ phát khi đủ điều kiện
          pendingShowIntroRef.current = true;
          return;
        }
        hasPlayedIntroLobbyRef.current = true;
      } else if (isBgmCueEarly) {
        // R1: Không bỏ qua BGM cues trên lần sync đầu tiên!
        // Cho phép tiếp tục chạy xuống dưới để khởi tạo bgm.current và queue vào pendingCueRef.current
      } else {
        return; // do not replay SFX on first sync
      }
    } else {
      lastSeasonRef.current = resolvedSeason;
      if (cue.id === lastCue.current) {
        if (!bgm.current || bgm.current.ended) return;
        if (isBgmPausedExplicitlyRef.current) return;
        const isKdExpired = Boolean(state?.khoiDong?.globalTimer && state.khoiDong.globalTimer.remainingMs <= 0);
        const isKdDone = state?.khoiDong?.phase === "segmentDone" || state?.khoiDong?.phase === "intro" || !state?.khoiDong?.started;
        if (isKdExpired || isKdDone) return;
        if (enabled && isBgmCueEarly && bgm.current && bgm.current.paused) {
          bgm.current.play().catch(() => {});
        }
        return;
      } else {
        lastCue.current = cue.id;
      }
    }
    if (!enabled) return;

    if (cue.kind === ("pause_bgm" as any)) {
      pauseBgm();
      return;
    }

    if (cue.kind === ("resume_bgm" as any)) {
      resumeBgm();
      return;
    }

    if (cue.kind === "stop" || !cue.sound) {
      pendingCueRef.current = null;
      stopRoundLeadTracks("all");
      stopBgm(true);
      activeAudioSet.current.forEach((a) => {
        try {
          a.pause();
          a.currentTime = 0;
        } catch {}
      });
      activeAudioSet.current.clear();
      return;
    }

    // Single-Channel Round Lifecycle:
    // 1. Khi bắt đầu intro vòng (section_intro): ngắt dứt điểm show_intro / contest_intro / contestant_intro / BGM cũ
    // 2. Khi mở vòng (start_round): ngắt ngay section_intro & BGM intro cũ
    // 3. Khi vào lượt thi/câu hỏi (ready, open_question, show_row, show_question, on_stage, countdown): ngắt ngay section_intro & start_round (không chạm BGM đếm giờ)
    const isSectionIntroCue = /(?:^|\/)section_intro(?:\.mp3)?$/.test(cue.sound);
    const isStartRoundCue = /(?:^|\/)start_round(?:\.mp3)?$/.test(cue.sound);
    if (isSectionIntroCue) {
      pendingCueRef.current = null;
      stopRoundLeadTracks("all");
      stopBgm(true);
    } else if (isStartRoundCue) {
      stopRoundLeadTracks("all");
      stopBgm(true);
    } else if (isStartRoundCancelTrigger(cue.sound)) {
      stopRoundLeadTracks("all");
    }

    // Khi có âm thanh kết thúc lượt (finish_turn), lập tức dừng toàn bộ countdown BGM & lead track đang phát
    if (cue.sound.endsWith("finish_turn")) {
      stopRoundLeadTracks("all");
      stopBgm(true);
    }

    const cleanCueKey = cue.sound.replace(/\.mp3$/, "");
    if (
      (cue.kind === "bgm" || isIntroTrackEarly) &&
      bgm.current &&
      !bgm.current.paused &&
      ((bgm.current.src && bgm.current.src.includes(cleanCueKey)) ||
        (bgm.current as any).__olympiaTrackId === cleanCueKey)
    ) {
      return; // Continuous playback without restarting
    }

    // Tuyệt đối không pause BGM ở vòng Khởi Động, Vượt Chướng Ngại Vật và khi đếm 5s cướp điểm Về Đích khi bấm chuông
    if (
      cue.sound.endsWith("bell_ring") &&
      !cue.sound.includes("KhoiDong") &&
      !cue.sound.includes("VuotChuongNgaiVat") &&
      !cue.sound.includes("VeDich")
    ) {
      pauseBgm();
    }

    const season = resolvedSeason;
    const userPrefChannel = typeof window !== "undefined" ? (localStorage.getItem("olympia_audio_channel") as any) : null;
    const currentChannel = userPrefChannel || channel || cue.pan || "both";
    const entranceSeatCount = Math.max(
      1,
      state?.entranceState?.seatGestures?.length ||
        state?.seats?.length ||
        state?.seatCount ||
        4
    );
    const isContestantIntroCue = /(?:^|\/)contestant_intro(?:\.mp3)?$/.test(cue.sound);
    const forceLoopContestantIntro = shouldLoopContestantIntro(cue.sound, entranceSeatCount);
    const isIntroTrack = isIntroOrMusicTrack(cue.sound);
    const isBgmCue = cue.kind === "bgm" || isIntroTrack || forceLoopContestantIntro;
    const isCountdown = isCountdownTrack(cue.sound);
    const looping = isBgmCue && !isCountdown && isLoopingBgm(cue.sound);

    const play = (s: string, fallback: boolean) => {
      // Load the matching channel MP3 variant (_left / _right / base) directly for clean dual-ear playback,
      // falling back to WebAudio panner only for legacy single-file tracks.
      let soundUrl: string;
      if (cue.sound.startsWith("/") || cue.sound.startsWith("http")) {
        soundUrl = withOlympiaAudioVersion(resolveOlympiaAudioChannelUrl(cue.sound, currentChannel));
      } else if (/^O(?:13-21|20|22|23|24-25|26)\//.test(cue.sound)) {
        soundUrl = withOlympiaAudioVersion(
          resolveOlympiaAudioChannelUrl(`/olympia-audio/${cue.sound.replace(/\.mp3$/, "")}.mp3`, currentChannel)
        );
      } else {
        soundUrl = withOlympiaAudioVersion(
          resolveOlympiaAudioChannelUrl(`/olympia-audio/${s}/${cue.sound.replace(/\.mp3$/, "")}.mp3`, currentChannel)
        );
      }

      const startResolvedAudio = (resolvedUrl: string, usedPhraseExtender: boolean) => {
        let a: HTMLAudioElement;
        const isFrequentSfx = cue.sound.endsWith("bell_ring") || cue.sound.endsWith("correct") || cue.sound.endsWith("wrong");
        if (isFrequentSfx && sfxAudioCache.has(resolvedUrl)) {
          const cached = sfxAudioCache.get(resolvedUrl)!;
          if (cached.paused || cached.ended) {
            cached.currentTime = 0;
            a = cached;
          } else {
            a = new Audio(resolvedUrl);
            a.crossOrigin = "anonymous";
          }
        } else {
          a = new Audio(resolvedUrl);
          if (!resolvedUrl.startsWith("blob:")) {
            a.crossOrigin = "anonymous";
          }
          if (isFrequentSfx) sfxAudioCache.set(resolvedUrl, a);
        }
        (a as any).__olympiaTrackId = cleanCueKey;
        const isOpenQuestion = cue.sound.includes("open_question");
        const defaultSfxVol = isOpenQuestion ? 0.95 : 0.85;
        a.loop = looping;
        a.volume = (isBgmCue && !isCountdown && !isIntroTrack) ? 0 : defaultSfxVol;
        if (cue.playbackRate && cue.playbackRate > 0) {
          a.playbackRate = cue.playbackRate;
          (a as any).preservesPitch = false;
          (a as any).mozPreservesPitch = false;
          (a as any).webkitPreservesPitch = false;
        }
        connectPanner(a, currentChannel);
        registerActive(a);
        if (isRoundLeadTrack(cue.sound)) {
          activeRoundLeadAudioSet.current.add(a);
        }

        a.onerror = () => {
          // Ignore benign `error` events caused by intentional teardown (src attribute already removed):
          // only genuine load/decode failures may trigger the fallback chain below.
          if (!a.getAttribute("src")) return;
          activeAudioSet.current.delete(a);
          activeBgmSet.current.delete(a);
          activeRoundLeadAudioSet.current.delete(a);
          if (bgm.current === a) bgm.current = null;
          // Never keep a broken element in the pooled SFX cache (it would stay silent forever)
          if (sfxAudioCache.get(resolvedUrl) === a) sfxAudioCache.delete(resolvedUrl);
          // Detaches onerror first, so this can never re-enter (no error -> src reset -> error loop)
          disposeAudioElement(a);
          // First try resolving closest valid timer track inside the same season (e.g., arrange/match duration in O22)
          const vdTickMatch = /^4_VeDich\/(\d+)s_tick$/.exec(cue.sound);
          const vdPracticeMatch = /^4_VeDich\/(\d+)s_practice$/.exec(cue.sound);
          let altSound: string | null = null;
          if (/tick_(?:10|40)s/.test(cue.sound)) {
            altSound = cue.sound.replace(/tick_(?:10|40)s/, "tick_20s");
          } else if (vdTickMatch) {
            const sec = Number(vdTickMatch[1]);
            const valid = s === "O26" ? [10, 15, 20] : [10, 15, 20, 30];
            const nearest = valid.reduce((prev, cur) => (Math.abs(cur - sec) < Math.abs(prev - sec) ? cur : prev), valid[0]);
            if (nearest !== sec) altSound = `4_VeDich/${nearest}s_tick`;
          } else if (vdPracticeMatch) {
            const sec = Number(vdPracticeMatch[1]);
            const valid = [15, 20, 30, 40, 60];
            const nearest = valid.reduce((prev, cur) => (Math.abs(cur - sec) < Math.abs(prev - sec) ? cur : prev), valid[0]);
            if (nearest !== sec) altSound = `4_VeDich/${nearest}s_practice`;
          }

          if (altSound) {
            const alt = new Audio(
              withOlympiaAudioVersion(resolveOlympiaAudioChannelUrl(`/olympia-audio/${s}/${altSound}.mp3`, currentChannel))
            );
            alt.crossOrigin = "anonymous";
            connectPanner(alt, currentChannel);
            registerActive(alt);
            if (isBgmCue) crossfadeToBgm(alt, BGM_CROSSFADE_MS, isCountdown, isIntroTrack);
            else {
              alt.play().catch((err) => {
                if (err && err.name === "NotAllowedError") {
                  pendingCueRef.current = () => {
                    alt.currentTime = 0;
                    alt.play().catch(() => {});
                  };
                }
              });
            }
            return;
          }
          // Only fall back to O26 when same-season asset/clamped alternative truly doesn't exist (and keep O13-21 isolated)
          if (fallback && s !== "O26" && !s.includes("O13-21")) {
            play("O26", false);
          }
        };

        if (cue.kind === "sound" && (cue.sound.includes("start_round") || cue.sound.includes("open_question") || cue.sound.includes("ready"))) {
          // USER REQUIREMENT: Khi chuyển vòng hoặc mở câu hỏi, crossfade tắt ngay âm thanh intro/chào thí sinh trong 1s (chỉ tắt khi không kích hoạt bgmSound đồng thời)
          if (!cue.bgmSound) {
            fadeOutAndStopBgm(1000);
          }
        }

        if (cue.bgmSound) {
          const bgmTrack = cue.bgmSound;
          const bgmUrl = withOlympiaAudioVersion(
            resolveOlympiaAudioChannelUrl(`/olympia-audio/${season}/${bgmTrack}.mp3`, currentChannel)
          );

          const bgmAudio = new Audio(bgmUrl);
          bgmAudio.crossOrigin = "anonymous";
          bgmAudio.loop = isLoopingBgm(bgmTrack);
          bgmAudio.volume = 0;
          connectPanner(bgmAudio, currentChannel);
          registerActive(bgmAudio);
          crossfadeToBgm(bgmAudio, BGM_CROSSFADE_MS, false, false);
        }

        if (isBgmCue) {
          crossfadeToBgm(a, BGM_CROSSFADE_MS, isCountdown, isIntroTrack);
          const isOpeningContestIntro = cue.sound.includes("contest_intro") || cue.sound.includes("show_intro");
          // Opening theme ("contest_intro", "show_intro") and phrase-spliced contestant_intro play strictly ONCE (remainingLoops = 0);
          // fallback loop only activates if N >= 5 and WebAudio splicing was unavailable.
          const maxLoops = isOpeningContestIntro || usedPhraseExtender
            ? 0
            : forceLoopContestantIntro
              ? 99
              : 0;

          if (maxLoops > 0) {
            setupIntroSeamlessLoop(a, forceLoopContestantIntro, maxLoops);
          }
        } else {
          (a as any).__baseVol = defaultSfxVol;
          a.volume = isCountdownTrack(cue.sound)
            ? Math.max(0.04, Math.min(1, defaultSfxVol * getDuckGain()))
            : defaultSfxVol;
          a.play().catch((err) => {
            if (err && err.name === "NotAllowedError") {
              pendingCueRef.current = () => {
                a.currentTime = 0;
                a.play().catch(() => {});
              };
            }
          });
        }
      };

      if (isContestantIntroCue) {
        const syncReadyUrl = getCachedContestantIntroUrl(soundUrl, entranceSeatCount);
        if (syncReadyUrl) {
          startResolvedAudio(syncReadyUrl, true);
          return;
        }
        const cueIdAtDispatch = cue.id;
        const decodeCtx = getAudioContext() || getSharedDecodeAudioContext();
        void buildOrGetContestantIntroUrl(decodeCtx, soundUrl, entranceSeatCount).then((builtUrl) => {
          if (lastCue.current !== cueIdAtDispatch || !enabledRef.current) return;
          if (builtUrl) {
            startResolvedAudio(builtUrl, true);
          } else {
            startResolvedAudio(soundUrl, false);
          }
        });
        return;
      }

      startResolvedAudio(soundUrl, false);
    };
    play(season, true);
  }, [
    state?.cue,
    state?.stage,
    state?.rulesetId,
    state?.seatCount,
    state?.seats?.length,
    resolvedSeason,
    audioSeason,
    enabled,
    channel,
    stopBgm,
    pauseBgm,
    resumeBgm,
    getAudioContext,
    crossfadeToBgm,
    fadeOutAndStopBgm,
    setupIntroSeamlessLoop,
    connectPanner,
    registerActive,
    stopRoundLeadTracks,
  ]);

  useEffect(() => () => {
    pendingCueRef.current = null;
    stopBgm();
  }, [stopBgm]);

  // Khi trận đấu đã bắt đầu (stage !== "lobby"), tự động ngắt ngay lập tức nhạc sảnh chờ show_intro nếu vẫn còn đang phát
  useEffect(() => {
    if (!state || state.stage === "lobby") return;
    pendingShowIntroRef.current = false;
    activeBgmSet.current.forEach((a) => {
      if (a.src && a.src.includes("show_intro")) {
        try {
          a.pause();
          a.currentTime = 0;
          disposeAudioElement(a);
        } catch {}
        activeBgmSet.current.delete(a);
      }
    });
    if (bgm.current && bgm.current.src && bgm.current.src.includes("show_intro")) {
      try {
        bgm.current.pause();
        bgm.current.currentTime = 0;
        disposeAudioElement(bgm.current);
      } catch {}
      bgm.current = null;
    }
  }, [state?.stage]);

  // Pre-warm spliced contestant_intro WAV blob URL during Opening Ceremony (for N <= 2 or N >= 5)
  // so entrance:start triggers at 0ms latency with zero runtime hitch.
  useEffect(() => {
    if (!enabled || !state || state.stage === "finished" || state.entranceCompleted) return;
    const seatN = Math.max(
      1,
      state.entranceState?.seatGestures?.length || state.seats?.length || state.seatCount || 4
    );
    if (seatN === 3 || seatN === 4) return;
    const userPrefChannel =
      typeof window !== "undefined" ? (localStorage.getItem("olympia_audio_channel") as any) : null;
    const curChannel = userPrefChannel || channel || "both";
    const targetUrl = withOlympiaAudioVersion(
      resolveOlympiaAudioChannelUrl(`/olympia-audio/${resolvedSeason}/6_NhacKhac/contestant_intro.mp3`, curChannel)
    );
    const decodeCtx = getAudioContext() || getSharedDecodeAudioContext();
    void buildOrGetContestantIntroUrl(decodeCtx, targetUrl, seatN);
  }, [
    enabled,
    state?.stage,
    state?.introStandby,
    state?.entranceCompleted,
    state?.seats?.length,
    state?.seatCount,
    resolvedSeason,
    channel,
    getAudioContext,
  ]);

  // Retry show_intro khi audioSeason vừa arrive hoặc unmuting (fix race condition: state đến trước audioSeason)
  useEffect(() => {
    const effectiveSeason = (state?.rulesetId && RULESETS[state.rulesetId]?.audioSeason) || audioSeason;
    if (!effectiveSeason || !pendingShowIntroRef.current || !enabled) return;
    pendingShowIntroRef.current = false;
    hasPlayedIntroLobbyRef.current = true;
    lastSeasonRef.current = effectiveSeason;
    if (state?.stage && state.stage !== "lobby") return;
    const season = effectiveSeason;
    const userPrefChannel = typeof window !== "undefined" ? (localStorage.getItem("olympia_audio_channel") as any) : null;
    const currentChannel = userPrefChannel || channel || "both";
    const tryPlay = (s: string) => {
      const a = new Audio(
        withOlympiaAudioVersion(resolveOlympiaAudioChannelUrl(`/olympia-audio/${s}/6_NhacKhac/show_intro.mp3`, currentChannel))
      );
      a.crossOrigin = "anonymous";
      a.volume = 0.85;
      connectPanner(a, currentChannel);
      registerActiveFromIntro(a);
      crossfadeToBgm(a, BGM_CROSSFADE_MS, false, true);
      // show_intro plays strictly ONCE without looping
      a.onerror = () => {
        if (s !== "O26" && !s.includes("O13-21")) tryPlay("O26"); // fallback only if not in O13-21
      };
    };
    const registerActiveFromIntro = (a: HTMLAudioElement) => {
      activeAudioSet.current.add(a);
      const cleanup = () => activeAudioSet.current.delete(a);
      a.addEventListener("ended", cleanup, { once: true });
      a.addEventListener("error", cleanup, { once: true });
    };
    tryPlay(season);
  }, [audioSeason, state?.rulesetId, resolvedSeason, channel, enabled, state?.stage, crossfadeToBgm, connectPanner]);
}

export function useStableToken(): string {
  return useMemo(() => {
    if (typeof window === "undefined") return "";
    // Use sessionStorage so each browser tab gets its own unique contestant token (allowing multi-tab testing on 1 machine)
    // while still persisting across F5 page reloads within the same tab.
    let t = sessionStorage.getItem("olympia_player_token");
    if (!t) {
      t = (crypto.randomUUID?.() ?? Math.random().toString(36).slice(2) + Date.now().toString(36)).slice(0, 60);
      sessionStorage.setItem("olympia_player_token", t);
    }
    return t;
  }, []);
}
