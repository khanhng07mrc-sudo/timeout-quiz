"use client";

import { useState } from "react";
import {
  BOT_DOMAIN_LIST,
  BOT_DOMAIN_META,
  BOT_MOOD_META,
  BOT_TIER_ORDER,
  BOT_TIER_PRESETS,
  type BotMentalState,
  type BotSubjectDomain,
  type BotTierId,
  type OlympiaBotProfile,
} from "@/lib/olympia/bot-engine";
import type { BotRoomPreset } from "./useOlympiaSandboxBots";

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

  if (!open) return null;

  const toggleStrongDomain = (profile: OlympiaBotProfile, domain: BotSubjectDomain) => {
    const exists = profile.strongDomains.includes(domain);
    let nextStrong: BotSubjectDomain[];
    if (exists) {
      nextStrong = profile.strongDomains.filter((d) => d !== domain);
    } else {
      nextStrong = [...profile.strongDomains, domain].slice(-2);
    }
    const nextWeak = profile.weakDomain === domain ? null : profile.weakDomain;
    updateProfile(profile.seatId, { strongDomains: nextStrong, weakDomain: nextWeak });
  };

  const toggleWeakDomain = (profile: OlympiaBotProfile, domain: BotSubjectDomain) => {
    const nextWeak = profile.weakDomain === domain ? null : domain;
    const nextStrong = profile.strongDomains.filter((d) => d !== domain);
    updateProfile(profile.seatId, { strongDomains: nextStrong, weakDomain: nextWeak });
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
                Tuỳ chỉnh thông minh, tốc độ, bản lĩnh sân khấu &amp; lĩnh vực tủ/lệch tủ cho từng thí sinh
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
            </div>

            {/* Quick Room Presets */}
            <div className="rounded-xl border border-white/10 bg-slate-900/75 p-3.5 space-y-2">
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
                  🎲 Ngẫu nhiên trình độ &amp; tủ môn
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
          </div>

          {/* Per-Seat Bot Cards */}
          <div className="space-y-2.5">
            {profiles.map((profile) => {
              const name = seatNames[profile.seatId] || `Thí sinh ${profile.seatId + 1}`;
              const tierPreset = BOT_TIER_PRESETS[profile.tier];
              const mental = mentalStates[profile.seatId];
              const moodMeta = mental ? BOT_MOOD_META[mental.mood] : BOT_MOOD_META.calm;
              const isExpanded = expandedSeat === profile.seatId;

              return (
                <div
                  key={profile.seatId}
                  className={`rounded-xl border p-3.5 transition ${
                    profile.enabled
                      ? "bg-[#101c36] border-cyan-400/35 shadow-[0_0_20px_rgba(6,182,212,0.08)]"
                      : "bg-slate-900/50 border-white/10"
                  }`}
                >
                  {/* Row 1: Seat identity, Human/Bot toggle, Mood, Tier buttons */}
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
                      <button
                        type="button"
                        onClick={() => setExpandedSeat(isExpanded ? null : profile.seatId)}
                        className="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/15 border border-white/15 text-slate-200 text-xs font-bold cursor-pointer transition"
                      >
                        {isExpanded ? "▲ Thu gọn tinh chỉnh" : "⚙️ Tinh chỉnh sâu & Tủ môn"}
                      </button>
                    )}
                  </div>

                  {/* Row 2: 5 Olympia Tier Presets + Compact Stats Summary */}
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

                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-300 font-semibold">
                        <span>🧠 {profile.knowledge}%</span>
                        <span>⚡ {profile.speed}%</span>
                        <span>🎯 {profile.boldness}%</span>
                        <span>🛡️ {profile.composure}%</span>
                        {profile.strongDomains.length > 0 && (
                          <span className="text-emerald-300">
                            Tủ: {profile.strongDomains.map((d) => BOT_DOMAIN_META[d].shortLabel).join(", ")}
                          </span>
                        )}
                        {profile.weakDomain && (
                          <span className="text-rose-300">
                            Lệch: {BOT_DOMAIN_META[profile.weakDomain].shortLabel}
                          </span>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Row 3: Expanded Sliders + Strong/Weak Domains */}
                  {profile.enabled && isExpanded && (
                    <div className="mt-3 pt-3 border-t border-white/10 space-y-3">
                      <div className="text-[11px] text-slate-400">{tierPreset.description}</div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <label className="space-y-1">
                          <div className="flex justify-between text-xs font-bold text-slate-200">
                            <span>🧠 Hiểu biết nền</span>
                            <span className="text-cyan-300 font-mono">{profile.knowledge}%</span>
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
                            <span>⚡ Tốc độ phản xạ &amp; gõ phím</span>
                            <span className="text-amber-300 font-mono">{profile.speed}%</span>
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
                            <span>🎯 Độ liều lĩnh (CNV sớm, Cướp điểm, NSHV)</span>
                            <span className="text-violet-300 font-mono">{profile.boldness}%</span>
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
                            <span>🛡️ Bản lĩnh sân khấu (Chống áp lực NSHV/CHP)</span>
                            <span className="text-emerald-300 font-mono">{profile.composure}%</span>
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

                      {/* Strong & Weak Domains */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                        <div className="space-y-1.5">
                          <div className="text-xs font-bold text-emerald-300">
                            ✨ Lĩnh vực Sở trường (&quot;Tủ&quot; +18%, chọn tối đa 2)
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {BOT_DOMAIN_LIST.map((d) => {
                              const meta = BOT_DOMAIN_META[d];
                              const selected = profile.strongDomains.includes(d);
                              return (
                                <button
                                  key={d}
                                  type="button"
                                  onClick={() => toggleStrongDomain(profile, d)}
                                  className={`px-2 py-1 rounded-lg text-[11px] font-bold border cursor-pointer transition ${
                                    selected
                                      ? "bg-emerald-500/25 border-emerald-400 text-emerald-100"
                                      : "bg-black/30 border-white/10 text-slate-400 hover:text-white"
                                  }`}
                                >
                                  {meta.icon} {meta.shortLabel}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        <div className="space-y-1.5">
                          <div className="text-xs font-bold text-rose-300">
                            ⚠️ Lĩnh vực Sở đoản (&quot;Lệch tủ&quot; -22%, chọn 1)
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {BOT_DOMAIN_LIST.map((d) => {
                              const meta = BOT_DOMAIN_META[d];
                              const selected = profile.weakDomain === d;
                              return (
                                <button
                                  key={d}
                                  type="button"
                                  onClick={() => toggleWeakDomain(profile, d)}
                                  className={`px-2 py-1 rounded-lg text-[11px] font-bold border cursor-pointer transition ${
                                    selected
                                      ? "bg-rose-500/25 border-rose-400 text-rose-100"
                                      : "bg-black/30 border-white/10 text-slate-400 hover:text-white"
                                  }`}
                                >
                                  {meta.icon} {meta.shortLabel}
                                </button>
                              );
                            })}
                          </div>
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
