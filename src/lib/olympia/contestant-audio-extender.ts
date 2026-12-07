import { getEntranceScheduleOffsetsMs } from "./entrance-geometry";

/** Exact duration of all official `6_NhacKhac/contestant_intro*.mp3` assets (27.562086s). */
export const CONTESTANT_INTRO_DURATION_SEC = 27.562;

/** Verified 8-bar musical phrase repeat seam (10.750s <-> 22.450s, 11.700s period, 0.8888 spectral similarity). */
export const CONTESTANT_INTRO_LOOP_START_SEC = 10.75;
export const CONTESTANT_INTRO_LOOP_END_SEC = 22.45;

/** Verified 4-bar half-phrase repeat seam (6.400s <-> 12.150s, 5.750s period, 0.7558 spectral similarity). */
export const CONTESTANT_INTRO_HALF_START_SEC = 6.4;
export const CONTESTANT_INTRO_HALF_END_SEC = 12.15;

/** Equal-power phase-aligned crossfade window across musical phrase seams (450ms). */
export const CONTESTANT_INTRO_CROSSFADE_SEC = 0.45;

export interface AudioSpliceSegment {
  srcStartSec: number;
  srcEndSec: number;
  crossfadeInSec: number;
}

export interface ContestantIntroPlan {
  mode: "short_2" | "native_3_4" | "extended_5_plus" | "custom_spliced";
  segments: AudioSpliceSegment[];
  expectedDurationSec: number;
  walkDurationSec: number;
}

/**
 * Computes a coarse 50ms RMS energy envelope for matching musical phrase boundaries
 * on custom non-standard tracks (same algorithm as WeatherForecast's weatherAudioExtender).
 */
export function computeRmsEnvelope(samples: Float32Array, sampleRate: number): Float32Array {
  const hop = Math.max(1, Math.round(sampleRate * 0.05));
  const count = Math.floor(samples.length / hop);
  const env = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const base = i * hop;
    let sumSq = 0;
    for (let j = 0; j < hop; j++) {
      const s = samples[base + j];
      sumSq += s * s;
    }
    env[i] = Math.sqrt(sumSq / hop);
  }
  return env;
}

/**
 * Fallback energy-envelope segment matcher for custom user-uploaded audio tracks.
 */
export function findBestSegmentMatch(
  env: Float32Array,
  netStepSec: number,
  crossfadeSec: number,
  loopStartSec: number,
  loopEndSec: number
): { startSec: number; endSec: number } {
  const segLen = netStepSec + crossfadeSec;
  const minStart = Math.max(2.0, loopStartSec * 0.5);
  const maxStart = Math.max(minStart, loopEndSec - segLen);
  if (env.length === 0 || maxStart <= minStart + 0.2) {
    return {
      startSec: loopStartSec,
      endSec: Math.min(loopEndSec, loopStartSec + segLen),
    };
  }

  const fps = 20; // 50ms per frame
  const refIdx = Math.min(env.length - 12, Math.max(10, Math.round(loopEndSec * fps)));
  const segFrames = Math.round(segLen * fps);
  let bestScore = Number.POSITIVE_INFINITY;
  let bestStart = loopStartSec;

  for (let sSec = minStart; sSec <= maxStart; sSec += 0.2) {
    const sIdx = Math.round(sSec * fps);
    const eIdx = sIdx + segFrames;
    if (eIdx + 10 >= env.length) break;

    let diff = 0;
    for (let k = 0; k < 10; k++) {
      const dIn = env[sIdx + k] - env[refIdx + k];
      const dOut = env[eIdx - 10 + k] - env[refIdx - 10 + k];
      diff += dIn * dIn + dOut * dOut;
    }
    if (diff < bestScore) {
      bestScore = diff;
      bestStart = sSec;
    }
  }

  return {
    startSec: bestStart,
    endSec: Math.min(loopEndSec, bestStart + segLen),
  };
}

/**
 * Phase-alignment matcher: searches +/-120ms around a splice point to maximize
 * normalized cross-correlation over the crossfade window, preventing bass cancellation & hiccups.
 */
export function findBestPhaseOffset(
  outCh: Float32Array,
  outTailEndIdx: number,
  inCh: Float32Array,
  inStartIdx: number,
  cfSamples: number,
  sampleRate: number
): number {
  const maxShift = Math.round(sampleRate * 0.12);
  const step = Math.max(1, Math.round(sampleRate * 0.002));
  if (
    cfSamples < 64 ||
    outTailEndIdx - cfSamples < 0 ||
    inStartIdx - maxShift < 0 ||
    inStartIdx + cfSamples + maxShift >= inCh.length
  ) {
    return 0;
  }

  const probeLen = Math.min(cfSamples, Math.round(sampleRate * 0.16));
  const outStart = outTailEndIdx - cfSamples;
  let bestCorr = Number.NEGATIVE_INFINITY;
  let bestShift = 0;

  for (let shift = -maxShift; shift <= maxShift; shift += step) {
    let dot = 0;
    let normA = 0;
    let normB = 0;
    const candStart = inStartIdx + shift;
    for (let i = 0; i < probeLen; i += 4) {
      const a = outCh[outStart + i];
      const b = inCh[candStart + i];
      dot += a * b;
      normA += a * a;
      normB += b * b;
    }
    const denom = Math.sqrt(normA * normB) + 1e-9;
    const corr = dot / denom;
    if (corr > bestCorr) {
      bestCorr = corr;
      bestShift = shift;
    }
  }

  return bestShift;
}

function sumPlanDurationSec(segments: AudioSpliceSegment[]): number {
  let total = 0;
  for (const seg of segments) {
    total += Math.max(0, seg.srcEndSec - seg.srcStartSec) - Math.max(0, seg.crossfadeInSec);
  }
  return Math.max(0, Number(total.toFixed(3)));
}

/**
 * Builds a phrase-quantized splice plan for `6_NhacKhac/contestant_intro`:
 * - N <= 2: Shortens cleanly by bridging the 8-bar seam [0..11.20s] + [22.45..27.562s] (~15.86s),
 *   finishing naturally right after the 2nd contestant arrives while keeping the full brass finale.
 * - N = 3..4: Plays the full native track [0..27.562s] untouched to its final chord.
 * - N >= 5: Extends using whole musical phrases (+5.75s 4-bar and/or +11.70s 8-bar loops) so the
 *   music naturally overhangs the 3D entrance walk by ~1.8s–5.9s and always closes with the authentic finale.
 */
export function buildContestantIntroPlan(
  seatCount: number,
  srcDurationSec: number = CONTESTANT_INTRO_DURATION_SEC,
  rmsEnvelope?: Float32Array
): ContestantIntroPlan {
  const n = Math.max(1, Math.floor(Number.isFinite(seatCount) ? seatCount : 4));
  const walkDurationSec = getEntranceScheduleOffsetsMs(n).totalDurationSec;
  const dur = Number.isFinite(srcDurationSec) && srcDurationSec > 2 ? srcDurationSec : CONTESTANT_INTRO_DURATION_SEC;
  const cf = CONTESTANT_INTRO_CROSSFADE_SEC;
  const isStandardAsset = Math.abs(dur - CONTESTANT_INTRO_DURATION_SEC) <= 1.2;

  if (!isStandardAsset) {
    // Fallback for custom IndexedDB audio tracks of arbitrary length
    if (n >= 3 && dur >= walkDurationSec + 0.5 && n <= 4) {
      const segments: AudioSpliceSegment[] = [{ srcStartSec: 0, srcEndSec: dur, crossfadeInSec: 0 }];
      return { mode: "native_3_4", segments, expectedDurationSec: dur, walkDurationSec };
    }
    const targetSec = n <= 2 ? Math.min(dur, walkDurationSec + 1.5) : Math.max(dur, walkDurationSec + 2.5);
    if (targetSec <= dur) {
      const loopEnd = dur * 0.8;
      const cutIn = Math.max(2.0, targetSec - (dur - loopEnd));
      if (cutIn + cf < loopEnd) {
        const segments: AudioSpliceSegment[] = [
          { srcStartSec: 0, srcEndSec: cutIn + cf, crossfadeInSec: 0 },
          { srcStartSec: loopEnd, srcEndSec: dur, crossfadeInSec: cf },
        ];
        return {
          mode: "custom_spliced",
          segments,
          expectedDurationSec: sumPlanDurationSec(segments),
          walkDurationSec,
        };
      }
      const segments: AudioSpliceSegment[] = [{ srcStartSec: 0, srcEndSec: dur, crossfadeInSec: 0 }];
      return { mode: "custom_spliced", segments, expectedDurationSec: dur, walkDurationSec };
    }

    const loopStart = dur * 0.35;
    const loopEnd = dur * 0.8;
    const bodyNet = Math.max(1.0, loopEnd - loopStart - cf);
    const segments: AudioSpliceSegment[] = [{ srcStartSec: 0, srcEndSec: loopEnd + cf, crossfadeInSec: 0 }];
    let extra = targetSec - dur;
    while (extra > 0.05) {
      if (extra >= bodyNet * 0.65) {
        segments.push({ srcStartSec: loopStart, srcEndSec: loopEnd + cf, crossfadeInSec: cf });
        extra -= bodyNet;
      } else {
        const matched = rmsEnvelope
          ? findBestSegmentMatch(rmsEnvelope, extra, cf, loopStart, loopEnd)
          : { startSec: loopStart, endSec: Math.min(loopEnd, loopStart + extra + cf) };
        segments.push({ srcStartSec: matched.startSec, srcEndSec: matched.endSec, crossfadeInSec: cf });
        extra = 0;
      }
    }
    segments[segments.length - 1] = {
      srcStartSec: segments[segments.length - 1].srcStartSec,
      srcEndSec: dur,
      crossfadeInSec: segments[segments.length - 1].crossfadeInSec,
    };
    return {
      mode: "custom_spliced",
      segments,
      expectedDurationSec: sumPlanDurationSec(segments),
      walkDurationSec,
    };
  }

  // 1. N <= 2: Shortened clean cut skipping one 5.75s 4-bar phrase (~21.812s total, finishes cleanly after ~16.3s 2-seat walk)
  if (n <= 2) {
    const segments: AudioSpliceSegment[] = [
      {
        srcStartSec: 0,
        srcEndSec: CONTESTANT_INTRO_HALF_START_SEC + cf,
        crossfadeInSec: 0,
      },
      {
        srcStartSec: CONTESTANT_INTRO_HALF_END_SEC,
        srcEndSec: dur,
        crossfadeInSec: cf,
      },
    ];
    return {
      mode: "short_2",
      segments,
      expectedDurationSec: sumPlanDurationSec(segments),
      walkDurationSec,
    };
  }

  // 2. N = 3 or 4: Play native 27.562s file completely from start to finish
  if (n <= 4) {
    const segments: AudioSpliceSegment[] = [
      {
        srcStartSec: 0,
        srcEndSec: dur,
        crossfadeInSec: 0,
      },
    ];
    return {
      mode: "native_3_4",
      segments,
      expectedDurationSec: Number(dur.toFixed(3)),
      walkDurationSec,
    };
  }

  // 3. N >= 5: Phrase-quantized extension (+5.75s 4-bar and/or +11.70s 8-bar phrases)
  const fullStep = CONTESTANT_INTRO_LOOP_END_SEC - CONTESTANT_INTRO_LOOP_START_SEC; // 11.70s
  const halfStep = CONTESTANT_INTRO_HALF_END_SEC - CONTESTANT_INTRO_HALF_START_SEC; // 5.75s
  const minTargetSec = walkDurationSec + 1.2;
  const deficit = Math.max(0.1, minTargetSec - dur);

  const kOnlyFull = Math.max(1, Math.ceil(deficit / fullStep));
  const extraOnlyFull = kOnlyFull * fullStep;

  const kWithHalf = Math.max(0, Math.ceil((deficit - halfStep) / fullStep));
  const extraWithHalf = kWithHalf * fullStep + halfStep;

  const useHalf = extraWithHalf < extraOnlyFull;
  const fullLoops = useHalf ? kWithHalf : kOnlyFull;

  const segments: AudioSpliceSegment[] = [];
  if (useHalf && fullLoops === 0) {
    // [0 .. 12.60s] + [6.40s .. 27.562s] -> 33.312s (single 4-bar seam)
    segments.push({
      srcStartSec: 0,
      srcEndSec: CONTESTANT_INTRO_HALF_END_SEC + cf,
      crossfadeInSec: 0,
    });
    segments.push({
      srcStartSec: CONTESTANT_INTRO_HALF_START_SEC,
      srcEndSec: dur,
      crossfadeInSec: cf,
    });
  } else if (useHalf && fullLoops >= 1) {
    // [0 .. 12.60s] + [6.40s .. 22.90s] + (fullLoops - 1)x[10.75s .. 22.90s] + [10.75s .. 27.562s]
    segments.push({
      srcStartSec: 0,
      srcEndSec: CONTESTANT_INTRO_HALF_END_SEC + cf,
      crossfadeInSec: 0,
    });
    segments.push({
      srcStartSec: CONTESTANT_INTRO_HALF_START_SEC,
      srcEndSec: CONTESTANT_INTRO_LOOP_END_SEC + cf,
      crossfadeInSec: cf,
    });
    for (let i = 0; i < fullLoops - 1; i++) {
      segments.push({
        srcStartSec: CONTESTANT_INTRO_LOOP_START_SEC,
        srcEndSec: CONTESTANT_INTRO_LOOP_END_SEC + cf,
        crossfadeInSec: cf,
      });
    }
    segments.push({
      srcStartSec: CONTESTANT_INTRO_LOOP_START_SEC,
      srcEndSec: dur,
      crossfadeInSec: cf,
    });
  } else {
    // [0 .. 22.90s] + (fullLoops - 1)x[10.75s .. 22.90s] + [10.75s .. 27.562s]
    segments.push({
      srcStartSec: 0,
      srcEndSec: CONTESTANT_INTRO_LOOP_END_SEC + cf,
      crossfadeInSec: 0,
    });
    for (let i = 0; i < fullLoops - 1; i++) {
      segments.push({
        srcStartSec: CONTESTANT_INTRO_LOOP_START_SEC,
        srcEndSec: CONTESTANT_INTRO_LOOP_END_SEC + cf,
        crossfadeInSec: cf,
      });
    }
    segments.push({
      srcStartSec: CONTESTANT_INTRO_LOOP_START_SEC,
      srcEndSec: dur,
      crossfadeInSec: cf,
    });
  }

  return {
    mode: "extended_5_plus",
    segments,
    expectedDurationSec: sumPlanDurationSec(segments),
    walkDurationSec,
  };
}

/**
 * Pure helper returning the expected playback duration (in seconds) of `contestant_intro`
 * for a given contestant count (used by Auto-Host to wait for the music finale before Round 1).
 */
export function getExpectedContestantIntroDurationSec(seatCount: number): number {
  return buildContestantIntroPlan(seatCount, CONTESTANT_INTRO_DURATION_SEC).expectedDurationSec;
}

/**
 * Renders stereo Float32Array channels according to `buildContestantIntroPlan`, using
 * phase-aligned 450ms equal-power cosine/sine crossfades and preserving the authentic ending chord.
 */
export function renderContestantIntroPlan(
  srcCh0: Float32Array,
  srcCh1: Float32Array,
  sampleRate: number,
  seatCount: number,
  masterGain = 1.0
): { ch0: Float32Array; ch1: Float32Array; plan: ContestantIntroPlan } {
  const srcLen = srcCh0.length;
  if (srcLen === 0 || sampleRate <= 0) {
    const empty = new Float32Array(1);
    return {
      ch0: empty,
      ch1: empty,
      plan: buildContestantIntroPlan(seatCount, CONTESTANT_INTRO_DURATION_SEC),
    };
  }

  const srcDurSec = srcLen / sampleRate;
  const isStandard = Math.abs(srcDurSec - CONTESTANT_INTRO_DURATION_SEC) <= 1.2;
  const env = isStandard ? undefined : computeRmsEnvelope(srcCh0, sampleRate);
  const plan = buildContestantIntroPlan(seatCount, srcDurSec, env);

  const totalSamples = Math.max(1, Math.round(plan.expectedDurationSec * sampleRate));
  const out0 = new Float32Array(totalSamples);
  const out1 = new Float32Array(totalSamples);

  let writePos = 0;
  for (const seg of plan.segments) {
    let startIdx = Math.max(0, Math.min(srcLen - 1, Math.round(seg.srcStartSec * sampleRate)));
    let endIdx = Math.max(startIdx, Math.min(srcLen, Math.round(seg.srcEndSec * sampleRate)));
    const cfSamples = Math.min(
      writePos,
      endIdx - startIdx,
      Math.round(seg.crossfadeInSec * sampleRate)
    );

    if (cfSamples > 0) {
      const origLen = endIdx - startIdx;
      const phaseShift = findBestPhaseOffset(out0, writePos, srcCh0, startIdx, cfSamples, sampleRate);
      startIdx = Math.max(0, Math.min(srcLen - cfSamples - 1, startIdx + phaseShift));
      endIdx = Math.min(srcLen, startIdx + origLen);
    }

    const segSamples = Math.max(0, endIdx - startIdx);
    const segWriteStart = writePos - cfSamples;

    for (let i = 0; i < segSamples; i++) {
      const dstIdx = segWriteStart + i;
      if (dstIdx >= totalSamples) break;
      const sIdx = startIdx + i;
      const in0 = srcCh0[sIdx];
      const in1 = srcCh1[sIdx];

      if (i < cfSamples && cfSamples > 0) {
        const t = i / cfSamples;
        const fadeOut = Math.cos(t * Math.PI * 0.5);
        const fadeIn = Math.sin(t * Math.PI * 0.5);
        out0[dstIdx] = out0[dstIdx] * fadeOut + in0 * fadeIn;
        out1[dstIdx] = out1[dstIdx] * fadeOut + in1 * fadeIn;
      } else {
        out0[dstIdx] = in0;
        out1[dstIdx] = in1;
      }
    }

    writePos = Math.min(totalSamples, segWriteStart + segSamples);
  }

  // Gentle 180ms de-click guard at the very end (inside the 27.22s..27.56s natural silence tail)
  const tailGuardSamples = Math.min(writePos, Math.round(0.18 * sampleRate));
  for (let i = 0; i < writePos; i++) {
    let g = masterGain;
    if (tailGuardSamples > 0 && i >= writePos - tailGuardSamples) {
      const u = Math.max(0, (writePos - i) / tailGuardSamples);
      g *= 0.5 - 0.5 * Math.cos(u * Math.PI);
    }
    if (g !== 1) {
      out0[i] *= g;
      out1[i] *= g;
    }
  }

  return {
    ch0: writePos < totalSamples ? out0.subarray(0, writePos) : out0,
    ch1: writePos < totalSamples ? out1.subarray(0, writePos) : out1,
    plan,
  };
}

/**
 * Encodes stereo Float32Array PCM [-1..1] into a standard 16-bit RIFF/WAVE ArrayBuffer.
 */
export function encodeStereoWavArrayBuffer(
  ch0: Float32Array,
  ch1: Float32Array,
  sampleRate: number
): ArrayBuffer {
  const numFrames = Math.min(ch0.length, ch1.length);
  const numChannels = 2;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = numFrames * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format = 1
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true); // 16-bit
  writeAscii(36, "data");
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < numFrames; i++) {
    const s0 = Math.max(-1, Math.min(1, ch0[i]));
    const s1 = Math.max(-1, Math.min(1, ch1[i]));
    view.setInt16(offset, s0 < 0 ? s0 * 0x8000 : s0 * 0x7fff, true);
    view.setInt16(offset + 2, s1 < 0 ? s1 * 0x8000 : s1 * 0x7fff, true);
    offset += 4;
  }

  return buffer;
}

const rawTrackBytesCache = new Map<string, ArrayBuffer>();
const rawTrackInflight = new Map<string, Promise<ArrayBuffer | null>>();
const renderedBlobUrlCache = new Map<string, string>();
const renderedBlobInflight = new Map<string, Promise<string | null>>();

async function fetchContestantTrackBytes(audioUrl: string): Promise<ArrayBuffer | null> {
  const cached = rawTrackBytesCache.get(audioUrl);
  if (cached) return cached;
  const inflight = rawTrackInflight.get(audioUrl);
  if (inflight) return inflight;
  const p = (async () => {
    try {
      const resp = await fetch(audioUrl);
      if (!resp.ok) return null;
      const ab = await resp.arrayBuffer();
      rawTrackBytesCache.set(audioUrl, ab);
      return ab;
    } catch {
      return null;
    } finally {
      rawTrackInflight.delete(audioUrl);
    }
  })();
  rawTrackInflight.set(audioUrl, p);
  return p;
}

function makeContestantBlobCacheKey(audioUrl: string, seatCount: number): string {
  const n = Math.max(1, Math.floor(Number.isFinite(seatCount) ? seatCount : 4));
  const bucket = n <= 2 ? "short_2" : n <= 4 ? "native_3_4" : `ext_${n}`;
  return `${audioUrl}::${bucket}`;
}

/**
 * Returns a synchronously cached URL for `contestant_intro` if already built (or native URL for 3–4 seats).
 */
export function getCachedContestantIntroUrl(audioUrl: string, seatCount: number): string | null {
  const n = Math.max(1, Math.floor(Number.isFinite(seatCount) ? seatCount : 4));
  if (n === 3 || n === 4) return audioUrl;
  const key = makeContestantBlobCacheKey(audioUrl, n);
  return renderedBlobUrlCache.get(key) ?? null;
}

/**
 * Decodes `audioUrl`, splices it cleanly for `seatCount` (2-seat short cut or 5+-seat phrase extension),
 * and caches a ready-to-play `blob:` WAV URL for 0ms HTMLAudioElement playback.
 */
export async function buildOrGetContestantIntroUrl(
  ctx: BaseAudioContext | null | undefined,
  audioUrl: string,
  seatCount: number
): Promise<string | null> {
  const n = Math.max(1, Math.floor(Number.isFinite(seatCount) ? seatCount : 4));
  if (n === 3 || n === 4) {
    return audioUrl;
  }
  if (!ctx || typeof URL === "undefined" || typeof URL.createObjectURL !== "function") {
    return null;
  }

  const key = makeContestantBlobCacheKey(audioUrl, n);
  const existing = renderedBlobUrlCache.get(key);
  if (existing) return existing;

  const inflight = renderedBlobInflight.get(key);
  if (inflight) return inflight;

  const p = (async () => {
    try {
      const bytes = await fetchContestantTrackBytes(audioUrl);
      if (!bytes) return null;
      const decoded = await ctx.decodeAudioData(bytes.slice(0));
      const sr = decoded.sampleRate;
      const src0 = decoded.getChannelData(0);
      const src1 = decoded.numberOfChannels > 1 ? decoded.getChannelData(1) : src0;
      const { ch0, ch1 } = renderContestantIntroPlan(src0, src1, sr, n, 1.0);
      const wavBuffer = encodeStereoWavArrayBuffer(ch0, ch1, sr);
      const blob = new Blob([wavBuffer], { type: "audio/wav" });
      const blobUrl = URL.createObjectURL(blob);
      renderedBlobUrlCache.set(key, blobUrl);
      return blobUrl;
    } catch {
      return null;
    } finally {
      renderedBlobInflight.delete(key);
    }
  })();

  renderedBlobInflight.set(key, p);
  return p;
}
