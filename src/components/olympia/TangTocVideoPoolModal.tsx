"use client";

import { useState } from "react";
import {
  TANG_TOC_VIDEO_POOL,
  type TangTocVideoPoolEntry,
  uses40sTangTocQ4,
} from "@/lib/olympia/tangtoc-video-pool";
import type { RulesetId } from "@/lib/olympia/types";

interface TangTocVideoPoolModalProps {
  open: boolean;
  onClose: () => void;
  rulesetId?: RulesetId;
  activeVideoPoolId?: string | null;
  onSelectEntry: (entry: TangTocVideoPoolEntry) => void;
}

export default function TangTocVideoPoolModal({
  open,
  onClose,
  rulesetId = "O26",
  activeVideoPoolId,
  onSelectEntry,
}: TangTocVideoPoolModalProps) {
  const defaultPrefer40 = uses40sTangTocQ4(rulesetId);
  const [selectedId, setSelectedId] = useState<string>(
    activeVideoPoolId || TANG_TOC_VIDEO_POOL[0]?.id || ""
  );
  const [previewMode, setPreviewMode] = useState<"30s" | "40s">(defaultPrefer40 ? "40s" : "30s");
  const [filterTopic, setFilterTopic] = useState<string>("all");

  if (!open) return null;

  const topics = Array.from(new Set(TANG_TOC_VIDEO_POOL.map((e) => e.topicTag)));
  const filtered =
    filterTopic === "all"
      ? TANG_TOC_VIDEO_POOL
      : TANG_TOC_VIDEO_POOL.filter((e) => e.topicTag === filterTopic);
  const activeEntry =
    TANG_TOC_VIDEO_POOL.find((e) => e.id === selectedId) || filtered[0] || TANG_TOC_VIDEO_POOL[0];
  const previewSrc = previewMode === "40s" ? activeEntry.media40s : activeEntry.media30s;

  return (
    <div
      className="fixed inset-0 z-[130] bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6"
      onClick={onClose}
    >
      <div
        className="w-full max-w-5xl max-h-[90vh] flex flex-col rounded-2xl border border-cyan-400/40 bg-[#071022] text-slate-100 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-white/10 bg-gradient-to-r from-[#0d1f44] via-[#09152e] to-[#0d1f44] flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm sm:text-base font-black text-white flex items-center gap-2">
              <span>🎬</span>
              <span>KHO CÂU HỎI VIDEO TĂNG TỐC (30s &amp; 40s)</span>
            </h2>
            <p className="text-[11px] text-cyan-300/80">
              Hệ thống tự dùng bản <b>30s</b> cho O13–O21 &amp; O26–O27 và bản <b>40s</b> cho O22–O25 (đuôi 4.5s cuối công bố đáp án chỉ phát sau khi hết giờ)
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-rose-600/80 text-white text-xs font-bold cursor-pointer"
          >
            ✕ Đóng
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-5 overflow-hidden">
          {/* Left list */}
          <div className="lg:col-span-2 border-r border-white/10 p-3 flex flex-col gap-2 min-h-0 overflow-hidden bg-slate-950/60">
            <select
              value={filterTopic}
              onChange={(e) => setFilterTopic(e.target.value)}
              className="w-full bg-slate-900 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs font-bold text-cyan-200"
            >
              <option value="all">Tất cả lĩnh vực ({TANG_TOC_VIDEO_POOL.length} video)</option>
              {topics.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
            <div className="flex-1 overflow-y-auto space-y-1.5 pr-1">
              {filtered.map((entry) => {
                const isSelected = activeEntry.id === entry.id;
                const isInUse = activeVideoPoolId === entry.id;
                return (
                  <button
                    key={entry.id}
                    type="button"
                    onClick={() => setSelectedId(entry.id)}
                    className={`w-full text-left p-2.5 rounded-xl border transition cursor-pointer ${
                      isSelected
                        ? "bg-cyan-500/20 border-cyan-400 shadow-[0_0_12px_rgba(34,211,238,0.25)]"
                        : "bg-white/5 border-white/10 hover:bg-white/10"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className="px-1.5 py-0.5 rounded text-[10px] font-black"
                        style={{
                          background: `${entry.accentColor}22`,
                          color: entry.accentColor,
                          border: `1px solid ${entry.accentColor}55`,
                        }}
                      >
                        {entry.topicTag}
                      </span>
                      {isInUse && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/20 border border-emerald-400/50 text-emerald-200 font-black">
                          Đang dùng
                        </span>
                      )}
                    </div>
                    <div className="text-xs font-black text-white mt-1">{entry.title}</div>
                    <div className="text-[11px] text-emerald-300/90 font-semibold mt-0.5">
                      Đáp án: {entry.answer}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right preview */}
          <div className="lg:col-span-3 p-4 overflow-y-auto space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-sm font-black text-white">{activeEntry.title}</div>
                <div className="text-xs text-slate-300 mt-0.5">{activeEntry.q}</div>
              </div>
              <div className="flex items-center gap-1 bg-slate-900 p-1 rounded-lg border border-white/10">
                <button
                  type="button"
                  onClick={() => setPreviewMode("30s")}
                  className={`px-2.5 py-1 rounded text-xs font-black cursor-pointer ${
                    previewMode === "30s"
                      ? "bg-cyan-500 text-slate-950"
                      : "text-slate-300 hover:bg-white/10"
                  }`}
                >
                  Bản 30s (O13–O21 / O26+)
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewMode("40s")}
                  className={`px-2.5 py-1 rounded text-xs font-black cursor-pointer ${
                    previewMode === "40s"
                      ? "bg-amber-400 text-slate-950"
                      : "text-slate-300 hover:bg-white/10"
                  }`}
                >
                  Bản 40s (O22–O25)
                </button>
              </div>
            </div>

            <div className="w-full aspect-video rounded-xl overflow-hidden border border-cyan-400/40 bg-black">
              <video
                key={previewSrc}
                src={previewSrc}
                controls
                playsInline
                className="w-full h-full object-contain"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              {activeEntry.clues.map((c) => (
                <div
                  key={c.step}
                  className="rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-[11px]"
                >
                  <span className="font-black text-cyan-300">Mốc {c.step} — {c.label}: </span>
                  <span className="text-slate-200">{c.detail}</span>
                </div>
              ))}
            </div>

            <div className="rounded-xl border border-emerald-400/35 bg-emerald-500/10 p-2.5 text-xs space-y-1">
              <div className="font-black text-emerald-300">
                ✔ Đáp án chính: {activeEntry.answer}
                {activeEntry.acceptedAnswers.length > 0 && (
                  <span className="text-emerald-200/80 font-medium ml-2">
                    (Chấp nhận: {activeEntry.acceptedAnswers.join(" / ")})
                  </span>
                )}
              </div>
              <div className="text-[11px] text-slate-200 leading-relaxed">
                {activeEntry.explanation}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-bold cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={() => {
                  onSelectEntry(activeEntry);
                  onClose();
                }}
                className="px-4 py-2 rounded-xl bg-gradient-to-r from-cyan-500 to-emerald-500 hover:from-cyan-400 hover:to-emerald-400 text-slate-950 text-xs font-black shadow-lg cursor-pointer"
              >
                ✔ Chọn Video này cho Câu 4 ({defaultPrefer40 ? "40s" : "30s"})
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
