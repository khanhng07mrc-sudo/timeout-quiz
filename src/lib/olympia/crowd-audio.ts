"use client";

import { getSharedOlympiaAudioContext, getSharedOlympiaAudioDestination } from "./tts";

export type CrowdReactionKind =
  | "applause"
  | "cheer"
  | "suspense_silence"
  | "humorous_gasp";

const CROWD_PREF_KEY = "quizorra_olympia_crowd_audio_v1";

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

/**
 * Procedural Studio Audience & Reaction Synthesizer for Olympia Auto-Host:
 * Uses the shared unlocked Web Audio context + stereo channel router so reactions
 * never conflict with browser autoplay locks and respect Left/Right/Both routing.
 */
export function playCrowdReaction(
  kind: CrowdReactionKind,
  options?: { volume?: number; enabled?: boolean }
): void {
  if (typeof window === "undefined") return;
  if (options?.enabled === false || !isCrowdAudioEnabled()) return;
  const ctx = getSharedOlympiaAudioContext();
  if (!ctx) return;

  try {
    if (ctx.state === "suspended") {
      void ctx.resume().catch(() => {});
    }
    const dest = getSharedOlympiaAudioDestination(ctx);
    const now = ctx.currentTime;
    const masterGain = ctx.createGain();
    const vol = Math.max(0.05, Math.min(0.65, options?.volume ?? 0.28));
    masterGain.gain.setValueAtTime(vol, now);
    masterGain.connect(dest);

    const makeNoiseBuffer = (durationSec: number) => {
      const len = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      let b0 = 0;
      let b1 = 0;
      let b2 = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        b0 = 0.997 * b0 + w * 0.035;
        b1 = 0.985 * b1 + w * 0.055;
        b2 = 0.95 * b2 + w * 0.12;
        data[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + w * 0.35) * 0.7));
      }
      return buf;
    };

    if (kind === "applause" || kind === "cheer") {
      const dur = kind === "cheer" ? 2.5 : 2.1;
      // Modulated clap texture (stochastic rhythmic density)
      const noiseSrc = ctx.createBufferSource();
      noiseSrc.buffer = makeNoiseBuffer(dur);
      const clapGain = ctx.createGain();
      const bandpass = ctx.createBiquadFilter();
      bandpass.type = "bandpass";
      bandpass.frequency.setValueAtTime(1450, now);
      bandpass.Q.setValueAtTime(0.7, now);

      clapGain.gain.setValueAtTime(0.001, now);
      clapGain.gain.linearRampToValueAtTime(kind === "cheer" ? 0.55 : 0.45, now + 0.22);
      // Natural clapping ripple modulations
      for (let t = 0.25; t < dur - 0.5; t += 0.11) {
        const dip = 0.32 + Math.random() * 0.24;
        clapGain.gain.linearRampToValueAtTime(dip, now + t);
      }
      clapGain.gain.exponentialRampToValueAtTime(0.001, now + dur);

      noiseSrc.connect(bandpass);
      bandpass.connect(clapGain);
      clapGain.connect(masterGain);
      noiseSrc.start(now);
      noiseSrc.stop(now + dur);

      if (kind === "cheer") {
        // Warm vocal crowd "Woooo!" formant swell
        const roarSrc = ctx.createBufferSource();
        roarSrc.buffer = makeNoiseBuffer(2.2);
        const f1 = ctx.createBiquadFilter();
        f1.type = "bandpass";
        f1.frequency.setValueAtTime(420, now);
        f1.frequency.linearRampToValueAtTime(680, now + 0.65);
        f1.frequency.linearRampToValueAtTime(510, now + 2.0);
        f1.Q.setValueAtTime(2.8, now);

        const roarGain = ctx.createGain();
        roarGain.gain.setValueAtTime(0.001, now);
        roarGain.gain.linearRampToValueAtTime(0.42, now + 0.35);
        roarGain.gain.exponentialRampToValueAtTime(0.001, now + 2.15);

        roarSrc.connect(f1);
        f1.connect(roarGain);
        roarGain.connect(masterGain);
        roarSrc.start(now);
        roarSrc.stop(now + 2.2);
      }
      return;
    }

    if (kind === "suspense_silence") {
      // Quiet studio room hush + dramatic soft low heartbeat pulse
      const osc = ctx.createOscillator();
      osc.type = "sine";
      osc.frequency.setValueAtTime(64, now);
      const pulseGain = ctx.createGain();
      pulseGain.gain.setValueAtTime(0.001, now);
      pulseGain.gain.linearRampToValueAtTime(0.32, now + 0.08);
      pulseGain.gain.exponentialRampToValueAtTime(0.001, now + 0.48);
      osc.connect(pulseGain);
      pulseGain.connect(masterGain);
      osc.start(now);
      osc.stop(now + 0.55);
      return;
    }

    if (kind === "humorous_gasp") {
      // Playful studio "Ồ!" + gentle chuckling murmur
      const gaspSrc = ctx.createBufferSource();
      gaspSrc.buffer = makeNoiseBuffer(1.3);
      const formant = ctx.createBiquadFilter();
      formant.type = "bandpass";
      formant.frequency.setValueAtTime(580, now);
      formant.frequency.exponentialRampToValueAtTime(340, now + 0.55);
      formant.Q.setValueAtTime(3.2, now);

      const gGain = ctx.createGain();
      gGain.gain.setValueAtTime(0.001, now);
      gGain.gain.linearRampToValueAtTime(0.36, now + 0.14);
      gGain.gain.linearRampToValueAtTime(0.22, now + 0.55);
      gGain.gain.exponentialRampToValueAtTime(0.001, now + 1.25);

      gaspSrc.connect(formant);
      formant.connect(gGain);
      gGain.connect(masterGain);
      gaspSrc.start(now);
      gaspSrc.stop(now + 1.3);
    }
  } catch {
    // Ignore non-fatal WebAudio synthesis failures
  }
}
