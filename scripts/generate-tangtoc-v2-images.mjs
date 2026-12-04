// Renders Tăng Tốc v2 PNG assets. Run via esbuild bundle (see package notes):
// npx esbuild scripts/generate-tangtoc-v2-images.mjs --bundle --platform=node --format=esm --packages=external --outfile=scratch/gen-ttv2.mjs && node scratch/gen-ttv2.mjs
import puppeteer from "puppeteer-core";
import fs from "node:fs";
import path from "node:path";
import { TANG_TOC_V2_SPECS } from "../src/lib/olympia/tangtoc-bank-v2.ts";

const OUT = path.resolve("public/olympia/tangtoc_v2");
fs.mkdirSync(OUT, { recursive: true });
const edge = ["C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe", "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe", "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"].find((p) => fs.existsSync(p));
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;");

const ACC = { standard: "#22d3ee", bac_ai: "#34d399", mrc_ftu: "#38bdf8", qlh: "#f59e0b" };

function shell(acc, tag, inner) {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
*{box-sizing:border-box}body{margin:0;width:1280px;height:720px;font-family:Arial,"Segoe UI",sans-serif;color:#fff;overflow:hidden;
background:radial-gradient(circle at 20% 15%,${acc}33,transparent 45%),radial-gradient(circle at 85% 90%,#6d28d933,transparent 45%),linear-gradient(135deg,#050b1f,#0a1738 55%,#030614);position:relative}
.grid{position:absolute;inset:0;background-image:linear-gradient(rgba(120,170,255,.07) 1px,transparent 1px),linear-gradient(90deg,rgba(120,170,255,.07) 1px,transparent 1px);background-size:60px 60px}
.tag{position:absolute;left:44px;top:30px;font-size:24px;font-weight:800;letter-spacing:2px;color:${acc}}
.logo{position:absolute;right:44px;top:30px;font-size:22px;font-weight:700;color:#cfdcff}
.bar{position:absolute;left:0;right:0;top:78px;height:5px;background:linear-gradient(90deg,${acc},transparent)}
.main{position:absolute;left:44px;right:44px;top:100px;bottom:40px;display:flex;flex-direction:column;align-items:center;justify-content:center}
h1{margin:0 0 30px;font-size:44px;text-align:center;line-height:1.2}
.row{display:flex;gap:16px;flex-wrap:wrap;justify-content:center}
.box{min-width:110px;padding:22px 24px;border:3px solid ${acc};border-radius:20px;background:#0b1a44dd;font-size:54px;font-weight:800;text-align:center;box-shadow:0 0 24px ${acc}44}
.box.q{background:${acc};color:#041030;box-shadow:0 0 40px ${acc}}
.box.sm{font-size:34px}
.mat{display:grid;grid-template-columns:repeat(3,150px);gap:14px}
.mat .box{min-width:0;padding:24px 0}
.tiles{display:grid;gap:18px;width:100%}
.tile{display:flex;align-items:center;gap:20px;padding:18px 24px;border:3px solid ${acc}99;border-radius:20px;background:#0b1a44dd;font-size:30px;font-weight:700}
.tile .k{flex:none;width:64px;height:64px;border-radius:50%;background:${acc};color:#041030;font-size:38px;font-weight:900;display:flex;align-items:center;justify-content:center}
.foot{margin-top:30px;font-size:26px;color:#cfdcff;text-align:center}
.ans{font-size:88px;font-weight:900;text-align:center;text-shadow:0 0 36px ${acc};margin:10px 0 24px}
.expl{font-size:28px;line-height:1.45;color:#dbe6ff;text-align:center;max-width:1100px}
.lab{font-size:30px;font-weight:800;color:${acc};letter-spacing:3px;margin-bottom:18px}
.clue{max-width:1050px;padding:44px 56px;border:4px solid ${acc};border-radius:30px;background:#0b1a44ee;box-shadow:0 0 50px ${acc}55;text-align:center}
.clue .t{font-size:46px;font-weight:800;line-height:1.3}
.dots{display:flex;gap:14px;margin-bottom:30px}.dot{width:22px;height:22px;border-radius:50%;background:#ffffff33}.dot.on{background:${acc};box-shadow:0 0 14px ${acc}}
</style></head><body><div class="grid"></div><div class="tag">${esc(tag)}</div><div class="logo">OLYMPIA • TĂNG TỐC</div><div class="bar"></div><div class="main">${inner}</div></body></html>`;
}

function qHtml(s) {
  const acc = ACC[s.owner], v = s.visual;
  let inner = `<h1>${esc(v.head)}</h1>`;
  if (v.tokens) {
    const sm = v.tokens.some((t) => t.length > 3) ? " sm" : "";
    inner += `<div class="row">${v.tokens.map((t) => `<div class="box${sm}${t === "?" ? " q" : ""}">${esc(t)}</div>`).join("")}</div>`;
  }
  if (v.matrix) inner += `<div class="mat">${v.matrix.flat().map((t) => `<div class="box${t === "?" ? " q" : ""}">${esc(t)}</div>`).join("")}</div>`;
  if (v.tiles) {
    const cols = v.tiles.length > 5 ? 2 : 1;
    inner += `<div class="tiles" style="grid-template-columns:repeat(${cols},1fr)">${v.tiles.map((t) => `<div class="tile"><div class="k">${esc(t.k)}</div><div>${esc(t.t)}</div></div>`).join("")}</div>`;
  }
  if (v.foot) inner += `<div class="foot">${esc(v.foot)}</div>`;
  return shell(acc, v.tag, inner);
}
const ansHtml = (s) => shell(ACC[s.owner], "ĐÁP ÁN", `<div class="lab">ĐÁP ÁN</div><div class="ans">${esc(s.answer)}</div><div class="expl">${esc(s.explanation)}</div>`);
const clueHtml = (s, i) => shell(ACC[s.owner], `${s.q.toUpperCase()}`, `<div class="dots">${s.clues.map((_, k) => `<div class="dot${k <= i ? " on" : ""}"></div>`).join("")}</div><div class="clue"><div class="lab">${esc(s.clues[i].label.toUpperCase())} / ${s.clues.length}</div><div class="t">${esc(s.clues[i].text)}</div></div>`);

const browser = await puppeteer.launch({ executablePath: edge, headless: true, args: ["--no-sandbox"] });
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 720 });
async function shot(html, file) {
  await page.setContent(html);
  await page.screenshot({ path: path.join(OUT, file), type: "png" });
}
let n = 0;
for (const s of TANG_TOC_V2_SPECS) {
  if (s.clues) { for (let i = 0; i < s.clues.length; i++) { await shot(clueHtml(s, i), `${s.id}_c${i + 1}.png`); n++; } }
  else { await shot(qHtml(s), `${s.id}.png`); n++; }
  await shot(ansHtml(s), `${s.id}_ans.png`); n++;
}
await browser.close();
console.log("rendered", n, "PNGs ->", OUT);
