// Google Play のストア画像 (15 言語のスクリーンショットとフィーチャーグラフィック) を作る。node scripts/store-l10n/gen.js [locale]
// 先に capture.js でその言語のゲーム画面を撮っておく。それに各言語の見出し (data.json の cap) を付ける
// フィーチャーグラフィックのタイトルは Google Play に登録済みの各言語のタイトル (data.json の title)
// 出力: docs/store/play/<locale>/screenshots/1.jpg 〜 6.jpg (1920×1080)、docs/store/play/<locale>/feature-graphic.png (1024×500)
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path'), os = require('os');
const RAW = process.env.RAW || path.join(os.tmpdir(), 'shutoko-raw');
const STORE = path.join(__dirname, '../../docs/store/') + '/';
const OUT = path.join(__dirname, '../../docs/store/play/') + '/';
const data = JSON.parse(fs.readFileSync(path.join(__dirname, 'data.json')));
const b64 = (f) => 'data:image/png;base64,' + fs.readFileSync(f).toString('base64');
const fontUrl = 'https://fonts.googleapis.com/css2?family=Noto+Sans:wght@800&family=Noto+Sans+JP:wght@800&family=Noto+Sans+KR:wght@800&family=Noto+Sans+TC:wght@800&family=Noto+Sans+Thai:wght@800&family=Noto+Sans+Arabic:wght@800&display=block';
const page = (body, font, rtl) => `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="${fontUrl}">
<style>*{margin:0;box-sizing:border-box}body{font-family:"${font}","Noto Sans",sans-serif;font-weight:800;background:#0b0f16;overflow:hidden}</style></head><body><div dir="${rtl ? 'rtl' : 'ltr'}">${body}</div></body></html>`;
(async () => {
  const b = await chromium.launch();
  const only = process.argv[2];
  for (const [loc, d] of Object.entries(data)) {
    if (only && only !== loc) continue;
    const dir = OUT + loc + '/screenshots/';
    fs.mkdirSync(dir, { recursive: true });
    const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
    for (let i = 0; i < (process.env.FG_ONLY ? 0 : d.cap.length); i++) {
      const img = b64(path.join(RAW, loc, (i + 1) + '.png'));
      await p.setContent(page(`
        <div style="position:absolute;inset:0;background:linear-gradient(180deg,#1a0f2e,#0b0f16)"></div>
        <div style="position:absolute;left:0;right:0;top:0;height:170px;display:flex;align-items:center;justify-content:center;padding:0 60px;
          background:linear-gradient(90deg,#ff2a6a,#ff7a00);color:#fff;font-size:${i === 0 ? 86 : d.cap[i].length > 40 ? 58 : 66}px;line-height:1.15;text-align:center;text-shadow:0 3px 8px rgba(0,0,0,.35)">${d.cap[i]}</div>
        <img src="${img}" style="position:absolute;left:50%;top:190px;transform:translateX(-50%);height:870px;border-radius:18px;box-shadow:0 10px 40px rgba(0,0,0,.6)">`, d.font, d.rtl), { waitUntil: 'networkidle' });
      await p.evaluate(() => document.fonts.ready);
      await p.screenshot({ path: dir + (i + 1) + '.jpg', type: 'jpeg', quality: 90 });
    }
    await p.close();
    // フィーチャーグラフィック (HUD のない夕暮れのレインボーブリッジ。タイトルはコロンの後で改行)
    const f = await b.newPage({ viewport: { width: 1024, height: 500 } });
    const bg = b64(STORE + 'ios/appstore-header-3840x1646.png');
    const side = d.rtl ? 'right' : 'left';
    const m = d.title.match(/^(.+?\s?[:：])\s*(.+)$/);
    const t1 = m ? m[1] : d.title, t2 = m ? m[2] : '';
    await f.setContent(page(`
      <img src="${bg}" style="position:absolute;height:500px;width:1166px;top:0;left:-71px">
      <div style="position:absolute;inset:0;background:linear-gradient(${d.rtl ? 270 : 90}deg,rgba(5,8,16,.88) 0%,rgba(5,8,16,.65) 42%,rgba(5,8,16,0) 72%)"></div>
      <div style="position:absolute;${side}:56px;top:0;bottom:0;width:620px;display:flex;flex-direction:column;justify-content:center;color:#fff;word-break:keep-all;text-shadow:0 4px 14px rgba(0,0,0,.7)">
        <div style="font-size:${t1.length > 18 ? 52 : 64}px;line-height:1.15;white-space:nowrap">${t1}</div>
        ${t2 ? `<div style="font-size:${t2.length > 14 ? 40 : 46}px;line-height:1.25;margin-top:10px;color:#ffd9a0">${t2}</div>` : ''}
        <div style="margin-top:24px;width:120px;height:8px;border-radius:4px;background:linear-gradient(90deg,#ff2a6a,#ff7a00)"></div>
      </div>`, d.font, d.rtl), { waitUntil: 'networkidle' });
    await f.evaluate(() => document.fonts.ready);
    await f.screenshot({ path: OUT + loc + '/feature-graphic.png' });
    await f.close();
    console.log(loc, 'ok');
  }
  await b.close();
})();
