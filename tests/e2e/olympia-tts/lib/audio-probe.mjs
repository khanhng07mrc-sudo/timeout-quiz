import { spawnSync } from "node:child_process";
import fs from "node:fs";

let cachedToolAvailability = null;

export function toBuffer(input) {
  if (Buffer.isBuffer(input)) return input;
  if (input instanceof ArrayBuffer) return Buffer.from(input);
  if (ArrayBuffer.isView(input)) return Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  throw new Error("Expected Buffer, Uint8Array, or ArrayBuffer for audio data");
}

export function loadBaselineC983038() {
  const raw = fs.readFileSync(new URL("./baseline-c983038.json", import.meta.url), "utf8");
  return JSON.parse(raw);
}

export function checkAudioToolsAvailable() {
  if (cachedToolAvailability) return cachedToolAvailability;
  const probeFfmpeg = spawnSync("ffmpeg", ["-version"], { stdio: "ignore" });
  const probeFfprobe = spawnSync("ffprobe", ["-version"], { stdio: "ignore" });
  cachedToolAvailability = {
    ffmpeg: !probeFfmpeg.error && probeFfmpeg.status === 0,
    ffprobe: !probeFfprobe.error && probeFfprobe.status === 0,
  };
  return cachedToolAvailability;
}

/**
 * Pure-JS container validator for MP3 (ID3 tag or MPEG frame sync) and WAV (RIFF....WAVE).
 */
export function assertValidAudioBuffer(input, label = "audio", opts = {}) {
  const minBytes = opts.minBytes ?? 1024;
  const buf = toBuffer(input);
  if (buf.byteLength < minBytes) {
    throw new Error(`[${label}] Audio payload too small: ${buf.byteLength} bytes (expected >= ${minBytes})`);
  }

  // WAV: RIFF....WAVE
  if (
    buf.byteLength >= 44 &&
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x41 &&
    buf[10] === 0x56 &&
    buf[11] === 0x45
  ) {
    return { format: "wav", byteLength: buf.byteLength };
  }

  // MP3 with ID3v2 header
  if (buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) {
    return { format: "mp3", byteLength: buf.byteLength };
  }

  // MP3 raw MPEG audio frame sync within first 4096 bytes
  const scanLimit = Math.min(buf.byteLength - 2, 4096);
  for (let i = 0; i < scanLimit; i++) {
    if (buf[i] === 0xff && (buf[i + 1] & 0xe0) === 0xe0) {
      const layerBits = buf[i + 1] & 0x06;
      const versionBits = buf[i + 1] & 0x18;
      if (layerBits !== 0x00 && versionBits !== 0x08) {
        return { format: "mp3", byteLength: buf.byteLength };
      }
    }
  }

  const headHex = buf.subarray(0, 16).toString("hex");
  throw new Error(`[${label}] Invalid audio container magic bytes (head=${headHex}, len=${buf.byteLength})`);
}

/**
 * Pipe-based ffprobe check (`pipe:0`) with zero temporary disk files.
 */
export function probeAudioWithFfprobe(input, label = "audio") {
  const buf = toBuffer(input);
  const tools = checkAudioToolsAvailable();
  if (!tools.ffprobe) {
    return { available: false, durationSec: null, sampleRate: null, channels: null, codec: null };
  }

  const res = spawnSync(
    "ffprobe",
    ["-v", "error", "-show_format", "-show_streams", "-of", "json", "-i", "pipe:0"],
    { input: buf, maxBuffer: 16 * 1024 * 1024 }
  );

  const stderrText = (res.stderr ? res.stderr.toString("utf8") : "").trim();
  const isEarlyStdinClose =
    res.error &&
    (res.error.code === "EOF" || res.error.code === "EPIPE") &&
    res.status === 0 &&
    stderrText.length === 0 &&
    res.stdout &&
    res.stdout.length > 0;
  if (res.error && !isEarlyStdinClose) {
    throw new Error(`[${label}] ffprobe execution error: ${res.error.message}`);
  }
  if (res.status !== 0 || stderrText.length > 0) {
    throw new Error(`[${label}] ffprobe failed (status=${res.status}): ${stderrText || "unknown error"}`);
  }

  const parsed = JSON.parse(res.stdout.toString("utf8"));
  const audioStream = (parsed.streams || []).find((s) => s.codec_type === "audio") || parsed.streams?.[0] || null;
  const fmtDuration = Number(parsed.format?.duration);
  const streamDuration = Number(audioStream?.duration);
  const durationSec = Number.isFinite(fmtDuration) && fmtDuration > 0
    ? fmtDuration
    : Number.isFinite(streamDuration) && streamDuration > 0
      ? streamDuration
      : null;

  return {
    available: true,
    durationSec,
    sampleRate: audioStream?.sample_rate ? Number(audioStream.sample_rate) : null,
    channels: audioStream?.channels ? Number(audioStream.channels) : null,
    codec: audioStream?.codec_name || null,
    formatName: parsed.format?.format_name || null,
  };
}

/**
 * Pure-JS fallback WAV PCM decoder (linearly resampled to 16kHz mono Float32Array)
 * used only when ffmpeg is not installed on the host.
 */
function parseWavToMono16kFallback(buf) {
  if (
    buf.byteLength < 44 ||
    buf.toString("ascii", 0, 4) !== "RIFF" ||
    buf.toString("ascii", 8, 12) !== "WAVE"
  ) {
    return null;
  }

  let offset = 12;
  let audioFormat = 1;
  let channels = 1;
  let sampleRate = 16000;
  let bitsPerSample = 16;
  let dataChunk = null;

  while (offset + 8 <= buf.byteLength) {
    const chunkId = buf.toString("ascii", offset, offset + 4);
    const chunkSize = buf.readUInt32LE(offset + 4);
    const dataStart = offset + 8;
    const dataEnd = Math.min(buf.byteLength, dataStart + chunkSize);

    if (chunkId === "fmt " && chunkSize >= 16) {
      audioFormat = buf.readUInt16LE(dataStart);
      channels = buf.readUInt16LE(dataStart + 2);
      sampleRate = buf.readUInt32LE(dataStart + 4);
      bitsPerSample = buf.readUInt16LE(dataStart + 14);
    } else if (chunkId === "data") {
      dataChunk = buf.subarray(dataStart, dataEnd);
      break;
    }

    offset = dataStart + chunkSize + (chunkSize % 2);
  }

  if (!dataChunk || audioFormat !== 1 || bitsPerSample !== 16 || channels < 1 || sampleRate <= 0) {
    return null;
  }

  const totalFrames = Math.floor(dataChunk.byteLength / (2 * channels));
  const mono = new Float32Array(totalFrames);
  for (let i = 0; i < totalFrames; i++) {
    let sum = 0;
    for (let ch = 0; ch < channels; ch++) {
      sum += dataChunk.readInt16LE((i * channels + ch) * 2) / 32768;
    }
    mono[i] = sum / channels;
  }

  if (sampleRate === 16000) {
    return { pcm: mono, sampleRate: 16000, durationSec: mono.length / 16000 };
  }

  const targetLen = Math.max(1, Math.round((mono.length * 16000) / sampleRate));
  const resampled = new Float32Array(targetLen);
  const ratio = sampleRate / 16000;
  for (let i = 0; i < targetLen; i++) {
    const srcPos = i * ratio;
    const idx = Math.floor(srcPos);
    const frac = srcPos - idx;
    const a = mono[Math.min(idx, mono.length - 1)];
    const b = mono[Math.min(idx + 1, mono.length - 1)];
    resampled[i] = a + (b - a) * frac;
  }
  return { pcm: resampled, sampleRate: 16000, durationSec: resampled.length / 16000 };
}

/**
 * Pipe-based ffmpeg PCM decode (`16kHz`, mono, `f32le`, `pipe:0 -> pipe:1`),
 * with zero temporary files and graceful fallback if ffmpeg is absent.
 */
export function decodeAudioToPcm16k(input, label = "audio") {
  const buf = toBuffer(input);
  const container = assertValidAudioBuffer(buf, label);
  const tools = checkAudioToolsAvailable();

  if (!tools.ffmpeg) {
    if (container.format === "wav") {
      const wavDecoded = parseWavToMono16kFallback(buf);
      if (wavDecoded) {
        return {
          available: false,
          decodedVia: "js-wav-fallback",
          format: "wav",
          pcm: wavDecoded.pcm,
          sampleRate: 16000,
          durationSec: wavDecoded.durationSec,
        };
      }
    }
    return {
      available: false,
      decodedVia: "none",
      format: container.format,
      pcm: null,
      sampleRate: null,
      durationSec: null,
    };
  }

  const res = spawnSync(
    "ffmpeg",
    ["-v", "error", "-i", "pipe:0", "-ac", "1", "-ar", "16000", "-f", "f32le", "pipe:1"],
    { input: buf, maxBuffer: 64 * 1024 * 1024 }
  );

  const stderrText = (res.stderr ? res.stderr.toString("utf8") : "").trim();
  if (res.error) {
    throw new Error(`[${label}] ffmpeg execution error: ${res.error.message}`);
  }
  if (res.status !== 0 || stderrText.length > 0) {
    throw new Error(`[${label}] ffmpeg decode failed/truncated (status=${res.status}): ${stderrText || "non-zero exit"}`);
  }

  const outBuf = res.stdout;
  const sampleCount = Math.floor(outBuf.byteLength / 4);
  if (sampleCount < 160) {
    throw new Error(`[${label}] Decoded PCM unexpectedly short (${sampleCount} samples @ 16kHz)`);
  }

  const aligned = outBuf.byteOffset % 4 === 0
    ? outBuf
    : Buffer.from(outBuf.subarray(0, sampleCount * 4));
  const pcm = new Float32Array(aligned.buffer, aligned.byteOffset, sampleCount);

  return {
    available: true,
    decodedVia: "ffmpeg-pipe",
    format: container.format,
    pcm,
    sampleRate: 16000,
    durationSec: sampleCount / 16000,
  };
}

/**
 * Pure-Node YIN CMNDF fundamental frequency (F0) estimator on mono Float32Array PCM.
 */
export function estimateMedianF0Hz(pcm, sampleRate = 16000, opts = {}) {
  if (!pcm || pcm.length < 640) {
    return { medianF0Hz: null, meanF0Hz: null, voicedFrames: 0, totalFrames: 0, rms: 0 };
  }

  const minHz = opts.minHz ?? 65;
  const maxHz = opts.maxHz ?? 350;
  const tauMin = Math.max(2, Math.floor(sampleRate / maxHz));
  const tauMax = Math.ceil(sampleRate / minHz);
  const windowSize = Math.max(tauMax + 4, Math.round(sampleRate * 0.024));
  const hopSize = Math.round(sampleRate * 0.01);

  let sumSqGlobal = 0;
  for (let i = 0; i < pcm.length; i++) {
    sumSqGlobal += pcm[i] * pcm[i];
  }
  const globalRms = Math.sqrt(sumSqGlobal / pcm.length);
  const rmsGate = opts.rmsGate ?? Math.max(0.0015, 0.15 * globalRms);

  const diff = new Float64Array(tauMax + 1);
  const cmndf = new Float64Array(tauMax + 1);
  const f0Values = [];
  let totalFrames = 0;

  for (let start = 0; start + windowSize + tauMax < pcm.length; start += hopSize) {
    totalFrames += 1;
    let frameSumSq = 0;
    for (let j = 0; j < windowSize; j++) {
      const s = pcm[start + j];
      frameSumSq += s * s;
    }
    const frameRms = Math.sqrt(frameSumSq / windowSize);
    if (frameRms < rmsGate) continue;

    diff[0] = 0;
    cmndf[0] = 1;
    let runningSum = 0;

    for (let tau = 1; tau <= tauMax; tau++) {
      let d = 0;
      for (let j = 0; j < windowSize; j++) {
        const delta = pcm[start + j] - pcm[start + j + tau];
        d += delta * delta;
      }
      diff[tau] = d;
      runningSum += d;
      cmndf[tau] = runningSum > 0 ? (d * tau) / runningSum : 1;
    }

    let bestTau = -1;
    for (let tau = tauMin; tau < tauMax; tau++) {
      if (cmndf[tau] < 0.15) {
        let localTau = tau;
        while (localTau + 1 <= tauMax && cmndf[localTau + 1] < cmndf[localTau]) {
          localTau += 1;
        }
        bestTau = localTau;
        break;
      }
    }

    if (bestTau === -1) {
      let minVal = Infinity;
      let minIdx = -1;
      for (let tau = tauMin; tau <= tauMax; tau++) {
        if (cmndf[tau] < minVal) {
          minVal = cmndf[tau];
          minIdx = tau;
        }
      }
      if (minIdx !== -1 && minVal < 0.25) {
        bestTau = minIdx;
      }
    }

    if (bestTau === -1) continue;

    let refinedTau = bestTau;
    if (bestTau > tauMin && bestTau < tauMax) {
      const s0 = cmndf[bestTau - 1];
      const s1 = cmndf[bestTau];
      const s2 = cmndf[bestTau + 1];
      const denom = 2 * (s0 - 2 * s1 + s2);
      if (Math.abs(denom) > 1e-12) {
        const shift = Math.max(-0.5, Math.min(0.5, (s0 - s2) / denom));
        refinedTau = bestTau + shift;
      }
    }

    const f0 = sampleRate / refinedTau;
    if (f0 >= minHz && f0 <= maxHz) {
      f0Values.push(f0);
    }
  }

  if (f0Values.length === 0) {
    return { medianF0Hz: null, meanF0Hz: null, voicedFrames: 0, totalFrames, rms: globalRms };
  }

  const sorted = [...f0Values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const medianF0Hz = sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
  const meanF0Hz = f0Values.reduce((acc, v) => acc + v, 0) / f0Values.length;

  return {
    medianF0Hz: Number(medianF0Hz.toFixed(2)),
    meanF0Hz: Number(meanF0Hz.toFixed(2)),
    voicedFrames: f0Values.length,
    totalFrames,
    rms: Number(globalRms.toFixed(5)),
  };
}

/**
 * Full container + ffprobe + ffmpeg PCM + YIN F0 analysis on an audio buffer.
 */
export function analyzeAudioBuffer(input, label = "audio", opts = {}) {
  const buf = toBuffer(input);
  const container = assertValidAudioBuffer(buf, label, opts);
  const probe = probeAudioWithFfprobe(buf, label);
  const decoded = decodeAudioToPcm16k(buf, label);

  let f0 = { medianF0Hz: null, meanF0Hz: null, voicedFrames: 0, totalFrames: 0, rms: 0 };
  if (decoded.pcm) {
    f0 = estimateMedianF0Hz(decoded.pcm, decoded.sampleRate || 16000, opts);
    if (f0.rms < (opts.minRms ?? 0.002)) {
      throw new Error(`[${label}] Decoded audio appears near-silent (rms=${f0.rms})`);
    }
  }

  const durationSec = decoded.durationSec ?? probe.durationSec;
  const durationVerified = durationSec != null;
  const f0Verified = f0.voicedFrames >= 3;
  if ((opts.requireDuration || opts.requireAudioTools) && !durationVerified) {
    throw new Error(
      `[${label}] Cannot verify audio duration (ffmpeg/ffprobe unavailable for ${container.format} payload; pass --allow-no-audio-tools to bypass)`
    );
  }
  if ((opts.requireF0 || opts.requireAudioTools) && !f0Verified) {
    throw new Error(
      `[${label}] Cannot verify audio F0 (voicedFrames=${f0.voicedFrames}, decoded=${Boolean(decoded.pcm)})`
    );
  }
  if (opts.minDurationSec != null && durationSec != null && durationSec < opts.minDurationSec) {
    throw new Error(
      `[${label}] Decoded audio duration ${durationSec.toFixed(3)}s < minimum ${opts.minDurationSec}s (possible truncation)`
    );
  }

  return {
    valid: true,
    format: container.format,
    byteLength: buf.byteLength,
    ffprobeAvailable: probe.available,
    ffmpegAvailable: decoded.available,
    decodedVia: decoded.decodedVia,
    pcmDecoded: Boolean(decoded.pcm),
    durationVerified,
    f0Verified,
    durationSec: durationSec != null ? Number(durationSec.toFixed(3)) : null,
    sampleRate: probe.sampleRate ?? decoded.sampleRate,
    channels: probe.channels ?? 1,
    codec: probe.codec ?? container.format,
    medianF0Hz: f0.medianF0Hz,
    meanF0Hz: f0.meanF0Hz,
    voicedFrames: f0.voicedFrames,
    totalFrames: f0.totalFrames,
    rms: f0.rms,
  };
}

function readHeader(headers, name) {
  if (!headers) return null;
  if (typeof headers.get === "function") return headers.get(name);
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target) return v ?? null;
  }
  return null;
}

/**
 * Verifies clear female (khanh_vy) vs male (ngoc_huy) audio separation:
 * - Distinct payload bytes
 * - Distinct X-TTS-Voice / X-TTS-Engine headers
 * - khanh_vy median F0 in [165, 290] Hz
 * - ngoc_huy median F0 in [75, 165] Hz
 * - kvF0 - nhF0 >= 45 Hz
 */
export function assertGenderSeparation(kvProbe, nhProbe, opts = {}) {
  const label = opts.label || "gender-separation";
  const kvBuf = toBuffer(kvProbe.buffer ?? kvProbe.audio);
  const nhBuf = toBuffer(nhProbe.buffer ?? nhProbe.audio);

  const kvAnalysis = kvProbe.analysis || analyzeAudioBuffer(kvBuf, `${label}:khanh_vy`, opts);
  const nhAnalysis = nhProbe.analysis || analyzeAudioBuffer(nhBuf, `${label}:ngoc_huy`, opts);

  if (Buffer.compare(kvBuf, nhBuf) === 0) {
    throw new Error(`[${label}] khanh_vy and ngoc_huy returned byte-identical audio payloads (${kvBuf.byteLength}B)`);
  }

  const kvVoice = kvProbe.voice ?? readHeader(kvProbe.headers, "x-tts-voice");
  const nhVoice = nhProbe.voice ?? readHeader(nhProbe.headers, "x-tts-voice");
  const kvEngine = kvProbe.engine ?? readHeader(kvProbe.headers, "x-tts-engine");
  const nhEngine = nhProbe.engine ?? readHeader(nhProbe.headers, "x-tts-engine");
  const kvRole = kvProbe.role ?? readHeader(kvProbe.headers, "x-tts-role");
  const nhRole = nhProbe.role ?? readHeader(nhProbe.headers, "x-tts-role");

  if (!kvVoice || !nhVoice || !kvEngine || !nhEngine) {
    throw new Error(
      `[${label}] Missing X-TTS-Voice/X-TTS-Engine headers: kv=(${kvEngine}, ${kvVoice}), nh=(${nhEngine}, ${nhVoice})`
    );
  }
  if (kvVoice === nhVoice) {
    throw new Error(`[${label}] Expected distinct X-TTS-Voice for khanh_vy vs ngoc_huy, both returned "${kvVoice}"`);
  }
  if (kvRole && kvRole !== "khanh_vy") {
    throw new Error(`[${label}] Expected X-TTS-Role=khanh_vy, got "${kvRole}"`);
  }
  if (nhRole && nhRole !== "ngoc_huy") {
    throw new Error(`[${label}] Expected X-TTS-Role=ngoc_huy, got "${nhRole}"`);
  }

  const kvRange = opts.kvRange ?? [165, 290];
  const nhRange = opts.nhRange ?? [75, 165];
  const minSeparationHz = opts.minSeparationHz ?? 45;

  const kvDecoded = kvAnalysis.pcmDecoded ?? (kvAnalysis.decodedVia != null && kvAnalysis.decodedVia !== "none");
  const nhDecoded = nhAnalysis.pcmDecoded ?? (nhAnalysis.decodedVia != null && nhAnalysis.decodedVia !== "none");

  if (kvDecoded && kvAnalysis.voicedFrames < 3) {
    throw new Error(
      `[${label}] khanh_vy decoded PCM has insufficient voiced frames for F0 verification (voicedFrames=${kvAnalysis.voicedFrames}, rms=${kvAnalysis.rms})`
    );
  }
  if (nhDecoded && nhAnalysis.voicedFrames < 3) {
    throw new Error(
      `[${label}] ngoc_huy decoded PCM has insufficient voiced frames for F0 verification (voicedFrames=${nhAnalysis.voicedFrames}, rms=${nhAnalysis.rms})`
    );
  }
  if ((opts.requireF0 || opts.requireAudioTools) && (kvAnalysis.voicedFrames < 3 || nhAnalysis.voicedFrames < 3)) {
    throw new Error(
      `[${label}] Cannot verify gender F0 separation (ffmpeg unavailable for ${kvAnalysis.format}/${nhAnalysis.format}; pass --allow-no-audio-tools to bypass)`
    );
  }

  if (kvAnalysis.voicedFrames >= 3 && nhAnalysis.voicedFrames >= 3) {
    const kvF0 = kvAnalysis.medianF0Hz;
    const nhF0 = nhAnalysis.medianF0Hz;
    if (kvF0 < kvRange[0] || kvF0 > kvRange[1]) {
      throw new Error(`[${label}] khanh_vy median F0=${kvF0} Hz outside female range [${kvRange[0]}, ${kvRange[1]}] Hz`);
    }
    if (nhF0 < nhRange[0] || nhF0 > nhRange[1]) {
      throw new Error(`[${label}] ngoc_huy median F0=${nhF0} Hz outside male range [${nhRange[0]}, ${nhRange[1]}] Hz`);
    }
    const delta = Number((kvF0 - nhF0).toFixed(2));
    if (delta < minSeparationHz) {
      throw new Error(
        `[${label}] Insufficient F0 separation: khanh_vy=${kvF0} Hz, ngoc_huy=${nhF0} Hz (diff=${delta} Hz < ${minSeparationHz} Hz)`
      );
    }
  }

  return {
    kvVoice,
    nhVoice,
    kvEngine,
    nhEngine,
    kvF0Hz: kvAnalysis.medianF0Hz,
    nhF0Hz: nhAnalysis.medianF0Hz,
    f0SeparationHz:
      kvAnalysis.medianF0Hz != null && nhAnalysis.medianF0Hz != null
        ? Number((kvAnalysis.medianF0Hz - nhAnalysis.medianF0Hz).toFixed(2))
        : null,
    kvDurationSec: kvAnalysis.durationSec,
    nhDurationSec: nhAnalysis.durationSec,
    durationVerified:
      Boolean(kvAnalysis.durationVerified ?? kvAnalysis.durationSec != null) &&
      Boolean(nhAnalysis.durationVerified ?? nhAnalysis.durationSec != null),
    f0Verified: kvAnalysis.voicedFrames >= 3 && nhAnalysis.voicedFrames >= 3,
  };
}

/**
 * Pure-JS synthetic voiced PCM WAV generator for testing /api/olympia/tts/voices uploads
 * and audio verification without external fixture files on disk.
 */
export function buildSyntheticWavBuffer({ f0Hz = 185, durationSec = 1.2, sampleRate = 16000, amplitude = 0.45 } = {}) {
  const numSamples = Math.max(160, Math.round(durationSec * sampleRate));
  const dataSize = numSamples * 2;
  const buf = Buffer.alloc(44 + dataSize);

  // RIFF header
  buf.write("RIFF", 0, 4, "ascii");
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write("WAVE", 8, 4, "ascii");

  // fmt subchunk
  buf.write("fmt ", 12, 4, "ascii");
  buf.writeUInt32LE(16, 16); // PCM
  buf.writeUInt16LE(1, 20); // AudioFormat = 1 (PCM)
  buf.writeUInt16LE(1, 22); // NumChannels = 1
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28); // ByteRate
  buf.writeUInt16LE(2, 32); // BlockAlign
  buf.writeUInt16LE(16, 34); // BitsPerSample

  // data subchunk
  buf.write("data", 36, 4, "ascii");
  buf.writeUInt32LE(dataSize, 40);

  const fadeSamples = Math.min(Math.floor(sampleRate * 0.04), Math.floor(numSamples / 6));
  const harmonicWeights = [1.0, 0.5, 0.33, 0.2, 0.12];
  const weightSum = harmonicWeights.reduce((a, b) => a + b, 0);

  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    let env = 1;
    if (fadeSamples > 0) {
      if (i < fadeSamples) env = i / fadeSamples;
      else if (i > numSamples - fadeSamples) env = (numSamples - i) / fadeSamples;
    }

    let sample = 0;
    for (let h = 0; h < harmonicWeights.length; h++) {
      sample += harmonicWeights[h] * Math.sin(2 * Math.PI * f0Hz * (h + 1) * t);
    }
    const normalized = (sample / weightSum) * amplitude * env;
    const pcm16 = Math.max(-32767, Math.min(32767, Math.round(normalized * 32767)));
    buf.writeInt16LE(pcm16, 44 + i * 2);
  }

  return buf;
}
