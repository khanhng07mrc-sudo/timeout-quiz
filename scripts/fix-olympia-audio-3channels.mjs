// Ensures every Olympia audio track across all seasons has genuine 3 variants:
// base.mp3 (stereo), base_left.mp3 (left channel only), base_right.mp3 (right channel only).
// Also fills cross-season missing tracks so all rulesets have 100% complete 3-variant sets.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";

const ROOT = path.resolve("public/olympia-audio");
const SEASONS = ["O13-21", "O20", "O22", "O23", "O24-25", "O26"];

// Cross-season missing base tracks to backfill before 3-channel verification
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

function md5(file) {
  return crypto.createHash("md5").update(fs.readFileSync(file)).digest("hex");
}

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

function renderChannel(src, dst, filter) {
  execFileSync(
    "ffmpeg",
    ["-y", "-v", "error", "-i", src, "-af", filter, "-c:a", "libmp3lame", "-b:a", "192k", dst],
    { stdio: "inherit" }
  );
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

let fixedLeft = 0;
let fixedRight = 0;
for (const s of SEASONS) {
  const sDir = path.join(ROOT, s);
  const all = walkMp3(sDir);
  const bases = all.filter((f) => !/_(left|right)\.mp3$/.test(f));
  for (const base of bases) {
    const left = base.replace(/\.mp3$/, "_left.mp3");
    const right = base.replace(/\.mp3$/, "_right.mp3");
    const h0 = md5(base);
    const needLeft = !fs.existsSync(left) || md5(left) === h0;
    const needRight = !fs.existsSync(right) || md5(right) === h0 || (fs.existsSync(left) && md5(right) === md5(left));
    if (needLeft) {
      renderChannel(base, left, "pan=stereo|c0=0.5*c0+0.5*c1|c1=0*c0");
      fixedLeft++;
    }
    if (needRight) {
      renderChannel(base, right, "pan=stereo|c0=0*c0|c1=0.5*c0+0.5*c1");
      fixedRight++;
    }
  }
}

console.log(`Audio 3-channel sync complete: backfilled=${copied}, generated_left=${fixedLeft}, generated_right=${fixedRight}`);
