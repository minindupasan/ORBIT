/*
 * Tiny greyscale syntax highlighter for C, C++, Python, Arduino, Makefile and
 * Markdown. Emphasis comes from weight and opacity, never colour.
 */
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const C_KW = new Set(('if else for while do switch case default break continue return goto sizeof typedef struct union enum static const ' +
  'volatile extern inline register signed unsigned void int char short long float double bool true false NULL nullptr class namespace ' +
  'public private protected template typename using new delete this operator auto constexpr virtual override friend explicit').split(' '));
const C_TYPES = /^(u?int(8|16|32|64)_t|size_t|float|double|int|char|void|bool|orbit_\w+_t|orbit_t|uint|String|TwoWire|I2C_HandleTypeDef|i2c_port_t)$/;
const PY_KW = new Set(('def class return if elif else for while in not and or is None True False import from as try except finally raise ' +
  'with pass break continue lambda global nonlocal yield assert del').split(' '));

type Lang = 'c' | 'py' | 'make' | 'md' | 'txt';

export function langOf(path: string): Lang {
  if (/\.(c|h|hpp|cpp|ino)$/.test(path)) return 'c';
  if (/\.py$/.test(path)) return 'py';
  if (/(Makefile|CMakeLists\.txt)$/.test(path)) return 'make';
  if (/\.md$/.test(path)) return 'md';
  return 'txt';
}

const span = (cls: string, s: string) => `<span class="hl-${cls}">${esc(s)}</span>`;

/* returns one HTML string per line */
export function highlight(code: string, lang: Lang): string[] {
  if (lang === 'md') return code.split('\n').map(l =>
    /^#/.test(l) ? span('h', l) : /^\s*[-|]/.test(l) ? span('dim', l) : /^```/.test(l) ? span('com', l) : esc(l).replace(/`([^`]+)`/g, '<span class="hl-kw">`$1`</span>'));
  if (lang === 'txt' || lang === 'make') return code.split('\n').map(l => /^\s*#/.test(l) ? span('com', l) : esc(l));

  const out: string[] = [];
  let line = '';
  let i = 0;
  const n = code.length;
  const push = (s: string) => {
    const parts = s.split('\n');
    for (let k = 0; k < parts.length; k++) { if (k > 0) { out.push(line); line = ''; } line += parts[k]; }
  };
  const wrapMulti = (cls: string, s: string) => s.split('\n').map(p => span(cls, p)).join('\n');

  while (i < n) {
    const ch = code[i], rest = code.slice(i, i + 3);
    // comments
    if (lang === 'c' && code.startsWith('/*', i)) { const e = code.indexOf('*/', i + 2); const j = e < 0 ? n : e + 2; push(wrapMulti('com', code.slice(i, j))); i = j; continue; }
    if (lang === 'c' && code.startsWith('//', i)) { const e = code.indexOf('\n', i); const j = e < 0 ? n : e; push(span('com', code.slice(i, j))); i = j; continue; }
    if (lang === 'py' && ch === '#') { const e = code.indexOf('\n', i); const j = e < 0 ? n : e; push(span('com', code.slice(i, j))); i = j; continue; }
    if (lang === 'py' && (rest === '"""' || rest === "'''")) { const e = code.indexOf(rest, i + 3); const j = e < 0 ? n : e + 3; push(wrapMulti('com', code.slice(i, j))); i = j; continue; }
    // preprocessor
    if (lang === 'c' && ch === '#' && (i === 0 || code[i - 1] === '\n' || /^\s*$/.test(line.replace(/<[^>]+>/g, '')))) {
      const m = /^#\s*\w+/.exec(code.slice(i));
      if (m) { push(span('pp', m[0])); i += m[0].length; continue; }
    }
    // strings
    if (ch === '"' || ch === "'") {
      let j = i + 1;
      while (j < n && code[j] !== ch && code[j] !== '\n') { if (code[j] === '\\') j++; j++; }
      j = Math.min(n, j + 1);
      push(span('str', code.slice(i, j))); i = j; continue;
    }
    // numbers
    const num = /^(0x[0-9a-fA-F]+|\d+\.?\d*(e[+-]?\d+)?f?)\b/.exec(code.slice(i, i + 24));
    if (num && !/[\w.]/.test(code[i - 1] ?? '')) { push(span('num', num[0])); i += num[0].length; continue; }
    // identifiers
    const id = /^[A-Za-z_]\w*/.exec(code.slice(i, i + 64));
    if (id) {
      const w = id[0];
      const kw = lang === 'c' ? C_KW.has(w) : PY_KW.has(w);
      if (kw) push(span('kw', w));
      else if (lang === 'c' && C_TYPES.test(w)) push(span('ty', w));
      else if (/^ORBIT_[A-Z0-9_]+$/.test(w)) push(span('mac', w));
      else if (code[i + w.length] === '(') push(span('fn', w));
      else push(esc(w));
      i += w.length; continue;
    }
    push(esc(ch)); i++;
  }
  out.push(line);
  return out;
}
