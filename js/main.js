// 首都高グランプリ メイン (レース進行・操作・AI・カメラ・HUD)
import * as THREE from '../vendor/three.module.min.js';
import { COURSES } from './courses.js';
import { Course, rng } from './route.js';
import { World, THEMES, HALF, LANES, yawOf } from './world.js';
import { makeRacer, TEAMS } from './models.js';
import { Cockpit } from './cockpit.js';
import { Effects } from './effects.js';
import { Traffic } from './traffic.js';
import { Sound } from './audio.js';
import { Ads } from './ads.js';
import { I18N, LANGS } from './i18n.js';
const tr = I18N.t, nm = I18N.name;

// ---------------- 定数 ----------------
const KMH = 3.6;
const VMAX = 340 / KMH;      // 最高速 (m/s)
const A0 = 12.5;             // 発進加速 (m/s²) 0→100km/h ≒ 2.5 秒
const BRAKE = 34;            // ブレーキ (m/s²)
const GAP_STEP = 10;            // 秒差を測る地点の間隔 (m)
const BEHIND_VMAX = 360 / 3.6; // 自分より後ろの車の最高速 (m/s)
const CAR_L = 5.3, CAR_W = 1.6; // 当たり判定 (見た目より少し細い。真ん中を走られても横をすり抜けられる)
const RUB_W = 1.95;             // これより近いと車体がこすれて火花が出る
const EDGE = HALF - 1.0;     // 車の中心が動ける範囲
const N_CARS = 12;
const BOOST_MAX = 0.08;      // 最下位のときのスピードボーナス
// 先頭の重圧: トップに立って LEAD_GRACE 秒たつと LEAD_PEN_T 秒のあいだ最高速が脚質ごとの割合だけ下がる
// (先頭は風よけがない)。ゴール前 FINAL_FREE m からは起きない
const LEAD_GRACE = 2.5, LEAD_PEN_T = 12, LEAD_CD = 6, FINAL_FREE = 500;
// 奥の手 (オーバーテイクモード): 自分がトップの時、すぐ後ろの車が ERS 全開で抜きに来る
const ATTACK_T = 7, ATTACK_BOOST = 0.13, ATTACK_GAP = 12; // ATTACK_GAP: 次の奥の手までの秒数 (全車共通)
const ERS_SEC = 8;           // ERS 1 本ぶんで全開にできる秒数
// マシンの脚質 (ダービージョッキーの逃げ・先行・差し・追込)
// band: 走っていて心地よい順位の範囲 (0 = 先頭, 1 = 最後尾)。この範囲だと ERS がよく溜まり、
// 前に出すぎるとマシンが熱を持って回生できない。leadPen: 先頭の重圧で下がる最高速の割合
const MACHINES = {
  nige: { key: 'mNige', vmax: 350, accel: 1.08, grip: 29, ers: 0.5, ersPow: 0.07, band: [0, 0.05], leadPen: 0.05,
    desc: '先頭で風を受けても落ちにくい。ERSは短い。スタートから前へ出て押し切る。' },
  senko: { key: 'mSenko', vmax: 344, accel: 1.04, grip: 28, ers: 0.8, ersPow: 0.09, band: [0.08, 0.3], leadPen: 0.1,
    desc: '2〜4番手が心地よい。前の集団で風よけを使い、残り1kmで抜け出す。' },
  sashi: { key: 'mSashi', vmax: 338, accel: 1.0, grip: 27, ers: 1.1, ersPow: 0.11, band: [0.35, 0.65], leadPen: 0.12,
    desc: '中団（5〜8番手）でERSを溜め、ゴール前で一気に差す。' },
  oikomi: { key: 'mOikomi', vmax: 332, accel: 0.97, grip: 26, ers: 1.6, ersPow: 0.13, band: [0.7, 1], leadPen: 0.14,
    desc: '後方で我慢するほどERSが満ちる。最後の直線で大外からまくる。' },
};
const MACHINE_KEYS = Object.keys(MACHINES);

const GEARS = [0, 95, 135, 170, 205, 240, 275, 310, 400];
const EYE_H = 0.95;

const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const store = {
  get(k, d) { try { const v = localStorage.getItem('shutoko.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('shutoko.' + k, JSON.stringify(v)); } catch { /* 保存できなくても遊べる */ } },
};
const esc = (t) => String(t).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
const SHARE_URL = 'https://techgymjp.github.io/shutoko/'; // Web 版 (GitHub Pages)
// Android アプリ (Capacitor) で動いているか。Web 版では Capacitor がないので何もしない
const NATIVE = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
const plugin = (name) => (NATIVE && window.Capacitor.Plugins ? window.Capacitor.Plugins[name] : null);
const TOUCH = NATIVE || matchMedia('(pointer: coarse)').matches;
document.body.classList.toggle('app', NATIVE);
document.body.classList.toggle('touch', TOUCH);
const fmt = (t) => {
  const m = Math.floor(t / 60), s = t - m * 60;
  return `${m}:${s < 10 ? '0' : ''}${s.toFixed(2)}`;
};

// ---------------- レンダラー ----------------
const canvas = $('view');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
renderer.autoClear = false;
const camera = new THREE.PerspectiveCamera(72, 1, 0.12, 20000);

let G = null; // 1回のレースの状態
let theme = store.get('theme', 'day');
let selected = 0;
// Web 版のテスト用 (アプリ版のビルドでは下の範囲ごと取り除かれる)
let DEBUG = false;
// web-only:start
DEBUG = location.search.includes('debug');
// web-only:end
let driverName = store.get('name', '');
const nameOf = (r) => (r.player ? (driverName || 'YOU') : r.team.name);
// ドライバーごとのデータ (名前ごとに保存)。脚質は最初にランダムで決まり、隠れている。1位になると判明する
// { style, revealed, races, wins, best: { コースid: { time, pos } } }
function profile(name = driverName || 'YOU') {
  const all = store.get('profiles', {});
  if (!all[name]) {
    all[name] = { style: MACHINE_KEYS[Math.floor(Math.random() * MACHINE_KEYS.length)], revealed: false, races: 0, wins: 0, best: {} };
    store.set('profiles', all);
  }
  return all[name];
}
function saveProfile(pr, name = driverName || 'YOU') {
  const all = store.get('profiles', {});
  all[name] = pr;
  store.set('profiles', all);
}


function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  if (G) G.cockpit.resize(w / h);
}
window.addEventListener('resize', resize);

// ---------------- 入力 ----------------
const input = { left: false, right: false, accel: false, brake: false, ers: false };
const KEYMAP = {
  ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right',
  ArrowUp: 'accel', KeyW: 'accel', Space: 'accel', KeyZ: 'accel',
  ArrowDown: 'brake', KeyS: 'brake', KeyX: 'brake',
  ShiftLeft: 'ers', ShiftRight: 'ers', KeyE: 'ers', KeyC: 'ers',
};
window.addEventListener('keydown', (e) => {
  if (KEYMAP[e.code]) { input[KEYMAP[e.code]] = true; e.preventDefault(); }
  if (e.code === 'KeyP' || e.code === 'Escape') togglePause();
  if (e.code === 'KeyM') toggleMute();
  if (e.code === 'Enter' && !$('title').hidden) startSelected();
});
window.addEventListener('keyup', (e) => { if (KEYMAP[e.code]) input[KEYMAP[e.code]] = false; });
window.addEventListener('blur', () => { for (const k in input) input[k] = false; if (G && G.mode === 'race') togglePause(true); });
// 裏に回ったら一時停止して音を止める (広告の表示中は広告側が音を止めている)
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    if (G && G.mode === 'race') togglePause(true);
    Sound.suspend();
  } else if (!Ads.showing) {
    Sound.resume();
  }
});

for (const b of document.querySelectorAll('#touch [data-k]')) {
  const k = b.dataset.k;
  const on = (e) => { e.preventDefault(); input[k] = true; b.classList.add('on'); Sound.init(); };
  const off = (e) => { e.preventDefault(); input[k] = false; b.classList.remove('on'); };
  b.addEventListener('pointerdown', on);
  b.addEventListener('pointerup', off);
  b.addEventListener('pointercancel', off);
  b.addEventListener('pointerleave', off);
}

// ---------------- タイトル ----------------
function buildTitle() {
  const list = $('courses');
  list.innerHTML = '';
  COURSES.forEach((c, i) => {
    const el = document.createElement('button');
    const open = isUnlocked(i);
    el.className = 'course-card' + (c.playable ? '' : ' locked') + (open ? '' : ' key') + (i === selected ? ' sel' : '');
    el.innerHTML = `
      <div class="cc-no">${i + 1}</div>
      <div class="cc-body">
        <div class="cc-title">${nm(c.title)}</div>
        <div class="cc-sub">${nm(c.sub)}</div>
        ${c.note ? `<div class="cc-note">${nm(c.note)}</div>` : ''}
      </div>
      <div class="cc-km">${!c.playable ? `<span>${tr('soon')}</span>` : open ? '<b>PLAY</b>' : `<em>🔒</em><span>${tr('adUnlock')}</span>`}${c.km ? `<small>${c.km}km</small>` : ''}</div>`;
    el.addEventListener('click', () => {
      if (!c.playable) { flashMsg(tr('notReady')); return; }
      selected = i;
      buildTitle();
    });
    list.appendChild(el);
  });
  for (const b of document.querySelectorAll('#themes button')) {
    b.classList.toggle('sel', b.dataset.t === theme);
  }
  $('driver-name').value = driverName;
  const locked = !isUnlocked(selected);
  $('btn-start').textContent = tr(locked ? 'adStart' : 'start');
  $('btn-start').classList.toggle('ad', locked);
  $('lock-note').hidden = !locked;
  if (locked) $('lock-note').textContent = tr('lockNote', { t: nm(COURSES[selected - 1].title) });
  const pr = profile();
  const best = pr.best[COURSES[selected].id];
  $('best').textContent = pr.races ? tr('record', { r: pr.races, w: pr.wins }) + (best ? tr('bestRec', { t: fmt(best.time), p: I18N.pos(best.pos) }) : '') : '';
}
for (const b of document.querySelectorAll('#themes button')) {
  b.addEventListener('click', () => { theme = b.dataset.t; store.set('theme', theme); buildTitle(); });
}
$('btn-start').addEventListener('click', () => startSelected());
$('btn-play').addEventListener('click', () => showScreen('title'));
$('btn-howto').addEventListener('click', () => showScreen('howto'));
$('btn-howto-play').addEventListener('click', () => showScreen('title'));
$('btn-howto-back').addEventListener('click', () => withInterstitial(() => showScreen('top')));
$('btn-back-top').addEventListener('click', () => showScreen('top'));
$('driver-name').addEventListener('change', (e) => {
  driverName = e.target.value.trim().slice(0, 12);
  store.set('name', driverName);
  buildTitle();
});
$('driver-name').addEventListener('keydown', (e) => e.stopPropagation());
// 全画面広告 (アプリのみ): レースを始めるとき・トップへ戻るとき・ポーズからの再開・結果画面からもう一度 のたびに出す
let adBusy = false;
async function withInterstitial(next) {
  if (adBusy) return;
  if (Ads.available) {
    adBusy = true;
    $('pause').hidden = true;
    await Ads.showInterstitial(3000);
    adBusy = false;
  }
  next();
}
function beginRace() { withInterstitial(() => { closeOverlays(); startRace(); }); }
$('btn-resume').addEventListener('click', () => withInterstitial(() => togglePause(false)));
$('btn-retry').addEventListener('click', () => beginRace());
$('btn-quit').addEventListener('click', () => withInterstitial(toTitle));
$('btn-again').addEventListener('click', () => beginRace());
$('btn-title').addEventListener('click', () => withInterstitial(toTitle));
$('btn-pause').addEventListener('click', () => togglePause());
// 結果のシェア: スマホは端末の共有メニュー、パソコンは X の投稿画面
$('btn-share').addEventListener('click', async () => {
  if (!G || !G.shareText) return;
  // アプリでは Android の共有メニュー
  if (plugin('Share')) {
    try { await plugin('Share').share({ title: tr('appName'), text: G.shareText, url: SHARE_URL }); } catch { /* キャンセル */ }
    return;
  }
  if (navigator.share && matchMedia('(pointer: coarse)').matches) {
    try { await navigator.share({ title: tr('appName'), text: G.shareText, url: SHARE_URL }); return; } catch { /* キャンセル */ return; }
  }
  const u = 'https://twitter.com/intent/tweet?text=' + encodeURIComponent(G.shareText) + '&url=' + encodeURIComponent(SHARE_URL);
  window.open(u, '_blank', 'noopener');
});
$('btn-copy').addEventListener('click', async () => {
  if (!G || !G.shareText) return;
  try {
    await navigator.clipboard.writeText(G.shareText + ' ' + SHARE_URL);
    flashMsg(tr('copied'));
  } catch {
    flashMsg(tr('copyFail'));
  }
});
$('btn-mute').addEventListener('click', () => toggleMute());

function flashMsg(t) {
  const el = $('toast');
  el.textContent = t;
  el.classList.add('show');
  clearTimeout(flashMsg.t);
  flashMsg.t = setTimeout(() => el.classList.remove('show'), 1600);
}
function closeOverlays() { $('pause').hidden = true; $('result').hidden = true; }
function toggleMute() {
  Sound.setMuted(!Sound.muted);
  $('btn-mute').textContent = Sound.muted ? '🔇' : '🔊';
}
function togglePause(force) {
  if (!G || (G.mode !== 'race' && G.mode !== 'paused' && G.mode !== 'countdown')) return;
  const pause = force ?? G.mode !== 'paused';
  if (pause && G.mode !== 'paused') {
    G.prevMode = G.mode;
    G.mode = 'paused';
    $('pause').hidden = false;
    Sound.silence();
  } else if (!pause && G.mode === 'paused') {
    G.mode = G.prevMode;
    $('pause').hidden = true;
  }
  updateBanner();
}
function toTitle() {
  closeOverlays();
  disposeGame();
  $('hud').hidden = true;
  $('touch').hidden = true;
  Sound.silence();
  showScreen('top');
}
// タイトルまわりの画面: top (トップ) / howto (あそびかた) / title (ルートを選ぶ) / null (レース中)
const SCREENS = ['top', 'howto', 'title'];
let screen = 'top';
function showScreen(name) {
  screen = name;
  for (const s of SCREENS) $(s).hidden = s !== name;
  if (name === 'title') buildTitle();
  if (name === 'top') buildTop();
  if (name) $(name).scrollTop = 0;
  updateBanner();
}
function buildTop() {
  const pr = profile();
  $('top-best').textContent = pr.races ? `${driverName || 'YOU'}　` + tr('record', { r: pr.races, w: pr.wins }) : '';
}
// バナー広告 (アプリのみ): トップ・あそびかた・ルート選択・ポーズ・結果画面だけ。レース中は操作ボタンと重なるので出さない
function updateBanner() {
  const menu = !G && screen != null;
  const stopped = G && (G.mode === 'paused' || G.mode === 'result');
  Ads.setBanner(!!(menu || stopped));
}

// Android の戻るボタン: レース中はポーズ (ポーズ中なら再開)、トップ・結果画面ではアプリを閉じる
if (plugin('App')) {
  plugin('App').addListener('backButton', () => {
    if (adBusy || unlocking || Ads.showing) return;
    if (G) {
      if (G.mode === 'result') plugin('App').exitApp();
      else if (G.mode === 'paused') withInterstitial(() => togglePause(false));
      else togglePause(true);
      return;
    }
    if (screen === 'top') plugin('App').exitApp();
    else if (screen === 'howto') withInterstitial(() => showScreen('top'));
    else showScreen('top');
  });
}

// トップ画面の下に、バージョン (アプリ版)・プライバシーポリシー・広告の設定 (EU など) を出す
if (window.APP_VERSION && window.APP_VERSION !== 'dev') $('buildInfo').textContent = window.APP_VERSION;
Ads.initDone.then(() => { if (Ads.privacyOptionsRequired) $('adPrivacy').hidden = false; });
$('adPrivacyLink').addEventListener('click', (e) => { e.preventDefault(); Ads.showPrivacyOptions(); });

// ---------------- コースの鍵 (リワード広告。アプリのみ) ----------------
// コースを完走すると、次のコースの鍵が開く。鍵のかかったコースも、広告を最後まで見ればそのレースを走れる。
// 広告を出せない Web 版では、すべてのコースを走れる
const LOCKS = Ads.canReward;
const cleared = () => store.get('cleared', []);
function isUnlocked(i) {
  if (!LOCKS || i === 0) return true;
  const c = cleared();
  return c.includes(COURSES[i].id) || c.includes(COURSES[i - 1].id);
}
// 完走を記録し、次のコースの鍵がこれで開いたら、そのコースを返す
function markCleared(id) {
  const c = cleared();
  if (c.includes(id)) return null;
  const i = COURSES.findIndex((x) => x.id === id);
  const next = COURSES[i + 1];
  const opened = LOCKS && next && !isUnlocked(i + 1) ? next : null;
  c.push(id);
  store.set('cleared', c);
  return opened;
}
// ルート選択の「スタート」: 鍵のかかったコースは広告を最後まで見たら走れる (このときは全画面広告は出さない)
let unlocking = false;
async function startSelected() {
  if (isUnlocked(selected)) { beginRace(); return; }
  if (unlocking || adBusy) return;
  unlocking = true;
  const btn = $('btn-start');
  btn.disabled = true;
  btn.textContent = tr('loading');
  const result = await Ads.showRewarded();
  unlocking = false;
  btn.disabled = false;
  buildTitle();
  // 広告を最後まで見たとき、または広告を出せなかったとき (通信できない・在庫がない) は走れる。
  // 広告の都合でコースに入れないことがないように (どのコースも、いつでも遊べる)
  if (result !== 'skipped') { closeOverlays(); startRace(); return; }
  flashMsg(tr('adSkipped'));
}

// ---------------- レースの準備 ----------------
function disposeGame() {
  if (!G) return;
  G.scene.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
  });
  G = null;
}

function startRace() {
  Sound.init();
  disposeGame();
  for (const s of SCREENS) $(s).hidden = true;
  screen = null;
  $('hud').hidden = false;
  $('touch').hidden = !TOUCH;
  const def = COURSES[selected];
  const course = new Course(def);
  const scene = new THREE.Scene();
  const T = THEMES[theme] || THEMES.day;
  const world = new World(scene, course, theme);
  const r = rng((Math.random() * 1e9) | 0);
  const startS = course.marks[0].s + 40;
  const goalS = course.marks[course.marks.length - 1].s;
  world.startS = startS;
  world.goalS = goalS;

  // チーム (自分は SAKURA) と スタート位置 (ランダム)
  const playerTeam = TEAMS[0];
  const rivals = TEAMS.slice(1);
  // 脚質 (ミステリーマシンは隠れている)
  const pr = profile();
  let force = null;
  // web-only:start
  // テスト用: ?debug&style=sashi で脚質を指定できる (Web 版だけ)
  if (DEBUG) force = new URLSearchParams(location.search).get('style');
  // web-only:end
  const styleKey = MACHINES[force] ? force : pr.style;
  const hidden = !pr.revealed && !MACHINES[force];
  // いつも最後尾からスタート
  const playerSlot = N_CARS - 1;
  const racers = [];
  let ri = 0;
  for (let slot = 0; slot < N_CARS; slot++) {
    const isP = slot === playerSlot;
    const team = isP ? playerTeam : rivals[ri++];
    const s = startS - 8 * slot - (slot % 2) * 4;
    const car = {
      team, player: isP, slot,
      s, x: LANES[slot % 2], v: 0, vx: 0, spin: 0, spinV: 0,
      // ポールに近いほど速い。後ろのほうでも 300km/h は出る
      skill: isP ? 1 : 0.985 - (slot / N_CARS) * 0.06 + (r() - 0.5) * 0.02,
      laneT: LANES[slot % 2], laneTimer: 4 + r() * 8, react: 0.1 + r() * 0.5,
      finished: false, time: 0, hitCd: 0, startDelay: isP ? 0 : 0.05 + r() * 0.2,
      model: null,
      // コースの各地点 (10m ごと) を通った時刻。秒差の計算に使う
      tAt: new Float32Array(Math.ceil(course.length / GAP_STEP) + 1).fill(-1), tIdx: -1,
    };
    if (!isP) {
      car.model = makeRacer(team, { night: T.night });
      scene.add(car.model);
    }
    racers.push(car);
  }
  const player = racers[playerSlot];
  const cockpit = new Cockpit(playerTeam, T);
  const effects = new Effects(scene);
  const traffic = new Traffic(scene, course, T.night, r);

  // 夜は自分のヘッドライトで前を照らす
  let headlight = null;
  if (T.night) {
    headlight = new THREE.SpotLight(0xfff2dc, 900, 220, 0.42, 0.55, 1.6);
    scene.add(headlight, headlight.target);
  }
  G = {
    def, course, scene, world, racers, player, cockpit, effects, traffic, T, headlight,
    mode: 'countdown', t: 0, raceT: 0, countdown: 0, lightsOut: 5.1 + Math.random() * 1.2,
    startS, goalS,
    shake: 0, flash: 0, red: 0, slowmo: 0, roll: 0, jolt: 0,
    steer: 0, gear: 1, rpm: 4000, lastGear: 1,
    rank: playerSlot + 1, prevRank: playerSlot + 1, boost: 0, slip: 0,
    sectionIdx: -1, scrapeT: 0, hits: 0, overtakes: 0, best: 0, tunnel: 0,
    towerT: 0, finishT: 0, spots: new Set(), hitLog: [], annQ: [], annT: 0,
    M: MACHINES[styleKey], styleKey, hidden, ers: 0, ersOn: false, leadT: 0, penalty: 0, penCd: 0, calls: new Set(),
    fit: 'behind', fitT: { ahead: 0, fit: 0, behind: 0 }, radioT: 12, lastRadio: '', ersEmptyAt: null,
  };
  updateBanner();
  G.ers = G.M.ers;
  world.prebuild(player.s);
  resize();
  // スタートシグナル
  $('lights').hidden = false;
  for (const l of document.querySelectorAll('#lights i')) l.className = '';
  $('grid-msg').innerHTML = tr('gridMsg', { n: playerSlot + 1 });
  $('grid-msg').classList.add('show');
  setTimeout(() => $('grid-msg').classList.remove('show'), 3500);
  showTelop(nm(def.sections?.[0]?.main || def.title), tr('gridTelop', { n: playerSlot + 1 }), I18N.ja ? def.en : '');
  $('hud-course').textContent = nm(def.title);
}

// ---------------- ミニマップ ----------------
// 縮小図: 自分の周り (半径 RADAR m) を進行方向が上になるように拡大して描く + コース全体の進み具合の帯
const RADAR = 220;
function drawMinimap() {
  const cv = $('minimap');
  const g = cv.getContext('2d');
  const W = cv.width, H = cv.height;
  g.clearRect(0, 0, W, H);
  const c = G.course, P = G.player;
  const me = c.at(P.s);
  const cx = W / 2, cy = H * 0.62, sc = (H * 0.58) / RADAR;
  // 道路の向き a が画面の上になるように回す
  const ang = me.a - Math.PI / 2;
  const cs = Math.cos(ang), sn = Math.sin(ang);
  const T = (x, z) => {
    const dx = x - me.x, dz = z - me.z;
    // three.js の (x: 東, z: 南) → 画面 (右, 下)。進行方向を上へ
    const rx = dx * cs - dz * sn, rz = dx * sn + dz * cs;
    return [cx + rx * sc, cy + rz * sc];
  };
  g.save();
  g.beginPath();
  g.rect(0, 0, W, H);
  g.clip();
  // 道路
  const p = {};
  for (const [w, col] of [[14, '#0c1118'], [9, '#55606c']]) {
    g.strokeStyle = col;
    g.lineWidth = w;
    g.lineCap = 'round';
    g.beginPath();
    for (let s = Math.max(0, P.s - RADAR * 1.6); s <= Math.min(c.length, P.s + RADAR * 2.2); s += 8) {
      c.at(s, 0, p);
      const [x, y] = T(p.x, p.z);
      g.lineTo(x, y);
    }
    g.stroke();
  }
  // トンネル区間
  g.strokeStyle = '#2b333d';
  g.lineWidth = 9;
  for (const [a, b] of c.tunnels) {
    if (b < P.s - RADAR * 1.6 || a > P.s + RADAR * 2.2) continue;
    g.beginPath();
    for (let s = Math.max(a, P.s - RADAR * 1.6); s <= Math.min(b, P.s + RADAR * 2.2); s += 8) {
      c.at(s, 0, p);
      g.lineTo(...T(p.x, p.z));
    }
    g.stroke();
  }
  // 出口・JCT の名前
  g.font = 'bold 15px "Noto Sans JP", sans-serif';
  g.textAlign = 'left';
  for (const m of c.marks) {
    if (Math.abs(m.s - P.s) > RADAR * 2) continue;
    c.at(m.s, 0, p);
    const [x, y] = T(p.x, p.z);
    g.fillStyle = m.kind === 'jct' ? '#7fe0ff' : '#ffd23a';
    g.fillText(nm(m.name), x + 10, y + 5);
  }
  // ライバル (横位置も反映。重なっても見えるよう縁取り)
  for (const r of G.racers) {
    if (r.player || Math.abs(r.s - P.s) > RADAR * 2.2) continue;
    c.at(r.s, r.x * 3, p); // 横位置は見やすいよう少し広げる
    const [x, y] = T(p.x, p.z);
    g.fillStyle = '#' + r.team.body.toString(16).padStart(6, '0');
    g.strokeStyle = '#fff';
    g.lineWidth = 1.5;
    g.beginPath(); g.arc(x, y, 6, 0, Math.PI * 2); g.fill(); g.stroke();
  }
  // 自分 (三角)
  c.at(P.s, P.x * 3, p);
  const [px, py] = T(p.x, p.z);
  g.fillStyle = '#ff2a6a';
  g.strokeStyle = '#fff';
  g.lineWidth = 2;
  g.beginPath();
  g.moveTo(px, py - 11); g.lineTo(px + 8, py + 8); g.lineTo(px - 8, py + 8); g.closePath();
  g.fill(); g.stroke();
  g.restore();
  // 下の帯: コース全体での位置 (スタート → ゴール)
  const bx = 14, bw = W - 28, by = H - 14;
  g.fillStyle = 'rgba(0,0,0,0.55)';
  g.fillRect(0, by - 12, W, 26);
  g.strokeStyle = '#5d6b7a';
  g.lineWidth = 4;
  g.beginPath(); g.moveTo(bx, by); g.lineTo(bx + bw, by); g.stroke();
  const fx = (s) => bx + bw * clamp((s - G.startS) / (G.goalS - G.startS), 0, 1);
  for (const m of c.marks) {
    if (m.kind !== 'jct') continue;
    g.fillStyle = '#7fe0ff';
    g.fillRect(fx(m.s) - 1, by - 6, 2, 12);
  }
  for (const r of G.racers) {
    if (r.player) continue;
    g.fillStyle = '#' + r.team.body.toString(16).padStart(6, '0');
    g.beginPath(); g.arc(fx(r.s), by, 3.5, 0, Math.PI * 2); g.fill();
  }
  g.fillStyle = '#ff2a6a';
  g.strokeStyle = '#fff';
  g.lineWidth = 2;
  g.beginPath(); g.arc(fx(P.s), by, 5.5, 0, Math.PI * 2); g.fill(); g.stroke();
}

// ---------------- 演出 ----------------
let telopTimer = null;
function showTelop(main, sub, en) {
  const el = $('telop');
  $('telop-main').textContent = main;
  $('telop-sub').textContent = sub || '';
  $('telop-en').textContent = en || '';
  el.className = '';
  void el.offsetWidth;
  el.className = 'show';
  clearTimeout(telopTimer);
  telopTimer = setTimeout(() => { el.className = 'hide'; }, 2600);
}
let alertTimer = null;
function showAlert(text, cls = '', ms = 900) {
  const el = $('alert');
  el.textContent = text;
  el.className = 'show ' + cls;
  clearTimeout(alertTimer);
  alertTimer = setTimeout(() => { el.className = ''; }, ms);
}

const _v = new THREE.Vector3(), _w = new THREE.Vector3();
function carVel(r, out = new THREE.Vector3()) {
  const p = G.course.at(r.s);
  return out.set(p.tx * r.v, 0, p.tz * r.v);
}
function worldPos(r, dy = 0.4, ds = 0, dx = 0, out = new THREE.Vector3()) {
  const p = G.course.at(r.s + ds, r.x + dx);
  return out.set(p.x, p.y + dy, p.z);
}

// ぶつかった時の演出。power 0..1
function hitFx(power, pos, vel, kind, color = 0xf3f3f3) {
  power = clamp(power, 0.1, 1);
  G.shake = Math.max(G.shake, 0.18 + power * 0.7);
  G.flash = Math.max(G.flash, 0.25 + power * 0.55);
  G.red = Math.max(G.red, 0.3 + power * 0.6);
  G.jolt += (Math.random() < 0.5 ? -1 : 1) * power * 0.12;
  G.effects.sparks(pos, 30 + power * 90, vel);
  G.effects.shards(pos, Math.round(4 + power * 18), vel, color);
  G.effects.puff(pos, vel, 1.2 + power * 2);
  Sound.crash(power);
  if (navigator.vibrate) try { navigator.vibrate(Math.round(40 + power * 160)); } catch { /* 振動できない端末 */ }
  if (power > 0.55) G.slowmo = 0.45;
  const words = kind === 'wall'
    ? tr(power > 0.6 ? 'hitWallBig' : 'hitWall').split('|')
    : tr(power > 0.6 ? 'hitCarBig' : 'hitCar').split('|');
  showAlert(words[Math.floor(Math.random() * words.length)], power > 0.6 ? 'big' : '', 900);
  G.hits++;
  G.hitLog.push(`${kind}:${power.toFixed(2)}@${Math.round(G.player.s)}`);
}

// ---------------- 物理 ----------------
function rankBonus(rank) {
  return 1 + (BOOST_MAX * (rank - 1)) / (N_CARS - 1);
}

// 前を走る車のスリップストリーム (0..1)
function slipFor(car) {
  let best = 0;
  for (const o of G.racers) {
    if (o === car) continue;
    const ds = o.s - car.s;
    if (ds > 4 && ds < 40 && Math.abs(o.x - car.x) < 1.6) best = Math.max(best, 1 - ds / 40);
  }
  return best;
}

function updatePlayer(dt) {
  const P = G.player;
  const c = G.course;
  const p = c.at(P.s);
  const racing = G.mode === 'race' && !P.finished;
  const M = G.M;
  const bonus = racing ? rankBonus(G.rank) : 1;
  G.boost = bonus - 1;
  G.slip = racing ? slipFor(P) : 0;
  // 先頭の重圧 (トップに立ってしばらくすると、一定時間ペースが落ちる)
  const remain = G.goalS - P.s;
  G.leadT = racing && G.rank === 1 ? G.leadT + dt : 0;
  G.penCd = Math.max(0, G.penCd - dt);
  if (G.penalty > 0) {
    G.penalty -= dt;
    if (G.penalty <= 0) { G.penalty = 0; G.penCd = LEAD_CD; }
  } else if (G.leadT > LEAD_GRACE && G.penCd <= 0 && remain > FINAL_FREE) {
    G.penalty = LEAD_PEN_T;
    G.penCount = (G.penCount || 0) + 1;
    showAlert(tr('penAlert'), 'warn', 1600);
  }
  const penK = G.penalty > 0 ? 1 - M.leadPen : 1;
  // ERS: 押している間だけ最高速と加速が上がる。風よけ (スリップストリーム) とブレーキで溜まる
  G.ersOn = racing && input.ers && input.accel && G.ers > 0;
  if (G.ersOn) G.ers = Math.max(0, G.ers - dt / ERS_SEC);
  else if (racing) {
    // 心地よい位置ならよく溜まる。前に出すぎると熱で回生できない
    const pos = (G.rank - 1) / (N_CARS - 1);
    const fit = pos < M.band[0] ? 'ahead' : pos > M.band[1] ? 'behind' : 'fit';
    G.fitT[fit] += dt;
    G.fit = fit;
    const rate = fit === 'fit' ? 1 / 40 : fit === 'behind' ? 1 / 90 : -1 / 120;
    G.ers = clamp(G.ers + dt * (rate + G.slip * 0.05 + (input.brake ? 0.05 : 0)), 0, M.ers);
  }
  const ersK = G.ersOn ? 1 + M.ersPow : 1;
  const vtop = (M.vmax / KMH) * bonus * penK * ersK + G.slip * 9;
  const sp = P.v / vtop;
  let a;
  if (P.finished) a = P.v > 25 ? -6 : (P.v > 0 ? -3 : 0);
  else if (!racing) a = 0;
  else if (input.brake) a = -BRAKE - 4 * sp * sp;
  else if (input.accel) a = A0 * M.accel * bonus * (G.ersOn ? 1.35 : 1) * (1 + G.slip * 0.3) * (1 - 0.5 * sp) - A0 * 0.5 * sp * sp;
  else a = -(A0 * 0.45 * sp * sp + 2.0);
  // 最高速を超えている時 (重圧が始まった直後など) は早めに落ちる
  if (racing && P.v > vtop) a = Math.min(a, -3 - (P.v - vtop) * 0.4);
  a -= 9.8 * p.grade * 0.6;
  // スピン中は失速
  if (Math.abs(P.spin) > 0.25) a -= 9;
  P.v = Math.max(0, P.v + a * dt);
  if (P.finished && P.s > c.length - 60) P.v = Math.max(0, P.v - 30 * dt);

  // ハンドル (キーは滑らかに)
  let target = 0;
  if (racing && input.left) target += 1;
  if (racing && input.right) target -= 1;
  if (P.finished) target = clamp((LANES[0] - P.x) * 0.3, -0.5, 0.5);
  G.steer = lerp(G.steer, target, Math.min(1, dt * (target === 0 ? 7 : 5)));
  // 横方向: ハンドルの力 − 遠心力 (グリップを超えた分は外へ滑る)
  const need = P.v * P.v * p.k;
  const over = Math.max(0, Math.abs(need) - M.grip) * Math.sign(need);
  const steerA = 15 * Math.min(1, P.v / 14) * (1 - 0.35 * sp);
  const ax = G.steer * steerA - need * 0.12 - over;
  P.vx += ax * dt;
  P.vx *= Math.exp(-dt * 4.5);
  P.x += P.vx * dt;
  G.skid = Math.abs(over) / 12 + (Math.abs(P.spin) > 0.2 ? 0.6 : 0);
  G.over = over;

  // 壁
  if (Math.abs(P.x) > EDGE) {
    const side = Math.sign(P.x);
    P.x = side * EDGE;
    const impact = Math.max(0, P.vx * side) + P.v * Math.abs(Math.sin(P.spin)) * 0.5;
    if (impact > 3.5 && G.scrapeT <= 0) {
      const pos = worldPos(P, 0.35, 1.2, side * 0.9);
      hitFx(impact / 18, pos, carVel(P), 'wall');
      P.v *= 1 - clamp(0.12 + impact / 40, 0.15, 0.4);
      P.spinV += -side * impact * 0.04;
      G.scrapeT = 0.35;
    }
    P.vx = -side * Math.min(3, Math.abs(P.vx) * 0.35 + 0.8);
    // こすっている間: 減速・火花・振動
    if (P.v > 5) {
      // 壁に沿ってカーブを全開で抜けられないよう、速いほど・強く押し付けるほど大きく減速
      P.v -= (8 + P.v * 0.18 + Math.abs(G.over || 0) * 0.6) * dt;
      G.scraping = 0.15;
      G.shake = Math.max(G.shake, 0.08);
      G.effects.sparks(worldPos(P, 0.2, 0.5 + Math.random() * 1.5, side * 0.95, _v), 3, carVel(P, _w), side);
    }
  }
  G.scrapeT -= dt;
  G.scraping = Math.max(0, (G.scraping || 0) - dt);
  spinStep(P, dt);
  P.s = Math.min(P.s + P.v * dt, c.length - 2);
}

function spinStep(car, dt) {
  car.spinV += (-26 * car.spin - 5.5 * car.spinV) * dt;
  car.spin = clamp(car.spin + car.spinV * dt, -1.2, 1.2);
  car.hitCd = Math.max(0, car.hitCd - dt);
}

function updateAI(dt) {
  const c = G.course;
  const P = G.player;
  for (const car of G.racers) {
    if (car.player) continue;
    const racing = G.mode === 'race' && G.raceT > car.startDelay;
    // 目標速度
    let vt = VMAX * car.skill;
    const gap = car.s - P.s;
    // 自分より先に行きすぎた車は少し手を抜き、置いていかれた車は少し頑張る
    const behind = gap < 0 && G.mode === 'race' && !P.finished;
    const chasing = behind && gap > -300;
    // 自分より 40m 以上前の車は、自分の速度より速く走らない (離れるほど少し遅く)。
    // カーブで減速しても前の集団から離されず、どのコースでも抜きつ抜かれつになる
    if (gap > 40 && G.mode === 'race' && !P.finished) vt = Math.min(vt, Math.max(P.v, 25) * (1 - Math.min(0.12, (gap - 40) / 1500)));
    else if (chasing) {
      // 自分の後ろ 300m 以内の車は、自分の速度を目安に追いかける (抜きつ抜かれつ)。
      // 自分がトップの時は本気で追い上げる
      const lead = G.rank === 1;
      vt = Math.max(vt * (lead ? 1.04 : 1), P.v * (lead ? 1.06 : 1.02) + (lead ? 4 : 1));
    } else if (gap < -300) vt *= 1 + Math.min(0.08, (-gap - 300) / 2000);
    // 自分より後ろの車は一律に最高速 360km/h 以上 (コーナーでは下の制限で減速する)
    if (behind) vt = Math.max(vt, BEHIND_VMAX);
    // 奥の手: オーバーテイクモード中は ERS 全開
    car.attack = Math.max(0, (car.attack || 0) - dt);
    if (car.attack > 0) vt *= 1 + ATTACK_BOOST;
    const slip = slipFor(car);
    vt += slip * 8;
    // コーナー手前で減速 (プレイヤーがハンドルを切り込んだ時と同じくらいまで攻める)
    // AI はカーブでも減速しない (道路に沿って走る)
    // 前の車 (自分も含む) に詰まったら、横にあいている所から抜く。抜けない時だけ速度を合わせる
    let blocker = null;
    for (const o of G.racers) {
      if (o === car) continue;
      const ds = o.s - car.s;
      if (ds > 0 && ds < 14 + Math.max(0, car.v - o.v) * 1.6 && Math.abs(o.x - car.x) < CAR_W + 0.15 && o.v < car.v + 2) {
        if (!blocker || ds < blocker.s - car.s) blocker = o;
      }
    }
    if (blocker) {
      const roomAt = (x) => G.racers.every((o) => o === car || o === blocker || Math.abs(o.x - x) > CAR_W + 0.05 || o.s - car.s < -8 || o.s - car.s > 18);
      // 今狙っているラインがまだ使えるならそのまま (ふらつかないように)
      const keep = Math.abs(car.laneT - blocker.x) >= CAR_W + 0.1 && roomAt(car.laneT);
      if (!keep) {
        // 広くあいている側へ。狭くても車1台ぶん (こすれるくらい) あれば飛び込む
        // 奥の手の時は、車体をこすりながらでも狭い隙間にねじ込む
        const minGap = car.attack > 0 ? 1.25 : CAR_W + 0.1;
        const sides = [blocker.x + 2.1, blocker.x - 2.1]
          .map((x) => clamp(x, -EDGE - (car.attack > 0 ? 0.3 : 0), EDGE + (car.attack > 0 ? 0.3 : 0)))
          .filter((x) => Math.abs(x - blocker.x) >= minGap && roomAt(x))
          .sort((p, q) => Math.abs(p - car.x) - Math.abs(q - car.x));
        if (sides.length) car.laneT = sides[0];
      }
      const gapNeed = car.attack > 0 ? 1.25 : CAR_W + 0.1;
      if (Math.abs(car.laneT - blocker.x) < gapNeed) vt = Math.min(vt, blocker.v - 0.5);
      else if (Math.abs(car.x - blocker.x) < (car.attack > 0 ? 1.2 : CAR_W) && blocker.s - car.s < 7) vt = Math.min(vt, blocker.v + 1);
      car.laneTimer = Math.max(car.laneTimer, 3);
    }
    car.laneTimer -= dt;
    if (car.laneTimer < 0) {
      // 気まぐれにラインを変える
      car.laneT = Math.random() < 0.5 ? LANES[0] : LANES[1];
      car.laneTimer = 5 + Math.random() * 9;
    }
    // 道をゆずる: 自分の前をふさいでいた車は、少しペースを落として道路の端へ寄る
    car.yieldT = Math.max(0, (car.yieldT || 0) - dt);
    if (car.yieldT > 0) {
      vt = Math.min(vt, P.v * 0.93);
      car.laneT = car.x > 0 ? EDGE : -EDGE;
    } else if (car.easeT > 0) {
      // 横一列にならないよう、並走している 2 台の遅いほうが少し下がる
      car.easeT -= dt;
      vt *= 0.97;
    }
    let a;
    const sp = car.v / VMAX;
    if (car.finished) vt = car.s > c.length - 120 ? 0 : 30;
    if (!racing && !car.finished) a = 0;
    else if (car.v < vt) a = Math.min(Math.max(car.attack > 0 ? 6 : behind ? 4 : 1.5, A0 * (1 - 0.5 * sp) - A0 * 0.5 * sp * sp * 0.9), (vt - car.v) * 3);
    else a = -Math.min(26, (car.v - vt) * 2.5 + 2);
    if (Math.abs(car.spin) > 0.25) a = Math.min(a, -9);
    car.v = Math.max(0, car.v + a * dt);
    // 横移動
    const want = clamp((car.laneT - car.x) * 1.5, -4.2, 4.2);
    car.vx = lerp(car.vx, want, Math.min(1, dt * 3));
    const edge = car.attack > 0 ? EDGE + 0.3 : EDGE;
    car.x = clamp(car.x + car.vx * dt, -edge, edge);
    // 壁ぎりぎりをこすって抜く時は火花
    if (Math.abs(car.x) > EDGE && Math.abs(car.s - P.s) < 120 && Math.random() < 0.5) {
      G.effects.sparks(worldPos(car, 0.2, 0, Math.sign(car.x) * 0.8), 3, carVel(car), Math.sign(car.x));
    }
    spinStep(car, dt);
    car.s = Math.min(car.s + car.v * dt, c.length - 2);
  }
}

// 前の車が横一列に並んで自分の行き場がない状態 (壁) が続いたら、1 台に道をゆずらせる。
// 相手どうしでも、2 台がぴったり並んだまま走り続けないよう遅いほうを少し下げる
const WALL_T = 4;
function updateWall(dt) {
  const P = G.player;
  G.wallCd = Math.max(0, (G.wallCd || 0) - dt);
  if (G.mode !== 'race' || P.finished) { G.wallT = 0; return; }
  const front = G.racers.filter((r) => !r.player && !r.finished && r.s - P.s > 2 && r.s - P.s < 35);
  // 自分が通れる横位置があるか (前の車それぞれから車1台ぶん離れた所)
  let walled = front.length >= 2;
  if (walled) {
    for (let x = -EDGE; x <= EDGE; x += 0.1) {
      if (front.every((r) => Math.abs(r.x - x) >= CAR_W)) { walled = false; break; }
    }
  }
  G.wallT = walled ? (G.wallT || 0) + dt : Math.max(0, (G.wallT || 0) - dt * 2);
  if (G.wallT > WALL_T && G.wallCd <= 0) {
    // 自分にいちばん近い横位置の車 (どけば真ん中があく) をゆずらせる
    const y = front.reduce((a, b) => (Math.abs(a.x - P.x) < Math.abs(b.x - P.x) ? a : b));
    y.yieldT = 3.5;
    G.wallT = 0;
    G.wallCd = 6;
  }
  // 相手どうしの並走
  for (const a of G.racers) {
    if (a.player || a.finished) continue;
    let pair = null;
    for (const b of G.racers) {
      if (b === a || b.player || b.finished) continue;
      if (Math.abs(b.s - a.s) < 5 && Math.abs(b.x - a.x) < 3) { pair = b; break; }
    }
    a.abreastT = pair ? (a.abreastT || 0) + dt : 0;
    if (pair && a.abreastT > 4 && a.skill <= pair.skill) { a.easeT = 2; a.abreastT = 0; }
  }
}

// 奥の手の発動: 自分がトップで、先頭の重圧が始まった時かトップを少し走った時、すぐ後ろの車が仕掛ける
function updateAttack(dt) {
  G.attackCd = Math.max(0, (G.attackCd || 0) - dt);
  const P = G.player;
  if (G.mode !== 'race' || P.finished || G.rank !== 1 || G.attackCd > 0) return;
  if (!(G.penalty > 0 || G.leadT > 4)) return;
  // すぐ後ろ (150m 以内) の車
  let best = null;
  for (const r of G.racers) {
    if (r.player || r.finished) continue;
    const gap = P.s - r.s;
    if (gap > 0 && gap < 150 && (!best || gap < P.s - best.s)) best = r;
  }
  if (!best) return;
  best.attack = ATTACK_T;
  G.attackCd = ATTACK_GAP;
  showAlert(tr('otMode', { n: best.team.name }), 'warn', 1800);
  radio(tr('otRadio', { n: best.team.name }));
  Sound.ers();
}

function radio(msg) {
  const el = $('radio');
  $('radio-msg').textContent = msg;
  el.classList.add('show');
  clearTimeout(radio.t);
  radio.t = setTimeout(() => el.classList.remove('show'), 4000);
}

// 車どうしの接触 (大破はしない。押し合い・失速・スピン)
function rub(a, b, ds, dx) {
  const sd = Math.sign(dx) || 1; // b は a から見て sd の側
  a.x = clamp(a.x - sd * 0.015, -EDGE, EDGE);
  b.x = clamp(b.x + sd * 0.015, -EDGE, EDGE);
  a.v *= 0.9995;
  b.v *= 0.9995;
  const near = Math.abs(a.s - G.player.s) < 150;
  if (!near || Math.random() < 0.4) return;
  const pos = worldPos(a, 0.35, ds * 0.5, dx * 0.5);
  G.effects.sparks(pos, 4, carVel(a), sd);
  if (a.player || b.player) {
    G.scraping = 0.15;
    G.shake = Math.max(G.shake, 0.1);
    G.rubT = (G.rubT || 0);
    if (G.t - G.rubT > 2.5) { showAlert(tr('close'), '', 600); G.rubT = G.t; }
  }
}

function collide() {
  const R = G.racers;
  for (let i = 0; i < R.length; i++) {
    for (let j = i + 1; j < R.length; j++) {
      const a = R[i], b = R[j];
      const ds = b.s - a.s, dx = b.x - a.x;
      if (Math.abs(ds) >= CAR_L - 0.4 || Math.abs(dx) >= RUB_W) continue;
      if (Math.abs(dx) >= CAR_W) {
        // スレスレですれ違う: 車体がこすれて火花。少し押し合うだけで減速はわずか
        rub(a, b, ds, dx);
        continue;
      }
      if (Math.abs(ds) >= CAR_L) continue;
      const pS = CAR_L - Math.abs(ds), pX = CAR_W - Math.abs(dx);
      let impact, rear, front;
      if (pS / CAR_L < pX / CAR_W) {
        // 追突
        [rear, front] = ds > 0 ? [a, b] : [b, a];
        rear.s -= pS * 0.55;
        front.s += pS * 0.45;
        const rv = rear.v - front.v;
        impact = Math.max(0, rv);
        if (rv > 0) {
          // 奥の手の車は追突しても失速せず、横へよけて並びかける
          const keep = rear.attack > 0 ? 0.25 : 0.75;
          rear.v -= rv * keep + 0.5;
          front.v += rv * 0.45;
          if (rear.attack > 0 && !rear.player) rear.laneT = clamp(front.x + (front.x > 0 ? -1.4 : 1.4), -EDGE, EDGE);
        }
        // 角に当たるとスピン
        const off = front.x - rear.x;
        if (Math.abs(off) > 0.5 && impact > 2) {
          front.spinV += Math.sign(off) * impact * 0.1;
          rear.spinV -= Math.sign(off) * impact * 0.05;
        }
      } else {
        // 横から当たった (奥の手の車は押し負けない)
        const sd = Math.sign(dx) || 1;
        const ka = a.attack > 0 ? 0.15 : b.attack > 0 ? 0.85 : 0.5;
        a.x -= sd * pX * ka;
        b.x += sd * pX * (1 - ka);
        impact = Math.abs(a.vx - b.vx) + 2;
        a.vx = -sd * 3.2;
        b.vx = sd * 3.2;
        a.v *= 0.985;
        b.v *= 0.985;
        a.spinV -= sd * 0.6;
        b.spinV += sd * 0.6;
        if (!a.player) a.laneT = clamp(a.x - sd * 0.6, -EDGE, EDGE);
        if (!b.player) b.laneT = clamp(b.x + sd * 0.6, -EDGE, EDGE);
        rear = a; front = b;
      }
      a.x = clamp(a.x, -EDGE, EDGE);
      b.x = clamp(b.x, -EDGE, EDGE);
      if ((a.player || b.player) && a.hitCd <= 0 && b.hitCd <= 0) {
        const other = a.player ? b : a;
        const pos = worldPos(G.player, 0.5, (other.s - G.player.s) * 0.5, (other.x - G.player.x) * 0.5);
        if (impact > 3) hitFx(impact / 16, pos, carVel(G.player), 'car', other.team.body);
        else {
          // 軽く当たっただけ: 小さな火花と振動
          G.effects.sparks(pos, 12, carVel(G.player));
          G.shake = Math.max(G.shake, 0.12);
        }
        a.hitCd = b.hitCd = 0.4;
      } else if (a.hitCd <= 0 && Math.abs(a.s - G.player.s) < 200 && impact > 3) {
        G.effects.sparks(worldPos(a, 0.4, ds * 0.5, dx * 0.5), 25, carVel(a));
        G.effects.shards(worldPos(a, 0.4, ds * 0.5, dx * 0.5), 6, carVel(a), b.team.body);
        a.hitCd = b.hitCd = 0.4;
      }
    }
  }
}

// 各車がコースの各地点を通った時刻を記録する
function recordPassing() {
  if (G.mode !== 'race' && G.mode !== 'result') return;
  for (const r of G.racers) {
    const k = Math.min(r.tAt.length - 1, Math.floor(r.s / GAP_STEP));
    while (r.tIdx < k) r.tAt[++r.tIdx] = G.raceT;
  }
}
// 前の車 ahead と後ろの車 behind の秒差: ahead が behind の今いる地点を通ってからの時間
function timeGap(ahead, behind) {
  if (ahead.finished && behind.finished) return behind.time - ahead.time;
  const t = ahead.tAt[Math.min(ahead.tAt.length - 1, Math.max(0, Math.floor(behind.s / GAP_STEP)))];
  if (t >= 0) return Math.max(0, G.raceT - t);
  return (ahead.s - behind.s) / Math.max(20, behind.v);
}

function updateRanks() {
  const list = [...G.racers].sort((p, q) => {
    if (p.finished && q.finished) return p.time - q.time;
    if (p.finished) return -1;
    if (q.finished) return 1;
    return q.s - p.s;
  });
  list.forEach((r, i) => { r.rank = i + 1; });
  G.order = list;
  G.rank = G.player.rank;
  G.otT = (G.otT || 0) - (G.dt || 0);
  if (G.mode === 'race' && G.rank < G.prevRank) {
    G.overtakes += G.prevRank - G.rank;
    // 抜きつ抜かれつの時に表示が出すぎないよう 2.5 秒あける
    if (G.otT <= 0) { showAlert(`OVERTAKE!  P${G.rank}`, 'good', 900); G.otT = 2.5; }
  }
  G.prevRank = G.rank;
}

// ---------------- 進行 ----------------
function updateCountdown(dt) {
  G.countdown += dt;
  const lights = document.querySelectorAll('#lights i');
  const n = Math.min(5, Math.floor(G.countdown - 0.8) + 1);
  lights.forEach((l, i) => {
    const on = G.countdown > 0.8 && i < n;
    if (on && !l.classList.contains('on')) { l.classList.add('on'); Sound.beep(false); }
  });
  if (G.countdown >= G.lightsOut) {
    lights.forEach((l) => l.classList.remove('on'));
    G.mode = 'race';
    G.raceT = 0;
    Sound.beep(true);
    showAlert('GO!!', 'good go', 1000);
    setTimeout(() => { $('lights').hidden = true; }, 900);
  }
}

function checkFinish() {
  for (const r of G.racers) {
    if (!r.finished && r.s >= G.goalS) {
      r.finished = true;
      r.time = G.raceT;
      if (r.player) {
        G.finishT = 0;
        Sound.fanfare();
        showTelop('FINISH', tr('finish', { p: I18N.pos(r.rank), t: fmt(r.time) }), I18N.ja ? 'YOGA' : '');
      }
    }
  }
  if (G.player.finished) {
    G.finishT += G.dt;
    if (G.finishT > 4 && $('result').hidden) showResult();
  }
}

function showResult() {
  G.mode = 'result';
  const P = G.player;
  const pr = profile();
  const best = pr.best[G.def.id];
  let isBest = false;
  if (!best || P.time < best.time) { pr.best[G.def.id] = { time: P.time, pos: P.rank }; isBest = true; }
  $('res-pos').textContent = P.rank;
  $('res-pos-u').textContent = I18N.posUnit(P.rank);
  $('res-pos').className = P.rank <= 3 ? 'podium p' + P.rank : '';
  $('res-time').textContent = fmt(P.time) + (isBest ? tr('newBest') : '');
  $('res-stats').innerHTML = `
    <span>${tr('statGrid', { n: P.slot + 1 })}</span>
    <span>${tr('statOt', { n: G.overtakes })}</span>
    <span>${tr('statHit', { n: G.hits })}</span>
    <span>${tr('statTop', { n: Math.round(G.best * KMH) })}</span>`;
  const opened = markCleared(G.def.id);
  $('res-unlock').hidden = !opened;
  if (opened) $('res-unlock').textContent = tr('unlocked', { t: nm(opened.title) });
  // 最終順位 (まだ走っている車は予想タイム)
  const rows = [...G.racers].map((r) => ({ r, t: r.finished ? r.time : G.raceT + (G.goalS - r.s) / Math.max(30, r.v) }))
    .sort((a, b) => a.t - b.t);
  // チーフエンジニアのコメント (ダービージョッキーの騎手コメントにあたる)
  const tot = G.fitT.ahead + G.fitT.fit + G.fitT.behind || 1;
  const notes = [];
  if (G.fitT.ahead / tot > 0.35) notes.push(tr('nAhead'));
  else if (G.fitT.ahead / tot > 0.15) notes.push(tr('nAhead2'));
  if (G.fitT.fit / tot > 0.5) notes.push(tr('nFit'));
  if (G.fitT.behind / tot > 0.5) notes.push(tr('nBehind'));
  if (G.ers / G.M.ers > 0.3) notes.push(tr('nErsLeft'));
  if (G.ersEmptyAt != null && G.ersEmptyAt > 1500) notes.push(tr('nErsEarly', { d: (G.ersEmptyAt / 1000).toFixed(1) }));
  if ((G.penCount || 0) >= 2) notes.push(tr('nPen'));
  pr.races++;
  if (P.rank === 1) {
    pr.wins++;
    if (G.hidden) {
      pr.revealed = true;
      notes.unshift(tr('nWin', { m: tr(G.M.key) }));
    }
  }
  saveProfile(pr);
  if (!notes.length) notes.push(tr('nOk'));
  $('res-notes').innerHTML = `<div class="n-head">${tr('engineer')}${G.hidden ? '' : tr('machineIs', { m: tr(G.M.key) })}</div>` + notes.map((n) => `<p>${n}</p>`).join('');
  $('res-table').innerHTML = rows.map(({ r, t }, i) => `
    <tr class="${r.player ? 'me' : ''}"><td>${i + 1}</td>
    <td><i style="background:#${r.team.body.toString(16).padStart(6, '0')}"></i>${r.player ? esc(nameOf(r)) + ' (' + r.team.name + ')' : r.team.name}</td>
    <td>${fmt(t)}</td></tr>`).join('');
  G.shareText = tr('shareText', { c: nm(G.def.title), p: I18N.pos(P.rank), t: fmt(P.time), o: G.overtakes });
  $('result').hidden = false;
  Sound.silence();
  updateBanner();
}

// タイミングタワー (左の順位表)
function updateTower() {
  const el = $('tower');
  const leader = G.order[0];
  el.innerHTML = G.order.map((r) => {
    const gap = r === leader ? 'LEADER' : r.finished ? fmt(r.time) : '+' + timeGap(leader, r).toFixed(1);
    return `<div class="${r.player ? 'me' : ''}"><b>${r.rank}</b><i style="background:#${r.team.body.toString(16).padStart(6, '0')}"></i><span>${esc(nameOf(r).split(' ')[0].slice(0, 7))}</span><em>${gap}</em></div>`;
  }).join('');
}

// ---------------- カメラ ----------------
const camP = {};
function updateCamera(dt) {
  const P = G.player;
  const c = G.course;
  c.at(P.s + 0.2, P.x, camP);
  const sp = P.v / VMAX;
  // 車の向き = 道路の向き + 横滑り + スピン + 衝突の揺れ
  const slide = Math.atan2(P.vx, Math.max(8, P.v));
  G.jolt *= Math.exp(-dt * 5);
  const head = camP.a + slide + P.spin + G.jolt;
  const dx = Math.cos(head), dz = -Math.sin(head);
  // 振動: 速度で細かく、衝突で大きく
  G.shake *= Math.exp(-dt * 4);
  const vib = 0.006 + sp * sp * 0.018 + G.shake * 0.12;
  const sx = (Math.random() - 0.5) * vib, sy = (Math.random() - 0.5) * vib;
  const eyeY = camP.y + EYE_H + sy;
  camera.position.set(camP.x + sx * camP.lx, eyeY, camP.z + sx * camP.lz);
  const ahead = c.at(P.s + 30, P.x);
  const pitch = (ahead.y - camP.y) / 30;
  camera.up.set(0, 1, 0);
  _v.set(camera.position.x + dx * 30, eyeY + pitch * 30 - 0.4, camera.position.z + dz * 30);
  camera.lookAt(_v);
  // ロール: コーナーで体が傾く + 衝突
  G.roll = lerp(G.roll, clamp(-P.v * P.v * camP.k * 0.0016, -0.06, 0.06) + G.steer * -0.012 + G.jolt * 0.4, Math.min(1, dt * 4));
  camera.rotateZ(G.roll);
  if (G.headlight) {
    G.headlight.position.set(camP.x, camP.y + 0.7, camP.z);
    G.headlight.target.position.set(camP.x + dx * 40, camP.y - 1.5, camP.z + dz * 40);
  }
  // 速度で視野が広がる (酷道168 と同じ考え方)
  const fovBase = camera.aspect < 1 ? 88 : 68;
  const fov = fovBase + sp * sp * 22 + G.boost * 20 + G.slip * 4 + (G.ersOn ? 7 : 0) - (G.penalty > 0 ? 3 : 0);
  camera.fov = lerp(camera.fov, fov, Math.min(1, dt * 3));
  camera.updateProjectionMatrix();
  return { sx, sy, sp };
}

// ---------------- 他の車の表示 ----------------
const rp = {};
function placeCars(dt) {
  const c = G.course;
  for (const r of G.racers) {
    if (r.player) continue;
    const m = r.model;
    const near = Math.abs(r.s - G.player.s) < 1500;
    m.visible = near;
    if (!near) continue;
    c.at(r.s, r.x, rp);
    m.position.set(rp.x, rp.y, rp.z);
    const slide = Math.atan2(r.vx, Math.max(8, r.v));
    m.rotation.set(0, yawOf(rp.a + slide + r.spin), 0);
    for (const w of m.wheels) w.rotation.x -= (r.v / 0.36) * dt;
    // 雨用ライト (ブレーキ中・トンネル内で点灯)
    const lit = G.T.night || c.inTunnel(r.s) || (Math.floor(G.t * 8) % 2 === 0 && r.v < 30);
    m.rainLight.material.color.setHex(lit ? 0xff2020 : 0x400000);
    m.ersGlow.visible = r.attack > 0;
    if (r.attack > 0) m.ersGlow.children.forEach((sp, i) => sp.material.opacity = 0.6 + 0.4 * Math.sin(G.t * 30 + i));
  }
}

// ---------------- HUD ----------------
let hudT = 0;
function updateHUD(dt) {
  const P = G.player;
  const kmh = Math.round(P.v * KMH);
  G.best = Math.max(G.best, P.v);
  $('hud-speed').textContent = kmh;
  // ギア (速度から決める)
  let gear = 1;
  while (gear < 8 && kmh > GEARS[gear] - (input.accel ? 0 : 12)) gear++;
  if (gear !== G.gear) { if (gear > G.gear) Sound.shift(); G.gear = gear; }
  const lo = GEARS[gear - 1] * 0.62, hi = GEARS[gear];
  const rpmK = clamp((kmh - lo) / (hi - lo), 0, 1);
  G.rpm = lerp(G.rpm, 5500 + rpmK * 7000 + (input.accel && G.mode === 'race' ? 300 : 0), Math.min(1, dt * 12));
  if (G.mode === 'countdown') G.rpm = input.accel ? 11000 + Math.random() * 600 : 4500;
  $('hud-gear').textContent = kmh < 2 && G.mode !== 'race' ? 'N' : gear;
  $('rpm-bar').style.width = (clamp((G.rpm - 4000) / 8500, 0, 1) * 100).toFixed(1) + '%';
  $('hud-pos').textContent = G.rank;
  // 奥の手の車が迫っている時は、縮小図の上に矢印
  const atk = G.racers.find((r) => r.attack > 0);
  $('atk').classList.toggle('on', !!atk && G.mode === 'race');
  if (atk) $('atk').textContent = tr('atk', { n: atk.team.name, m: Math.max(0, P.s - atk.s).toFixed(0) });
  // トップの時は後続との差を出し、迫ってきたら知らせる
  const behind = G.order && G.rank === 1 && !P.finished ? G.order[1] : null;
  $('row-behind').hidden = !behind;
  if (behind) {
    const gapM = P.s - behind.s;
    $('hud-behind').textContent = '+' + timeGap(P, behind).toFixed(1);
    G.warnT = (G.warnT || 0) - dt;
    if (gapM < 25 && G.warnT <= 0 && G.mode === 'race') {
      showAlert(tr('behindAlert'), '', 900);
      G.warnT = 6;
    }
  }
  $('hud-time').textContent = fmt(P.finished ? P.time : G.raceT);
  const remain = Math.max(0, G.goalS - P.s);
  $('hud-remain').textContent = (remain / 1000).toFixed(1);
  // 次の出口・JCT
  const nxt = G.course.marks.find((m) => m.s > P.s + 5);
  if (nxt) {
    $('hud-next').textContent = nm(nxt.name);
    $('hud-nextd').textContent = ((nxt.s - P.s) / 1000).toFixed(1) + 'km';
  }
  $('boost').classList.toggle('on', G.boost > 0.005 && G.mode === 'race');
  // チーム無線 (脚質を見抜く手がかり)
  if (G.mode === 'race' && !P.finished) {
    G.radioT -= dt;
    if (G.ers <= 0.001 && G.ersEmptyAt == null) G.ersEmptyAt = G.goalS - P.s;
    if (G.radioT <= 0) {
      let msg;
      if (G.ers >= G.M.ers - 0.001 && G.fit !== 'ahead') msg = tr('rFull');
      else if (G.fit === 'ahead') msg = tr('rAhead');
      else if (G.fit === 'fit') msg = tr('rFit');
      else msg = tr('rBehind');
      if (msg !== G.lastRadio || G.radioT < -20) {
        const el = $('radio');
        $('radio-msg').textContent = msg;
        el.classList.add('show');
        setTimeout(() => el.classList.remove('show'), 4500);
        G.lastRadio = msg;
        G.radioT = 14;
      }
    }
  }
  // ERS ゲージと先頭の重圧
  $('ers-bar').style.width = ((G.ers / G.M.ers) * 100).toFixed(1) + '%';
  $('ers-cap').style.width = (G.M.ers / 1.6 * 100).toFixed(0) + '%';
  $('ersbox').classList.toggle('on', G.ersOn);
  $('ersbox').classList.toggle('empty', G.ers <= 0.001);
  $('pen').classList.toggle('on', G.penalty > 0);
  if (G.penalty > 0) $('pen-t').textContent = Math.ceil(G.penalty);
  // 仕掛けどころの声かけ
  const left = G.goalS - P.s;
  for (const [d, msg] of [[3000, tr('call3')], [1500, tr('call15')], [600, tr('call06')]]) {
    if (G.mode === 'race' && left < d && !G.calls.has(d)) {
      G.calls.add(d);
      G.annQ.unshift({ text: msg, t: 3 });
    }
  }
  $('boost-v').textContent = '+' + Math.round(G.boost * VMAX * KMH);
  $('slip').classList.toggle('on', G.slip > 0.15);
  hudT -= dt;
  if (hudT <= 0) {
    hudT = 0.25;
    updateTower();
    drawMinimap();
  }
  // 区間テロップ
  const secs = G.course.sections;
  let si = -1;
  for (let i = 0; i < secs.length; i++) if (secs[i].s <= P.s + 30) si = i;
  if (si !== G.sectionIdx) {
    if (G.sectionIdx !== -1 || si > 0) {
      const sc = secs[si];
      if (sc) showTelop(nm(sc.main), nm(sc.sub), I18N.ja ? sc.en : '');
    }
    G.sectionIdx = si;
  }
  // 沿道の名所のお知らせ。いちばん近づく所がトンネルの中なら、近いほうのトンネルの出入口で出す
  for (const L of G.course.landmarks) {
    if (!L.spot || G.spots.has(L.name)) continue;
    const s = spotS(L);
    if (s == null || P.s < s - 700 || P.s > s) continue;
    G.spots.add(L.name);
    const q = G.course.at(P.s);
    if (Math.hypot(L.x - q.x, L.z - q.z) > (L.spotRange || 1200)) continue;
    G.annQ.push({ L, s, t: 2.0 });
  }
  // お知らせは重ならないよう順番に出す。名所は通り過ぎてしまったら出さない
  G.annT -= dt;
  if (G.annT <= 0) {
    const el = $('announce');
    let a = G.annQ.shift();
    // 名前が空の名所 (日本語以外では寺・神社・霊園) は出さない
    while (a && a.L && (P.s > a.s + 700 || !nm(a.L.spot))) a = G.annQ.shift();
    if (a) {
      let text = a.text;
      if (a.L) {
        // 見える方向 (左手・右手・正面) は道路の向きから決める
        const q = G.course.at(P.s);
        const dx = a.L.x - q.x, dz = a.L.z - q.z;
        const ang = Math.atan2(dx * q.lx + dz * q.lz, dx * q.tx + dz * q.tz) * 180 / Math.PI;
        text = tr(Math.abs(ang) < 20 ? 'ahead' : ang > 0 ? 'left' : 'right', { s: nm(a.L.spot) });
      }
      el.textContent = text;
      el.classList.add('show');
      G.annT = a.t;
    } else if (el.classList.contains('show')) {
      el.classList.remove('show');
    }
  }
  // 画面効果
  const sp = P.v / VMAX;
  $('speedlines').style.opacity = clamp((sp - 0.45) * 1.6 + G.boost * 2 + (G.ersOn ? 0.35 : 0), 0, 0.95).toFixed(2);
  $('speedlines').style.transform = `rotate(${(Math.random() * 3).toFixed(1)}deg) scale(${(1 + Math.random() * 0.04).toFixed(3)})`;
  G.flash *= Math.exp(-dt * 7);
  G.red *= Math.exp(-dt * 3);
  $('flash').style.opacity = G.flash.toFixed(3);
  $('redv').style.opacity = G.red.toFixed(3);
  $('tunnelfade').style.opacity = (G.tunnel * 0.25).toFixed(3);
  return { kmh, gear, rpmK };
}

// 名所のお知らせを出す地点 (トンネルの中なら出入口のうち近いほう。遠すぎるなら出さない)
function spotS(L) {
  if (L.annS !== undefined) return L.annS;
  const tn = G.course.inTunnel(L.s);
  let s = L.s;
  if (tn) {
    s = L.s - tn[0] < tn[1] - L.s ? tn[0] - 20 : tn[1] + 120;
    if (Math.abs(s - L.s) > 900) s = null;
  }
  L.annS = s;
  return s;
}

// ---------------- ループ ----------------
let last = performance.now();
function frame(now, noRender) {
  if (noRender === undefined) requestAnimationFrame(frame);
  let dt = clamp((now - last) / 1000, 0, 0.05);
  last = now;
  if (!G) { renderer.clear(); return; }
  if (G.mode === 'paused') { render(); return; }
  if (G.slowmo > 0) { G.slowmo -= dt; dt *= 0.35; }
  G.dt = dt;
  G.t += dt;
  if (G.mode === 'countdown') updateCountdown(dt);
  if (G.mode === 'race' || G.mode === 'result') G.raceT += dt;
  // 物理は細かく刻む
  const n = 2;
  for (let i = 0; i < n; i++) {
    updatePlayer(dt / n);
    updateAI(dt / n);
    collide();
  }
  recordPassing();
  updateRanks();
  updateAttack(dt);
  updateWall(dt);
  if (G.mode === 'race') checkFinish();
  const P = G.player;
  // トンネルの暗さ
  const inT = G.course.inTunnel(P.s + 5) ? 1 : 0;
  G.tunnel = lerp(G.tunnel, inT, Math.min(1, dt * 3));
  const cam = updateCamera(dt);
  placeCars(dt);
  G.traffic.update(dt, P.s);
  G.world.update(P.s, camera.position, G.t);
  G.effects.update(dt);
  // スピン中のタイヤスモーク
  if (Math.abs(P.spin) > 0.2 && P.v > 10 && Math.random() < 0.5) G.effects.puff(worldPos(P, 0.3, 2.5, (Math.random() - 0.5) * 1.6), carVel(P), 1.5);
  const h = updateHUD(dt);
  G.cockpit.update(dt, {
    steer: G.steer + P.spin * 0.6, wheelSpin: P.v / 0.36, gear: h.kmh < 2 && G.mode !== 'race' ? 'N' : h.gear,
    kmh: h.kmh, pos: G.rank, rpmK: clamp((G.rpm - 5500) / 7000, 0, 1),
    shake: { x: cam.sx * 0.6, y: cam.sy * 0.6 }, roll: G.roll * 0.3, dark: G.tunnel,
  });
  // 音
  const racing = G.mode === 'race' || G.mode === 'countdown';
  if (G.mode === 'result') {
    // 結果画面では音を止めたまま (ここで鳴らし直さない)
    if (!noRender) render();
    return;
  }
  Sound.engine(G.rpm, (input.accel && racing) ? 1 : 0.15, P.v / VMAX, true);
  Sound.skid(G.skid || 0);
  Sound.scrape(G.scraping > 0 ? 1 : 0);
  let nearest = null, nd = 1e9;
  for (const r of G.racers) {
    if (r.player) continue;
    const d = Math.hypot(r.s - P.s, (r.x - P.x) * 2);
    if (d < nd) { nd = d; nearest = r; }
  }
  if (nearest) Sound.rival(nd, nearest.v, nearest.v - P.v, (P.x - nearest.x) * 0.5);
  if (!noRender) render();
}

function render() {
  renderer.clear();
  // web-only:start
  // デバッグ: 外から見るカメラ (dbg.freeCam = [x, y, z, 見る先 x, y, z])
  if (DEBUG && window.dbg?.freeCam) {
    const f = window.dbg.freeCam;
    camera.position.set(f[0], f[1], f[2]);
    camera.lookAt(f[3], f[4], f[5]);
    renderer.render(G.scene, camera);
    return;
  }
  // web-only:end
  renderer.render(G.scene, camera);
  renderer.clearDepth();
  renderer.render(G.cockpit.scene, G.cockpit.camera);
}

// ---------------- 起動 ----------------
// web-only:start
// ?debug を付けると、テスト用にシミュレーションを外から進められる
if (DEBUG) {
  window.dbg = {
    get G() { return G; },
    input,
    warp(s) { G.player.s = s; G.racers.forEach((r, i) => { if (!r.player) r.s = s + 30 + i * 9; }); },
    step(sec, fps = 30) {
      const n = Math.round(sec * fps);
      for (let i = 0; i < n; i++) { const t = performance.now(); last = t - 1000 / fps; frame(t, i < n - 1); }
    },
  };
}
// web-only:end
// 言語 (トップ画面の 日本語 / English)
const langSel = $('lang-sel');
for (const l of LANGS) langSel.add(new Option(I18N.labels[l], l));
langSel.addEventListener('change', () => I18N.set(langSel.value));
I18N.onChange(() => { if (screen) showScreen(screen); });
I18N.apply();
resize();
showScreen('top');
requestAnimationFrame(frame);
// 言語のファイルを読み終わったら、画面の文を入れ直す
I18N.ready.then(() => { I18N.apply(); if (screen) showScreen(screen); });
