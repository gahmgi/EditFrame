// Bold, strikethrough and underline: what one press changes. Pure functions on text; keys.js runs them.
//
// The marks are hidden, so a press goes by what is on the screen: which letters are selected, and which of them look bold. Judging by
// the characters around the selection instead (is there a `**` on each side?) kept leaving bare marks behind - next to a `<u>`, inside a
// longer bold phrase, on a line that already held half a pair. So a line is read the way it is drawn (marks.js), a format is the letters
// it covers, the selection is added to them or taken away, and the marks are written around the result. A result that would not be drawn
// as meant is not applied: no change beats damage.

import { scanLine, scanBlock, isFence, starSides } from "./marks.js";

const MARKS = { bold: ["**", "**"], strike: ["~~", "~~"], underline: ["<u>", "</u>"] };
export const isFormat = (kind) => Object.hasOwn(MARKS, kind);
// Which one goes inside when two cover the same letters. `**` is only bold with a letter next to it, so `<u>` and `~~` stay outside.
const RANK = { italic: 0, bold: 1, strike: 2, underline: 3 };
const TOKEN_RE = /(`+)(?:[^`\n]*?[^`\n])\1(?!`)|\\.|\*\*|~~|<\/?u>/g; // a code span and an escaped character are skipped whole
const WORD = /[\p{L}\p{N}]/u, HANGUL = /[\u3131-\ud7a3]/;
const wordAt = (text, i) => WORD.test(text[i] || "");
// The row of stars around position `i`: [i, i) when there is none.
function starsAt(text, i) {
  let from = i, to = i;
  while (text[from - 1] === "*") from--;
  while (text[to] === "*") to++;
  return [from, to];
}
const LETTER = 0, BLANK = 1, MARK = 2;
// Marks in front of a list or heading marker: `**- milk`, `**  - milk`, `</u>**- milk`. A selection that reached the next line used to
// leave them there.
const LEAD = /^(?:\s*(?:\*\*|~~|<\/?u>))+(?![*~])/;
// The row of stars (or tildes) at `i` when it is no mark { from, to, empty }: three or more are text (`010-****`). But `empty` pairs behind
// a Hangul letter, or behind a format that ends with one, are what the shortcut used to leave when the bold was to end (`**one******`).
function rowAt(text, hidden, i) {
  let from = i, to = i;
  while (text[from - 1] === text[i] && !hidden[from - 1]) from--;
  while (text[to] === text[i] && !hidden[to]) to++;
  if (to - from < 3) return null;
  let before = from - 1, after = to; // the letters on either side, past hidden marks
  while (hidden[before]) before--;
  while (hidden[after]) after++;
  return { from, to, empty: (to - from) % 2 === 0 && HANGUL.test(text[before]) && !/[\w-]/.test(text[after] || "") };
}

// ---------- a line as it is drawn ----------
//   sort     per character: a letter, a mark, or a blank - what a format never ends on (space, picture, sync marker, stray mark)
//   hidden   per character: 1 = a mark that is not on the screen
//   pairs    formats and link brackets { type, from, a, b, to }: marks at [from, a) and [b, to)
//   solids   code, addresses, chips { from, to }: they take a format as a whole or not at all
//   led      where the marks in front of a list marker end, or 0
//   halves   marks of `kind` that pair with nothing { from, to, span? } - what a line broken in two leaves (`**milk`, `milk**`) - or that
//            miss each other by a space (`**milk **`, `buy** milk **now`, `span` = both). They go.
//   strays   those that are as likely text { from, to }: between two words (`2**3`), or behind a word with more to come (`one** two` hides
//            letters or points to a note). They stay on the screen, unless the letters right next to them get the format. `split`: in the
//            middle of a Hangul word, where a selection used to leave them - these go with the letters around them. `row`: they never go.
function readLine(text, kind, scan) {
  const { inline, ops } = scan(text), sort = new Uint8Array(text.length), hidden = new Uint8Array(text.length);
  const pairs = [], solids = [], halves = [], strays = [], lead = LEAD.exec(text)?.[0].length || 0, led = scanBlock(text.slice(lead)) ? lead : 0;
  for (let i = 0; i < text.length; i++) if (/\s/.test(text[i])) sort[i] = BLANK;
  for (const el of inline) {
    if (el.type === "bold") { // markdown reads bold in `1234-****-****-5678` too. Those stars are text here: a press must not take them out
      const [x, y] = starsAt(text, el.from);
      if (y - x > 3 && !wordAt(text, y)) continue;
    }
    if (el.type in RANK || (el.type === "mdlink" && !el.image)) pairs.push({ type: el.type, from: el.from, a: el.hide[0][1], b: el.hide[1][0], to: el.to });
    else if (el.image) sort.fill(BLANK, el.from, el.to);
    else { solids.push(el); sort.fill(LETTER, el.from, el.to); }
  }
  for (const p of pairs) for (const [x, y] of [[p.from, p.a], [p.b, p.to]]) { sort.fill(MARK, x, y); hidden.fill(1, x, y); }
  for (const p of pairs) if (p.type === "bold") { // the single star next to the marks of `***word***`
    for (const [i, on] of [[p.from - 1, -1], [p.a, 1], [p.b - 1, -1], [p.to, 1]]) if (text[i] === "*" && text[i + on] !== "*" && !sort[i]) sort[i] = MARK;
  }
  for (const [x, y] of ops) sort.fill(BLANK, x, y);
  let last = null;
  for (const m of text.matchAll(TOKEN_RE)) {
    const from = m.index, to = from + m[0].length;
    if (m[1] || m[0][0] === "\\" || sort[from] || solids.some((s) => s.from <= from && to <= s.to)) continue;
    if (to <= led) { halves.push({ from, to, lead: true }); continue; }
    if (!MARKS[kind].includes(m[0])) { sort.fill(BLANK, from, to); continue; } // never an end
    const row = kind === "underline" ? null : rowAt(text, hidden, from);
    if (row) { sort.fill(BLANK, row.from, row.to); (row.empty ? halves : strays).push({ ...row, row }); continue; }
    const before = /\S/.test(text[from - 1] || ""), after = /\S/.test(text[to] || "");
    const opens = m[0] === "<u>" || (m[0] !== "</u>" && after && !wordAt(text, from - 1) && !/^[-./]\d/.test(text[from - 1] + text[to])); // not `010-**34`
    const closes = m[0] === "</u>" || (m[0] !== "<u>" && before && !wordAt(text, to));
    const h = { from, to, way: opens === closes ? 0 : opens ? 1 : -1, loose: !before && !after };
    if (last && ((last.way > 0 && h.loose) || (last.loose && h.way < 0) || (last.way < 0 && h.way > 0 && /^\s.*\s$/.test(text.slice(last.to, from))))) {
      if (last.way <= 0) halves.push(last);
      last.span = h.span = [last.from, to];
    }
    if (h.span || h.way > 0 || (h.way && (kind === "underline" || !text.slice(to).trim()))) halves.push(h);
    else sort.fill(BLANK, from, to);
    h.split = kind === "bold" && !h.way && /[\u3131-\ud7a3]{2}$/.test(text.slice(0, from)) && HANGUL.test(text[to]);
    if (!h.span && !h.loose && sort[from] === BLANK) strays.push(h);
    last = h;
  }
  for (const h of halves) sort.fill(MARK, h.from, h.to);
  return { text, kind, sort, hidden, pairs, solids, led, halves, strays };
}
const onlyMarks = (line, x, y) => x <= y && line.sort.subarray(x, y).every((v) => v === MARK);
const within = (ranges, i) => ranges.some(([x, y]) => x <= i && i < y);

// [a, b) without the blanks and marks at its ends.
function trim({ sort }, a, b) {
  while (a < b && sort[a]) a++;
  while (b > a && sort[b - 1]) b--;
  return [a, b];
}

// Where the marks of `line.kind` can go around the letters [from, to), once `gone` (ranges) is taken out: the ranges they would cover.
//   - Next to letters, and for bold not next to signs that keep stars from being marks (marks.js starSides): `one, **two**`, not
//     `one**, two**`.
//   - Never across another format - `<u>one [two</u> three]` is cut at the `</u>` - or across marks that are text (`stay`). Right behind
//     those it starts at a letter: in one row nobody could tell which are which.
function place(line, from, to, gone, stay) {
  const { text, kind, sort } = line, others = line.pairs.filter((p) => p.type !== kind), off = new Uint8Array(text.length), at = [];
  for (const [x, y] of gone) off.fill(1, x, y);
  let left = ""; // the line without them, and where each position is in it
  for (let i = 0; i <= text.length; i++) { at.push(left.length); if (i < text.length && !off[i]) left += text[i]; }
  const fits = (i, side, t = left) => kind !== "bold" || starSides(t, ...starsAt(t, at[i]))[side];
  const around = (x, y) => {
    let [a, b] = trim(line, x, y);
    while (b > a && (sort[b - 1] || !fits(b, "closes"))) b--;
    const closed = left.slice(0, at[b]) + "**" + left.slice(at[b]);
    for (let behind = false; a < b; a++) {
      behind = !/\s/.test(text[a]) && (behind || stay.some((h) => h.to === a));
      if (!sort[a] && !(behind && !wordAt(text, a)) && fits(a, "opens", closed)) break;
    }
    if (a >= b) return [];
    const h = stay.find((h) => a < h.to && h.from < b);
    if (h) return [...around(a, h.from), ...around(h.to, b)];
    for (let q; (q = others.find((o) => (a <= o.from && o.a <= b) !== (a <= o.b && o.to <= b)));) {
      const closes = a <= q.b && q.to <= b;
      if (closes && onlyMarks(line, q.a, a) && fits(q.from, "opens")) a = q.from; // its other mark is right outside: take it in
      else if (!closes && onlyMarks(line, b, q.b) && fits(q.to, "closes")) b = q.to; // but not in `~~100~~200`
      else return [...around(a, closes ? q.b : q.from), ...around(closes ? q.to : q.a, b)];
    }
    for (let q; (q = others.find((o) => RANK[o.type] < RANK[kind] && o.a === a && o.b === b));) { a = q.from; b = q.to; }
    return [[a, b]];
  };
  return around(from, to);
}

// `**one**~~**two**~~` without the `~~` is one bold piece: the marks that meet once [x, y) is gone go too - `****` is not a mark in
// markdown - unless one of `puts` comes in between.
function meeting(pairs, [x, y], puts = []) {
  const p = pairs.find((p) => isFormat(p.type) && p.to === x), q = p && pairs.find((q) => q.type === p.type && q.from === y);
  if (!q || puts.some((put) => p.b <= put.from && put.from <= q.a)) return [];
  return [[p.b, p.to], [q.from, q.a], ...meeting(pairs, [p.b, q.a], puts)];
}

// Everything on the screen: each visible character with the formats, links and chips it is part of. `covered` gives the ranges of `kind`.
// A single star is left out: `***word***` is right, and drawn with one star left over.
function look(line, kind, covered, gone = []) {
  const { text, sort } = line, seen = (i) => i >= 0 && i < text.length && !line.hidden[i] && !within(gone, i);
  const rest = line.pairs.filter((p) => p.type !== kind && p.type !== "italic");
  let out = "";
  for (let i = 0; i < text.length; i++) {
    if (!seen(i) || (text[i] === "*" && !(text[i - 1] === "*" && seen(i - 1)) && !(text[i + 1] === "*" && seen(i + 1)))) continue;
    out += text[i];
    if (sort[i] === BLANK) continue;
    if (within(covered, i)) out += "\u0001";
    for (const p of rest) if (p.a <= i && i < p.b) out += p.type;
    if (line.solids.some((s) => s.from <= i && i < s.to)) out += "\u0002";
  }
  return out;
}
const inner = (pairs) => pairs.map((p) => [p.a, p.b]);
const ends = (pairs) => pairs.flatMap((p) => [[p.from, p.a], [p.b, p.to]]);
const whole = (list) => list.map((h) => [h.from, h.to]);
const cut = ([from, to]) => ({ from, to, insert: "" });
const inOrder = (edits) => edits.sort((p, q) => p.from - q.from || p.to - q.to);
const applied = (text, edits) => edits.reduceRight((t, e) => t.slice(0, e.from) + e.insert + t.slice(e.to), text);
// Where a position is after the edits. side < 0: in front of what is put in there.
const moved = (edits, pos, side) => edits.reduce((p, e) => p + (e.to < pos || (e.to === pos && (side > 0 || e.from < pos)) ? e.insert.length - (e.to - e.from) : 0), pos);

// The edits that give the letters [s, e) of a line the format, or take it from them. null: it cannot be done.
function reformat(line, kind, s, e, on, scan) {
  const [open, close] = MARKS[kind], own = line.pairs.filter((p) => p.type === kind), others = line.pairs.filter((p) => p.type !== kind);
  const hit = own.filter((p) => (p.a < e && s < p.b) || (on && (onlyMarks(line, p.to, s) || onlyMarks(line, e, p.from))));
  const wanted = on ? [[Math.min(s, ...hit.map((p) => p.a)), Math.max(e, ...hit.map((p) => p.b))]] : hit.flatMap((p) => [[p.a, s], [e, p.b]]);
  const { halves, strays } = line, beside = (h) => onlyMarks(line, h.to, s) || onlyMarks(line, e, h.from);
  const inside = ({ from, to, span = [from, to] }) => span[0] < e && s < span[1];
  const split = on ? strays.filter((h) => h.split) : [];
  const near = [...halves.filter((h) => h.lead || inside(h) || beside(h)), ...strays.filter((h) => h.way && beside(h)), ...split.filter(inside)];
  // Halves next to the selection go. `one**[two]` uses what is there. When one further away spoils the result (`**one [two]`), all of them go.
  for (const drop of [near, on ? strays.filter((h) => !h.row && beside(h)) : [], [...new Set([...near, ...halves, ...split])]]) {
    const gone = [...ends(hit), ...whole(drop)], stay = strays.filter((h) => !drop.includes(h));
    const ranges = wanted.flatMap(([x, y]) => place(line, x, y, gone, stay));
    if (on && !ranges.length) return null;
    const puts = ranges.flatMap(([x, y]) => [{ from: x, to: x, insert: open }, { from: y, to: y, insert: close }]);
    const cuts = gone.filter(([x, y]) => { // a mark that would come back in the same place stays
      const k = puts.findIndex((p) => (p.from === x || p.from === y) && p.insert === line.text.slice(x, y));
      if (k >= 0) puts.splice(k, 1);
      return k < 0;
    });
    cuts.push(...cuts.flatMap((c) => meeting(others, c, puts)));
    const edits = inOrder([...cuts.map(cut), ...puts]), after = readLine(applied(line.text, edits), kind, scan);
    const kept = [...ranges, ...inner(own.filter((p) => !hit.includes(p)))];
    if (look(line, kind, kept, gone) === look(after, kind, inner(after.pairs.filter((p) => p.type === kind)))) return edits;
  }
  return null;
}

// Bold, strikethrough or underline for a selection.
//   - It is on the letters: what else is selected (blanks and line breaks at the ends, hidden marks) does not matter. A triple click or
//     Shift+Down ends at the start of the next line, and `**word **` is not bold in markdown.
//   - Letters that all have the format lose it; otherwise all of them get it.
//   - Inline marks never cover several lines, so each line is formatted on its own, past its marker (`- [ ] `, `## `).
//   - A half mark on the line is made whole or goes.
//
//   content(text, at, to)  where the line's own text starts (`to` = end of the selection in the line)
//   skip(at)               lines that cannot carry the marks (code, rules, tables), by where they start
//   lone(at)               lines that are left alone when others are selected with them (headings)
//
// Returns { edits: [{ from, to, insert }], from, to } - the edits in order and the selection afterwards, on the letters - or null
// when nothing may change.
export function formatEdits(text, from, to, kind, { scan = scanLine, content = () => 0, skip = () => false, lone = () => false } = {}) {
  let parts = [];
  to = Math.min(to, text.length);
  for (let at = from ? text.lastIndexOf("\n", from - 1) + 1 : 0, end; at <= to; at = end + 1) {
    end = text.indexOf("\n", at);
    if (end === -1) end = text.length;
    if (skip(at)) continue;
    const line = readLine(text.slice(at, end), kind, scan), start = line.led + content(line.text.slice(line.led), at, to - at - line.led);
    let a = Math.max(from - at, start), b = Math.min(to, end) - at;
    for (const s of line.solids) if (a < s.to && s.from < b) { a = Math.min(a, s.from); b = Math.max(b, s.to); }
    [a, b] = trim(line, a, b);
    for (const p of line.pairs) { // stars next to stars (`*one **two***`) are hard to tell apart: italics are not cut either
      if (p.type === "italic" && a < p.b && p.a < b && (a < p.a) !== (p.b < b)) { a = Math.min(a, p.from); b = Math.max(b, p.to); }
    }
    if (!/[^\s*~_]/.test(line.text.slice(a, b).replace(/<\/?u>|<!--.*?-->/g, ""))) continue; // nothing but marks
    const own = inner(line.pairs.filter((p) => p.type === kind));
    let i = a;
    while (i < b && (line.sort[i] !== LETTER || within(own, i))) i++;
    parts.push({ line, at, a, b, full: i === b });
  }
  if (parts.length > 1) parts = parts.filter((p) => !lone(p.at));
  const run = (p, on) => reformat(p.line, kind, p.a, p.b, on, scan);
  let each = parts.map((p) => (p.full ? [] : run(p, true))); // []: it has the format as far as it can, null: it cannot take it
  if (!each.some((e) => e?.length)) each = parts.map((p, i) => each[i] && run(p, false));
  const edits = parts.flatMap((p, i) => (each[i] || []).map((e) => ({ from: p.at + e.from, to: p.at + e.to, insert: e.insert })));
  if (!edits.length) return null;
  const head = parts[0], tail = parts[parts.length - 1];
  return { edits, from: moved(edits, head.at + head.a, 1), to: moved(edits, tail.at + tail.b, -1) };
}

// ---------- a caret inside a format ----------
// A format is also opened with nothing selected and typed into: `**|**`. The closing mark then sits right behind the caret, and the
// keys that end the writing must not leave it there.
const letters = (s) => s.replace(/\*\*|~~|<\/?u>/g, "").trim(); // what is there to read besides the marks

// The formats open at offset `at` of a line, outermost first: [{ open, close, from, to }] - where the opening mark starts, and where the
// closing one does (-1: never closed). The drawn elements are not enough: `**|**` and `**word |**` are not bold yet, but count here.
function openMarks(text, at) {
  return marksOf(text, at).filter((p) => p.from + p.open.length <= at && (at <= p.to || p.to < 0)).sort((a, b) => a.from - b.from);
}
// All formats of a line, for a caret at `at`: a mark that touches the caret counts whatever is on its other side, but not one written right
// behind a word (`one**| two`, that is text).
function marksOf(text, at) {
  const open = [], pairs = [];
  for (const m of text.matchAll(TOKEN_RE)) {
    const t = m[0], from = m.index, end = from + t.length;
    if (m[1] || t[0] === "\\") continue;
    const prev = text[from - 1] || "", next = text[end] || "", glued = t !== "<u>" && wordAt(text, from - 1);
    const sides = t === "**" && prev !== "*" && next !== "*" ? starSides(text, from, end) : { opens: /\S/.test(next), closes: /\S/.test(prev) };
    const opens = t === "<u>" || (t !== "</u>" && ((end === at && !glued) || sides.opens));
    const k = open.findLastIndex((o) => o.close === t);
    const closes = t === "</u>" || (t !== "<u>" && (from === at || sides.closes || (sides.ends && open[k]?.starts)));
    if (closes && k >= 0) pairs.push({ ...open.splice(k)[0], to: from });
    else if (opens) open.push({ open: t, close: t === "<u>" ? "</u>" : t, from, glued, starts: sides.starts });
  }
  return [...pairs, ...open.filter((o) => !o.glued).map((o) => ({ ...o, to: -1 }))];
}

// Bold, underline or strikethrough with nothing selected. Returns { edits, at }, `at` being the caret afterwards, or null when nothing
// may change.
//   - At the end of the format: it is over, and the caret steps out behind the mark (another pair there gave `**word****`). A space
//     typed last goes out with it - `**word **` is not bold. A format never closed (`**word|`) is closed. Right behind it the key steps
//     back in.
//   - Anywhere else inside: the format comes off.
//   - In the middle of a word: the word.
//   - Else an empty pair to type into.
export function caretFormat(text, at, kind, scan = scanLine) {
  const [open, close] = MARKS[kind], n = open.length, c = close.length;
  const has = (p) => openMarks(text, p).findLast((m) => m.open === open);
  const m = has(at), word = text.slice(0, at).trimEnd().length;
  if (m && m.to < 0 && letters(text.slice(m.from, at)) && !text.slice(m.from + n, at).includes(open)) {
    return { edits: [{ from: word, to: word, insert: close }], at: at + c };
  }
  if (m && m.to >= 0) {
    if (letters(text.slice(at, m.to)) || !letters(text.slice(m.from, at))) {
      const { pairs } = readLine(text, kind, scan), marks = [[m.from, m.from + n], [m.to, m.to + c]];
      const edits = inOrder([...marks, ...marks.flatMap((x) => meeting(pairs, x))].map(cut));
      return { edits, at: moved(edits, at, 1) };
    }
    const out = m.to + c;
    return { edits: word < at ? [{ from: word, to: word, insert: text.slice(at, out) }, { from: at, to: out, insert: "" }] : [], at: out };
  }
  if (text.slice(0, at).endsWith(close) && has(at - c)?.to === at - c) return { edits: [], at: at - c };
  if (text.startsWith(open, at) && has(at + n)?.from === at) return { edits: [], at: at + n };
  let a = at, b = at;
  const solid = readLine(text, kind, scan).solids.find((s) => s.from < at && at < s.to);
  if (solid) ({ from: a, to: b } = solid);
  else if (wordAt(text, at - 1) && wordAt(text, at)) { while (wordAt(text, a - 1)) a--; while (wordAt(text, b)) b++; }
  if (a < b) {
    const r = formatEdits(text, a, b, kind, { scan });
    return r && { edits: r.edits, at: moved(r.edits, at, 1) };
  }
  if (isFence(text.slice(0, at) + open + close + text.slice(at))) return null; // `~~~~` on its own starts a code block
  return { edits: [{ from: at, to: at, insert: open + close }], at: at + n };
}

// A line break inside formats. Marks never span lines, so a break between the two left `**` on both lines and nothing bold. Each side
// gets marks of its own, and marks with nothing left to hold go: `**word|**` breaks behind the bold. The break replaces [a, b); when that
// ends in another line, `last` is that line and `b` an offset in it.
// Returns { left, right } - the line before the break and the rest after it - or null when no format is open there.
export function breakMarks(text, a, b = a, last = null) {
  const around = (line, p) => openMarks(line, p).filter((m) => m.to >= 0).reverse(), before = around(text, a); // innermost first
  const after = last !== null || text.slice(a, b).trim() ? around(last ?? text, b) : before;
  if (!before.length && !after.length) return null;
  let left = text.slice(0, a), right = (last ?? text).slice(b), off = -b;
  for (const m of before) {
    const from = m.from + m.open.length, word = left.trimEnd().length;
    left = letters(left.slice(from)) ? left.slice(0, word) + m.close + left.slice(word) : left.slice(0, m.from) + left.slice(from);
  }
  for (const m of after) {
    const to = m.to + off, gap = right.length - right.trimStart().length;
    if (letters(right.slice(0, to))) {
      right = right.slice(0, gap) + m.open + right.slice(gap);
      off += m.open.length;
    } else {
      right = right.slice(0, to) + right.slice(to + m.close.length);
      off -= m.close.length;
    }
  }
  return { left, right };
}

// The other way round: a deletion that brings the end of a format next to the start of the same one (`**one**|**two**`). The two become
// one again - `****` in the middle of a word is not a mark in markdown - and so do formats inside them. Returns the [from, to) to take
// out, or null.
export function joinMarks(text, at) {
  for (let from = at, to = at; ;) {
    const now = text.slice(0, from) + text.slice(to), pairs = marksOf(now, from).filter((p) => p.to >= 0 && letters(now.slice(p.from, p.to)));
    const l = pairs.find((p) => p.to + p.close.length === from && pairs.some((q) => q.open === p.open && q.from === from));
    if (!l) return from < to ? [from, to] : null;
    from = l.to;
    to += l.open.length;
  }
}
