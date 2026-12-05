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

const PAGE = `<!doctype html><html><body style="margin:0;background:#030614"><canvas id="c" width="1280" height="720"></canvas><script>
const W=1280,H=720,c=document.getElementById('c'),g=c.getContext('2d');
const FONT='Arial, "Segoe UI", sans-serif';
function rnd(i){const x=Math.sin(i*127.1+311.7)*43758.5453;return x-Math.floor(x)}
const ease=t=>t<0?0:t>1?1:1-Math.pow(1-t,3);
const easeBack=t=>{t=Math.max(0,Math.min(1,t));const s=1.70158;return 1+(s+1)*Math.pow(t-1,3)+s*Math.pow(t-1,2)};
function hexA(h,a){const n=parseInt(h.slice(1),16);return 'rgba('+(n>>16)+','+((n>>8)&255)+','+(n&255)+','+a+')'}
function wrap(text,maxW,font){g.font=font;const w=text.split(' ');const lines=[];let cur='';for(const x of w){const t=cur?cur+' '+x:x;if(g.measureText(t).width>maxW&&cur){lines.push(cur);cur=x}else cur=t}if(cur)lines.push(cur);return lines}

// 3D dynamic backdrop: deep radial nebula + forward-moving 3D highway/road grid + speed particles + rotating horizon sweep
function drawDynamicBackdrop(t,D,acc){
  const gr=g.createLinearGradient(0,0,W,H);
  gr.addColorStop(0,'#040a1d');gr.addColorStop(0.48,'#09173a');gr.addColorStop(1,'#020510');
  g.fillStyle=gr;g.fillRect(0,0,W,H);

  // Orbiting glowing nebulae
  for(let i=0;i<5;i++){
    const ang=t*0.35+i*1.35;
    const x=W/2+Math.cos(ang)*(390+i*35),y=H*0.38+Math.sin(ang*0.85)*(190+i*18),r=230+55*Math.sin(t*1.2+i);
    const rg=g.createRadialGradient(x,y,0,x,y,r);rg.addColorStop(0,hexA(acc,0.18));rg.addColorStop(1,hexA(acc,0));
    g.fillStyle=rg;g.fillRect(0,0,W,H);
  }

  // 3D Perspective Road / Cyber Runway in lower half (horizon yH -> bottom H)
  const vx=W*0.58+Math.sin(t*0.55)*75, yH=345;
  const horizonGlow=g.createRadialGradient(vx,yH,8,vx,yH,420);
  horizonGlow.addColorStop(0,hexA(acc,0.32));horizonGlow.addColorStop(1,hexA(acc,0));
  g.fillStyle=horizonGlow;g.fillRect(0,yH-240,W,520);

  // Perspective radial road rays
  g.save();
  for(let k=-9;k<=9;k++){
    const bx=vx+k*175;
    g.strokeStyle=Math.abs(k)<=1?hexA(acc,0.42):hexA('#7dd3fc',0.12);
    g.lineWidth=Math.abs(k)<=1?2.5:1.2;
    g.beginPath();g.moveTo(vx,yH);g.lineTo(bx,H);g.stroke();
  }
  // Scrolling road horizon bars accelerating toward camera
  for(let j=0;j<14;j++){
    const z=((j/14)+(t*0.48))%1;
    const pz=Math.pow(z,2.35);
    const ry=yH+(H-yH)*pz;
    const halfW=95+pz*1180;
    g.strokeStyle=hexA(acc,0.08+0.34*pz);
    g.lineWidth=1+pz*2.5;
    g.beginPath();g.moveTo(vx-halfW,ry);g.lineTo(vx+halfW,ry);g.stroke();
    // Moving dashed center road markings
    if(j%2===0){
      const nextPz=Math.min(1,Math.pow(((j+0.45)/14+(t*0.48))%1,2.35));
      if(nextPz>pz){
        const ry2=yH+(H-yH)*nextPz;
        g.strokeStyle=hexA('#fef08a',0.35+0.55*pz);
        g.lineWidth=3+pz*6;
        g.beginPath();g.moveTo(vx,ry);g.lineTo(vx,ry2);g.stroke();
      }
    }
  }
  // Streaming speed particles radiating from vanishing point
  for(let i=0;i<78;i++){
    const sp=0.35+rnd(i)*0.75;
    const p=((t*sp+rnd(i+21))%1);
    const ang=rnd(i+41)*Math.PI*2+Math.sin(t*0.2+i)*0.08;
    const rad=Math.pow(p,2.0)*780;
    const sx=vx+Math.cos(ang)*rad*1.15;
    const sy=yH+Math.sin(ang)*rad*0.72;
    const sx0=vx+Math.cos(ang)*Math.max(0,rad-18*p)*1.15;
    const sy0=yH+Math.sin(ang)*Math.max(0,rad-18*p)*0.72;
    g.strokeStyle=hexA(i%3===0?acc:'#ffffff',0.15+0.65*p);
    g.lineWidth=1+p*2.2;
    g.beginPath();g.moveTo(sx0,sy0);g.lineTo(sx,sy);g.stroke();
  }
  g.restore();
}

// Rotating 3D Wireframe Cube / Polyhedron + Theme-aware kinetic graphics
function draw3DRotatingPoly(cx,cy,size,t,acc){
  const rx=t*0.9,ry=t*1.25,rz=t*0.5;
  const verts=[[-1,-1,-1],[1,-1,-1],[1,1,-1],[-1,1,-1],[-1,-1,1],[1,-1,1],[1,1,1],[-1,1,1]];
  const edges=[[0,1],[1,2],[2,3],[3,0],[4,5],[5,6],[6,7],[7,4],[0,4],[1,5],[2,6],[3,7]];
  const proj=verts.map(([x,y,z])=>{
    let x1=x*Math.cos(ry)+z*Math.sin(ry), z1=-x*Math.sin(ry)+z*Math.cos(ry);
    let y2=y*Math.cos(rx)-z1*Math.sin(rx), z2=y*Math.sin(rx)+z1*Math.cos(rx);
    let x3=x1*Math.cos(rz)-y2*Math.sin(rz), y3=x1*Math.sin(rz)+y2*Math.cos(rz);
    const f=3.2/(3.2+z2*0.45);
    return [cx+x3*size*f, cy+y3*size*f, z2];
  });
  g.save();
  edges.forEach(([a,b],ei)=>{
    g.strokeStyle=ei<4?hexA('#fff',0.65):hexA(acc,0.85);
    g.lineWidth=2.5;
    g.beginPath();g.moveTo(proj[a][0],proj[a][1]);g.lineTo(proj[b][0],proj[b][1]);g.stroke();
  });
  proj.forEach(([px,py])=>{g.fillStyle='#fff';g.beginPath();g.arc(px,py,4.5,0,7);g.fill()});
  g.restore();
}

function drawVisualScene(kind,cx,cy,p,t,acc){
  g.save();g.translate(cx,cy);g.globalAlpha=ease(p);
  const pulse=1+0.05*Math.sin(t*4.5);
  g.scale(pulse,pulse);
  // Outer continuous rotating radar dial
  g.save();g.rotate(t*0.65);g.strokeStyle=hexA(acc,0.55);g.lineWidth=2.5;g.setLineDash([14,9]);
  g.beginPath();g.arc(0,0,148,0,Math.PI*2);g.stroke();g.restore();
  g.save();g.rotate(-t*0.95);g.strokeStyle='rgba(255,255,255,0.45)';g.lineWidth=2;g.setLineDash([28,16]);
  g.beginPath();g.arc(0,0,124,0,Math.PI*2);g.stroke();g.restore();

  if(kind==='orbit'||kind==='mirror'){
    for(let i=0;i<3;i++){
      g.strokeStyle=hexA(acc,0.6-i*0.12);g.lineWidth=2.5;
      g.beginPath();g.ellipse(0,0,58+i*30,(58+i*30)*0.42,t*(0.5+i*0.2)+i*0.9,0,7);g.stroke();
      const a=t*(1.8-i*0.3)+i*2.1;
      g.fillStyle=i===0?'#fff':acc;g.beginPath();g.arc(Math.cos(a)*(58+i*30),Math.sin(a)*(58+i*30)*0.42,7,0,7);g.fill();
    }
    g.restore();draw3DRotatingPoly(cx,cy,44,t,acc);return;
  } else if(kind==='gear'){
    for(let gi=0;gi<2;gi++){
      const ox=gi===0?-46:54,oy=gi===0?-20:28,r0=gi===0?52:38,teeth=gi===0?10:8;
      g.save();g.translate(ox,oy);g.rotate(gi===0?t*1.1:-t*1.4);
      g.fillStyle=hexA(acc,0.22);g.strokeStyle=gi===0?acc:'#fff';g.lineWidth=3;
      g.beginPath();
      for(let k=0;k<teeth*2;k++){const ang=k/(teeth*2)*6.283,rr=k%2===0?r0:r0-11;k?g.lineTo(Math.cos(ang)*rr,Math.sin(ang)*rr):g.moveTo(Math.cos(ang)*rr,Math.sin(ang)*rr)}
      g.closePath();g.fill();g.stroke();
      g.beginPath();g.arc(0,0,r0*0.35,0,7);g.stroke();g.restore();
    }
  } else if(kind==='dna'){
    for(let i=-7;i<=7;i++){
      const y=i*15,x=Math.sin(t*3.2+i*0.55)*72,z=Math.cos(t*3.2+i*0.55);
      g.strokeStyle=hexA(acc,0.45+0.4*Math.abs(z));g.lineWidth=2.5;g.beginPath();g.moveTo(-x,y);g.lineTo(x,y);g.stroke();
      g.fillStyle=z>0?'#fff':acc;g.beginPath();g.arc(x,y,6+2*z,0,7);g.fill();
      g.fillStyle=z<0?'#fff':acc;g.beginPath();g.arc(-x,y,6-2*z,0,7);g.fill();
    }
  } else if(kind==='wave'){
    for(let ch=0;ch<3;ch++){
      g.strokeStyle=ch===0?'#fff':hexA(acc,0.85-ch*0.2);g.lineWidth=ch===0?3.5:2;g.beginPath();
      for(let x=-115;x<=115;x+=5){
        const y=Math.sin(x*0.045+t*(3+ch*1.2)+ch)*44*Math.cos(x*0.015+t);
        x===-115?g.moveTo(x,y):g.lineTo(x,y);
      }
      g.stroke();
    }
  } else if(kind==='chart'){
    const bars=7;
    for(let i=0;i<bars;i++){
      const h=(42+rnd(i+5)*98)*(0.7+0.3*Math.sin(t*3.2+i));
      g.fillStyle=hexA(acc,0.45+i*0.07);g.fillRect(-102+i*30,75-h,20,h);
    }
    g.strokeStyle='#fef08a';g.lineWidth=3.5;g.beginPath();
    for(let i=0;i<bars;i++){
      const h=(42+rnd(i+5)*98)*(0.7+0.3*Math.sin(t*3.2+i));
      const x=-92+i*30,y=75-h-14;i?g.lineTo(x,y):g.moveTo(x,y);
    }
    g.stroke();
  } else if(kind==='map'||kind==='road'){
    g.save();g.rotate(t*0.45);
    g.strokeStyle=hexA(acc,0.75);g.lineWidth=2.5;
    g.beginPath();g.arc(0,0,88,0,7);g.stroke();
    g.beginPath();g.ellipse(0,0,42,88,0,0,7);g.stroke();
    g.beginPath();g.moveTo(-88,0);g.lineTo(88,0);g.stroke();
    g.beginPath();g.moveTo(-72,-45);g.lineTo(72,-45);g.stroke();
    g.beginPath();g.moveTo(-72,45);g.lineTo(72,45);g.stroke();
    g.restore();
    // Traveling beacon dot along curved trajectory
    const bt=(t*0.7)%1,bx=-75+bt*150,by=Math.sin(bt*Math.PI)*-52;
    g.fillStyle='#fef08a';g.beginPath();g.arc(bx,by,9,0,7);g.fill();
  } else {
    // 'network' / 'spark' spinning constellation
    const n=8,pts=[];
    for(let i=0;i<n;i++){const a=i/n*6.283+t*0.85,r=68+26*Math.sin(t*2.4+i);pts.push([Math.cos(a)*r,Math.sin(a)*r])}
    g.lineWidth=2;
    for(let i=0;i<n;i++)for(let j=i+1;j<n;j++)if((i+j)%2===0){g.strokeStyle=hexA(acc,0.45);g.beginPath();g.moveTo(pts[i][0],pts[i][1]);g.lineTo(pts[j][0],pts[j][1]);g.stroke()}
    pts.forEach(([x,y],i)=>{g.fillStyle=i%2?'#fff':acc;g.beginPath();g.arc(x,y,8,0,7);g.fill()});
  }
  g.restore();
}

window.renderFrame=function(t,E,D,TAIL){
  const acc=E.accentColor;
  drawDynamicBackdrop(t,D,acc);
  const beats=D>=35 ? E.beats.slice(0,14) : E.beats.slice(0,11);
  const N=beats.length;
  const reveal=t>=D;

  // Clean Top Progress Bar ONLY (NO round title, NO topic tag header!)
  const pr=Math.min(1,t/D);
  g.fillStyle='rgba(255,255,255,0.12)';g.fillRect(0,0,W,8);
  g.fillStyle=acc;g.fillRect(0,0,W*pr,8);

  if(!reveal){
    const slot=D/(N+0.45);
    const cur=Math.min(N-1,Math.floor(t/slot));
    const lt=t-cur*slot, p=ease(lt/0.45), pb=easeBack(lt/0.55);

    // Top Question Prompt Only (strictly pure question text — zero headers/tags!)
    g.save();
    g.textAlign='left';g.font='bold 24px '+FONT;g.fillStyle='#e2e8f0';
    const qLines=wrap(E.q,W-190,'bold 24px '+FONT);
    qLines.slice(0,2).forEach((ln,li)=>g.fillText(ln,42,46+li*30));
    g.restore();

    // Multi-Node Keyword Path Progress Indicator (10-12 or 13-15 nodes)
    const dotSpan=Math.min(900,(N-1)*58);
    const startDotX=42;
    for(let i=0;i<N;i++){
      const dx=startDotX+i*(dotSpan/Math.max(1,N-1));
      const dy=120;
      if(i<N-1){
        g.strokeStyle=i<cur?hexA(acc,0.8):'rgba(255,255,255,0.22)';g.lineWidth=3;
        g.beginPath();g.moveTo(dx,dy);g.lineTo(startDotX+(i+1)*(dotSpan/Math.max(1,N-1)),dy);g.stroke();
      }
      g.fillStyle=i<=cur?acc:'rgba(255,255,255,0.25)';
      g.beginPath();g.arc(dx,dy,i===cur?10+2.5*Math.sin(t*7):6,0,7);g.fill();
    }

    // Left Stack: Previous 2 recent keyword breadcrumbs + Current Active Kinetic Keyword Card
    for(let i=Math.max(0,cur-2);i<=cur;i++){
      const age=cur-i;
      const b=beats[i];
      g.save();
      if(age===0){
        const slideX=-420*(1-p);
        const yCard=205+Math.sin(t*2.4)*5;
        g.globalAlpha=p;
        g.translate(42+slideX,yCard);
        g.scale(0.88+0.12*pb,0.88+0.12*pb);
        g.fillStyle=hexA('#081538',0.9);g.strokeStyle=hexA(acc,0.95);g.lineWidth=3.5;
        g.beginPath();g.roundRect(0,0,710,270,26);g.fill();g.stroke();
        g.fillStyle=acc;g.beginPath();g.roundRect(0,0,14,270,7);g.fill();
        // Keyword pill
        g.font='bold 42px '+FONT;g.fillStyle='#ffffff';
        const kwShown=b.keyword.slice(0,Math.max(2,Math.floor(b.keyword.length*Math.min(1,lt/0.45))));
        g.fillText(kwShown,38,78);
        // Detail lines
        g.font='28px '+FONT;g.fillStyle='#dbe6ff';
        const dLines=wrap(b.detail,635,'28px '+FONT);
        dLines.slice(0,3).forEach((l,k)=>{
          g.globalAlpha=p*ease((lt-0.12-k*0.1)/0.35);
          g.fillText(l,38,136+k*40);
        });
      } else {
        const py=age===1?505:578;
        g.globalAlpha=age===1?0.78:0.46;
        g.translate(42,py);
        g.fillStyle=hexA('#09193d',0.78);g.strokeStyle=hexA(acc,age===1?0.5:0.28);g.lineWidth=2;
        g.beginPath();g.roundRect(0,0,660,58,14);g.fill();g.stroke();
        g.font='bold 22px '+FONT;g.fillStyle=acc;g.fillText(b.keyword,22,36);
        g.font='20px '+FONT;g.fillStyle='#cbd5e1';
        const snip=b.detail.length>42?b.detail.slice(0,40)+'…':b.detail;
        g.fillText(snip,22+Math.min(260,g.measureText(b.keyword).width+26),36);
      }
      g.restore();
    }

    // Right Visual Stage: Dynamic animated scene matching active beat visual
    const activeBeat=beats[cur];
    drawVisualScene(activeBeat.visual||'orbit',1015,355,lt/0.55,t,acc);

    // Bottom Right Live Countdown Clock
    const left=Math.max(0,D-t);
    g.textAlign='right';g.font='bold 60px '+FONT;g.fillStyle=left<=5?'#ff5470':'#ffffff';
    g.fillText(Math.ceil(left)+'s',W-42,668);
  } else {
    const rt=t-D,p=ease(rt/0.75);
    g.fillStyle=hexA('#000000',0.58*p);g.fillRect(0,0,W,H);
    for(let i=0;i<48;i++){
      const a=i/48*6.283+rt*0.35,r=ease(rt/1.1)*(310+rnd(i)*170);
      g.strokeStyle=hexA(acc,0.65*(1-Math.min(1,rt/3.2)));g.lineWidth=3;
      g.beginPath();g.moveTo(640+Math.cos(a)*80,320+Math.sin(a)*80);g.lineTo(640+Math.cos(a)*r,320+Math.sin(a)*r*0.7);g.stroke();
    }
    g.textAlign='center';
    g.save();g.translate(640,265);const s=easeBack(rt/0.8);g.scale(s,s);
    g.font='bold 82px '+FONT;g.fillStyle='#fff';g.shadowColor=acc;g.shadowBlur=32;
    const al=wrap(E.answer,1120,'bold 82px '+FONT);al.forEach((l,k)=>g.fillText(l,0,k*90));g.restore();g.shadowBlur=0;
    g.font='25px '+FONT;g.fillStyle='#dbe6ff';const ex=wrap(E.explanation,1080,'25px '+FONT);
    ex.slice(0,5).forEach((l,k)=>{g.globalAlpha=ease((rt-0.65-k*0.16)/0.45);g.fillText(l,640,425+k*38)});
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
  const entry = { id: E.id, accentColor: E.accentColor, q: E.q, answer: E.answer, explanation: E.explanation, clues: E.clues, beats: E.beats };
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

