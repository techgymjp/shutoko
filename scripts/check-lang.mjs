// 言語ファイル (js/lang/*.js) の点検: 英語版と同じキーがあるか、{x}・HTML タグ・| の数が合っているか
// node scripts/check-lang.mjs [言語...]
import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';
const dir = path.resolve('js/lang');
const load = async (l) => (await import(pathToFileURL(path.join(dir, l + '.js')).href + '?' + Date.now())).default;
const EN = await load('en');
const langs = process.argv.slice(2).length ? process.argv.slice(2) : fs.readdirSync(dir).map((f) => f.replace(/\.js$/, '')).filter((l) => l !== 'en' && l !== 'ja');
const sig = (s) => [(s.match(/\{\w+\}/g) || []).sort().join(), (s.match(/<\/?[a-z]+[^>]*>/g) || []).map((t) => t.replace(/\s.*?>/, '>')).sort().join(), (s.match(/\|/g) || []).length].join(' / ');
const RELIGIOUS = /\b(god|gods|goddess|heaven|hell|devil|demon|pray|prayer|holy|miracle|bless|angel|sacred|divine|soul)\b/i;
let bad = 0;
for (const l of langs) {
  const P = await load(l);
  const errs = [];
  for (const f of ['label', 'title', 'appLabel']) if (typeof P[f] !== 'string' || !P[f]) errs.push(`${f} がない`);
  for (const f of ['pos', 'posUnit']) if (typeof P[f] !== 'function') errs.push(`${f}() がない`);
  else for (const n of [1, 2, 3, 4, 11, 12, 21]) if (typeof P[f](n) !== 'string') errs.push(`${f}(${n}) が文字列でない`);
  for (const sec of ['html', 'aria', 'txt']) {
    for (const k of Object.keys(EN[sec])) {
      const v = P[sec]?.[k];
      if (typeof v !== 'string' || (!v && EN[sec][k])) { errs.push(`${sec}.${k} がない`); continue; }
      if (sig(v) !== sig(EN[sec][k])) errs.push(`${sec}.${k} の {x}・タグ・| が英語と違う: ${sig(v)} ≠ ${sig(EN[sec][k])}`);
    }
    for (const k of Object.keys(P[sec] || {})) if (!(k in EN[sec])) errs.push(`${sec}.${k} は英語にないキー`);
  }
  for (const k of Object.keys(P.names || {})) if (!(k in EN.names)) errs.push(`names['${k}'] は英語にないキー`);
  const src = fs.readFileSync(path.join(dir, l + '.js'), 'utf8');
  if (!/\/\/ web-only:start\n\s*getApp: .*\n\s*\/\/ web-only:end/.test(src)) errs.push('getApp が // web-only:start と // web-only:end で囲まれていない');
  if (/[ぁ-んァ-ヶ]/.test(Object.values(P.names || {}).join('') + Object.values(P.txt).join('') + Object.values(P.html).join(''))) errs.push('かな (日本語) が残っている');
  const m = JSON.stringify(P).match(RELIGIOUS);
  if (m) errs.push(`宗教を連想させる語?: ${m[0]}`);
  console.log(`${l}: ${errs.length ? errs.length + ' 件' : 'OK'}  (names ${Object.keys(P.names || {}).length}/${Object.keys(EN.names).length})`);
  for (const e of errs) console.log('  - ' + e);
  bad += errs.length;
}
process.exit(bad ? 1 : 0);
