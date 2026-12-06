"use client";

import { getSharedOlympiaAudioContext, getSharedOlympiaAudioDestination } from "./tts";

export type CrowdReactionKind =
  | "applause"
  | "cheer"
  | "hype"
  | "suspense_silence"
  | "humorous_gasp";

const CROWD_PREF_KEY = "quizorra_olympia_crowd_audio_v1";
const CROWD_DEDUP_KEY = "quizorra_olympia_crowd_last_event_v1";

export function isCrowdAudioEnabled(): boolean {
  if (typeof window === "undefined") return true;
  try {
    const raw = window.localStorage?.getItem(CROWD_PREF_KEY);
    if (raw === "false" || raw === "0") return false;
  } catch {}
  return true;
}

export function setCrowdAudioEnabled(enabled: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage?.setItem(CROWD_PREF_KEY, enabled ? "true" : "false");
  } catch {}
}

/** Prevents duplicate playback across Host Sandbox & DisplayScreen for the same broadcast event. */
function claimCrowdEventKey(eventKey?: string): boolean {
  if (!eventKey || typeof window === "undefined") return true;
  try {
    const now = Date.now();
    const raw = window.localStorage?.getItem(CROWD_DEDUP_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { key?: string; at?: number };
      if (parsed?.key === eventKey && typeof parsed.at === "number" && now - parsed.at < 1800) {
        return false;
      }
    }
    window.localStorage?.setItem(CROWD_DEDUP_KEY, JSON.stringify({ key: eventKey, at: now }));
  } catch {
    // ignore storage errors
  }
  return true;
}

function createStereoPinkClapBed(ctx: AudioContext, durationSec: number): AudioBuffer {
  const channels = 2;
  const len = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
  const buf = ctx.createBuffer(channels, len, ctx.sampleRate);
  for (let ch = 0; ch < channels; ch++) {
    const data = buf.getChannelData(ch);
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    let b3 = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.996 * b0 + w * 0.042;
      b1 = 0.981 * b1 + w * 0.068;
      b2 = 0.935 * b2 + w * 0.14;
      b3 = 0.72 * b3 + w * 0.24;
      // Add organic random skin-clap micro-bursts across the noise bed
      const grain = Math.random() < 0.012 ? 1.55 + Math.random() * 0.8 : 0.75;
      data[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + b3 + w * 0.28) * 0.45 * grain));
    }
  }
  return buf;
}

function createHandClapTransientBuffer(ctx: AudioContext, decayMs: number): AudioBuffer {
  const dur = Math.max(0.035, decayMs / 1000);
  const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  const attackSamples = Math.max(8, Math.floor(ctx.sampleRate * 0.0014));
  let hpPrev = 0;
  let hpOut = 0;
  for (let i = 0; i < len; i++) {
    const tNorm = i / len;
    const attack = i < attackSamples ? i / attackSamples : 1;
    // Two-stage clap envelope: initial palm slap + short studio bounce
    const bounce = tNorm > 0.28 && tNorm < 0.5 ? 1.18 : 1.0;
    const env = attack * Math.pow(1 - tNorm, 2.35) * bounce;
    const w = Math.random() * 2 - 1;
    hpOut = 0.82 * (hpOut + w - hpPrev);
    hpPrev = w;
    data[i] = Math.max(-1, Math.min(1, (hpOut * 0.72 + w * 0.42) * env));
  }
  return buf;
}

function connectWithPan(
  ctx: AudioContext,
  node: AudioNode,
  panValue: number,
  dest: AudioNode
): void {
  if (typeof ctx.createStereoPanner === "function") {
    const panner = ctx.createStereoPanner();
    panner.pan.setValueAtTime(Math.max(-0.95, Math.min(0.95, panValue)), ctx.currentTime);
    node.connect(panner);
    panner.connect(dest);
  } else {
    node.connect(dest);
  }
}

function createStudioHallBus(ctx: AudioContext, mainDest: AudioNode, wetLevel = 0.28): GainNode {
  const dryIn = ctx.createGain();
  dryIn.gain.setValueAtTime(1.0, ctx.currentTime);
  dryIn.connect(mainDest);

  if (typeof ctx.createDelay === "function") {
    try {
      const wetGain = ctx.createGain();
      wetGain.gain.setValueAtTime(wetLevel, ctx.currentTime);

      const d1 = ctx.createDelay(0.25);
      d1.delayTime.setValueAtTime(0.041, ctx.currentTime);
      const d2 = ctx.createDelay(0.25);
      d2.delayTime.setValueAtTime(0.074, ctx.currentTime);

      const damp = ctx.createBiquadFilter();
      damp.type = "lowpass";
      damp.frequency.setValueAtTime(2400, ctx.currentTime);

      const fb = ctx.createGain();
      fb.gain.setValueAtTime(0.24, ctx.currentTime);

      dryIn.connect(d1);
      d1.connect(damp);
      damp.connect(d2);
      d2.connect(fb);
      fb.connect(d1);
      damp.connect(wetGain);
      d2.connect(wetGain);
      wetGain.connect(mainDest);
    } catch {
      // Fallback dry only if DelayNode unavailable
    }
  }
  return dryIn;
}

function spawnApplauseLayers(
  ctx: AudioContext,
  bus: AudioNode,
  now: number,
  options: {
    durationSec: number;
    intensity: number;
    clapCount: number;
    rhythmicBoost?: boolean;
  }
): void {
  const { durationSec, intensity, clapCount, rhythmicBoost } = options;

  // Layer A1: Warm lower-mid studio palm body (650-1050Hz)
  const bedBuf = createStereoPinkClapBed(ctx, durationSec);
  const bodySrc = ctx.createBufferSource();
  bodySrc.buffer = bedBuf;
  const bodyFilter = ctx.createBiquadFilter();
  bodyFilter.type = "bandpass";
  bodyFilter.frequency.setValueAtTime(790, now);
  bodyFilter.Q.setValueAtTime(0.65, now);

  // Layer A2: Crisp upper skin-clap shimmer (1850-2650Hz)
  const crispSrc = ctx.createBufferSource();
  crispSrc.buffer = bedBuf;
  const crispFilter = ctx.createBiquadFilter();
  crispFilter.type = "bandpass";
  crispFilter.frequency.setValueAtTime(2150, now);
  crispFilter.Q.setValueAtTime(0.8, now);

  const bedGain = ctx.createGain();
  bedGain.gain.setValueAtTime(0.001, now);
  bedGain.gain.linearRampToValueAtTime(0.46 * intensity, now + 0.34);

  // Sustained wave swells (realistic human applause rises and settles naturally instead of ending quickly)
  const sustainEnd = Math.max(0.9, durationSec - 1.25);
  for (let t = 0.48; t < sustainEnd; t += 0.22) {
    const wave = rhythmicBoost
      ? t % 0.44 < 0.22
        ? 0.54
        : 0.36
      : 0.38 + Math.random() * 0.16;
    bedGain.gain.linearRampToValueAtTime(wave * intensity, now + t);
  }
  bedGain.gain.linearRampToValueAtTime(0.24 * intensity, now + sustainEnd + 0.35);
  bedGain.gain.exponentialRampToValueAtTime(0.001, now + durationSec);

  bodySrc.connect(bodyFilter);
  bodyFilter.connect(bedGain);
  crispSrc.connect(crispFilter);
  crispFilter.connect(bedGain);
  bedGain.connect(bus);

  bodySrc.start(now);
  bodySrc.stop(now + durationSec + 0.02);
  crispSrc.start(now);
  crispSrc.stop(now + durationSec + 0.02);

  // Layer B: Discrete stereo individual hand-clap bursts across the bleachers
  const transientVariants = [
    createHandClapTransientBuffer(ctx, 34),
    createHandClapTransientBuffer(ctx, 46),
    createHandClapTransientBuffer(ctx, 58),
  ];

  for (let i = 0; i < clapCount; i++) {
    const progress = i / Math.max(1, clapCount - 1);
    const offset = rhythmicBoost
      ? (i * (durationSec * 0.82)) / clapCount + (Math.random() - 0.5) * 0.045
      : 0.04 + Math.pow(progress, 0.92) * (durationSec - 0.52) + Math.random() * 0.14;
    if (offset >= durationSec - 0.12) continue;

    // Envelope taper near tail
    const tailAtten =
      offset < 0.35
        ? 0.45 + (offset / 0.35) * 0.55
        : offset > durationSec - 1.1
        ? Math.max(0.18, (durationSec - offset) / 1.1)
        : 1.0;

    const cSrc = ctx.createBufferSource();
    cSrc.buffer = transientVariants[i % transientVariants.length];
    cSrc.playbackRate.setValueAtTime(0.86 + Math.random() * 0.32, now + offset);

    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.setValueAtTime(980 + Math.random() * 1950, now + offset);
    bp.Q.setValueAtTime(1.15 + Math.random() * 0.9, now + offset);

    const g = ctx.createGain();
    const peak = (0.16 + Math.random() * 0.22) * intensity * tailAtten;
    g.gain.setValueAtTime(peak, now + offset);

    cSrc.connect(bp);
    bp.connect(g);
    connectWithPan(ctx, g, (Math.random() * 2 - 1) * 0.85, bus);
    cSrc.start(now + offset);
  }
}

/**
 * Synthesizes overlapping male & female studio audience cheers, whoops, and chants
 * ("Húúú! / Hò! / Ôi hay quá!") using dual vocal formants + glottal pitch glides.
 */
function spawnCrowdCheerChorus(
  ctx: AudioContext,
  bus: AudioNode,
  now: number,
  options: {
    voiceCount: number;
    spanSec: number;
    intensity: number;
    mode: "cheer" | "hype" | "gasp";
  }
): void {
  const { voiceCount, spanSec, intensity, mode } = options;
  const breathBuf = createStereoPinkClapBed(ctx, 1.4);

  for (let v = 0; v < voiceCount; v++) {
    const startAt =
      mode === "gasp"
        ? 0.03 + v * 0.065 + Math.random() * 0.05
        : 0.06 + (v / Math.max(1, voiceCount)) * (spanSec * 0.72) + Math.random() * 0.12;
    const isFemaleOrYouth = v % 2 === 0;

    const dur =
      mode === "gasp"
        ? 0.72 + Math.random() * 0.38
        : mode === "hype"
        ? 0.42 + Math.random() * 0.28
        : 0.62 + Math.random() * 0.48;

    const basePitch = isFemaleOrYouth
      ? 295 + Math.random() * 105
      : 155 + Math.random() * 65;

    // Harmonic glottal excitation (richer than noise alone -> sounds like real voices chanting/whooping)
    const osc = ctx.createOscillator();
    osc.type = v % 3 === 0 ? "triangle" : "sawtooth";
    if (mode === "gasp") {
      // Expressive downward "Ồooo!"
      osc.frequency.setValueAtTime(basePitch * 1.18, now + startAt);
      osc.frequency.exponentialRampToValueAtTime(basePitch * 0.74, now + startAt + dur * 0.85);
    } else if (mode === "hype") {
      // Punchy stadium "Hò! / Yeah!"
      osc.frequency.setValueAtTime(basePitch * 0.92, now + startAt);
      osc.frequency.linearRampToValueAtTime(basePitch * 1.24, now + startAt + dur * 0.35);
      osc.frequency.linearRampToValueAtTime(basePitch * 1.04, now + startAt + dur);
    } else {
      // Rising crowd whoop "Húúú / Ôi tuyệt!"
      osc.frequency.setValueAtTime(basePitch * 0.88, now + startAt);
      osc.frequency.linearRampToValueAtTime(basePitch * 1.38, now + startAt + dur * 0.45);
      osc.frequency.linearRampToValueAtTime(basePitch * 1.08, now + startAt + dur);
    }

    // Vowel Formant F1 ("Ô" / "U" -> "A/O") + F2 brightness
    const f1 = ctx.createBiquadFilter();
    f1.type = "bandpass";
    f1.Q.setValueAtTime(3.2, now + startAt);
    if (mode === "gasp") {
      f1.frequency.setValueAtTime(590 + Math.random() * 90, now + startAt);
      f1.frequency.exponentialRampToValueAtTime(310, now + startAt + dur * 0.9);
    } else {
      f1.frequency.setValueAtTime(isFemaleOrYouth ? 620 : 410, now + startAt);
      f1.frequency.linearRampToValueAtTime(isFemaleOrYouth ? 980 : 690, now + startAt + dur * 0.42);
      f1.frequency.linearRampToValueAtTime(isFemaleOrYouth ? 740 : 520, now + startAt + dur);
    }

    // Add crowd air/breathiness so voices blend naturally into the bleachers
    const breathSrc = ctx.createBufferSource();
    breathSrc.buffer = breathBuf;
    const breathFilter = ctx.createBiquadFilter();
    breathFilter.type = "bandpass";
    breathFilter.frequency.setValueAtTime(isFemaleOrYouth ? 1350 : 920, now + startAt);
    breathFilter.Q.setValueAtTime(1.8, now + startAt);

    const oscGain = ctx.createGain();
    oscGain.gain.setValueAtTime(0.24, now + startAt);

    const breathGain = ctx.createGain();
    breathGain.gain.setValueAtTime(0.45, now + startAt);

    const voiceGain = ctx.createGain();
    const peak = (mode === "gasp" ? 0.14 : 0.16 + Math.random() * 0.08) * intensity;
    voiceGain.gain.setValueAtTime(0.001, now + startAt);
    voiceGain.gain.linearRampToValueAtTime(peak, now + startAt + Math.min(0.14, dur * 0.25));
    voiceGain.gain.linearRampToValueAtTime(peak * 0.72, now + startAt + dur * 0.65);
    voiceGain.gain.exponentialRampToValueAtTime(0.001, now + startAt + dur);

    osc.connect(oscGain);
    oscGain.connect(f1);
    breathSrc.connect(breathFilter);
    breathFilter.connect(breathGain);
    breathGain.connect(f1);
    f1.connect(voiceGain);

    const pan = ((v / Math.max(1, voiceCount - 1)) * 2 - 1) * 0.78;
    connectWithPan(ctx, voiceGain, pan, bus);

    osc.start(now + startAt);
    osc.stop(now + startAt + dur + 0.03);
    breathSrc.start(now + startAt);
    breathSrc.stop(now + startAt + Math.min(1.38, dur + 0.03));
  }
}

/**
 * Multi-Layered Studio Audience & Cheer Synthesizer for Olympia Auto-Host:
 * - Realistic 3.8s-4.6s stereo applause with discrete palm transients & studio hall ambience
 * - Layered male/female crowd cheers, whoops ("hú/hò/ôi") & hype chants
 * - Shared Web Audio context + stereo channel router + cross-tab dedup via `eventKey`
 */
export function playCrowdReaction(
  kind: CrowdReactionKind,
  options?: { volume?: number; enabled?: boolean; eventKey?: string }
): void {
  if (typeof window === "undefined") return;
  if (options?.enabled === false || !isCrowdAudioEnabled()) return;
  if (!claimCrowdEventKey(options?.eventKey)) return;

  const ctx = getSharedOlympiaAudioContext();
  if (!ctx) return;

  try {
    if (ctx.state === "suspended") {
      void ctx.resume().catch(() => {});
    }
    const dest = getSharedOlympiaAudioDestination(ctx);
    const now = ctx.currentTime;
    const masterGain = ctx.createGain();
    const vol = Math.max(0.08, Math.min(0.75, options?.volume ?? 0.34));
    masterGain.gain.setValueAtTime(vol, now);
    masterGain.connect(dest);

    const hallBus = createStudioHallBus(ctx, masterGain, kind === "suspense_silence" ? 0.18 : 0.32);

    if (kind === "applause") {
      spawnApplauseLayers(ctx, hallBus, now, {
        durationSec: 3.85,
        intensity: 1.0,
        clapCount: 58,
      });
      return;
    }

    if (kind === "cheer") {
      // Heavy full-studio applause + overlapping crowd cheers/whoops ("hò reo / hú vang")
      spawnApplauseLayers(ctx, hallBus, now, {
        durationSec: 4.55,
        intensity: 1.15,
        clapCount: 72,
      });
      spawnCrowdCheerChorus(ctx, hallBus, now, {
        voiceCount: 9,
        spanSec: 2.3,
        intensity: 1.05,
        mode: "cheer",
      });
      return;
    }

    if (kind === "hype") {
      // Rhythmic hype clapping + excited crowd chant swells
      spawnApplauseLayers(ctx, hallBus, now, {
        durationSec: 3.25,
        intensity: 0.95,
        clapCount: 44,
        rhythmicBoost: true,
      });
      spawnCrowdCheerChorus(ctx, hallBus, now, {
        voiceCount: 6,
        spanSec: 1.75,
        intensity: 0.95,
        mode: "hype",
      });
      return;
    }

    if (kind === "suspense_silence") {
      // Dramatic S14 studio hush + soft double heartbeat thump + tension shimmer
      const playBeat = (offset: number, freq: number, amp: number) => {
        const osc = ctx.createOscillator();
        osc.type = "sine";
        osc.frequency.setValueAtTime(freq, now + offset);
        osc.frequency.exponentialRampToValueAtTime(Math.max(36, freq * 0.72), now + offset + 0.32);
        const pulseGain = ctx.createGain();
        pulseGain.gain.setValueAtTime(0.001, now + offset);
        pulseGain.gain.linearRampToValueAtTime(amp, now + offset + 0.045);
        pulseGain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.42);
        osc.connect(pulseGain);
        pulseGain.connect(hallBus);
        osc.start(now + offset);
        osc.stop(now + offset + 0.46);
      };
      playBeat(0.0, 64, 0.36);
      playBeat(0.32, 54, 0.24);
      return;
    }

    if (kind === "humorous_gasp") {
      // Studio "Ồooo!" audience reaction + sympathetic sparse claps
      spawnCrowdCheerChorus(ctx, hallBus, now, {
        voiceCount: 6,
        spanSec: 0.9,
        intensity: 0.9,
        mode: "gasp",
      });
      spawnApplauseLayers(ctx, hallBus, now + 0.45, {
        durationSec: 1.65,
        intensity: 0.34,
        clapCount: 12,
      });
    }
  } catch {
    // Ignore non-fatal WebAudio synthesis failures
  }
}
