// Google Play のスクリーンショットの元になるゲーム画面を、言語ごとに撮る (1920×1080 前後の PNG)
// リポジトリの直下を http://localhost:8123/ で配信してから: node scripts/store-l10n/capture.js [locale...]
// 出力: $RAW (既定は /tmp/shutoko-raw)/<locale>/1.png 〜 6.png。gen.js がキャプションを付けて docs/store/play に書き出す
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path'), os = require('os');
const RAW = process.env.RAW || path.join(os.tmpdir(), 'shutoko-raw');
const URL = 'http://localhost:8123/index.html';
// ストアの locale → ゲームの言語
const LANG = {
  'ja-JP': 'ja', 'en-US': 'en', 'es-419': 'es', 'pt-BR': 'pt', 'de-DE': 'de', 'fr-FR': 'fr', 'it-IT': 'it', 'ko-KR': 'ko',
  'zh-TW': 'zh-TW', id: 'id', 'ru-RU': 'ru', vi: 'vi', 'tr-TR': 'tr', th: 'th', ar: 'ar',
};
// [番号, 時間帯, コース番号, 開始位置 (数値 or 名所), 名所の案内を出す]
const SCENES = [
  [1, 'night', 16, 2350, false], // 夜のレインボーブリッジ
  [2, 'day', 1, '国立競技場', true], // 国立競技場と名所の案内
  [3, 'dusk', 4, 3750, false], // 夕暮れの東京タワー
  [4, 'day', 3, 1250, false], // 昼のレインボーブリッジと前を走る集団
];
const VIEW = { viewport: { width: 900, height: 506 }, deviceScaleFactor: 1920 / 900, isMobile: true, hasTouch: true };

async function newPage(b, lang, app) {
  const p = await b.newPage(VIEW);
  p.on('pageerror', (e) => console.log('PAGEERR ' + e.message));
  await p.addInitScript(([lang, app]) => {
    localStorage.setItem('shutoko.lang', lang);
    if (!app) return;
    // アプリ版の見た目 (広告まわりは何もしない作り物)
    const ok = () => Promise.resolve({});
    window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android', Plugins: {
      AdMob: { initialize: ok, requestConsentInfo: () => Promise.resolve({ status: 'NOT_REQUIRED', canRequestAds: true }), addListener: ok,
        prepareInterstitial: ok, prepareRewardVideoAd: ok, showBanner: ok, hideBanner: ok, resumeBanner: ok },
      App: { addListener: () => {} }, Share: {} } };
    // 1 番を完走済み (2 番まで開いている)
    localStorage.setItem('shutoko.cleared', JSON.stringify(['takaido-yoga']));
  }, [lang, app]);
  return p;
}

async function scene(b, lang, file, [, theme, card, pos, ann]) {
  const p = await newPage(b, lang, false);
  await p.goto(URL + '?debug'); await p.waitForTimeout(1500);
  await p.click('#btn-play'); await p.click(`#themes button[data-t="${theme}"]`);
  await p.click(`.course-card:nth-child(${card})`); await p.evaluate(() => document.getElementById('btn-start').click());
  await p.waitForTimeout(500);
  await p.evaluate(async ([pos, ann]) => {
    const { I18N } = await import('/js/i18n.js');
    const G = dbg.G;
    dbg.input.accel = true; dbg.step(12, 20);
    let s = pos, L = null;
    if (typeof pos === 'string') { L = G.course.landmarks.find((l) => l.name === pos); s = L.s - 260; }
    G.player.s = s;
    const ai = G.racers.filter((r) => !r.player);
    const ahead = [[30, -2.6], [44, 2.5], [62, 0], [80, -2.4], [98, 2.4]];
    ai.forEach((r, i) => {
      if (i < ahead.length) { r.s = s + ahead[i][0]; r.x = ahead[i][1]; }
      else { r.s = s - 25 - (i - ahead.length) * 14; r.x = (i % 2 ? 2.4 : -2.4); }
      r.laneT = r.x; r.v = G.player.v; r.laneTimer = 99;
    });
    G.player.x = 0;
    for (let k = 0; k < 20; k++) G.world.update(G.player.s, G.world.sky.position, 0);
    dbg.step(5, 20);
    document.getElementById('telop').className = 'hide';
    document.getElementById('grid-msg').classList.remove('show');
    const el = document.getElementById('announce');
    el.classList.remove('show');
    G.annQ.length = 0;
    if (ann && L) { el.textContent = I18N.t('right', { s: I18N.name(L.spot) }); el.classList.add('show'); }
    dbg.step(0.1, 20);
  }, [pos, ann]);
  await p.waitForTimeout(400);
  await p.screenshot({ path: file, timeout: 180000 });
  await p.close();
}

(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const only = process.argv.slice(2);
  for (const [loc, lang] of Object.entries(LANG)) {
    if (only.length && !only.includes(loc)) continue;
    const dir = path.join(RAW, loc);
    fs.mkdirSync(dir, { recursive: true });
    for (const sc of SCENES) await scene(b, lang, path.join(dir, sc[0] + '.png'), sc);
    // 5: トップ画面、6: コースを選ぶ画面 (アプリ版の見た目)
    const p = await newPage(b, lang, true);
    await p.goto(URL); await p.waitForTimeout(1500);
    await p.screenshot({ path: path.join(dir, '5.png') });
    await p.click('#btn-play'); await p.waitForTimeout(300);
    await p.click('.course-card:nth-child(2)'); await p.waitForTimeout(300);
    await p.evaluate(() => { document.getElementById('title').scrollTop = 0; });
    await p.waitForTimeout(300);
    await p.screenshot({ path: path.join(dir, '6.png') });
    await p.close();
    console.log(loc);
  }
  await b.close();
})();
