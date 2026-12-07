/**
 * Repairs all Olympia 3-channel audio triplets across O13-21, O20, O22, O23, O24-25, O26:
 * 1. For any track where base.mp3 is dual-mono (L==R, side < -55 dB) BUT _left.mp3 and _right.mp3
 *    already carry distinct authentic L/R channels (diff > -50 dB), merges L(_left) + R(_right)
 *    via ffmpeg `amerge` into a true stereo base.mp3 (balanced, duration-matched).
 * 2. For remaining mono tracks where all 3 files are identical, fetches authentic left/right/stereo
 *    variants from the Olympia Fandom Wiki API (duong-len-dinh-olympia.fandom.com/vi/api.php) when available,
 *    reconstructs true stereo base.mp3 + dual-mono _left.mp3 + dual-mono _right.mp3.
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";

const ROOT = path.resolve("public/olympia-audio");
const SEASONS = ["O13-21", "O20", "O22", "O23", "O24-25", "O26"];
const WIKI_API = "https://duong-len-dinh-olympia.fandom.com/vi/api.php";

// Authentic Olympia Fandom Wiki left/right pairs for tracks that ended up identical mono
const WIKI_LR_MAP = {
  "O13-21/1_KhoiDong/bell_ring.mp3": { left: "KĐ_bắt_đầu_left_O7.mp3", right: "KĐ_bắt_đầu_right_O7.mp3" },
  "O13-21/1_KhoiDong/wrong.mp3": { left: "KĐ_sai_left_O11.mp3", right: "KĐ_sai_right_O11.mp3" },
  "O13-21/2_VuotChuongNgaiVat/correct.mp3": { left: "KĐ_đúng_left_O10.mp3", right: "KĐ_đúng_right_O10.ogg" },
  "O13-21/3_TangToc/correct.mp3": { left: "KĐ_đúng_left_O10.mp3", right: "KĐ_đúng_right_O10.ogg" },
  "O13-21/3_TangToc/tick_30s.mp3": { left: "TT_30s_left_O22.mp3", right: "TT_30s_right_O22.mp3" },
  "O13-21/4_VeDich/15s_tick.mp3": { left: "VĐ_15s_left_O22.mp3", right: "VĐ_15s_right_O22.mp3" },
  "O13-21/4_VeDich/correct.mp3": { left: "VĐ_đúng_left_O7.mp3", right: "VĐ_đúng_right_O7.ogg" },
  "O13-21/4_VeDich/wrong.mp3": { left: "VĐ_sai_left_O7.ogg", right: "VĐ_sai_right_O7.ogg" },
  "O13-21/5_CauHoiPhu/15s_tick.mp3": { left: "VĐ_15s_left_O22.mp3", right: "VĐ_15s_right_O22.mp3" },
  "O13-21/5_CauHoiPhu/wrong.mp3": { left: "VĐ_sai_left_O7.ogg", right: "VĐ_sai_right_O7.ogg" },
};

function walkBaseMp3s(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) walkBaseMp3s(full, out);
    else if (ent.name.endsWith(".mp3") && !/_(left|right)\.mp3$/i.test(ent.name)) out.push(full);
  }
  return out;
}

function getSideDb(file) {
  const r = spawnSync("ffmpeg", ["-i", file, "-af", "pan=mono|c0=c0-c1,volumedetect", "-f", "null", "-"], {
    encoding: "utf8",
  });
  const m = (r.stderr || "").match(/mean_volume:\s*(-?\d+(?:\.\d+)?)\s*dB/);
  return m ? parseFloat(m[1]) : -91.0;
}

function getDiffDb(fileA, fileB) {
  const r = spawnSync(
    "ffmpeg",
    [
      "-i",
      fileA,
      "-i",
      fileB,
      "-filter_complex",
      "[0:a]pan=mono|c0=c0[x];[1:a]pan=mono|c0=c0[y];[x][y]amix=inputs=2:weights=1 -1,volumedetect",
      "-f",
      "null",
      "-",
    ],
    { encoding: "utf8" }
  );
  const m = (r.stderr || "").match(/mean_volume:\s*(-?\d+(?:\.\d+)?)\s*dB/);
  return m ? parseFloat(m[1]) : -91.0;
}

function getDuration(file) {
  const r = spawnSync(
    "ffprobe",
    ["-v", "error", "-show_entries", "format=duration", "-of", "default=nk=1:nw=1", file],
    { encoding: "utf8" }
  );
  const v = parseFloat((r.stdout || "").trim());
  return Number.isFinite(v) ? v : 0;
}

function mergeLeftRightToStereo(leftSrc, rightSrc, dst) {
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

function renderDualMono(src, dst, chIdx) {
  const tmp = `${dst}.tmp.mp3`;
  const filter = chIdx === 1 ? "pan=stereo|c0=c1|c1=c1" : "pan=stereo|c0=c0|c1=c0";
  execFileSync(
    "ffmpeg",
    ["-y", "-v", "error", "-i", src, "-af", filter, "-c:a", "libmp3lame", "-b:a", "192k", tmp],
    { stdio: "inherit" }
  );
  fs.renameSync(tmp, dst);
}

async function fetchWikiUrls(titles) {
  const unique = Array.from(new Set(titles));
  const urls = {};
  for (let i = 0; i < unique.length; i += 20) {
    const chunk = unique.slice(i, i + 20);
    const params = new URLSearchParams({
      action: "query",
      titles: chunk.map((t) => `Tập tin:${t}`).join("|"),
      prop: "imageinfo",
      iiprop: "url",
      format: "json",
    });
    const res = await fetch(`${WIKI_API}?${params.toString()}`, {
      headers: { "User-Agent": "Mozilla/5.0" },
    });
    if (!res.ok) continue;
    const data = await res.json();
    const pages = data?.query?.pages || {};
    for (const p of Object.values(pages)) {
      const title = String(p.title || "").replace(/^Tập tin:/, "").replace(/ /g, "_");
      const u = p?.imageinfo?.[0]?.url;
      if (u) urls[title] = u;
    }
  }
  return urls;
}

async function downloadFile(url, dst) {
  const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" } });
  if (!res.ok) return false;
  const buf = Buffer.from(await res.arrayBuffer());
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.writeFileSync(dst, buf);
  return true;
}

async function main() {
  let mergedExisting = 0;
  let repairedFromWiki = 0;

  // Phase 1: Reconstruct true stereo base.mp3 from already-distinct _left.mp3 & _right.mp3
  for (const season of SEASONS) {
    const sDir = path.join(ROOT, season);
    for (const base of walkBaseMp3s(sDir)) {
      const left = base.replace(/\.mp3$/i, "_left.mp3");
      const right = base.replace(/\.mp3$/i, "_right.mp3");
      if (!fs.existsSync(left) || !fs.existsSync(right)) continue;
      if (getSideDb(base) >= -55.0) continue; // Already true stereo
      const diff = getDiffDb(left, right);
      if (diff > -50.0) {
        const dl = getDuration(left);
        const dr = getDuration(right);
        if (Math.abs(dl - dr) <= 0.5) {
          mergeLeftRightToStereo(left, right, base);
          // Re-align _left and _right durations to the freshly merged stereo base
          renderDualMono(base, left, 0);
          renderDualMono(base, right, 1);
          mergedExisting++;
          console.log(`[MERGED L+R -> STEREO] ${path.relative(ROOT, base)}`);
        }
      }
    }
  }

  // Phase 2: Fetch genuine left/right pairs from Olympia Fandom Wiki for remaining mono tracks
  const tmpDir = path.resolve(".tmp_wiki_audio");
  const allWikiTitles = Object.values(WIKI_LR_MAP).flatMap((v) => [v.left, v.right]);
  const wikiUrls = await fetchWikiUrls(allWikiTitles);
  console.log(`Fetched ${Object.keys(wikiUrls).length}/${new Set(allWikiTitles).size} Wiki audio URLs`);

  for (const [rel, pair] of Object.entries(WIKI_LR_MAP)) {
    const base = path.join(ROOT, rel);
    if (!fs.existsSync(base) || getSideDb(base) >= -55.0) continue;
    const uL = wikiUrls[pair.left];
    const uR = wikiUrls[pair.right];
    if (!uL || !uR) continue;
    const pL = path.join(tmpDir, pair.left);
    const pR = path.join(tmpDir, pair.right);
    const okL = fs.existsSync(pL) || (await downloadFile(uL, pL));
    const okR = fs.existsSync(pR) || (await downloadFile(uR, pR));
    if (!okL || !okR) continue;
    const dl = getDuration(pL);
    const dr = getDuration(pR);
    if (dl > 0.2 && dr > 0.2 && Math.abs(dl - dr) <= 1.0) {
      const left = base.replace(/\.mp3$/i, "_left.mp3");
      const right = base.replace(/\.mp3$/i, "_right.mp3");
      mergeLeftRightToStereo(pL, pR, base);
      renderDualMono(base, left, 0);
      renderDualMono(base, right, 1);
      repairedFromWiki++;
      console.log(`[WIKI L+R -> STEREO] ${rel} (side=${getSideDb(base).toFixed(1)}dB)`);
    }
  }

  fs.rmSync(tmpDir, { recursive: true, force: true });
  console.log(`DONE: mergedExisting=${mergedExisting}, repairedFromWiki=${repairedFromWiki}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
