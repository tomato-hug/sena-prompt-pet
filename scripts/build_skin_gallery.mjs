import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CLIP_CATALOG } from './clip_catalog.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const SPRITES = path.join(ROOT, 'public', 'sprites');
const OUT = path.join(ROOT, 'guochao_skins_v1');
const ANIMATIONS = path.join(OUT, 'animations');
const STATIC = path.join(OUT, 'static_frames');
const DWEBS = fs.existsSync('/opt/homebrew/bin/dwebp') ? '/opt/homebrew/bin/dwebp' : 'dwebp';

const skins = [
  { id: 'classic', zh: '星月學院', en: 'Moonlit Academy', accent: '#7DD3FC', dir: SPRITES },
  { id: 'qingci', zh: '青瓷雲鶴', en: 'Celadon Cranes', accent: '#7FA99B', dir: path.join(SPRITES, 'skins', 'qingci') },
  { id: 'jinli', zh: '錦鯉燈會', en: 'Koi Lantern', accent: '#E2A346', dir: path.join(SPRITES, 'skins', 'jinli') },
  { id: 'shanhai', zh: '山海星圖', en: 'Shanhai Star Atlas', accent: '#7FB8C7', dir: path.join(SPRITES, 'skins', 'shanhai') },
  { id: 'patissier', zh: '草莓甜心', en: 'Berry Patissier', accent: '#F4729A', dir: path.join(SPRITES, 'skins', 'patissier') },
];

fs.mkdirSync(ANIMATIONS, { recursive: true });
fs.mkdirSync(STATIC, { recursive: true });

function removeAppleDoubleFiles(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) removeAppleDoubleFiles(fullPath);
    else if (entry.name.startsWith('._')) fs.unlinkSync(fullPath);
  }
}

const data = [];
for (const skin of skins) {
  const skinAnimations = path.join(ANIMATIONS, skin.id);
  const skinFrames = path.join(STATIC, skin.id);
  fs.mkdirSync(skinAnimations, { recursive: true });
  fs.mkdirSync(skinFrames, { recursive: true });
  const clips = [];
  for (const item of CLIP_CATALOG) {
    const source = path.join(skin.dir, `${item.clip}.webp`);
    if (!fs.existsSync(source)) continue;
    const animationPath = path.join(skinAnimations, `${item.clip}.webp`);
    const staticPath = path.join(skinFrames, `${item.clip}.png`);
    fs.copyFileSync(source, animationPath);
    const poster = item.posterFrame ?? 0;
    execFileSync(DWEBS, [source, '-crop', String(poster * 360), '0', '360', '440', '-o', staticPath], {
      stdio: 'ignore',
    });
    clips.push({
      ...item,
      strip: `animations/${skin.id}/${item.clip}.webp`,
      posterImage: `static_frames/${skin.id}/${item.clip}.png`,
    });
  }
  data.push({ ...skin, dir: undefined, clips });
}

const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>星奈 · 國潮皮膚動畫圖鑑</title>
<style>
  :root { color-scheme: light; --ink:#273043; --muted:#6b7280; --paper:#f7f3ea; --card:#fffdf8; }
  * { box-sizing: border-box; }
  body { margin:0; color:var(--ink); background:
    radial-gradient(circle at 15% 0%, rgba(127,169,155,.22), transparent 36%),
    radial-gradient(circle at 85% 20%, rgba(226,163,70,.18), transparent 34%),
    linear-gradient(160deg,#faf7ef,#eef4f1 58%,#f5eee4); font-family: "PingFang SC","Hiragino Sans GB","Noto Sans CJK SC",system-ui,sans-serif; }
  header { position:sticky; top:0; z-index:10; padding:18px 24px 12px; backdrop-filter:blur(18px); background:rgba(249,246,238,.86); border-bottom:1px solid rgba(91,94,101,.12); }
  h1 { margin:0 0 4px; font-size:22px; letter-spacing:.04em; }
  .sub { color:var(--muted); font-size:12px; }
  .tabs { display:flex; gap:8px; flex-wrap:wrap; margin-top:14px; }
  .tab { border:1px solid rgba(91,94,101,.2); border-radius:999px; background:#fff; padding:7px 12px; font-size:12px; font-weight:700; cursor:pointer; color:#5b6475; }
  .tab.active { border-color:var(--skin-accent); background:color-mix(in srgb,var(--skin-accent) 11%,#fff); color:#17202f; box-shadow:0 0 0 2px color-mix(in srgb,var(--skin-accent) 20%,transparent); }
  main { padding:22px 24px 80px; max-width:1480px; margin:0 auto; }
  .summary { display:flex; align-items:center; justify-content:space-between; gap:12px; margin-bottom:16px; color:var(--muted); font-size:12px; }
  .group-title { margin:24px 0 10px; font-size:13px; letter-spacing:.12em; color:#7a6a55; text-transform:uppercase; }
  .grid { display:grid; grid-template-columns:repeat(auto-fill,minmax(150px,1fr)); gap:12px; }
  .card { position:relative; border:1px solid rgba(91,94,101,.14); border-radius:16px; background:linear-gradient(180deg,#fffdfa,#faf6ed); box-shadow:0 8px 20px rgba(71,63,50,.06); padding:8px; cursor:pointer; text-align:left; transition:transform .18s ease,box-shadow .18s ease; }
  .card:hover { transform:translateY(-2px); box-shadow:0 12px 28px rgba(71,63,50,.12); }
  .thumb { aspect-ratio:360/440; border-radius:12px; background:
    linear-gradient(45deg,rgba(127,169,155,.08) 25%,transparent 25%,transparent 75%,rgba(127,169,155,.08) 75%),
    linear-gradient(45deg,rgba(127,169,155,.08) 25%,#fff 25%,#fff 75%,rgba(127,169,155,.08) 75%);
    background-size:16px 16px; background-position:0 0,8px 8px; overflow:hidden; }
  .thumb img { width:100%; height:100%; object-fit:contain; display:block; }
  .card h3 { margin:8px 2px 2px; font-size:13px; }
  .meta { margin:0 2px; color:var(--muted); font-size:10px; line-height:1.45; }
  .badge { position:absolute; top:12px; right:12px; padding:2px 6px; border-radius:999px; font-size:9px; font-weight:800; background:rgba(255,255,255,.9); border:1px solid rgba(91,94,101,.16); color:#5e6572; backdrop-filter:blur(8px); }
  dialog { border:0; padding:0; border-radius:22px; width:min(94vw,620px); background:#f8f5ed; box-shadow:0 30px 90px rgba(20,24,35,.28); }
  dialog::backdrop { background:rgba(20,27,38,.58); backdrop-filter:blur(5px); }
  .player-head { padding:16px 18px 8px; display:flex; justify-content:space-between; align-items:flex-start; gap:16px; }
  .player-title { font-weight:800; font-size:16px; }
  .player-sub { color:var(--muted); font-size:11px; margin-top:3px; }
  .close { border:1px solid rgba(91,94,101,.18); background:#fff; border-radius:999px; width:30px; height:30px; font-size:16px; cursor:pointer; }
  .stage { margin:0 18px; border-radius:16px; background:
    radial-gradient(circle at 50% 92%,rgba(127,169,155,.16),transparent 35%),
    linear-gradient(180deg,#fffdf8,#f0eee9); padding:8px; }
  canvas { display:block; width:100%; height:auto; image-rendering:auto; }
  .controls { display:grid; grid-template-columns:auto auto 1fr auto; align-items:center; gap:10px; padding:12px 18px 18px; }
  .controls button { border:1px solid rgba(91,94,101,.2); background:#fff; border-radius:10px; padding:6px 10px; font-size:12px; cursor:pointer; }
  input[type=range] { width:100%; accent-color:#7fa99b; }
  .frame-readout { font-variant-numeric:tabular-nums; font-size:11px; color:var(--muted); min-width:60px; text-align:right; }
</style>
</head>
<body>
<header>
  <h1>星奈 · 國潮皮膚動畫圖鑑</h1>
  <div class="sub">四套 Skin × 完整動作條與靜態首幀。點擊任一卡片可逐幀檢查、播放或暫停。</div>
  <div class="tabs" id="tabs"></div>
</header>
<main>
  <div class="summary"><span id="summary"></span><span>素材路徑：animations / static_frames</span></div>
  <div id="content"></div>
</main>
<dialog id="player">
  <div class="player-head">
    <div><div class="player-title" id="playerTitle"></div><div class="player-sub" id="playerSub"></div></div>
    <button class="close" id="close" aria-label="關閉">×</button>
  </div>
  <div class="stage"><canvas id="canvas" width="360" height="440"></canvas></div>
  <div class="controls">
    <button id="play">暫停</button>
    <button id="prev">上一幀</button>
    <input id="scrub" type="range" min="0" value="0" />
    <div class="frame-readout" id="readout"></div>
  </div>
</dialog>
<script>
const DATA = ${JSON.stringify(data)};
let activeSkin = DATA[0].id;
let playerState = null;

function renderTabs() {
  const tabs = document.getElementById('tabs');
  tabs.innerHTML = '';
  DATA.forEach((skin) => {
    const button = document.createElement('button');
    button.className = 'tab' + (skin.id === activeSkin ? ' active' : '');
    button.style.setProperty('--skin-accent', skin.accent);
    button.textContent = skin.zh + ' · ' + skin.en;
    button.onclick = () => { activeSkin = skin.id; render(); renderTabs(); };
    tabs.appendChild(button);
  });
}

function render() {
  const skin = DATA.find((item) => item.id === activeSkin);
  document.getElementById('summary').textContent = skin.zh + '：' + skin.clips.length + ' 組動作、' +
    skin.clips.reduce((sum, clip) => sum + clip.frames, 0) + ' 幀';
  const groups = [...new Set(skin.clips.map((clip) => clip.group))];
  document.getElementById('content').innerHTML = groups.map((group) => {
    const cards = skin.clips.filter((clip) => clip.group === group).map((clip) => \`
      <button class="card" data-clip="\${clip.clip}">
        <span class="badge">\${clip.loop ? 'LOOP' : 'ONCE'}</span>
        <span class="thumb"><img loading="lazy" src="\${clip.posterImage}" alt=""></span>
        <h3>\${clip.zh}</h3>
        <p class="meta">\${clip.en}<br>\${clip.frames} 幀 · \${clip.fps} FPS · \${clip.clip}</p>
      </button>\`).join('');
    return '<div class="group-title">' + group + '</div><div class="grid">' + cards + '</div>';
  }).join('');
  document.querySelectorAll('.card').forEach((card) => {
    card.onclick = () => openPlayer(skin, card.dataset.clip);
  });
}

function openPlayer(skin, clipName) {
  const clip = skin.clips.find((item) => item.clip === clipName);
  const dialog = document.getElementById('player');
  const canvas = document.getElementById('canvas');
  const scrub = document.getElementById('scrub');
  const image = new Image();
  image.src = clip.strip;
  const state = { skin, clip, image, frame:0, playing:true, last:performance.now() };
  playerState = state;
  document.getElementById('playerTitle').textContent = skin.zh + ' · ' + clip.zh;
  document.getElementById('playerSub').textContent = clip.en + ' · ' + clip.frames + ' 幀 · ' + clip.fps + ' FPS';
  scrub.max = String(clip.frames - 1);
  scrub.value = '0';
  document.getElementById('play').textContent = '暫停';
  const draw = () => {
    if (!playerState) return;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, 360, 440);
    ctx.drawImage(image, state.frame * 360, 0, 360, 440, 0, 0, 360, 440);
    scrub.value = String(state.frame);
    document.getElementById('readout').textContent = (state.frame + 1) + ' / ' + clip.frames;
  };
  image.onload = () => { draw(); dialog.showModal(); };
  state.tick = (now) => {
    if (playerState !== state || !dialog.open) return;
    const elapsed = now - state.last;
    if (state.playing && elapsed >= 1000 / clip.fps) {
      state.last = now;
      state.frame += 1;
      if (state.frame >= clip.frames) {
        if (clip.loop) state.frame = 0;
        else { state.frame = clip.frames - 1; state.playing = false; document.getElementById('play').textContent = '播放'; }
      }
      draw();
    }
    requestAnimationFrame(state.tick);
  };
  requestAnimationFrame(state.tick);
  dialog.onclose = () => { playerState = null; };
}

document.getElementById('close').onclick = () => document.getElementById('player').close();
document.getElementById('play').onclick = () => {
  if (!playerState) return;
  playerState.playing = !playerState.playing;
  playerState.last = performance.now();
  document.getElementById('play').textContent = playerState.playing ? '暫停' : '播放';
};
document.getElementById('prev').onclick = () => {
  if (!playerState) return;
  playerState.playing = false;
  document.getElementById('play').textContent = '播放';
  playerState.frame = (playerState.frame - 1 + playerState.clip.frames) % playerState.clip.frames;
  const ctx = document.getElementById('canvas').getContext('2d');
  ctx.clearRect(0, 0, 360, 440);
  ctx.drawImage(playerState.image, playerState.frame * 360, 0, 360, 440, 0, 0, 360, 440);
  document.getElementById('scrub').value = String(playerState.frame);
  document.getElementById('readout').textContent = (playerState.frame + 1) + ' / ' + playerState.clip.frames;
};
document.getElementById('scrub').oninput = (event) => {
  if (!playerState) return;
  playerState.playing = false;
  document.getElementById('play').textContent = '播放';
  playerState.frame = Number(event.target.value);
  const ctx = document.getElementById('canvas').getContext('2d');
  ctx.clearRect(0, 0, 360, 440);
  ctx.drawImage(playerState.image, playerState.frame * 360, 0, 360, 440, 0, 0, 360, 440);
  document.getElementById('readout').textContent = (playerState.frame + 1) + ' / ' + playerState.clip.frames;
};

renderTabs();
render();
</script>
</body>
</html>`;

fs.writeFileSync(path.join(OUT, '01_國潮動畫圖鑑.html'), html);
removeAppleDoubleFiles(ANIMATIONS);
removeAppleDoubleFiles(STATIC);
console.log(
  `Built gallery with ${data.reduce((sum, skin) => sum + skin.clips.length, 0)} clips across ${data.length} skins.`
);
