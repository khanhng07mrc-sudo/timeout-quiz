export type OlympiaAudioChannel = "both" | "left" | "right";

export interface ChannelGainMatrix {
  L_to_L: number;
  L_to_R: number;
  R_to_L: number;
  R_to_R: number;
}

export interface ChannelRoutingGraph {
  input: GainNode;
  splitter: ChannelSplitterNode;
  merger: ChannelMergerNode;
  gainL_to_L: GainNode;
  gainL_to_R: GainNode;
  gainR_to_L: GainNode;
  gainR_to_R: GainNode;
}

/**
 * Computes the 2x2 channel routing gain matrix:
 * - "both": Standard stereo pass-through (L->L=1, R->R=1, cross=0).
 * - "left": Duplicate Left input channel to both Left & Right speakers (mute Right input).
 * - "right": Duplicate Right input channel to both Left & Right speakers (mute Left input).
 */
export function computeChannelGainMatrix(
  channel: OlympiaAudioChannel | string | null | undefined
): ChannelGainMatrix {
  if (channel === "left") {
    return { L_to_L: 1.0, L_to_R: 1.0, R_to_L: 0.0, R_to_R: 0.0 };
  }
  if (channel === "right") {
    return { L_to_L: 0.0, L_to_R: 0.0, R_to_L: 1.0, R_to_R: 1.0 };
  }
  return { L_to_L: 1.0, L_to_R: 0.0, R_to_L: 0.0, R_to_R: 1.0 };
}

export function getStoredOlympiaAudioChannel(): OlympiaAudioChannel {
  if (typeof window === "undefined") return "both";
  try {
    const val = window.localStorage?.getItem("olympia_audio_channel");
    if (val === "left" || val === "right" || val === "both") return val;
  } catch {}
  return "both";
}

export function createChannelRoutingGraph(
  ctx: AudioContext,
  destination?: AudioNode
): ChannelRoutingGraph {
  const input = ctx.createGain();
  // GainNode cleanly upmixes 1-channel mono sources (e.g., Edge TTS MP3) to 2-channel [mono, mono]
  // using "speakers" interpretation before entering ChannelSplitterNode (which is always "discrete").
  try {
    input.channelCount = 2;
    input.channelCountMode = "explicit";
    input.channelInterpretation = "speakers";
  } catch {}
  const splitter = ctx.createChannelSplitter(2);
  input.connect(splitter);
  const merger = ctx.createChannelMerger(2);
  const gainL_to_L = ctx.createGain();
  const gainL_to_R = ctx.createGain();
  const gainR_to_L = ctx.createGain();
  const gainR_to_R = ctx.createGain();

  splitter.connect(gainL_to_L, 0);
  gainL_to_L.connect(merger, 0, 0);

  splitter.connect(gainL_to_R, 0);
  gainL_to_R.connect(merger, 0, 1);

  splitter.connect(gainR_to_L, 1);
  gainR_to_L.connect(merger, 0, 0);

  splitter.connect(gainR_to_R, 1);
  gainR_to_R.connect(merger, 0, 1);

  merger.connect(destination || ctx.destination);

  return {
    input,
    splitter,
    merger,
    gainL_to_L,
    gainL_to_R,
    gainR_to_L,
    gainR_to_R,
  };
}

/**
 * Resolves the concrete `.mp3` URL for a chosen Olympia audio channel (`both` | `left` | `right`).
 * Season folders + root/`other` contain 3 balanced/dual-mono MP3 variants (`base.mp3`, `_left.mp3`, `_right.mp3`),
 * while `fandom/` keeps single source files handled via WebAudio routing fallback.
 */
export function resolveOlympiaAudioChannelUrl(
  url: string,
  channel: OlympiaAudioChannel | string | null | undefined
): string {
  if (!url) return url;
  const qIdx = url.indexOf("?");
  const rawPath = qIdx >= 0 ? url.slice(0, qIdx) : url;
  const query = qIdx >= 0 ? url.slice(qIdx) : "";
  if (!rawPath.startsWith("/olympia-audio/") || rawPath.startsWith("/olympia-audio/fandom/")) {
    return url;
  }
  if (!/\.mp3$/i.test(rawPath)) {
    return url;
  }
  const basePath = rawPath.replace(/(?:_(?:left|right))?\.mp3$/i, "");
  if (channel === "left") return `${basePath}_left.mp3${query}`;
  if (channel === "right") return `${basePath}_right.mp3${query}`;
  return `${basePath}.mp3${query}`;
}

export function applyChannelRoutingGraph(
  ctx: AudioContext,
  graph: ChannelRoutingGraph,
  channel: OlympiaAudioChannel | string | null | undefined,
  rampTime: number = 0.015
): void {
  if (ctx.state === "suspended" && typeof ctx.resume === "function") {
    void ctx.resume().catch(() => {});
  }
  const m = computeChannelGainMatrix(channel);
  const now = ctx.currentTime;
  const setGain = (node: GainNode, val: number) => {
    if (typeof node?.gain?.setTargetAtTime === "function") {
      node.gain.setTargetAtTime(val, now, rampTime);
    } else if (node?.gain) {
      node.gain.value = val;
    }
  };
  setGain(graph.gainL_to_L, m.L_to_L);
  setGain(graph.gainL_to_R, m.L_to_R);
  setGain(graph.gainR_to_L, m.R_to_L);
  setGain(graph.gainR_to_R, m.R_to_R);
}
