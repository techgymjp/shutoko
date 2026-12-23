// 画面の言語。端末の言語で自動的に選び、トップ画面で切り替えて保存する
// 文は js/lang/<言語>.js に言語ごとに分けてある。ない文は英語 → 日本語の順に代わりを出す
import JA from './lang/ja.js';
import EN from './lang/en.js';

// 表示順 (トップ画面の言語メニュー)
export const LANGS = ['ja', 'en', 'es', 'pt', 'de', 'fr', 'it', 'ko', 'zh-TW', 'id', 'ru', 'vi', 'tr', 'th', 'ar'];
const LABELS = {
  ja: '日本語', en: 'English', es: 'Español', pt: 'Português', de: 'Deutsch', fr: 'Français', it: 'Italiano', ko: '한국어',
  'zh-TW': '繁體中文', id: 'Bahasa Indonesia', ru: 'Русский', vi: 'Tiếng Việt', tr: 'Türkçe', th: 'ไทย', ar: 'العربية',
};
const RTL = new Set(['ar']);

// 端末の言語 → 対応する言語 (なければ英語)
function detect() {
  for (const raw of navigator.languages?.length ? navigator.languages : [navigator.language || '']) {
    const l = String(raw).toLowerCase();
    if (l.startsWith('zh')) return 'zh-TW';
    const base = l.split(/[-_]/)[0] === 'in' ? 'id' : l.split(/[-_]/)[0];
    if (LANGS.includes(base)) return base;
  }
  return 'en';
}

let lang = '';
try { lang = localStorage.getItem('shutoko.lang') || ''; } catch { /* 保存できない端末 */ }
if (!LANGS.includes(lang)) lang = detect();

const packs = { ja: JA, en: EN };
async function load(l) {
  if (!packs[l]) packs[l] = (await import(`./lang/${l}.js`)).default;
  return packs[l];
}
// 選んだ言語のファイルを読み終わるまでは英語 (日本語なら日本語) で代わりをする。
// 読み終わったら ready が終わる (古い WebView のためにトップレベルの await は使わない)
let P = packs[lang] || EN;
const ready = load(lang).then((p) => { P = p; }, () => { lang = 'en'; P = EN; });

const listeners = [];
const jaHtml = new Map(); // 要素 → 最初に HTML に書いてある日本語
const jaAria = new Map();

export const I18N = {
  ready,
  get lang() { return lang; },
  get ja() { return lang === 'ja'; },
  get rtl() { return RTL.has(lang); },
  labels: LABELS,
  async set(l) {
    if (l === lang || !LANGS.includes(l)) return;
    P = await load(l);
    lang = l;
    try { localStorage.setItem('shutoko.lang', l); } catch { /* 保存できなくても切り替えはできる */ }
    I18N.apply();
    for (const f of listeners) f(l);
  },
  onChange(f) { listeners.push(f); },
  // t('record', { r: 3, w: 1 })
  t(key, vars = {}) {
    let s = P.txt?.[key] ?? (lang === 'ja' ? null : EN.txt[key]) ?? JA.txt[key] ?? key;
    for (const k in vars) s = s.split('{' + k + '}').join(vars[k]);
    return s;
  },
  // 順位 (日本語「3位」/ 英語「3rd」…)
  pos(n) { return (P.pos || EN.pos)(n); },
  // 結果画面の大きな数字の横に付ける字 (「位」/「rd」…)
  posUnit(n) { return (P.posUnit || EN.posUnit)(n); },
  // コースのデータ (日本語) → 今の言語。ない文字列は英語 → 日本語。'' は「出さない」
  name(s) {
    if (!s || lang === 'ja') return s;
    return P.names?.[s] ?? EN.names[s] ?? s;
  },
  apply() {
    const html = document.documentElement;
    html.lang = lang;
    // アラビア語は右から左。ただしレース画面 (計器・ハンドルとアクセルのボタン・コースの図) は左右を入れ替えない。
    // メニューの画面と、レース中に出る文 (無線・案内・テロップ・お知らせ) だけを右から左にする
    const dir = RTL.has(lang) ? 'rtl' : 'ltr';
    html.dir = 'ltr';
    for (const el of document.querySelectorAll('.screen, .overlay, #toast, #radio-msg, #announce, #telop-main, #telop-sub, #alert, #grid-msg, #pen, #atk')) el.dir = dir;
    for (const el of document.querySelectorAll('[data-i18n]')) {
      if (!jaHtml.has(el)) jaHtml.set(el, el.innerHTML);
      const k = el.dataset.i18n;
      el.innerHTML = lang === 'ja' ? jaHtml.get(el) : P.html?.[k] ?? EN.html[k] ?? jaHtml.get(el);
    }
    for (const el of document.querySelectorAll('[data-i18n-aria]')) {
      if (!jaAria.has(el)) jaAria.set(el, el.getAttribute('aria-label'));
      const k = el.dataset.i18nAria;
      el.setAttribute('aria-label', lang === 'ja' ? jaAria.get(el) : P.aria?.[k] ?? EN.aria[k]);
    }
    const sel = document.getElementById('lang-sel');
    if (sel) sel.value = lang;
    document.title = P.title || EN.title;
  },
};
