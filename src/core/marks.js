// Live-preview *judgement* — pure functions (no DOM, no CodeMirror).
//
// Given one line of markdown, report where the syntax markers are and what is left when they are hidden.
// Turning that into CodeMirror decorations is preview.js's job. The judgement lives here because position
// arithmetic that is off by one is silent on screen (a letter vanishes, a marker fragment stays) — the node
// tests in test/marks.test.js lock it down.
//
// The stored format is plain markdown. Nothing here changes the text; it only decides how it looks.
//
// Ported from the WorkNote editor lab (editor-lab-marks.js, same author) and generalised:
//   - `*` / `+` bullets, ordered lists, block quotes, horizontal rules, italic, strikethrough, inline code
//   - product-specific inline syntax comes in through `rules` (see src/presets/worknote.js)

const HEADING_RE = /^(#{1,6})[ \t]+/;
const TASK_RE = /^([ \t]*)([-*+])[ \t]+\[([ xX])\](?:[ \t]|$)/;
const BULLET_RE = /^([ \t]*)([-*+])[ \t]+/;
const ORDERED_RE = /^([ \t]*)(\d{1,9})([.)])[ \t]+/;
const QUOTE_RE = /^([ \t]{0,3})>[ \t]?/;
const HR_RE = /^[ \t]{0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const FENCE_RE = /^[ \t]*(```|~~~)/;

const URL_RE = /https?:\/\/[^\s<>()\[\]"'`]+/g;

// ---------- bold ----------
// Rows of stars are paired as markdown pairs them, so that the preview and a rendered page agree: by what is on either side a row can
// open, close, both or neither, and a closing one takes the nearest open one. The rest is text: `010-12**-34**`, `one**, two**`,
// `**kwargs **one**`. (A regular expression took the first `**` it found, and hid stars that hide digits.)
const HANGUL = /[\u3131-\ud7a3]/, SIGN = /[\p{P}\p{S}]/u;
// Particles are written right behind a Hangul word, so next to one a row may also stand between a sign and a letter: `**숙소(예약)**는`,
// `오늘**(내일)**`. But in front of these the stars hide letters or point to a note: `one**, two**`, `이**(1), 저**(2)`.
const AFTER_WORD = /^(?:[,.:;!?)\]}>」』〉》”’…·、。/]|\([^*()]*\)[^*\u3131-\ud7a3]+[\u3131-\ud7a3]+\*\*+\()/;
const OPENING_SIGN = /[([{<「『〈《“‘]/;
// A Hangul word and the signs behind it, in front of a digit or a Latin letter: `**시간:**10시`. That ends a bold which starts after a space,
// not one that starts behind a letter or a sign: `(가+나)**2 + (다+라)**2`.
const HANGUL_AND_SIGNS = /[\u3131-\ud7a3][^\sA-Za-z0-9\u3131-\ud7a3*]*$/;
export function starSides(text, from, to) {
  const before = /[^]?$/u.exec(text.slice(Math.max(0, from - 2), from))[0] || " ", after = String.fromCodePoint(text.codePointAt(to) ?? 32); // an emoji is two units
  const space = (c) => /\s/.test(c), sign = (c) => SIGN.test(c), word = (c) => !space(c) && !sign(c);
  const signed = !OPENING_SIGN.test(before) && text[from - 2] !== "*";
  return {
    opens: !space(after) && (!sign(after) || !word(before) || (to - from < 4 && HANGUL.test(before) && !AFTER_WORD.test(text.slice(to)))),
    closes: !space(before) && (!sign(before) || !word(after) || (HANGUL.test(after) && signed)),
    starts: space(before) || OPENING_SIGN.test(before),
    ends: sign(before) && signed && /[A-Za-z0-9]/.test(after) && HANGUL_AND_SIGNS.test(text.slice(Math.max(0, from - 16), from)), // of one that `starts`
  };
}
// `taken`: code, links, addresses. Stars in them are not marks, except in the text of a link, among themselves.
function boldPairs(text, taken) {
  const pairs = [], open = [];
  if (!text.includes("**")) return pairs;
  for (const m of text.matchAll(/\\.|\*\*+/g)) {
    if (m[0][0] === "\\") continue;
    let from = m.index;
    const to = from + m[0].length, n = m[0].length, link = taken.find((t) => t.from < to && from < t.to);
    if (link && !(link.type === "mdlink" && !link.image && link.hide[0][1] <= from && to <= link.hide[1][0])) continue;
    const { opens, closes, starts, ends } = starSides(text, from, to);
    for (let i = closes || ends ? open.length - 1 : -1; i >= 0 && to - from > 1; i--) {
      const o = open[i];
      if (o.link !== link || !(closes || o.starts) || ((o.both || opens) && (o.n + n) % 3 === 0 && n % 3)) continue; // the rule of three: `**one****two**` is one piece
      open.length = i + 1; // those in between are text
      for (; to - from > 1 && o.to - o.from > 1; from += 2, o.to -= 2) pairs.push({ type: "bold", from: o.to - 2, to: from + 2, hide: [[o.to - 2, o.to], [from, from + 2]] });
    }
    if (opens && to - from > 1) open.push({ from, to, n, both: closes, starts, link });
  }
  return pairs;
}

// Core inline rules, in priority order. `exclusive` rules may not overlap anything already taken
// (nothing is parsed inside a code span or a link target). Product presets are inserted after `code`.
//   parts(m) → { hide: [[a, b], …] (offsets relative to m.index), ...extra fields }
//   find(text, taken) → the elements themselves, for what `re` and `parts` cannot tell
const CODE_RULE = {
  type: "code", exclusive: true, opaque: true, re: /(`+)([^`\n]*?[^`\n])\1(?!`)/g,
  parts: (m) => ({ hide: [[0, m[1].length], [m[0].length - m[1].length, m[0].length]] }),
};
const CORE_RULES_AFTER_PRESETS = [
  {
    type: "mdlink", exclusive: true, re: /(!?)\[([^\]\n]+)\]\(([^)\s]+)(?:[ \t]+"[^"\n]*")?\)/g,
    parts: (m) => {
      const open = m[1].length + 1;
      return { hide: [[0, open], [open + m[2].length, m[0].length]], href: m[3], image: m[1] === "!" };
    },
  },
  { type: "url", exclusive: true, re: URL_RE, url: true },
  { type: "bold", find: boldPairs },
  { type: "bold", re: /(?<![\p{L}\p{N}_])__(?=\S)(.*?\S)__(?![\p{L}\p{N}_])/gu, parts: (m) => ({ hide: [[0, 2], [m[0].length - 2, m[0].length]] }) },
  { type: "underline", re: /<u>(.+?)<\/u>/g, parts: (m) => ({ hide: [[0, 3], [m[0].length - 4, m[0].length]] }) },
  // One or two tildes, as GFM and marked (`del: /^(~~?)(?=[^\s~])([\s\S]*?[^\s~])\1(?=[^~]|$)/`) — a host that
  // renders a view with marked shows `~a~` struck, so the editor must too.
  { type: "strike", re: /(?<!~)(~~?)(?=[^\s~])(.*?[^\s~])\1(?!~)/g, parts: (m) => ({ hide: [[0, m[1].length], [m[0].length - m[1].length, m[0].length]] }) },
  { type: "italic", re: /(?<![*\p{L}\p{N}])\*(?=[^\s*])(.*?[^\s*])\*(?![*\p{L}\p{N}])/gu, parts: (m) => ({ hide: [[0, 1], [m[0].length - 1, m[0].length]] }) },
  { type: "italic", re: /(?<![_\p{L}\p{N}])_(?=[^\s_])(.*?[^\s_])_(?![_\p{L}\p{N}])/gu, parts: (m) => ({ hide: [[0, 1], [m[0].length - 1, m[0].length]] }) },
];

// Indent depth. Two columns are one level; a tab counts as two columns.
export function indentLevel(indent) {
  let cols = 0;
  for (const ch of String(indent || "")) cols += ch === "\t" ? 2 : 1;
  return Math.floor(cols / 2);
}

// Nesting depth of list lines, judged from the items above. Counting two columns per level is wrong under an
// ordered item: its children start three columns in (`1. `), so the third level (6 columns) was drawn as depth 3
// and the fourth (9) as 4 - the steps on screen were uneven. Feed every line in order; returns the depth of a
// list item, or null for any other line. An indented item with nothing above it keeps its column-based level.
export function createListDepth() {
  let stack = []; // open items, outermost first: { cols, depth }
  return function depthOf(text, block) {
    const s = String(text ?? "");
    if (!s.trim()) return null; // a blank line does not end a list
    const lead = /^[ \t]*/.exec(s)[0];
    let cols = 0;
    for (const ch of lead) cols += ch === "\t" ? 4 - (cols % 4) : 1;
    if (!block || !["task", "bullet", "ordered"].includes(block.type)) {
      if (!cols) stack = []; // a paragraph, heading or fence at the margin ends the list
      return null;
    }
    // One extra space is a sibling, not a child (as in markdown). Two under a number are drawn nested, as before.
    while (stack.length && stack[stack.length - 1].cols > cols - 2) stack.pop();
    const depth = stack.length ? stack[stack.length - 1].depth + 1 : indentLevel(lead);
    stack.push({ cols, depth });
    return depth;
  };
}

export function isFence(text) { return FENCE_RE.test(String(text || "")); }
export function isHr(text) { return HR_RE.test(String(text || "")); }

// Line-leading marker (heading, task, bullet, ordered item, quote). `from..to` is the marker range;
// indentation stays before `from`. Returns null for a plain line.
export function scanBlock(text) {
  const s = String(text == null ? "" : text);
  let m = HEADING_RE.exec(s);
  if (m) return { type: "heading", level: m[1].length, from: 0, to: m[0].length };
  if (HR_RE.test(s)) return null; // `* * *` / `- - -` is a rule, not a bullet
  m = TASK_RE.exec(s);
  if (m) {
    const indent = m[1];
    const box = s.indexOf("[", indent.length);
    // Hide one space after the box too. A line that ends in `- [ ]` has nothing after it.
    const to = Math.min(box + 4, s.length);
    return { type: "task", level: indentLevel(indent), checked: m[3] !== " ", from: indent.length, to, box, marker: m[2] };
  }
  m = BULLET_RE.exec(s);
  if (m) return { type: "bullet", level: indentLevel(m[1]), from: m[1].length, to: m[0].length, marker: m[2] };
  m = ORDERED_RE.exec(s);
  if (m) return { type: "ordered", level: indentLevel(m[1]), from: m[1].length, to: m[0].length, number: Number(m[2]), delim: m[3] };
  m = QUOTE_RE.exec(s);
  if (m) return { type: "quote", level: 0, from: m[1].length, to: m[0].length };
  return null;
}

const overlaps = (a, b) => a.from < b.to && b.from < a.to;
// Crossing = overlapping boundaries. One element wholly containing another is fine (`**[[title|id]]**`).
const crosses = (a, b) => overlaps(a, b) && !(a.from <= b.from && b.to <= a.to) && !(b.from <= a.from && a.to <= b.to);

function globalRe(re) {
  return re.global ? re : new RegExp(re.source, re.flags + "g");
}

// Build a line scanner for a configuration.
//   rules      — extra inline rules from presets (same shape as the core rules; exclusive by default)
//   alwaysHide — regexes whose matches are hidden even when the caret touches them
export function createScanner({ rules = [], alwaysHide = [] } = {}) {
  const presetRules = rules.map((r) => ({ exclusive: true, ...r, re: globalRe(r.re) }));
  const ordered = [CODE_RULE, ...presetRules, ...CORE_RULES_AFTER_PRESETS];
  const hiders = alwaysHide.map(globalRe);

  // Scan one line. Every position is an offset **within the line**.
  //   block   — scanBlock result
  //   inline  — [{ type, from, to, hide: [[a,b],…], href?, …extra }] sorted by from
  //   ops     — always-hidden ranges
  //   opOnly  — the line consists of always-hidden matches only (hide the whole line)
  return function scanLine(text) {
    const s = String(text == null ? "" : text);
    const ops = [];
    for (const re of hiders) for (const m of s.matchAll(re)) if (m[0]) ops.push([m.index, m.index + m[0].length]);
    ops.sort((a, b) => a[0] - b[0]);
    let rest = s;
    if (ops.length) {
      rest = "";
      let at = 0;
      for (const [a, b] of ops) { rest += s.slice(at, Math.max(at, a)); at = Math.max(at, b); }
      rest += s.slice(at);
    }
    const opOnly = ops.length > 0 && rest.trim() === "";

    const taken = ops.map(([from, to]) => ({ from, to }));
    const inline = [];
    const add = (el) => {
      // A code span takes no marks inside it; marks around a whole one (`**use `npm` here**`) are fine.
      if (taken.some((t) => crosses(t, el) || (t.opaque && t.from <= el.from && el.to <= t.to))) return;
      // Nothing may land inside another element's hidden marker (e.g. `**` inside a link target).
      if (inline.some((o) => o.hide.some(([a, b]) => overlaps({ from: a, to: b }, el)) && !(el.from <= o.from && o.to <= el.to))) return;
      taken.push(el);
      inline.push(el);
    };

    for (const rule of ordered) {
      if (rule.find) { for (const el of rule.find(s, taken)) add(el); continue; }
      rule.re.lastIndex = 0;
      for (const m of s.matchAll(rule.re)) {
        let el;
        if (rule.url) {
          const url = m[0].replace(/[.,;:!?*_~]+$/, ""); // as GFM: `**see https://a.b**` ends the address before the stars
          el = { type: "url", from: m.index, to: m.index + url.length, hide: [], href: url };
        } else {
          const p = rule.parts(m);
          const { hide, ...extra } = p;
          el = { ...extra, type: rule.type, from: m.index, to: m.index + m[0].length, hide: hide.map(([a, b]) => [m.index + a, m.index + b]) };
          if (rule.className) el.className = rule.className;
          if (rule.opaque) el.opaque = true; // nothing is parsed inside (code spans)
        }
        if (el.to <= el.from) continue;
        if (rule.exclusive && taken.some((t) => overlaps(t, el))) continue;
        add(el);
      }
    }
    inline.sort((a, b) => a.from - b.from || b.to - a.to);
    return { block: scanBlock(s), inline, ops, opOnly };
  };
}

// Default scanner (core rules only).
export const scanLine = createScanner();

// ---------- when to reveal markers ----------
// `sels` is [{ from, to }] in document positions. Markers show only when the caret touches **that element**
// (Obsidian-style, element-wise — not the whole line). Revealing per line would make `- [ ] ` pop out on
// every keystroke in a task line, which is exactly the "raw symbols" users asked us to remove.

// Inline marks (bold, underline, links): revealed when the caret touches either end.
export function touches(sels, from, to) {
  return (sels || []).some((r) => r.from <= to && r.to >= from);
}

// Line-leading markers: a caret sitting **right after** the marker (before the first content letter)
// does not reveal it — every new list item puts the caret there, so revealing would flash `- ` on every
// item. Backspace at that spot deletes the whole marker instead (keys.js).
export function revealsPrefix(sels, lineFrom, markerTo) {
  return (sels || []).some((r) => r.from <= markerTo && r.to >= lineFrom && !(r.from === r.to && r.from === markerTo));
}

// ---------- list nesting: Tab / Shift+Tab / Enter and Backspace on an empty sub-item ----------
// Markdown nests an item only when it starts at the **content column** of the item above it: two columns
// under `- `, three under `1. `, four under `10. `. Anything else renders as something the user did not
// mean — `1. one` / `  2. sub` is a flat list, six spaces before `- first` is a code block. So indenting is
// not "add two spaces": it moves an item to the next column that is a real nesting level, and stops there.
//
// `above` is the lines before the item, **nearest first** (an iterable that can be walked more than once;
// it is read lazily and only as far as needed). Both functions return the item's new shape, or null when there is nowhere to go:
//   { indent, number? } — indentation in columns; `number` only for an ordered item whose number changes
// Only the item itself is described. Other lines (later siblings and their numbers) are never touched.

const isItem = (b) => !!b && (b.type === "bullet" || b.type === "task" || b.type === "ordered");
// Lines a walk up to the parent may pass: blank lines (loose lists) and indented text (an item's own paragraph).
const insideItem = (t) => /^(?:[ \t]+\S|\s*$)/.test(String(t));
const DIGITS_RE = /^\d+/;

export function isListItem(text) { return isItem(scanBlock(text)); }

// An item with nothing after its marker that sits below the top level.
export function isEmptySubItem(text) {
  const s = String(text == null ? "" : text);
  const b = scanBlock(s);
  return isItem(b) && b.from > 0 && s.slice(b.to).trim() === "";
}

// Column where an item's content starts — where its children must start. null when the indentation holds
// a tab (columns are then ambiguous; callers fall back to plain behaviour).
function contentColumn(s, b) {
  if (s.slice(0, b.from).includes("\t")) return null;
  const markerEnd = b.from + (b.type === "ordered" ? DIGITS_RE.exec(s.slice(b.from))[0].length + 1 : 1);
  const first = b.type === "task" ? b.box : b.to;
  const gap = s.slice(markerEnd, first);
  // One to four spaces before the content count; an empty item or a wider gap nests at marker + 1.
  return gap.length >= 1 && gap.length <= 4 && !gap.includes("\t") && s.slice(first).trim() !== "" ? first : markerEnd + 1;
}

// Number for an ordered item that lands on column `indent`: one more than the ordered sibling above it at
// that column, else 1 (first child, or the list above is bullets).
function numberAt(indent, above) {
  for (const t of above) {
    const b = scanBlock(t);
    if (!isItem(b)) { if (insideItem(t)) continue; break; }
    if (b.from > indent) continue;
    return b.from === indent && b.type === "ordered" ? b.number + 1 : 1;
  }
  return 1;
}

const shaped = (b, indent, above) => {
  const res = { indent };
  if (b.type === "ordered") {
    const n = numberAt(indent, above);
    if (n !== b.number) res.number = n;
  }
  return res;
};

// Tab. The line above must be a list item; the item moves to the nearest nesting column to its right —
// a sibling of an ancestor first, at most a child of the line above.
export function indentItem(text, above) {
  const s = String(text == null ? "" : text);
  const b = scanBlock(s);
  if (!isItem(b) || s.slice(0, b.from).includes("\t")) return null;
  let min = Infinity, target = Infinity;
  for (const t of above) {
    const p = scanBlock(t);
    if (!isItem(p)) break;
    const col = contentColumn(String(t), p);
    if (col == null) break;
    if (p.from < min) {
      min = p.from;
      if (col > b.from && col < target) target = col;
    }
    if (p.from === 0 || p.from <= b.from) break; // nothing further up can offer a nearer column
  }
  return target === Infinity ? null : shaped(b, target, above);
}

// Shift+Tab. The item moves out to the column of its parent (the nearest less-indented item above);
// without one it loses two columns.
export function outdentItem(text, above) {
  const s = String(text == null ? "" : text);
  const b = scanBlock(s);
  if (!isItem(b) || b.from === 0 || s.slice(0, b.from).includes("\t")) return null;
  let target = Math.max(0, b.from - 2);
  for (const t of above) {
    const p = scanBlock(t);
    if (!isItem(p)) { if (insideItem(t)) continue; break; }
    if (p.from < b.from) { if (!String(t).slice(0, p.from).includes("\t")) target = p.from; break; }
  }
  return shaped(b, target, above);
}

// Line-offset changes that give an item the shape from indentItem / outdentItem: spaces added or removed at
// the line start, and the digits replaced when the number changes. Sorted, non-overlapping.
export function itemChanges(text, shape) {
  const s = String(text == null ? "" : text);
  const b = scanBlock(s);
  const out = [];
  if (shape.indent > b.from) out.push({ from: 0, to: 0, insert: " ".repeat(shape.indent - b.from) });
  else if (shape.indent < b.from) out.push({ from: 0, to: b.from - shape.indent, insert: "" });
  if (shape.number != null) out.push({ from: b.from, to: b.from + DIGITS_RE.exec(s.slice(b.from))[0].length, insert: String(shape.number) });
  return out;
}

// ---------- Enter: continue a list ----------
// Only when the caret is after the marker. Returns:
//   { insert }        — text to insert at the caret (newline + same indent + marker)
//   { outdent: true } — Enter on an empty sub-item: move it out one level (outdentItem), keeping the marker
//   { clear: [a, b] } — Enter on an empty top-level item: remove the marker to end the list (line offsets)
//   null              — default behaviour (plain newline)
export function continueList(text, caret) {
  const s = String(text == null ? "" : text);
  const b = scanBlock(s);
  if (!b || b.type === "heading" || caret < b.to) return null;
  const indent = s.slice(0, b.from);
  if (s.slice(b.to).trim() === "" && caret >= s.length) {
    // Removing only the marker would leave the indentation: the screen shows a plain line, the text is
    // still a continuation of the item above.
    return isEmptySubItem(s) && !indent.includes("\t") ? { outdent: true } : { clear: [b.from, s.length] };
  }
  let marker;
  if (b.type === "task") marker = `${b.marker} [ ] `;
  else if (b.type === "bullet") marker = `${b.marker} `;
  else if (b.type === "ordered") marker = `${b.number + 1}${b.delim} `;
  else marker = s.slice(b.from, b.to) || "> ";
  return { insert: "\n" + indent + marker };
}

// ---------- typing shorthand: `[] ` becomes a task ----------
// GFM only knows `- [ ] `. Typing `[]` and a space at the start of a line (after indentation) is the one
// shorthand for it. Given the text of the line **before the caret** at the moment a space is typed, returns
// the marker to put there instead, or null (plain typing).
//   { from, insert } — replace [from, caret) with `insert` (which already ends in the typed space)
// Nothing else is rewritten: `[ ] `, `- [] `, `-[ ] ` and brackets inside a sentence stay as typed.
const SHORT_TASK_RE = /^([ \t]*)\[\]$/;
export function taskShorthand(before) {
  const m = SHORT_TASK_RE.exec(String(before == null ? "" : before));
  return m ? { from: m[1].length, insert: "- [ ] " } : null;
}

// `- [ ]` is drawn as a checkbox as soon as `]` is typed, but GFM needs a space after it: the next letter typed
// right away turned the line back into a bullet with a literal `[ ]`. True when the text before the caret is one
// `]` short of an empty task marker.
const OPEN_TASK_RE = /^[ \t]*[-*+][ \t]+\[ $/;
export function closesTask(before) { return OPEN_TASK_RE.test(String(before == null ? "" : before)); }

// Typed arrows: `->` as its `>` is typed, `<-` once a space follows (it may still become `<--`, `<->` or `a<-1`).
// Longer rows (`-->`, `<!-- -->`, `<->`), code and web addresses stay as typed. Returns { from, insert } for the text
// before the caret plus the typed `key`, or null.
export function typedArrow(before, key) {
  const text = String(before == null ? "" : before);
  const insert = key === ">" ? "→" : key === " " ? "← " : "";
  if (!insert || !(key === ">" ? /(?:^|[^-<])-$/ : /(?:^|[^-<])<-$/).test(text)) return null;
  if (text.replace(/(`+)[^`]+\1(?!`)/g, "").includes("`") || /:\/\/\S*$/.test(text)) return null; // code still open
  return { from: text.length - insert.length, insert }; // as long as what is before the caret: `-` and `→`, `<-` and `← `
}

// Flip the state character of a checkbox. `box` is the line offset of `[`. Done is a lowercase x.
export function toggledCheckChar(text, box) {
  const ch = String(text || "")[box + 1];
  return ch === " " ? "x" : " ";
}

// Shortened label for a long bare URL: host + path, cut at `max` characters.
export function shortUrl(href, max = 40) {
  const s = String(href || "");
  if (s.length <= max) return null;
  const noScheme = s.replace(/^https?:\/\//i, "").replace(/^www\./i, "");
  return noScheme.length <= max ? noScheme : noScheme.slice(0, max - 1) + "…";
}
