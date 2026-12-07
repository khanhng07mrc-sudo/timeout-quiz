import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawn } from "node:child_process";
import puppeteer from "puppeteer-core";

const OUT = path.resolve("public/olympia/video_pool");
fs.mkdirSync(OUT, { recursive: true });
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "vd-video-v2-"));

const edge = [
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
].find((p) => fs.existsSync(p));
if (!edge) throw new Error("Edge/Chrome not found");

const FPS = 24;

export const VE_DICH_VIDEO_SPECS = [
  {
    id: "vd_en_dialogue_coffee_market",
    lang: "en",
    style: "dialogue",
    badge: "ENGLISH QUESTION · MARKET ANALYSIS · 20 POINTS",
    title: "Global Coffee Export Market",
    accent: "#f59e0b",
    lines: [
      { speaker: "Emma", role: "khanh_vy", text: "David, I am preparing a market report on the world's largest coffee exporter." },
      { speaker: "David", role: "ngoc_huy", text: "Interesting! Its green and yellow flag is famous, and it supplies over one third of global coffee volume." },
      { speaker: "Emma", role: "khanh_vy", text: "Yes, and its Portuguese-speaking farmers in Minas Gerais lead global Arabica production. Which South American country are we analyzing? Good luck!" },
    ],
  },
  {
    id: "vd_en_narrator_pricing_strategy",
    lang: "en",
    style: "narrator",
    badge: "ENGLISH QUESTION · PRICING STRATEGY · 20 POINTS",
    title: "Tech Launch Pricing Clue",
    accent: "#38bdf8",
    lines: [
      { speaker: "Narrator", role: "ngoc_huy", text: "Welcome contestants! Think about how major tech companies launch a brand-new flagship smartphone." },
      { speaker: "Narrator", role: "ngoc_huy", text: "First, they set a very high introductory price to capture maximum revenue from eager early adopters." },
      { speaker: "Narrator", role: "ngoc_huy", text: "Later, as competitors enter the market, they gradually lower the price to attract price-sensitive segments. What two-word English pricing strategy is this? Good luck!" },
    ],
  },
  {
    id: "vd_en_dialogue_survey_math",
    lang: "en",
    style: "dialogue",
    badge: "ENGLISH QUESTION · SURVEY DATA · 30 POINTS",
    title: "Consumer Survey Analysis",
    accent: "#10b981",
    lines: [
      { speaker: "Alex", role: "ngoc_huy", text: "Sarah, did you finish checking our student shopping survey from yesterday?" },
      { speaker: "Sarah", role: "khanh_vy", text: "Yes! We collected valid answers from exactly two hundred and fifty students." },
      { speaker: "Alex", role: "ngoc_huy", text: "And what percentage said they prefer online shopping over physical stores?" },
      { speaker: "Sarah", role: "khanh_vy", text: "Exactly forty percent! Based on our numbers, how many students in the survey prefer online shopping? Good luck!" },
    ],
  },
  {
    id: "vd_en_narrator_budget_allocation",
    lang: "en",
    style: "narrator",
    badge: "ENGLISH QUESTION · RESOURCE ALLOCATION · 30 POINTS",
    title: "Annual Marketing Budget",
    accent: "#a855f7",
    lines: [
      { speaker: "Narrator", role: "khanh_vy", text: "A consumer goods brand allocates a total annual marketing budget of eighty thousand US dollars." },
      { speaker: "Narrator", role: "khanh_vy", text: "Forty percent goes to digital advertising, thirty-five percent goes to trade promotions, and the remaining twenty-five percent is dedicated to market research." },
      { speaker: "Narrator", role: "khanh_vy", text: "Based on the allocation you just heard, how many US dollars are allocated to market research? Good luck!" },
    ],
  },
  {
    id: "vd_vi_dialogue_retail_channels",
    lang: "vi",
    style: "dialogue",
    badge: "CÂU HỎI THỰC TẾ · PHÂN PHỐI BÁN LẺ · 20 ĐIỂM",
    title: "Khảo sát kênh bán lẻ Việt Nam",
    accent: "#ef4444",
    lines: [
      { speaker: "Minh", role: "ngoc_huy", text: "Lan ơi, trong báo cáo bán lẻ hàng tiêu dùng nhanh ở Việt Nam, kênh tạp hóa và chợ dân sinh được gọi tắt là GT đúng không?" },
      { speaker: "Lan", role: "khanh_vy", text: "Đúng rồi Minh ạ! Còn nhóm siêu thị, cửa hàng tiện lợi và trung tâm thương mại có hệ thống quản lý chuỗi hiện đại thì lại dùng một ký hiệu khác." },
      { speaker: "Minh", role: "ngoc_huy", text: "Nhóm kênh hiện đại này đang tăng trưởng rất nhanh ở các đô thị lớn. Đố bạn, kênh thương mại hiện đại đó được viết tắt bằng hai chữ cái tiếng Anh nào? Chúc các bạn thành công!" },
    ],
  },
  {
    id: "vd_vi_narrator_pareto_rule",
    lang: "vi",
    style: "narrator",
    badge: "CÂU HỎI THỰC TẾ · PHÂN BỔ NGUỒN LỰC · 20 ĐIỂM",
    title: "Quy luật tập trung doanh thu",
    accent: "#0ea5e9",
    lines: [
      { speaker: "Người dẫn chuyện", role: "khanh_vy", text: "Khi phân tích dữ liệu bán hàng thực tế, các chuyên gia nhận ra một hiện tượng phân bổ cực kỳ bất cân xứng." },
      { speaker: "Người dẫn chuyện", role: "khanh_vy", text: "Phần lớn kết quả — xấp xỉ tám mươi phần trăm doanh thu doanh nghiệp — thường chỉ đến từ khoảng hai mươi phần trăm nhóm khách hàng cốt lõi." },
      { speaker: "Người dẫn chuyện", role: "khanh_vy", text: "Quy tắc tám mươi hai mươi nổi tiếng này mang tên nhà kinh tế học người Ý nào? Chúc các bạn thành công!" },
    ],
  },
  {
    id: "vd_vi_dialogue_nps_calculation",
    lang: "vi",
    style: "dialogue",
    badge: "CÂU HỎI THỰC TẾ · DỮ LIỆU KHẢO SÁT · 30 ĐIỂM",
    title: "Đo lường sự trung thành khách hàng",
    accent: "#22d3ee",
    lines: [
      { speaker: "Huy", role: "ngoc_huy", text: "Thảo ơi, mình vừa tổng hợp xong phiếu khảo sát NPS của hai trăm khách hàng tháng này rồi!" },
      { speaker: "Thảo", role: "khanh_vy", text: "Kết quả chia ba nhóm cụ thể ra sao hả Huy?" },
      { speaker: "Huy", role: "ngoc_huy", text: "Có một trăm ba mươi người chấm chín đến mười điểm, bốn mươi người chấm bảy đến tám điểm, và ba mươi người chấm từ không đến sáu điểm. Theo số liệu này, chỉ số NPS bằng bao nhiêu? Chúc các bạn thành công!" },
    ],
  },
  {
    id: "vd_vi_narrator_market_break_even",
    lang: "vi",
    style: "narrator",
    badge: "CÂU HỎI THỰC TẾ · KINH TẾ · 30 ĐIỂM",
    title: "Bài toán hòa vốn quán đồ uống",
    accent: "#f97316",
    lines: [
      { speaker: "Người dẫn chuyện", role: "ngoc_huy", text: "Một nhóm sinh viên Ngoại thương mở quầy trà sữa khởi nghiệp với chi phí thuê mặt bằng cố định là mười lăm triệu đồng mỗi tháng." },
      { speaker: "Người dẫn chuyện", role: "ngoc_huy", text: "Mỗi ly trà sữa bán ra với giá ba mươi lăm nghìn đồng, trong khi chi phí nguyên liệu biến đổi là hai mươi nghìn đồng một ly." },
      { speaker: "Người dẫn chuyện", role: "ngoc_huy", text: "Dựa vào số liệu vừa nghe, hỏi nhóm sinh viên cần bán đúng bao nhiêu ly trà sữa trong tháng để đạt điểm hòa vốn? Chúc các bạn thành công!" },
    ],
  },
];

function probeDuration(filePath) {
  const out = execFileSync(
    "ffprobe",
    ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", filePath],
    { encoding: "utf8" }
  ).trim();
  return Math.max(0.5, parseFloat(out) || 2.0);
}

async function fetchGoogleTtsChunk(text, lang) {
  const url = `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${lang === "en" ? "en" : "vi"}&q=${encodeURIComponent(text)}`;
  const res = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`Google TTS HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

function splitTtsSentences(text, maxLen = 155) {
  const parts = text.split(/(?<=[.!?])\s+/).filter(Boolean);
  const out = [];
  for (const p of parts) {
    if (p.length <= maxLen) { out.push(p); continue; }
    const words = p.split(/\s+/);
    let cur = "";
    for (const w of words) {
      if ((cur + " " + w).trim().length > maxLen && cur) { out.push(cur.trim()); cur = w; }
      else cur = (cur + " " + w).trim();
    }
    if (cur) out.push(cur);
  }
  return out.length ? out : [text];
}

/**
 * Synthesizes crystal-clear broadcast speech:
 * - English (`lang === "en"`): Native Windows SAPI5 voices (`Microsoft Zira Desktop` female / `Microsoft David Desktop` male)
 *   at Rate = -1 for clear, articulate, zero-warp enunciation, mastered with highpass + loudnorm!
 * - Vietnamese (`lang === "vi"`): Google TTS Vietnamese with subtle clean vocal EQ/loudnorm (gentle 0.94 male vs 1.02 female).
 */
async function synthLineToMp3(line, lang, outFile) {
  if (lang === "en") {
    const wavPath = outFile + ".sapi.wav";
    const voiceName = line.role === "ngoc_huy" ? "Microsoft David Desktop" : "Microsoft Zira Desktop";
    const safeText = line.text.replace(/'/g, "''");
    const psScript = `Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; $s.SelectVoice('${voiceName}'); $s.Rate = -1; $s.Volume = 100; $s.SetOutputToWaveFile('${wavPath.replace(/\\/g, "\\\\")}'); $s.Speak('${safeText}'); $s.Dispose();`;
    execFileSync("powershell", ["-NoProfile", "-Command", psScript], { stdio: "ignore" });
    execFileSync("ffmpeg", [
      "-y", "-i", wavPath,
      "-af", "highpass=f=80,loudnorm=I=-16:TP=-1.5:LRA=11",
      "-ar", "44100", "-ac", "2", "-b:a", "128k", outFile, "-loglevel", "error",
    ]);
    fs.unlinkSync(wavPath);
    return probeDuration(outFile);
  }

  // Vietnamese crisp speech
  const segs = splitTtsSentences(line.text);
  const bufs = [];
  for (const s of segs) bufs.push(await fetchGoogleTtsChunk(s, "vi"));
  const rawPath = outFile + ".raw.mp3";
  fs.writeFileSync(rawPath, Buffer.concat(bufs));
  // Subtle natural male/female vocal distinction without robotic warping
  const pitchMul = line.role === "ngoc_huy" ? 0.93 : 1.01;
  const tempoMul = Number((1 / pitchMul).toFixed(4));
  const af = `asetrate=44100*${pitchMul},aresample=44100,atempo=${tempoMul},highpass=f=80,loudnorm=I=-16:TP=-1.5:LRA=11`;
  execFileSync("ffmpeg", [
    "-y", "-i", rawPath, "-af", af, "-ar", "44100", "-ac", "2", "-b:a", "128k", outFile, "-loglevel", "error",
  ]);
  fs.unlinkSync(rawPath);
  return probeDuration(outFile);
}

const PAGE = `<!doctype html><html><body style="margin:0;background:#030816;overflow:hidden"><canvas id="c" width="1280" height="720"></canvas><script>
const C=document.getElementById('c'),g=C.getContext('2d'),W=1280,H=720,FONT='"Segoe UI",Arial,sans-serif';
const hexA=(h,a)=>{const n=parseInt(h.slice(1),16);return 'rgba('+(n>>16&255)+','+(n>>8&255)+','+(n&255)+','+a+')'};
const wrap=(s,m,f)=>{g.font=f;const w=s.split(' '),o=[];let l='';for(const x of w){const t=l?l+' '+x:x;if(g.measureText(t).width>m&&l){o.push(l);l=x}else l=t}if(l)o.push(l);return o};
const rr=(x,y,w,h,r)=>{g.beginPath();g.roundRect(x,y,w,h,r)};

// High-detail illustrated TV studio human presenter with natural blinking & live speaking lip-sync
function drawHumanPresenter(cx, cy, scale, opts) {
  const { name, isFemale, isWestern, isActive, accent, t, showBadge } = opts;
  g.save();
  const breath = Math.sin(t * 2.2 + (isFemale ? 1 : 0)) * 2.5;
  const headNod = isActive ? Math.sin(t * 5.2) * 0.025 : Math.sin(t * 1.1) * 0.008;
  g.translate(cx, cy + breath);
  g.scale(scale, scale);

  // Studio portrait backdrop frame with active glow
  const fw = 300, fh = 340;
  if (isActive) {
    const glow = g.createRadialGradient(0, -10, 40, 0, -10, 220);
    glow.addColorStop(0, hexA(accent, 0.42));
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = glow;
    g.beginPath(); g.arc(0, -10, 220, 0, Math.PI * 2); g.fill();
  }
  rr(-fw/2, -fh/2, fw, fh, 28);
  const cardBg = g.createLinearGradient(0, -fh/2, 0, fh/2);
  cardBg.addColorStop(0, isActive ? '#122652' : '#0b1633');
  cardBg.addColorStop(1, '#070f24');
  g.fillStyle = cardBg; g.fill();
  g.strokeStyle = isActive ? accent : 'rgba(148,163,184,0.32)';
  g.lineWidth = isActive ? 4 : 2;
  g.stroke();

  // Clip portrait inside studio card
  g.save();
  rr(-fw/2 + 2, -fh/2 + 2, fw - 4, fh - 4, 26);
  g.clip();

  // Soft studio bokeh lights behind presenter
  for (let i = 0; i < 6; i++) {
    const bx = -110 + i * 44 + Math.sin(t * 0.6 + i) * 8;
    const by = -110 + (i % 3) * 45;
    g.fillStyle = hexA(accent, 0.14);
    g.beginPath(); g.arc(bx, by, 18 + (i % 2) * 10, 0, Math.PI * 2); g.fill();
  }

  // Shoulders & TV studio blazer
  const suitColor = isFemale ? (isWestern ? '#1e3a8a' : '#e2e8f0') : '#0f172a';
  const shirtColor = isFemale ? (isWestern ? '#f8fafc' : '#38bdf8') : '#f8fafc';
  g.fillStyle = suitColor;
  g.beginPath();
  g.moveTo(-125, 175);
  g.quadraticCurveTo(-118, 65, -44, 52);
  g.lineTo(44, 52);
  g.quadraticCurveTo(118, 65, 125, 175);
  g.closePath();
  g.fill();

  // Inner shirt / collar V
  g.fillStyle = shirtColor;
  g.beginPath();
  g.moveTo(-32, 52); g.lineTo(0, 125); g.lineTo(32, 52); g.closePath(); g.fill();

  // Tie for male presenter
  if (!isFemale) {
    g.fillStyle = accent;
    g.beginPath();
    g.moveTo(-8, 62); g.lineTo(8, 62); g.lineTo(12, 138); g.lineTo(0, 154); g.lineTo(-12, 138); g.closePath(); g.fill();
  }
  // Lapel studio microphone clip
  g.fillStyle = '#020617';
  g.beginPath(); g.arc(-30, 102, 5, 0, Math.PI * 2); g.fill();
  g.strokeStyle = '#64748b'; g.lineWidth = 1.5; g.stroke();

  // Neck
  const skin = isWestern ? '#f6d0b1' : '#f1c6a0';
  const skinShade = isWestern ? '#e2b18d' : '#d8a67d';
  g.fillStyle = skinShade;
  rr(-18, 22, 36, 42, 12); g.fill();

  // Head group with subtle conversational nod
  g.save();
  g.translate(0, -24);
  g.rotate(headNod);

  // Back hair for female presenter
  const hairColor = isWestern ? (isFemale ? '#8b5a2b' : '#4a3219') : '#111827';
  if (isFemale) {
    g.fillStyle = hairColor;
    g.beginPath();
    g.ellipse(0, 10, 68, 78, 0, 0, Math.PI * 2);
    g.fill();
  }

  // Ears
  g.fillStyle = skinShade;
  g.beginPath(); g.ellipse(-52, 4, 9, 14, 0, 0, Math.PI * 2); g.fill();
  g.beginPath(); g.ellipse(52, 4, 9, 14, 0, 0, Math.PI * 2); g.fill();

  // Face oval with soft lighting gradient
  const faceG = g.createRadialGradient(-14, -14, 10, 0, 0, 66);
  faceG.addColorStop(0, skin);
  faceG.addColorStop(1, skinShade);
  g.fillStyle = faceG;
  g.beginPath(); g.ellipse(0, 0, 52, 62, 0, 0, Math.PI * 2); g.fill();

  // Top hair style
  g.fillStyle = hairColor;
  if (isFemale) {
    g.beginPath();
    g.moveTo(-54, -8);
    g.quadraticCurveTo(-50, -68, 0, -68);
    g.quadraticCurveTo(52, -68, 54, -8);
    g.quadraticCurveTo(28, -42, -8, -44);
    g.quadraticCurveTo(-36, -42, -54, -8);
    g.fill();
  } else {
    g.beginPath();
    g.moveTo(-52, -10);
    g.quadraticCurveTo(-52, -66, 0, -68);
    g.quadraticCurveTo(54, -66, 52, -10);
    g.quadraticCurveTo(34, -44, 0, -45);
    g.quadraticCurveTo(-36, -44, -52, -10);
    g.fill();
  }

  // Eyebrows
  g.strokeStyle = hairColor; g.lineWidth = 3.2; g.lineCap = 'round';
  const browLift = isActive ? -2.5 * Math.abs(Math.sin(t * 3.8)) : 0;
  g.beginPath(); g.moveTo(-30, -16 + browLift); g.quadraticCurveTo(-20, -21 + browLift, -10, -16 + browLift); g.stroke();
  g.beginPath(); g.moveTo(10, -16 + browLift); g.quadraticCurveTo(20, -21 + browLift, 30, -16 + browLift); g.stroke();

  // Eyes with natural blink every ~3.8s
  const blinkPhase = (t + (isFemale ? 1.4 : 0)) % 3.8;
  const isBlink = blinkPhase > 3.66;
  if (isBlink) {
    g.strokeStyle = '#1e293b'; g.lineWidth = 2.6;
    g.beginPath(); g.moveTo(-28, -4); g.lineTo(-12, -4); g.stroke();
    g.beginPath(); g.moveTo(12, -4); g.lineTo(28, -4); g.stroke();
  } else {
    const drawEye = (ex) => {
      g.fillStyle = '#ffffff';
      g.beginPath(); g.ellipse(ex, -4, 9.5, 6.2, 0, 0, Math.PI * 2); g.fill();
      g.fillStyle = isWestern ? '#2563eb' : '#1e1b18';
      g.beginPath(); g.arc(ex, -4, 4.5, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#020617';
      g.beginPath(); g.arc(ex, -4, 2.2, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#ffffff';
      g.beginPath(); g.arc(ex - 1.8, -5.8, 1.4, 0, Math.PI * 2); g.fill();
    };
    drawEye(-20); drawEye(20);
  }

  // Subtle nose bridge
  g.strokeStyle = 'rgba(120,75,50,0.45)'; g.lineWidth = 2;
  g.beginPath(); g.moveTo(0, -4); g.lineTo(-3, 12); g.lineTo(4, 14); g.stroke();

  // Animated speaking mouth (lip-sync motion when active!)
  if (isActive) {
    const openH = 3.5 + Math.abs(Math.sin(t * 14.5)) * 7.5 + Math.abs(Math.cos(t * 9.3)) * 3.5;
    g.fillStyle = '#7f1d1d';
    g.beginPath(); g.ellipse(0, 29, 13, Math.min(11, openH), 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#ffffff';
    g.beginPath(); g.ellipse(0, 25.5, 9, 2.2, 0, 0, Math.PI); g.fill();
    g.strokeStyle = isFemale ? '#be123c' : '#9a5a42'; g.lineWidth = 2.2;
    g.beginPath(); g.ellipse(0, 29, 13, Math.min(11, openH), 0, 0, Math.PI * 2); g.stroke();
  } else {
    g.strokeStyle = isFemale ? '#be123c' : '#8c4e38'; g.lineWidth = 2.8;
    g.beginPath(); g.moveTo(-13, 28); g.quadraticCurveTo(0, 34, 13, 28); g.stroke();
  }

  g.restore(); // head
  g.restore(); // clip

  // Speaker nameplate pill at bottom of portrait
  if (showBadge) {
    rr(-105, fh/2 - 22, 210, 42, 21);
    g.fillStyle = isActive ? accent : '#1e293b'; g.fill();
    g.strokeStyle = 'rgba(255,255,255,0.28)'; g.lineWidth = 1.5; g.stroke();
    g.fillStyle = isActive ? '#041024' : '#e2e8f0';
    g.font = 'bold 19px ' + FONT; g.textAlign = 'center';
    g.fillText(name, 0, fh/2 + 6);
  }
  g.restore();
}

window.renderFrame=(t,spec,timeline,totalDur)=>{
  const acc=spec.accent;
  const isEn=spec.lang==='en';
  const bg=g.createLinearGradient(0,0,W,H);bg.addColorStop(0,'#040b1e');bg.addColorStop(0.55,'#0b1a3d');bg.addColorStop(1,'#040814');
  g.fillStyle=bg;g.fillRect(0,0,W,H);

  // Ambient Ken Burns studio glow
  const gx=W*0.5+Math.sin(t*0.35)*150,gy=H*0.44+Math.cos(t*0.28)*60;
  const rad=g.createRadialGradient(gx,gy,40,gx,gy,580);
  rad.addColorStop(0,hexA(acc,0.24));rad.addColorStop(1,'rgba(0,0,0,0)');
  g.fillStyle=rad;g.fillRect(0,0,W,H);

  // Subtle moving broadcast studio grid
  g.strokeStyle=hexA(acc,0.07);g.lineWidth=1;
  const sh=(t*16)%64;
  for(let x=-64;x<W+64;x+=64){g.beginPath();g.moveTo(x+sh,0);g.lineTo(x+sh,H);g.stroke()}
  for(let y=0;y<H;y+=64){g.beginPath();g.moveTo(0,y);g.lineTo(W,y);g.stroke()}

  // Top broadcast header
  g.save();
  rr(42,24,520,42,21);g.fillStyle=hexA(acc,0.20);g.fill();g.strokeStyle=hexA(acc,0.85);g.lineWidth=1.8;g.stroke();
  g.fillStyle='#ffffff';g.font='bold 17px '+FONT;g.fillText(spec.badge,64,51);
  g.textAlign='right';g.fillStyle='#cbd5e1';g.font='600 18px '+FONT;g.fillText(spec.title,W-48,51);
  g.textAlign='left';g.restore();

  // Active speaking segment — NEVER default to timeline[last] during lead-in or inter-line pauses!
  let active = null;
  let isCurrentlySpeaking = false;
  for (let i = 0; i < timeline.length; i++) {
    const seg = timeline[i];
    if (t >= seg.start && t <= seg.end) {
      active = seg;
      isCurrentlySpeaking = true;
      break;
    }
    if (t > seg.end) {
      // During pause between line i and line i+1 (or tail after last line), HOLD line i calmly!
      active = seg;
      isCurrentlySpeaking = false;
    }
  }
  const presenterRef = active || timeline[0];
  const isDialogue=spec.style==='dialogue';

  // Stage vertical positioning: English has NO subtitle box so portraits take full cinematic center!
  const stageCenterY = isEn ? 350 : 280;
  const portraitScale = isEn ? 1.15 : 0.96;

  if(isDialogue){
    const spMap=[];
    for(const seg of timeline){if(!spMap.find(x=>x.speaker===seg.speaker)) spMap.push({speaker:seg.speaker,role:seg.role});}
    const left=spMap[0], right=spMap[1]||spMap[0];
    drawHumanPresenter(390, stageCenterY, portraitScale, {
      name: left.speaker,
      isFemale: left.role==='khanh_vy',
      isWestern: isEn,
      isActive: isCurrentlySpeaking && presenterRef.speaker===left.speaker,
      accent: acc,
      t,
      showBadge: true,
    });
    drawHumanPresenter(W-390, stageCenterY, portraitScale, {
      name: right.speaker,
      isFemale: right.role==='khanh_vy',
      isWestern: isEn,
      isActive: isCurrentlySpeaking && presenterRef.speaker===right.speaker,
      accent: '#38bdf8',
      t,
      showBadge: true,
    });
  } else {
    drawHumanPresenter(W/2, stageCenterY, portraitScale * 1.06, {
      name: presenterRef.speaker,
      isFemale: presenterRef.role==='khanh_vy',
      isWestern: isEn,
      isActive: isCurrentlySpeaking,
      accent: acc,
      t,
      showBadge: true,
    });
  }

  // Live broadcast waveform
  const waveY = isEn ? 615 : 478;
  const barCount=48,bw=10,gap=6,startX=(W-barCount*(bw+gap))/2;
  for(let i=0;i<barCount;i++){
    const amp=isCurrentlySpeaking ? (10+Math.abs(Math.sin(t*11+i*0.45))*34*(0.55+0.45*Math.cos(t*4.5-i*0.22))) : 6;
    g.fillStyle=hexA(acc,isCurrentlySpeaking?0.85:0.30);
    rr(startX+i*(bw+gap),waveY-amp/2,bw,amp,5);g.fill();
  }

  // Subtitles: STRICTLY DISABLED for English videos, ENABLED & strictly monotonic for Vietnamese videos!
  if(!isEn && active){
    g.save();
    rr(64,514,W-128,150,22);g.fillStyle='rgba(4,10,28,0.92)';g.fill();g.strokeStyle=hexA(acc,0.68);g.lineWidth=2;g.stroke();
    g.fillStyle=acc;g.font='bold 19px '+FONT;g.fillText(active.speaker.toUpperCase(),94,546);
    const subLines=wrap(active.text,W-196,'600 25px '+FONT);
    g.fillStyle='#f8fafc';g.font='600 25px '+FONT;
    subLines.slice(0,3).forEach((ln,idx)=>g.fillText(ln,94,581+idx*34));
    g.restore();
  } else if (isEn) {
    g.save();
    g.textAlign='center';
    g.fillStyle='rgba(203,213,225,0.78)';
    g.font='600 18px '+FONT;
    g.fillText('🎧 LISTEN CAREFULLY & ANSWER IN ENGLISH', W/2, 658);
    g.restore();
  }

  // Bottom progress bar
  const prog=Math.min(1,Math.max(0,t/Math.max(0.1,totalDur)));
  g.fillStyle='rgba(255,255,255,0.14)';rr(64,682,W-128,10,5);g.fill();
  g.fillStyle=acc;rr(64,682,(W-128)*prog,10,5);g.fill();
};
</script></body></html>`;

async function buildOneVideo(browser, spec) {
  const outMp4 = path.join(OUT, `${spec.id}.mp4`);
  const segDir = path.join(TMP, spec.id);
  fs.mkdirSync(segDir, { recursive: true });

  const silencePath = path.join(segDir, "pause.mp3");
  execFileSync("ffmpeg", [
    "-y", "-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo:d=0.45", "-b:a", "128k", silencePath, "-loglevel", "error",
  ]);
  const leadSilence = path.join(segDir, "lead.mp3");
  execFileSync("ffmpeg", [
    "-y", "-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo:d=0.30", "-b:a", "128k", leadSilence, "-loglevel", "error",
  ]);
  const concatList = [leadSilence];
  const timeline = [];
  let cursor = 0.30;

  for (let i = 0; i < spec.lines.length; i++) {
    const mp3 = path.join(segDir, `line_${i}.mp3`);
    const dur = await synthLineToMp3(spec.lines[i], spec.lang, mp3);
    timeline.push({
      speaker: spec.lines[i].speaker,
      role: spec.lines[i].role,
      text: spec.lines[i].text,
      start: cursor,
      end: cursor + dur,
    });
    concatList.push(mp3);
    cursor += dur;
    if (i < spec.lines.length - 1) {
      concatList.push(silencePath);
      cursor += 0.45;
    }
  }
  const tailSilence = path.join(segDir, "tail.mp3");
  execFileSync("ffmpeg", [
    "-y", "-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo:d=0.65", "-b:a", "128k", tailSilence, "-loglevel", "error",
  ]);
  concatList.push(tailSilence);

  const listTxt = path.join(segDir, "concat.txt");
  fs.writeFileSync(listTxt, concatList.map((p) => `file '${p.replace(/\\/g, "/")}'`).join("\n"));
  const mergedAudio = path.join(segDir, "audio.mp3");
  execFileSync("ffmpeg", [
    "-y", "-f", "concat", "-safe", "0", "-i", listTxt, "-c:a", "libmp3lame", "-b:a", "128k", mergedAudio, "-loglevel", "error",
  ]);
  const totalDur = Number(probeDuration(mergedAudio).toFixed(2));
  const totalFrames = Math.ceil(totalDur * FPS);

  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 720 });
  await page.setContent(PAGE);
  const ff = spawn(
    "ffmpeg",
    [
      "-y",
      "-f", "image2pipe", "-framerate", String(FPS), "-c:v", "mjpeg", "-i", "-",
      "-i", mergedAudio,
      "-c:v", "libx264", "-preset", "fast", "-crf", "21",
      "-vf", "scale=in_range=pc:out_range=tv,format=yuv420p",
      "-c:a", "aac", "-b:a", "128k",
      "-shortest", "-movflags", "+faststart",
      outMp4,
    ],
    { stdio: ["pipe", "ignore", "ignore"] }
  );
  const done = new Promise((r) => ff.on("close", r));
  for (let f = 0; f < totalFrames; f++) {
    const t = f / FPS;
    const b64 = await page.evaluate(
      (tArg, sArg, tlArg, dArg) => {
        window.renderFrame(tArg, sArg, tlArg, dArg);
        return document.getElementById("c").toDataURL("image/jpeg", 0.9).split(",")[1];
      },
      t,
      spec,
      timeline,
      totalDur
    );
    if (!ff.stdin.write(Buffer.from(b64, "base64"))) {
      await new Promise((r) => ff.stdin.once("drain", r));
    }
  }
  ff.stdin.end();
  await done;
  await page.close();
  console.log(`DONE_V2 ${spec.id}.mp4 (${totalDur}s, ${totalFrames} frames, lang=${spec.lang}, subs=${spec.lang !== "en"})`);
}

const onlyLang = process.argv.find((a) => a.startsWith("--lang="))?.split("=")[1];
const targetSpecs = onlyLang ? VE_DICH_VIDEO_SPECS.filter((s) => s.lang === onlyLang) : VE_DICH_VIDEO_SPECS;
const browser = await puppeteer.launch({ executablePath: edge, headless: true, args: ["--no-sandbox"] });
try {
  let idx = 0;
  const CONC = 4;
  await Promise.all(
    Array.from({ length: CONC }, async () => {
      while (idx < targetSpecs.length) {
        const spec = targetSpecs[idx++];
        await buildOneVideo(browser, spec);
      }
    })
  );
} finally {
  await browser.close();
  fs.rmSync(TMP, { recursive: true, force: true });
}
