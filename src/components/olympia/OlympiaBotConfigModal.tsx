"use client";

import { useState } from "react";
import {
  BOT_MOOD_META,
  BOT_PLAYSTYLE_LIST,
  BOT_PLAYSTYLE_META,
  BOT_PLAYSTYLE_ROUND_PROFILE,
  BOT_TIER_ORDER,
  BOT_TIER_PRESETS,
  CONTESTANT_VOICE_PERSONAS,
  CONTESTANT_VOICE_PERSONA_LIST,
  computeBotRoundRatings,
  pickSecondaryPlaystyle,
  rerollAdaptiveBotStrategy,
  resolveContestantVoiceSpec,
  type BotMentalState,
  type BotPlaystyleId,
  type BotTierId,
  type ContestantVoicePersonaId,
  type OlympiaBotProfile,
} from "@/lib/olympia/bot-engine";
import type { BotRoomPreset } from "./useOlympiaSandboxBots";
import { isCrowdAudioEnabled, setCrowdAudioEnabled } from "@/lib/olympia/crowd-audio";
import { playContestantVoiceAsync } from "@/lib/olympia/tts";

interface Props {
  open: boolean;
  onClose: () => void;
  seatNames: string[];
  botsMasterEnabled: boolean;
  setBotsMasterEnabled: (v: boolean) => void;
  autoJudgeAndStrategy: boolean;
  setAutoJudgeAndStrategy: (v: boolean) => void;
  autoHostEnabled: boolean;
  setAutoHostEnabled: (v: boolean) => void;
  profiles: OlympiaBotProfile[];
  mentalStates: Record<number, BotMentalState>;
  updateProfile: (seatId: number, patch: Partial<OlympiaBotProfile>) => void;
  setSeatTier: (seatId: number, tier: BotTierId) => void;
  applyRoomPreset: (preset: BotRoomPreset) => void;
}

export default function OlympiaBotConfigModal({
  open,
  onClose,
  seatNames,
  botsMasterEnabled,
  setBotsMasterEnabled,
  autoJudgeAndStrategy,
  setAutoJudgeAndStrategy,
  autoHostEnabled,
  setAutoHostEnabled,
  profiles,
  mentalStates,
  updateProfile,
  setSeatTier,
  applyRoomPreset,
}: Props) {
  const [expandedSeat, setExpandedSeat] = useState<number | null>(null);
  const [testingVoiceSeat, setTestingVoiceSeat] = useState<number | null>(null);
  const [crowdEnabled, setCrowdEnabled] = useState<boolean>(() => isCrowdAudioEnabled());

  if (!open) return null;

  const setPlaystyle = (profile: OlympiaBotProfile, playstyle: BotPlaystyleId) => {
    const nextSec =
      profile.secondaryPlaystyle && profile.secondaryPlaystyle !== playstyle
        ? profile.secondaryPlaystyle
        : pickSecondaryPlaystyle(playstyle, profile.seatId);
    updateProfile(profile.seatId, { playstyle, secondaryPlaystyle: nextSec });
  };

  const handleRerollSeatStrategy = (profile: OlympiaBotProfile) => {
    const rerolled = rerollAdaptiveBotStrategy(profile);
    updateProfile(profile.seatId, {
      playstyle: rerolled.playstyle,
      secondaryPlaystyle: rerolled.secondaryPlaystyle,
      adaptiveMode: true,
    });
  };

  const handlePreviewVoice = async (profile: OlympiaBotProfile, name: string) => {
    if (testingVoiceSeat === profile.seatId) return;
    setTestingVoiceSeat(profile.seatId);
    const mental = mentalStates[profile.seatId];
    const resolvedGender = resolveContestantVoiceSpec({
      seatId: profile.seatId,
      voicePersona: profile.voicePersona,
    }).role === "khanh_vy"
      ? "female"
      : "male";
    try {
      await playContestantVoiceAsync(
        `Xin chào, em là ${name || `Thí sinh ${profile.seatId + 1}`}. Dạ, Quang hợp ạ!`,
        {
          seatId: profile.seatId,
          gender: resolvedGender,
          voicePersona: profile.voicePersona ?? "auto",
          mood: mental?.mood ?? "calm",
          confidence: Math.max(0.55, profile.boldness / 100),
          loudShout: profile.boldness >= 78,
        }
      );
    } finally {
      setTestingVoiceSeat(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[120] bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl max-h-[90vh] flex flex-col rounded-2xl border border-cyan-400/35 bg-[#0a1224] text-slate-100 shadow-[0_24px_80px_rgba(0,0,0,0.85)] overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-white/10 bg-gradient-to-r from-[#0e1d3b] via-[#0b152c] to-[#0e1d3b] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <span className="text-xl">🤖</span>
            <div>
              <h2 className="text-sm sm:text-base font-black text-white tracking-wide">
                CẤU HÌNH BOT AI TỰ CHƠI — SANDBOX OLYMPIA
              </h2>
              <p className="text-[11px] text-slate-400">
                Tuỳ chỉnh thông minh, tốc độ, bản lĩnh sân khấu &amp; phong cách thi đấu cho từng thí sinh
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-rose-600/80 text-white text-xs font-bold cursor-pointer transition"
          >
            ✕ Đóng
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {/* Top Master Controls + Quick Presets */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {/* Master Switches */}
            <div className="rounded-xl border border-white/10 bg-slate-900/75 p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-black text-white">Bật hệ thống Bot AI</div>
                  <div className="text-[11px] text-slate-400">
                    Cho phép các ghế Bot tự bấm chuông, gõ đáp án &amp; trả lời
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setBotsMasterEnabled(!botsMasterEnabled)}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-black border cursor-pointer transition whitespace-nowrap ${
                    botsMasterEnabled
                      ? "bg-emerald-500/25 border-emerald-400 text-emerald-200 shadow-[0_0_12px_rgba(16,185,129,0.3)]"
                      : "bg-slate-800 border-white/15 text-slate-400 hover:text-white"
                  }`}
                >
                  {botsMasterEnabled ? "● ĐANG BẬT" : "○ ĐANG TẮT"}
                </button>
              </div>

              <div className="border-t border-white/10 pt-2.5 flex items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-black text-amber-200">
                    Tự động chấm Bot &amp; Chọn chiến thuật
                  </div>
                  <div className="text-[11px] text-slate-400">
                    Bật khi bạn ngồi ghế thí sinh chơi cùng Bot; Tắt nếu bạn muốn tập làm Host chấm tay
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setAutoJudgeAndStrategy(!autoJudgeAndStrategy)}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-black border cursor-pointer transition whitespace-nowrap ${
                    autoJudgeAndStrategy
                      ? "bg-amber-500/25 border-amber-400 text-amber-200"
                      : "bg-slate-800 border-white/15 text-slate-400 hover:text-white"
                  }`}
                >
                  {autoJudgeAndStrategy ? "⚡ TỰ ĐỘNG" : "🎤 HOST CHẤM"}
                </button>
              </div>

              <div className="border-t border-white/10 pt-2.5 flex items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-black text-cyan-200">
                    🎬 Tự động điều hành trận (Auto-Host)
                  </div>
                  <div className="text-[11px] text-slate-400">
                    Tự mở câu, bấm đồng hồ (tự đợi MC đọc xong nếu bật TTS), chấm VCNV/Tăng Tốc &amp; chuyển lượt; tự dừng khi đến lượt Người thật
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const next = !autoHostEnabled;
                    setAutoHostEnabled(next);
                    if (next && !botsMasterEnabled) setBotsMasterEnabled(true);
                  }}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-black border cursor-pointer transition whitespace-nowrap ${
                    autoHostEnabled
                      ? "bg-cyan-500/25 border-cyan-400 text-cyan-100 shadow-[0_0_12px_rgba(34,211,238,0.25)]"
                      : "bg-slate-800 border-white/15 text-slate-400 hover:text-white"
                  }`}
                >
                  {autoHostEnabled ? "🎬 AUTO-HOST: BẬT" : "🎬 AUTO-HOST: TẮT"}
                </button>
              </div>

              <div className="border-t border-white/10 pt-2.5 flex items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-black text-emerald-200">
                    👏 Âm thanh Cổ động viên (Auto-Host)
                  </div>
                  <div className="text-[11px] text-slate-400">
                    Vỗ tay, hô vang reo hò, im lặng nín thở &amp; ồ hài hước theo diễn biến trực tiếp
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const next = !crowdEnabled;
                    setCrowdEnabled(next);
                    setCrowdAudioEnabled(next);
                    if (typeof window !== "undefined") {
                      window.dispatchEvent(new CustomEvent("olympia:crowd-audio-pref", { detail: { enabled: next } }));
                    }
                  }}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-black border cursor-pointer transition whitespace-nowrap ${
                    crowdEnabled
                      ? "bg-emerald-500/25 border-emerald-400 text-emerald-100 shadow-[0_0_12px_rgba(16,185,129,0.25)]"
                      : "bg-slate-800 border-white/15 text-slate-400 hover:text-white"
                  }`}
                >
                  {crowdEnabled ? "👏 KHÁN GIẢ: BẬT" : "🔇 KHÁN GIẢ: TẮT"}
                </button>
              </div>
            </div>

            {/* Quick Room Presets & Legend */}
            <div className="rounded-xl border border-white/10 bg-slate-900/75 p-3.5 flex flex-col justify-between gap-2.5">
              <div className="space-y-2">
                <div className="text-xs font-black text-cyan-300 uppercase tracking-wide">
                  Mẫu phòng đấu nhanh
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => applyRoomPreset("vs_3_bots")}
                    className="px-2.5 py-1.5 rounded-lg bg-cyan-500/20 hover:bg-cyan-500/35 border border-cyan-400/40 text-cyan-100 text-xs font-bold cursor-pointer transition"
                  >
                    🎮 Bạn (TS1) đấu 3 Bot
                  </button>
                  <button
                    type="button"
                    onClick={() => applyRoomPreset("4_bots_host")}
                    className="px-2.5 py-1.5 rounded-lg bg-violet-500/20 hover:bg-violet-500/35 border border-violet-400/40 text-violet-100 text-xs font-bold cursor-pointer transition"
                  >
                    🎤 4 Bot tự đấu (Tập làm Host)
                  </button>
                  <button
                    type="button"
                    onClick={() => applyRoomPreset("random_mix")}
                    className="px-2.5 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/35 border border-amber-400/40 text-amber-100 text-xs font-bold cursor-pointer transition"
                  >
                    🎲 Trộn ngẫu nhiên AI &amp; Chiến thuật
                  </button>
                  <button
                    type="button"
                    onClick={() => applyRoomPreset("all_off")}
                    className="px-2.5 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/30 border border-rose-400/35 text-rose-200 text-xs font-bold cursor-pointer transition"
                  >
                    ⏹ Tắt tất cả Bot
                  </button>
                </div>
              </div>
              <div className="rounded-lg bg-black/30 border border-white/10 p-2.5 text-[11px] text-slate-300 space-y-1">
                <div className="font-bold text-amber-300">
                  🧭 Hệ AI thế hệ mới: Pha trộn &amp; Thích nghi theo thế trận
                </div>
                <p className="text-slate-400 leading-relaxed">
                  Mỗi thí sinh không bị khóa vào 1 khuôn cố định: AI tự pha trộn 2 thiên hướng bổ trợ, điều chỉnh theo thế dẫn đầu/bám đuổi, tự tin hô to khi chắc đáp án và chọn lọc khi bấm chuông.
                </p>
              </div>
            </div>
          </div>

          {/* Per-Seat Bot Cards */}
          <div className="space-y-2.5">
            {profiles.map((profile) => {
              const name = seatNames[profile.seatId] || `Thí sinh ${profile.seatId + 1}`;
              const tierPreset = BOT_TIER_PRESETS[profile.tier];
              const mental = mentalStates[profile.seatId];
              const moodMeta = mental ? BOT_MOOD_META[mental.mood] : BOT_MOOD_META.calm;
              const isExpanded = expandedSeat === profile.seatId;

              const roundRatings = computeBotRoundRatings(profile);
              const secondaryStyle =
                profile.secondaryPlaystyle ??
                pickSecondaryPlaystyle(profile.playstyle ?? "toan_dien", profile.seatId);
              const isAdaptive = profile.adaptiveMode !== false;
              const autoVoiceSpec = resolveContestantVoiceSpec({
                seatId: profile.seatId,
                voicePersona: "auto",
              });

              return (
                <div
                  key={profile.seatId}
                  className={`rounded-xl border p-3.5 transition ${
                    profile.enabled
                      ? "bg-[#101c36] border-cyan-400/35 shadow-[0_0_20px_rgba(6,182,212,0.08)]"
                      : "bg-slate-900/50 border-white/10"
                  }`}
                >
                  {/* Row 1: Seat identity, Human/Bot toggle, Mood, Re-roll & Expand */}
                  <div className="flex flex-wrap items-center justify-between gap-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="px-2 py-0.5 rounded bg-cyan-500/20 border border-cyan-400/40 text-cyan-200 font-mono text-xs font-black">
                        TS{profile.seatId + 1}
                      </span>
                      <span className="text-sm font-black text-white">{name}</span>
                      <button
                        type="button"
                        onClick={() => {
                          const nextEnabled = !profile.enabled;
                          updateProfile(profile.seatId, { enabled: nextEnabled });
                          if (nextEnabled && !botsMasterEnabled) {
                            setBotsMasterEnabled(true);
                          }
                        }}
                        className={`px-2.5 py-1 rounded-lg text-xs font-black border cursor-pointer transition ${
                          profile.enabled
                            ? "bg-emerald-500/25 border-emerald-400 text-emerald-200"
                            : "bg-slate-800 border-white/15 text-slate-300 hover:bg-slate-700"
                        }`}
                      >
                        {profile.enabled ? "🤖 Bot AI" : "👤 Người thật"}
                      </button>
                      {profile.enabled && (
                        <span
                          className={`px-2 py-0.5 rounded-full border text-[11px] font-bold ${moodMeta.badgeClass}`}
                        >
                          {moodMeta.icon} {moodMeta.label}
                        </span>
                      )}
                    </div>

                    {profile.enabled && (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleRerollSeatStrategy(profile)}
                          title="Trộn ngẫu nhiên hướng thi đấu & thích nghi mới cho thí sinh này"
                          className="px-2.5 py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/30 border border-amber-400/35 text-amber-200 text-xs font-bold cursor-pointer transition"
                        >
                          🎲 Đổi hướng
                        </button>
                        <button
                          type="button"
                          onClick={() => setExpandedSeat(isExpanded ? null : profile.seatId)}
                          className="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/15 border border-white/15 text-slate-200 text-xs font-bold cursor-pointer transition"
                        >
                          {isExpanded ? "▲ Thu gọn" : "⚙️ Tinh chỉnh chi tiết"}
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Row 2: 5 Olympia Tier Presets + Voice Persona Selector */}
                  {profile.enabled && (
                    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {BOT_TIER_ORDER.map((tId) => {
                          const preset = BOT_TIER_PRESETS[tId];
                          const active = profile.tier === tId;
                          return (
                            <button
                              key={tId}
                              type="button"
                              onClick={() => setSeatTier(profile.seatId, tId)}
                              className={`px-2.5 py-1 rounded-lg text-xs font-bold border cursor-pointer transition ${
                                active
                                  ? `${preset.badgeColor} ring-1 ring-white/40 font-black`
                                  : "bg-black/30 border-white/10 text-slate-400 hover:text-white hover:bg-white/10"
                              }`}
                              title={preset.description}
                            >
                              {preset.label}
                            </button>
                          );
                        })}
                      </div>

                      {/* Deep Voice Persona Picker + Test Voice */}
                      <div className="flex items-center gap-1.5">
                        <select
                          aria-label={`Giọng nói ${name}`}
                          value={profile.voicePersona ?? "auto"}
                          onChange={(e) =>
                            updateProfile(profile.seatId, {
                              voicePersona: e.target.value as ContestantVoicePersonaId,
                            })
                          }
                          className="bg-slate-950/90 border border-white/15 rounded-lg px-2 py-1 text-[11px] font-bold text-cyan-100 focus:outline-none focus:border-cyan-400 cursor-pointer"
                          title="Chọn cá tính giọng nói chuyên sâu cho thí sinh"
                        >
                          <option value="auto">
                            🎙️ Tự động ({CONTESTANT_VOICE_PERSONAS[autoVoiceSpec.personaId].label})
                          </option>
                          {CONTESTANT_VOICE_PERSONA_LIST.map((vp) => (
                            <option key={vp.id} value={vp.id}>
                              {vp.gender === "female" ? "👩" : "👨"} {vp.label}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() => handlePreviewVoice(profile, name)}
                          disabled={testingVoiceSeat === profile.seatId}
                          title="Nghe thử giọng thí sinh"
                          className="px-2 py-1 rounded-lg bg-cyan-500/20 hover:bg-cyan-500/35 disabled:opacity-50 border border-cyan-400/40 text-cyan-100 text-[11px] font-bold cursor-pointer transition whitespace-nowrap"
                        >
                          {testingVoiceSeat === profile.seatId ? "🔊 Đang đọc..." : "🔊 Nghe thử"}
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Row 2B: Intuitive 4-Criterion Strip + Adaptive Strategy + Live 4-Round Strength Bars */}
                  {profile.enabled && (
                    <div className="mt-2.5 grid grid-cols-1 lg:grid-cols-12 gap-2.5 items-center rounded-lg bg-black/25 border border-white/10 px-3 py-2">
                      {/* 4 Intuitive Criteria */}
                      <div className="lg:col-span-5 grid grid-cols-2 gap-x-3 gap-y-1 text-[11px]">
                        <div className="flex items-center justify-between text-slate-300" title="Độ sâu & bề rộng hiểu biết nền">
                          <span>🧠 Nội lực</span>
                          <span className="font-mono font-bold text-cyan-300">{profile.knowledge}%</span>
                        </div>
                        <div className="flex items-center justify-between text-slate-300" title="Tốc độ phản xạ bấm chuông & gõ phím">
                          <span>⚡ Phản xạ</span>
                          <span className="font-mono font-bold text-amber-300">{profile.speed}%</span>
                        </div>
                        <div className="flex items-center justify-between text-slate-300" title="Khẩu khí hô to, cướp điểm & chọn gói cao">
                          <span>🔥 Tự tin</span>
                          <span className="font-mono font-bold text-violet-300">{profile.boldness}%</span>
                        </div>
                        <div className="flex items-center justify-between text-slate-300" title="Giữ nhịp ổn định trước áp lực NSHV/CHP">
                          <span>🛡️ Bản lĩnh</span>
                          <span className="font-mono font-bold text-emerald-300">{profile.composure}%</span>
                        </div>
                      </div>

                      {/* Adaptive Blended Strategy & 4-Round Comparison Bars */}
                      <div className="lg:col-span-7 space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-1 text-[11px]">
                          <span className="text-slate-300 font-semibold truncate">
                            {isAdaptive ? "🔄 " : "🎯 "}
                            {roundRatings.summary}
                          </span>
                          <span className="text-[10px] text-slate-400">
                            {BOT_PLAYSTYLE_META[profile.playstyle ?? "toan_dien"].shortLabel}
                            {isAdaptive ? ` × ${BOT_PLAYSTYLE_META[secondaryStyle].shortLabel}` : ""}
                          </span>
                        </div>
                        <div className="grid grid-cols-4 gap-2">
                          {(
                            [
                              ["KĐ", roundRatings.khoiDong, "bg-sky-400"],
                              ["VCNV", roundRatings.vcnv, "bg-emerald-400"],
                              ["TT", roundRatings.tangToc, "bg-amber-400"],
                              ["VĐ", roundRatings.veDich, "bg-rose-400"],
                            ] as const
                          ).map(([label, val, barColor]) => (
                            <div key={label} className="space-y-0.5">
                              <div className="flex justify-between text-[10px] text-slate-400 font-bold">
                                <span>{label}</span>
                                <span className="text-slate-200">{val}</span>
                              </div>
                              <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                                <div
                                  className={`h-full rounded-full ${barColor}`}
                                  style={{ width: `${val}%` }}
                                />
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Row 3: Expanded Intuitive Criteria & Hybrid Adaptive Strategy Controls */}
                  {profile.enabled && isExpanded && (
                    <div className="mt-3 pt-3 border-t border-white/10 space-y-3">
                      <div className="text-[11px] text-slate-400">{tierPreset.description}</div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <label className="space-y-1">
                          <div className="flex justify-between text-xs font-bold text-slate-200">
                            <span>🧠 Nội lực kiến thức</span>
                            <span className="text-cyan-300 font-mono">{profile.knowledge}%</span>
                          </div>
                          <div className="text-[10px] text-slate-400">
                            Quyết định tỷ lệ nhớ đúng đáp án &amp; độ sâu phân tích câu khó 30–40đ.
                          </div>
                          <input
                            type="range"
                            min={10}
                            max={98}
                            value={profile.knowledge}
                            onChange={(e) =>
                              updateProfile(profile.seatId, { knowledge: Number(e.target.value) })
                            }
                            className="w-full accent-cyan-400 cursor-pointer"
                          />
                        </label>

                        <label className="space-y-1">
                          <div className="flex justify-between text-xs font-bold text-slate-200">
                            <span>⚡ Phản xạ &amp; Thao tác</span>
                            <span className="text-amber-300 font-mono">{profile.speed}%</span>
                          </div>
                          <div className="text-[10px] text-slate-400">
                            Tốc độ đọc đề, bấm chuông KĐ/VĐ, gõ phím Tăng Tốc &amp; sửa đáp án nhanh.
                          </div>
                          <input
                            type="range"
                            min={10}
                            max={98}
                            value={profile.speed}
                            onChange={(e) =>
                              updateProfile(profile.seatId, { speed: Number(e.target.value) })
                            }
                            className="w-full accent-amber-400 cursor-pointer"
                          />
                        </label>

                        <label className="space-y-1">
                          <div className="flex justify-between text-xs font-bold text-slate-200">
                            <span>🔥 Tự tin &amp; Quyết đoán</span>
                            <span className="text-violet-300 font-mono">{profile.boldness}%</span>
                          </div>
                          <div className="text-[10px] text-slate-400">
                            Hô đáp án to/rõ khi chắc chắn, lật CNV sớm, gõ thăm dò Tăng tốc &amp; đặt NSHV.
                          </div>
                          <input
                            type="range"
                            min={10}
                            max={98}
                            value={profile.boldness}
                            onChange={(e) =>
                              updateProfile(profile.seatId, { boldness: Number(e.target.value) })
                            }
                            className="w-full accent-violet-400 cursor-pointer"
                          />
                        </label>

                        <label className="space-y-1">
                          <div className="flex justify-between text-xs font-bold text-slate-200">
                            <span>🛡️ Tinh thần &amp; Bản lĩnh</span>
                            <span className="text-emerald-300 font-mono">{profile.composure}%</span>
                          </div>
                          <div className="text-[10px] text-slate-400">
                            Ổn định tâm lý trước chuỗi sai, áp lực rượt đuổi, NSHV và Câu hỏi phụ.
                          </div>
                          <input
                            type="range"
                            min={10}
                            max={98}
                            value={profile.composure}
                            onChange={(e) =>
                              updateProfile(profile.seatId, { composure: Number(e.target.value) })
                            }
                            className="w-full accent-emerald-400 cursor-pointer"
                          />
                        </label>
                      </div>

                      {/* Adaptive Blend & Optional Primary/Secondary Mix */}
                      <div className="space-y-2 pt-1 rounded-lg bg-black/25 border border-white/10 p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <div className="text-xs font-bold text-cyan-200">
                              🧭 Tổ hợp Thiên hướng &amp; Thích nghi Thế trận
                            </div>
                            <div className="text-[10.5px] text-slate-400">
                              Cho phép AI kết hợp 2 thiên hướng bổ trợ và tự đổi nhịp giữa thế dẫn đầu / bám đuổi.
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              updateProfile(profile.seatId, {
                                adaptiveMode: !isAdaptive,
                                secondaryPlaystyle: secondaryStyle,
                              })
                            }
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-black border cursor-pointer transition ${
                              isAdaptive
                                ? "bg-emerald-500/20 border-emerald-400/50 text-emerald-200"
                                : "bg-slate-800 border-white/15 text-slate-300"
                            }`}
                          >
                            {isAdaptive ? "🔄 Tự thích nghi: BẬT" : "🎯 Thiên hướng cố định"}
                          </button>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5">
                          {BOT_PLAYSTYLE_LIST.map((psId) => {
                            const meta = BOT_PLAYSTYLE_META[psId];
                            const rp = BOT_PLAYSTYLE_ROUND_PROFILE[psId];
                            const isPrimary = (profile.playstyle ?? "toan_dien") === psId;
                            const isSec = isAdaptive && secondaryStyle === psId && !isPrimary;
                            return (
                              <button
                                key={psId}
                                type="button"
                                onClick={() => setPlaystyle(profile, psId)}
                                title={rp.decisionHint}
                                className={`text-left px-2.5 py-1.5 rounded-lg text-[11px] border cursor-pointer transition ${
                                  isPrimary
                                    ? `${meta.badgeColor} ring-1 ring-white/40`
                                    : isSec
                                    ? "bg-cyan-500/10 border-cyan-400/35 text-cyan-100"
                                    : "bg-black/30 border-white/10 text-slate-400 hover:text-white"
                                }`}
                              >
                                <div className="flex items-center justify-between gap-1 font-bold">
                                  <span>
                                    {meta.icon} {meta.label}
                                  </span>
                                  {isPrimary && (
                                    <span className="text-[9px] px-1.5 py-0.2 rounded bg-white/20 text-white">
                                      Chính
                                    </span>
                                  )}
                                  {isSec && (
                                    <span className="text-[9px] px-1.5 py-0.2 rounded bg-cyan-400/20 text-cyan-200">
                                      Bổ trợ
                                    </span>
                                  )}
                                </div>
                                <div className="text-[10px] opacity-80 mt-0.5 line-clamp-2">
                                  {rp.decisionHint}
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
