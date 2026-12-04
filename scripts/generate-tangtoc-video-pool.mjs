// Renders TANG_TOC_VIDEO_POOL MP4s (30s / 40s clue body + 4.5s answer tail), 1280x720 @30fps.
// Usage: node --import tsx scripts/generate-tangtoc-video-pool.mjs [--only=id] [--dur=30|40] [--fps=30]
import puppeteer from "puppeteer-core";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { TANG_TOC_VIDEO_POOL } from "../src/lib/olympia/tangtoc-video-pool.ts";

const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, "").split("=")));
const FPS = Number(args.fps || 30);
const TAIL = 4.5;
const OUT = path.resolve("public/olympia/video_pool");
fs.mkdirSync(OUT, { recursive: true });
const edge = ["C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe", "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe", "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"].find((p) => fs.existsSync(p));

const PAGE = `<!doctype html><html><body style="margin:0;background:#000"><canvas id="c" width="1280" height="720"></canvas><script>
const W=1280,H=720,c=document.getElementById('c'),g=c.getContext('2d');
const FONT='Arial, "Segoe UI", sans-serif';
function rnd(i){const x=Math.sin(i*127.1+311.7)*43758.5453;return x-Math.floor(x)}
const ease=t=>t<0?0:t>1?1:1-Math.pow(1-t,3);
const easeBack=t=>{t=Math.max(0,Math.min(1,t));const s=1.70158;return 1+(s+1)*Math.pow(t-1,3)+s*Math.pow(t-1,2)};
function hexA(h,a){const n=parseInt(h.slice(1),16);return 'rgba('+(n>>16)+','+((n>>8)&255)+','+(n&255)+','+a+')'}
function wrap(text,maxW,font){g.font=font;const w=text.split(' ');const lines=[];let cur='';for(const x of w){const t=cur?cur+' '+x:x;if(g.measureText(t).width>maxW&&cur){lines.push(cur);cur=x}else cur=t}if(cur)lines.push(cur);return lines}
function bg(t,D,acc){
  const gr=g.createLinearGradient(0,0,W,H);gr.addColorStop(0,'#050b1f');gr.addColorStop(0.5,hexA(acc,0.0)==''?'#0a1535':'#0a1738');gr.addColorStop(1,'#030614');g.fillStyle=gr;g.fillRect(0,0,W,H);
  for(let i=0;i<5;i++){const x=W/2+Math.cos(t*0.25+i*1.7)*(380+i*40),y=H/2+Math.sin(t*0.31+i*2.1)*(220+i*20),r=240+60*Math.sin(t+i);const rg=g.createRadialGradient(x,y,0,x,y,r);rg.addColorStop(0,hexA(acc,0.20));rg.addColorStop(1,hexA(acc,0));g.fillStyle=rg;g.fillRect(0,0,W,H)}
  g.save();g.strokeStyle='rgba(120,170,255,0.07)';g.lineWidth=1;const off=(t*30)%60;for(let x=-60+off;x<W;x+=60){g.beginPath();g.moveTo(x,0);g.lineTo(x,H);g.stroke()}for(let y=-60+off;y<H;y+=60){g.beginPath();g.moveTo(0,y);g.lineTo(W,y);g.stroke()}g.restore();
  for(let i=0;i<70;i++){const sp=10+rnd(i)*40,x=(rnd(i+9)*W+t*sp)%W,y=(rnd(i+3)*H-t*sp*0.6+H*3)%H,r=1+rnd(i+5)*2.4;g.fillStyle=hexA('#ffffff',0.15+0.35*rnd(i+7));g.beginPath();g.arc(x,y,r,0,7);g.fill()}
  const sy=((t*140)%(H+200))-100;const sg=g.createLinearGradient(0,sy-60,0,sy+60);sg.addColorStop(0,hexA(acc,0));sg.addColorStop(.5,hexA(acc,0.10));sg.addColorStop(1,hexA(acc,0));g.fillStyle=sg;g.fillRect(0,sy-60,W,120);
}
function diagram(kind,cx,cy,p,t,acc){ // p 0..1 entrance
  g.save();g.translate(cx,cy);g.globalAlpha=ease(p);
  if(kind===0){for(let i=0;i<4;i++){g.strokeStyle=hexA(acc,0.5-i*0.08);g.lineWidth=2;g.beginPath();g.ellipse(0,0,60+i*34,(60+i*34)*0.45,t*0.4+i*0.7,0,7);g.stroke();const a=t*(1.2-i*0.2)+i;g.fillStyle=acc;g.beginPath();g.arc(Math.cos(a)*(60+i*34),Math.sin(a)*(60+i*34)*0.45,6,0,7);g.fill()}g.fillStyle=hexA(acc,0.9);g.beginPath();g.arc(0,0,16+3*Math.sin(t*3),0,7);g.fill()}
  else if(kind===1){const n=9,pts=[];for(let i=0;i<n;i++){const a=i/n*6.283+t*0.3,r=70+40*Math.sin(t+i*1.3);pts.push([Math.cos(a)*r*1.5,Math.sin(a)*r])}g.lineWidth=1.5;for(let i=0;i<n;i++)for(let j=i+1;j<n;j++){if((i+j)%3===0){g.strokeStyle=hexA(acc,0.45*ease(p));g.beginPath();g.moveTo(pts[i][0],pts[i][1]);g.lineTo(pts[j][0],pts[j][1]);g.stroke()}}pts.forEach((q,i)=>{g.fillStyle=i%2?'#fff':acc;g.beginPath();g.arc(q[0],q[1],7+3*Math.sin(t*2+i),0,7);g.fill()})}
  else if(kind===2){const bars=8;for(let i=0;i<bars;i++){const h=(40+rnd(i+2)*120)*ease(Math.min(1,p*1.4-i*0.05))*(0.85+0.15*Math.sin(t*2+i));g.fillStyle=hexA(acc,0.35+0.08*i);g.fillRect(-170+i*44,100-h,32,h)}g.strokeStyle='#fff';g.lineWidth=3;g.beginPath();for(let i=0;i<bars;i++){const h=(40+rnd(i+2)*120)*ease(Math.min(1,p*1.4-i*0.05));const x=-154+i*44,y=100-h-14;i?g.lineTo(x,y):g.moveTo(x,y)}g.stroke()}
  else {for(let i=0;i<60;i++){const a=i/60*6.283+t*0.5,r0=70,r1=70+(20+50*Math.abs(Math.sin(t*1.6+i*0.4)))*ease(p);g.strokeStyle=hexA(acc,0.8);g.lineWidth=3;g.beginPath();g.moveTo(Math.cos(a)*r0*1.3,Math.sin(a)*r0*0.9);g.lineTo(Math.cos(a)*r1*1.3,Math.sin(a)*r1*0.9);g.stroke()}g.strokeStyle='#fff';g.lineWidth=3;g.beginPath();g.ellipse(0,0,90,63,0,0,7*ease(p));g.stroke()}
  g.restore();
}
window.renderFrame=function(t,E,D,TAIL){
  const acc=E.accentColor;bg(t,D,acc);
  const total=D+TAIL,N=E.clues.length;
  const reveal=t>=D;
  // header
  g.fillStyle=hexA('#000000',0.35);g.fillRect(0,0,W,64);
  g.font='bold 22px '+FONT;g.fillStyle=acc;g.textAlign='left';g.fillText('OLYMPIA • TĂNG TỐC • CÂU 4',36,40);
  g.textAlign='right';g.fillStyle='#e6edff';g.fillText(E.topicTag.toUpperCase(),W-36,40);
  // progress bar
  const pr=Math.min(1,t/D);g.fillStyle='rgba(255,255,255,0.12)';g.fillRect(0,64,W,6);g.fillStyle=acc;g.fillRect(0,64,W*pr,6);
  // time ring
  const left=Math.max(0,D-t);
  const slot=D/(N+0.55);
  if(!reveal){
    g.textAlign='left';
    const cur=Math.min(N-1,Math.floor(t/slot));
    // timeline dots
    for(let i=0;i<N;i++){const x=W/2-((N-1)*70)/2+i*70;g.fillStyle=i<=cur?acc:'rgba(255,255,255,0.2)';g.beginPath();g.arc(x,104,i===cur?9+2*Math.sin(t*6):6,0,7);g.fill();if(i<N-1){g.strokeStyle='rgba(255,255,255,0.25)';g.lineWidth=2;g.beginPath();g.moveTo(x+10,104);g.lineTo(x+60,104);g.stroke()}}
    // cards: show up to last 2 clues stacked, current large
    for(let i=0;i<=cur;i++){
      const age=cur-i;if(age>1)continue;
      const lt=t-i*slot,p=ease(lt/0.8),pb=easeBack(lt/0.8);
      const mode=i%4;
      let x=70,y=170,sc=1,a=1;
      if(age===1){y=130;sc=0.62;a=0.55;x=70}
      g.save();g.globalAlpha=a*p;
      let dx=0,dy=0;
      if(age===0){if(mode===0)dx=-500*(1-p);else if(mode===1)dy=300*(1-p);else if(mode===2)dx=500*(1-p);else dy=-200*(1-p)}
      g.translate(x+dx,y+dy);if(age===0&&mode===3){g.scale(0.7+0.3*pb,0.7+0.3*pb)}g.scale(sc,sc);
      // card body
      const cw=age===0?700:700,ch=age===0?230:150;
      if(age===1){ g.translate(0,500)}
      g.fillStyle=hexA('#0b1a44',0.88);g.strokeStyle=hexA(acc,0.9);g.lineWidth=3;g.beginPath();g.roundRect(0,0,cw,ch,22);g.fill();g.stroke();
      g.fillStyle=acc;g.beginPath();g.roundRect(0,0,12,ch,6);g.fill();
      g.font='bold 22px '+FONT;g.fillStyle=acc;g.fillText('DỮ KIỆN '+(i+1)+'/'+N,34,38);
      g.font='bold 34px '+FONT;g.fillStyle='#fff';
      const lab=E.clues[i].label;
      const shown=age===0&&mode===1?lab.slice(0,Math.floor(lab.length*Math.min(1,lt/1.1))):lab;
      g.fillText(shown,34,86);
      g.font='26px '+FONT;g.fillStyle='#cfdcff';
      const lines=wrap(E.clues[i].detail,cw-70,'26px '+FONT);
      const det=age===0?lines:lines.slice(0,1);
      det.slice(0,3).forEach((l,k)=>{g.globalAlpha=a*p*ease((lt-0.3-k*0.25)/0.5);g.fillText(l,34,128+k*34)});
      g.restore();
    }
    // diagram on right
    const ci=cur,lt2=t-ci*slot;diagram(ci%4,1000,330,lt2/1.2,t,acc);
    g.textAlign='center';g.font='bold 20px '+FONT;g.fillStyle='rgba(255,255,255,0.7)';g.fillText('Quan sát chuỗi dữ kiện và gọi tên đáp án',1000,520);
    // countdown
    g.textAlign='right';g.font='bold 54px '+FONT;g.fillStyle=left<=5?'#ff5470':'#fff';g.fillText(Math.ceil(left)+'s',W-36,668);
    g.textAlign='left';g.font='bold 22px '+FONT;g.fillStyle='rgba(255,255,255,0.75)';g.fillText(E.q.length>110?E.q.slice(0,107)+'…':E.q,36,690);
    // lock-in phase text after last clue
    if(t>slot*N){g.textAlign='center';g.font='bold 30px '+FONT;g.fillStyle=hexA(acc,0.6+0.4*Math.sin(t*8));g.fillText('CHỐT ĐÁP ÁN — SẮP HẾT GIỜ',640,610)}
  } else {
    const rt=t-D,p=ease(rt/0.9);
    g.fillStyle=hexA('#000000',0.55*p);g.fillRect(0,0,W,H);
    // burst
    for(let i=0;i<48;i++){const a=i/48*6.283,r=ease(rt/1.2)*(300+rnd(i)*160);g.strokeStyle=hexA(acc,0.6*(1-Math.min(1,rt/3)));g.lineWidth=3;g.beginPath();g.moveTo(640+Math.cos(a)*80,330+Math.sin(a)*80);g.lineTo(640+Math.cos(a)*r,330+Math.sin(a)*r*0.7);g.stroke()}
    g.textAlign='center';g.font='bold 30px '+FONT;g.fillStyle=acc;g.globalAlpha=p;g.fillText('ĐÁP ÁN',640,190);
    g.save();g.translate(640,300);const s=easeBack(rt/0.9);g.scale(s,s);g.font='bold 78px '+FONT;g.fillStyle='#fff';g.shadowColor=acc;g.shadowBlur=30;
    const al=wrap(E.answer,1100,'bold 78px '+FONT);al.forEach((l,k)=>g.fillText(l,0,k*86));g.restore();g.shadowBlur=0;
    g.font='24px '+FONT;g.fillStyle='#dbe6ff';const ex=wrap(E.explanation,1060,'24px '+FONT);
    ex.slice(0,5).forEach((l,k)=>{g.globalAlpha=ease((rt-0.8-k*0.18)/0.5);g.fillText(l,640,440+k*36)});
    g.globalAlpha=1;
  }
  g.textAlign='left';
};
</script></body></html>`;

async function renderOne(browser, E, D) {
  const file = path.join(OUT, `${E.id}_${D}s.mp4`);
  const total = D + TAIL;
  const frames = Math.round(total * FPS);
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 720 });
  await page.setContent(PAGE);
  const ff = spawn("ffmpeg", ["-y", "-f", "image2pipe", "-framerate", String(FPS), "-c:v", "mjpeg", "-i", "-", "-c:v", "libx264", "-preset", "fast", "-crf", "20", "-vf", "scale=in_range=pc:out_range=tv,format=yuv420p", "-r", String(FPS), "-movflags", "+faststart", file], { stdio: ["pipe", "ignore", "ignore"] });
  const done = new Promise((r) => ff.on("close", r));
  const entry = { id: E.id, accentColor: E.accentColor, topicTag: E.topicTag, q: E.q, answer: E.answer, explanation: E.explanation, clues: E.clues };
  for (let f = 0; f < frames; f++) {
    const t = f / FPS;
    const b64 = await page.evaluate((t, e, D, T) => { window.renderFrame(t, e, D, T); return document.getElementById("c").toDataURL("image/jpeg", 0.92).split(",")[1]; }, t, entry, D, TAIL);
    if (!ff.stdin.write(Buffer.from(b64, "base64"))) await new Promise((r) => ff.stdin.once("drain", r));
  }
  ff.stdin.end();
  await done;
  await page.close();
  console.log("done", path.basename(file), frames, "frames");
}

const browser = await puppeteer.launch({ executablePath: edge, headless: true, args: ["--no-sandbox"] });
const jobs = [];
for (const E of TANG_TOC_VIDEO_POOL) {
  if (args.only && args.only !== E.id) continue;
  for (const D of [30, 40]) { if (args.dur && Number(args.dur) !== D) continue; jobs.push([E, D]); }
}
const CONC = Number(args.conc || 3);
let idx = 0;
await Promise.all(Array.from({ length: CONC }, async () => { while (idx < jobs.length) { const [E, D] = jobs[idx++]; await renderOne(browser, E, D); } }));
await browser.close();

