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

/**
 * Synthesizes a realistic single human hand-clap waveform (multi-finger micro-impacts +
 * resonant hollow palm cavity formant, zero continuous white/pink rain hiss).
 */
function buildSingleClapSamples(
  sampleRate: number,
  decayMs: number,
  palmFreqHz: number,
  brightFactor: number
): Float32Array {
  const dur = Math.max(0.028, decayMs / 1000);
  const len = Math.max(1, Math.floor(sampleRate * dur));
  const out = new Float32Array(len);

  // 2-state biquad bandpass coefficients around hollow palm cavity resonance (850-1750Hz)
  const w0 = (2 * Math.PI * palmFreqHz) / sampleRate;
  const Q = 2.4 + (1 - brightFactor) * 1.4;
  const alpha = Math.sin(w0) / (2 * Q);
  const b0 = alpha;
  const b2 = -alpha;
  const a0 = 1 + alpha;
  const a1 = -2 * Math.cos(w0);
  const a2 = 1 - alpha;

  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;

  // Authentic palm slap consists of 2-3 tight finger-to-palm micro-impacts within 0..10ms
  const hit2Sample = Math.floor(sampleRate * (0.0032 + Math.random() * 0.0024));
  const hit3Sample = Math.floor(sampleRate * (0.0068 + Math.random() * 0.0032));

  for (let i = 0; i < len; i++) {
    const tSec = i / sampleRate;
    const attack = i < 18 ? i / 18 : 1;
    const micro1 = Math.exp(-tSec * 195);
    const micro2 = i >= hit2Sample ? 0.72 * Math.exp(-(i - hit2Sample) / (sampleRate * 0.0045)) : 0;
    const micro3 = i >= hit3Sample ? 0.52 * Math.exp(-(i - hit3Sample) / (sampleRate * 0.0075)) : 0;
    const tail = 0.22 * Math.exp(-tSec / (dur * 0.34));
    const env = attack * (micro1 + micro2 + micro3 + tail);

    const noise = (Math.random() * 2 - 1) * env;
    const y = (b0 * noise + b2 * x2 - a1 * y1 - a2 * y2) / a0;
    x2 = x1;
    x1 = noise;
    y2 = y1;
    y1 = y;

    // Blend resonant hollow palm body + crisp finger slap attack
    const sample = y * 2.35 + noise * (0.14 + brightFactor * 0.14);
    out[i] = Math.max(-1, Math.min(1, sample));
  }
  return out;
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

function createStudioHallBus(ctx: AudioContext, mainDest: AudioNode, wetLevel = 0.24): GainNode {
  const dryIn = ctx.createGain();
  dryIn.gain.setValueAtTime(1.0, ctx.currentTime);
  dryIn.connect(mainDest);

  if (typeof ctx.createDelay === "function") {
    try {
      const wetGain = ctx.createGain();
      wetGain.gain.setValueAtTime(wetLevel, ctx.currentTime);

      const d1 = ctx.createDelay(0.25);
      d1.delayTime.setValueAtTime(0.038, ctx.currentTime);
      const d2 = ctx.createDelay(0.25);
      d2.delayTime.setValueAtTime(0.069, ctx.currentTime);

      const damp = ctx.createBiquadFilter();
      damp.type = "lowpass";
      damp.frequency.setValueAtTime(2200, ctx.currentTime);

      const fb = ctx.createGain();
      fb.gain.setValueAtTime(0.2, ctx.currentTime);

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
  const sr = ctx.sampleRate;
  const totalSamples = Math.max(1, Math.floor((durationSec + 0.15) * sr));
  const stereoBuf = ctx.createBuffer(2, totalSamples, sr);
  const left = stereoBuf.getChannelData(0);
  const right = stereoBuf.getChannelData(1);

  // Pre-render 6 distinct human hand-clap timbres (cupped warm palms -> crisp bright palms)
  const palette = [
    buildSingleClapSamples(sr, 36, 920, 0.2),
    buildSingleClapSamples(sr, 32, 1120, 0.38),
    buildSingleClapSamples(sr, 42, 1020, 0.25),
    buildSingleClapSamples(sr, 28, 1360, 0.58),
    buildSingleClapSamples(sr, 34, 1240, 0.48),
    buildSingleClapSamples(sr, 26, 1580, 0.72),
  ];

  // Simulate 20-34 distinct audience members clapping rhythmically across the stereo studio bleachers
  // (ZERO continuous pink-noise rain bed!)
  const numClappers = Math.max(18, Math.min(34, Math.round(clapCount / 4.2)));
  const sharedBeatSec = rhythmicBoost ? 0.255 : 0;

  for (let c = 0; c < numClappers; c++) {
    const pan = ((c / Math.max(1, numClappers - 1)) * 2 - 1) * 0.86 + (Math.random() - 0.5) * 0.14;
    const clampedPan = Math.max(-0.92, Math.min(0.92, pan));
    const gainL = Math.cos(((clampedPan + 1) * Math.PI) / 4);
    const gainR = Math.sin(((clampedPan + 1) * Math.PI) / 4);

    // Distance layering: front-row clappers clearer & louder, rear-row clappers softer
    const distAtten = 0.32 + Math.pow(Math.random(), 1.25) * 0.68;
    const clapperPeriod = rhythmicBoost
      ? sharedBeatSec * (0.94 + Math.random() * 0.12)
      : 0.215 + Math.random() * 0.115; // 3.0 to 4.65 claps/sec per person
    const startSec = 0.02 + Math.random() * 0.42;
    // Natural staggered tapering so applause ends with distinct trailing claps (never a rain fade-out)
    const stopSec = Math.max(
      startSec + clapperPeriod * 2,
      durationSec - 0.12 - Math.pow(Math.random(), 1.4) * Math.min(1.35, durationSec * 0.38)
    );
    const timbre = palette[c % palette.length];

    let t = startSec;
    while (t < stopSec) {
      const startSample = Math.floor(t * sr);
      if (startSample >= totalSamples) break;
      const clapGain = (0.14 + Math.random() * 0.09) * distAtten * intensity;
      const endK = Math.min(timbre.length, totalSamples - startSample);
      for (let k = 0; k < endK; k++) {
        const v = timbre[k] * clapGain;
        left[startSample + k] += v * gainL;
        right[startSample + k] += v * gainR;
      }
      t += clapperPeriod + (Math.random() - 0.5) * (rhythmicBoost ? 0.022 : 0.036);
    }
  }

  // Soft tanh limiter to keep multi-clapper peaks warm & broadcast-clean
  for (let i = 0; i < totalSamples; i++) {
    left[i] = Math.tanh(left[i] * 1.15) * 0.88;
    right[i] = Math.tanh(right[i] * 1.15) * 0.88;
  }

  const src = ctx.createBufferSource();
  src.buffer = stereoBuf;

  // Gentle studio-body EQ (roll off sub-rumble < 180Hz and harsh hiss > 5200Hz)
  const hp = ctx.createBiquadFilter();
  hp.type = "highpass";
  hp.frequency.setValueAtTime(185, now);

  const lp = ctx.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.setValueAtTime(5200, now);

  src.connect(hp);
  hp.connect(lp);
  lp.connect(bus);
  src.start(now);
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
