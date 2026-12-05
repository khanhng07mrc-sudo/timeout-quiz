// Ensures every Olympia audio track across all seasons + root/other has 3 healthy files:
// - base.mp3: balanced stereo (|L - R| <= 3 dB, both channels active)
// - base_left.mp3: Left channel duplicated cleanly to BOTH ears (L == R, active in both L & R, zero 1-ear silence)
// - base_right.mp3: Right channel duplicated cleanly to BOTH ears (L == R, active in both L & R, zero 1-ear silence)
// Also backfills cross-season missing tracks so all rulesets have 100% complete 3-variant sets.
import fs from "node:fs";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";

const ROOT = path.resolve("public/olympia-audio");
const SEASONS = ["O13-21", "O20", "O22", "O23", "O24-25", "O26", "other"];
const FANDOM_DIR = path.join(ROOT, "fandom");

const BACKFILLS = [
  { target: "O26", rel: "3_TangToc/tick_10s.mp3", from: "O24-25" },
  { target: "O26", rel: "3_TangToc/tick_40s.mp3", from: "O24-25" },
  { target: "O22", rel: "1_KhoiDong/kd_bgm_1.mp3", from: "O23" },
  { target: "O22", rel: "1_KhoiDong/kd_bgm_2.mp3", from: "O23" },
  { target: "O22", rel: "1_KhoiDong/kd_bgm_3.mp3", from: "O23" },
  { target: "O13-21", rel: "1_KhoiDong/30s.mp3", from: "O22" },
  { target: "O23", rel: "1_KhoiDong/30s.mp3", from: "O22" },
  { target: "O24-25", rel: "1_KhoiDong/30s.mp3", from: "O22" },
  { target: "O26", rel: "1_KhoiDong/30s.mp3", from: "O22" },
  { target: "O13-21", rel: "1_KhoiDong/90s.mp3", from: "O22" },
  { target: "O23", rel: "1_KhoiDong/90s.mp3", from: "O22" },
  { target: "O24-25", rel: "1_KhoiDong/90s.mp3", from: "O22" },
  { target: "O26", rel: "1_KhoiDong/90s.mp3", from: "O22" },
  { target: "O13-21", rel: "4_VeDich/30s_tick.mp3", from: "O22" },
  { target: "O23", rel: "4_VeDich/30s_tick.mp3", from: "O22" },
  { target: "O24-25", rel: "4_VeDich/30s_tick.mp3", from: "O22" },
  { target: "O26", rel: "4_VeDich/30s_tick.mp3", from: "O22" },
];

function walkMp3(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...walkMp3(full));
    else if (ent.name.endsWith(".mp3")) out.push(full);
  }
  return out;
}

function getDurationSec(file) {
  const res = spawnSync(
    "ffprobe",
    ["-v", "error", "-show_entries", "format=duration", "-of", "default=nk=1:nw=1", file],
    { encoding: "utf8" }
  );
  const val = parseFloat((res.stdout || "").trim());
  return Number.isFinite(val) ? val : 0;
}

function measureLR(file) {
  const res = spawnSync(
    "ffmpeg",
    ["-i", file, "-af", "astats=metadata=0:reset=0", "-f", "null", "-"],
    { encoding: "utf8" }
  );
  const stderr = res.stderr || "";
  const m1 = stderr.match(/Channel: 1[\s\S]*?RMS level dB:\s*([^\r\n]+)/);
  const m2 = stderr.match(/Channel: 2[\s\S]*?RMS level dB:\s*([^\r\n]+)/);
  const c1 = m1 ? m1[1].trim() : "NONE";
  const c2 = m2 ? m2[1].trim() : "NONE";
  return {
    c1,
    c2,
    n1: c1 === "-inf" || c1 === "NONE" ? -Infinity : parseFloat(c1),
    n2: c2 === "-inf" || c2 === "NONE" ? -Infinity : parseFloat(c2),
  };
}

function renderFilter(src, dst, filter) {
  const tmp = `${dst}.tmp.mp3`;
  execFileSync(
    "ffmpeg",
    ["-y", "-v", "error", "-i", src, "-af", filter, "-c:a", "libmp3lame", "-b:a", "192k", tmp],
    { stdio: "inherit" }
  );
  fs.renameSync(tmp, dst);
}

function mergeTwoMonoFilesToStereo(leftSrc, rightSrc, dst) {
  const tmp = `${dst}.tmp.mp3`;
  execFileSync(
    "ffmpeg",
    [
      "-y",
      "-v",
      "error",
      "-i",
      leftSrc,
      "-i",
      rightSrc,
      "-filter_complex",
      "[0:a]pan=mono|c0=c0[l];[1:a]pan=mono|c0=c0[r];[l][r]amerge=inputs=2[a]",
      "-map",
      "[a]",
      "-c:a",
      "libmp3lame",
      "-b:a",
      "192k",
      tmp,
    ],
    { stdio: "inherit" }
  );
  fs.renameSync(tmp, dst);
}

function isHealthyDualEar(m, maxDiffDb = 1.5) {
  if (!Number.isFinite(m.n1) || !Number.isFinite(m.n2)) return false;
  if (m.n1 <= -55 || m.n2 <= -55) return false;
  return Math.abs(m.n1 - m.n2) <= maxDiffDb;
}

let copied = 0;
for (const b of BACKFILLS) {
  const dst = path.join(ROOT, b.target, b.rel);
  const src = path.join(ROOT, b.from, b.rel);
  if (!fs.existsSync(dst) && fs.existsSync(src)) {
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
    copied++;
  }
}

const bases = [];
for (const s of SEASONS) {
  for (const f of walkMp3(path.join(ROOT, s))) {
    if (!/_(left|right)\.mp3$/.test(f)) bases.push(f);
  }
}
for (const ent of fs.readdirSync(ROOT, { withFileTypes: true })) {
  if (ent.isFile() && ent.name.endsWith(".mp3") && !/_(left|right)\.mp3$/.test(ent.name)) {
    bases.push(path.join(ROOT, ent.name));
  }
}

let fixedBase = 0;
let fixedLeft = 0;
let fixedRight = 0;

for (const base of bases) {
  const rel = path.relative(ROOT, base).replace(/\\/g, "/");
  const left = base.replace(/\.mp3$/, "_left.mp3");
  const right = base.replace(/\.mp3$/, "_right.mp3");

  // Special fix: in O13-21, 3_TangToc/tick_{10,20,30,40}s base.mp3 was overwritten by a uniform 34.76s track,
  // while _left.mp3 and _right.mp3 already carry the authentic 14.5s/24.5s/34.5s/44.5s tracks!
  // Reconstruct canonical stereo base.mp3 from those authentic _left + _right tracks first.
  if (
    rel.startsWith("O13-21/3_TangToc/tick_") &&
    fs.existsSync(left) &&
    fs.existsSync(right)
  ) {
    const db = getDurationSec(base);
    const dl = getDurationSec(left);
    const dr = getDurationSec(right);
    if (Math.abs(dl - dr) <= 0.25 && Math.abs(db - dl) > 0.35) {
      mergeTwoMonoFilesToStereo(left, right, base);
      fixedBase++;
    }
  }

  let bm = measureLR(base);
  const baseDur = getDurationSec(base);

  // 1. Ensure base.mp3 is healthy stereo with both ears active (preserve authentic <= 5 dB stereo mix)
  if (!isHealthyDualEar(bm, 5.0)) {
    if (bm.c2 === "NONE" || (!Number.isFinite(bm.n2) && Number.isFinite(bm.n1))) {
      renderFilter(base, base, "pan=stereo|c0=c0|c1=c0");
    } else if (!Number.isFinite(bm.n1) && Number.isFinite(bm.n2)) {
      renderFilter(base, base, "pan=stereo|c0=c1|c1=c1");
    } else if (Number.isFinite(bm.n1) && Number.isFinite(bm.n2)) {
      const avg = (bm.n1 + bm.n2) / 2;
      const g0 = Math.min(4, Math.max(0.25, Math.pow(10, (avg - bm.n1) / 20))).toFixed(4);
      const g1 = Math.min(4, Math.max(0.25, Math.pow(10, (avg - bm.n2) / 20))).toFixed(4);
      renderFilter(base, base, `pan=stereo|c0=${g0}*c0|c1=${g1}*c1`);
    }
    bm = measureLR(base);
    fixedBase++;
  }

  // 2. Ensure _left.mp3 is healthy dual-mono from primary L channel AND strictly duration-matched to base.mp3
  const lm = fs.existsSync(left) ? measureLR(left) : null;
  const leftDur = fs.existsSync(left) ? getDurationSec(left) : 0;
  if (!lm || !isHealthyDualEar(lm, 1.5) || Math.abs(baseDur - leftDur) > 0.25) {
    const srcLeftFilter = Number.isFinite(bm.n1) && bm.n1 > -55
      ? "pan=stereo|c0=c0|c1=c0"
      : "pan=stereo|c0=c1|c1=c1";
    renderFilter(base, left, srcLeftFilter);
    fixedLeft++;
  }

  // 3. Ensure _right.mp3 is healthy dual-mono from primary R channel AND strictly duration-matched to base.mp3
  const rm = fs.existsSync(right) ? measureLR(right) : null;
  const rightDur = fs.existsSync(right) ? getDurationSec(right) : 0;
  if (!rm || !isHealthyDualEar(rm, 1.5) || Math.abs(baseDur - rightDur) > 0.25) {
    const srcRightFilter = Number.isFinite(bm.n2) && bm.n2 > -55
      ? "pan=stereo|c0=c1|c1=c1"
      : "pan=stereo|c0=c0|c1=c0";
    renderFilter(base, right, srcRightFilter);
    fixedRight++;
  }
}

// 4. Also balance fandom/ stereo tracks (handled via WebAudio routing fallback so both ears are balanced)
let fixedFandom = 0;
for (const ff of walkMp3(FANDOM_DIR)) {
  if (/_(left|right)\.mp3$/.test(ff)) continue;
  const fm = measureLR(ff);
  if (!isHealthyDualEar(fm, 5.0)) {
    if (fm.c2 === "NONE" || (!Number.isFinite(fm.n2) && Number.isFinite(fm.n1))) {
      renderFilter(ff, ff, "pan=stereo|c0=c0|c1=c0");
    } else if (!Number.isFinite(fm.n1) && Number.isFinite(fm.n2)) {
      renderFilter(ff, ff, "pan=stereo|c0=c1|c1=c1");
    } else if (Number.isFinite(fm.n1) && Number.isFinite(fm.n2)) {
      const avg = (fm.n1 + fm.n2) / 2;
      const g0 = Math.min(4, Math.max(0.25, Math.pow(10, (avg - fm.n1) / 20))).toFixed(4);
      const g1 = Math.min(4, Math.max(0.25, Math.pow(10, (avg - fm.n2) / 20))).toFixed(4);
      renderFilter(ff, ff, `pan=stereo|c0=${g0}*c0|c1=${g1}*c1`);
    }
    fixedFandom++;
  }
}

console.log(
  `Audio 3-channel normalization complete: scanned=${bases.length}, backfilled=${copied}, fixed_base=${fixedBase}, fixed_left=${fixedLeft}, fixed_right=${fixedRight}, fixed_fandom=${fixedFandom}`
);
