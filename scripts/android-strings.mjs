// js/lang/*.js の appLabel から Android のアプリ名 (res/values-<言語>/strings.xml) を作る
// node scripts/android-strings.mjs
import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';
const res = path.resolve('android/app/src/main/res');
// js/lang のファイル名 → Android のリソースの言語 (インドネシア語は古い in、台湾は zh-rTW)
const DIR = { en: 'en', es: 'es', pt: 'pt', de: 'de', fr: 'fr', it: 'it', ko: 'ko', 'zh-TW': 'zh-rTW', id: 'in', ru: 'ru', vi: 'vi', tr: 'tr', th: 'th', ar: 'ar' };
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/'/g, "\\'");
for (const [l, d] of Object.entries(DIR)) {
  const f = path.resolve('js/lang', l + '.js');
  if (!fs.existsSync(f)) { console.log('skip', l); continue; }
  const P = (await import(pathToFileURL(f).href)).default;
  const dir = path.join(res, 'values-' + d);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'strings.xml'), `<?xml version='1.0' encoding='utf-8'?>
<resources>
    <string name="app_name">${esc(P.appLabel || P.title)}</string>
    <string name="title_activity_main">${esc(P.title)}</string>
</resources>
`);
  console.log(d, P.appLabel);
}
