// Bold / strikethrough / underline toggles on a selection — pure string transforms.
// Ported from WorkNote editing.js (toggleBoldSelection / toggleUnderlineSelection, same author).
//
// Returns { text, caretStart, caretEnd, dropBefore?, dropAfter?, noop? }:
//   caretStart/caretEnd — caret offsets inside the returned text
//   dropBefore/dropAfter — characters **outside** the selection to remove as well (unwrapping the outer marker)
//   noop — markers are mixed in the selection; the caller must leave the text alone (no change beats damage)
// Looking outside the selection matters: selecting a word inside `**bold**` and pressing B must unwrap,
// not stack markers into `****bold****` (which looks the same on screen and is hard to notice).

const asText = (v) => String(v == null ? "" : v);
const noopResult = (s) => ({ text: s, caretStart: 0, caretEnd: s.length, noop: true });

// `**` and `~~` are symmetric markers (no open/close form): same rules for both.
function toggleSymmetric(marker, sel, ctx) {
  const s = asText(sel);
  const before = asText(ctx && ctx.before), after = asText(ctx && ctx.after);
  const n = marker.length;
  // ① The whole selection is `**…**` — unwrap only if no marker remains inside
  //   (`**a** and **b**` unwrapped at the ends would become `a** and **b`).
  if (s.length >= 2 * n && s.startsWith(marker) && s.endsWith(marker)) {
    const inner = s.slice(n, -n);
    if (inner.includes(marker)) return noopResult(s);
    return { text: inner, caretStart: 0, caretEnd: inner.length };
  }
  // ② The selection sits inside `**…**`. An odd count of markers before the selection means we are inside one.
  const inside = (before.split(marker).length - 1) % 2 === 1;
  if (inside && before.endsWith(marker) && after.startsWith(marker) && !s.includes(marker)) {
    return { text: s, caretStart: 0, caretEnd: s.length, dropBefore: n, dropAfter: n };
  }
  // ③ Wrapping a selection that already has markers would stack them (`***…***`) — stop.
  if (s.includes(marker)) return noopResult(s);
  if (s === "") return { text: marker + marker, caretStart: n, caretEnd: n };
  return { text: marker + s + marker, caretStart: n, caretEnd: n + s.length };
}

export const toggleBoldSelection = (sel, ctx) => toggleSymmetric("**", sel, ctx);
// GFM strikethrough `~~…~~` (Alt+Shift+5).
export const toggleStrikeSelection = (sel, ctx) => toggleSymmetric("~~", sel, ctx);

// Underline is stored as <u>…</u> (markdown has no underline).
export function toggleUnderlineSelection(sel, ctx) {
  const s = asText(sel);
  const before = asText(ctx && ctx.before), after = asText(ctx && ctx.after);
  const mixed = s.includes("<u>") || s.includes("</u>");
  if (s.length >= 7 && s.startsWith("<u>") && s.endsWith("</u>")) {
    const inner = s.slice(3, -4);
    if (inner.includes("<u>") || inner.includes("</u>")) return noopResult(s);
    return { text: inner, caretStart: 0, caretEnd: inner.length };
  }
  if (before.endsWith("<u>") && after.startsWith("</u>") && !mixed) {
    return { text: s, caretStart: 0, caretEnd: s.length, dropBefore: 3, dropAfter: 4 };
  }
  if (mixed) return noopResult(s);
  if (s === "") return { text: "<u></u>", caretStart: 3, caretEnd: 3 };
  return { text: `<u>${s}</u>`, caretStart: 3, caretEnd: 3 + s.length };
}

// Apply one of the toggles above to a selection. The toggles wrap exactly what they are given, and a selection is rarely exactly
// the words meant:
//   - Its ends often hold spaces or a line break: a triple click or Shift+Down ends at the start of the next line. `**word **` is
//     not bold in markdown and the closing mark landed on the next line, so the ends stay outside the marks.
//   - It may cover several lines, and inline marks never do. Each line is formatted on its own, past its marker (`- [ ] `, `## `).
//     When every line has the format already it comes off; otherwise the lines without it get it.
//
//   content(line)  where the line's own text starts
//   skip(offset)   lines that cannot carry the marks (code, rules, tables), by where they start
//
// Returns { edits: [{ from, to, insert }], from, to } - the edits in order and the selection afterwards, on the letters - or null
// when nothing may change.
export function formatEdits(text, from, to, fn, { content = () => 0, skip = () => false } = {}) {
  const empty = fn("", {}), open = empty.text.slice(0, empty.caretStart), close = empty.text.slice(empty.caretStart);
  const parts = [];
  for (let at = from ? text.lastIndexOf("\n", from - 1) + 1 : 0; at <= to;) {
    const nl = text.indexOf("\n", at), end = nl === -1 ? text.length : nl;
    let a = from, b = to;
    if (from < to) {
      a = Math.max(from, at + content(text.slice(at, end))); b = Math.min(to, end);
      while (b > a && /\s/.test(text[b - 1])) b--;
      while (a < b && /\s/.test(text[a])) a++;
      // The marks are hidden, so a selection that looks like the whole word can hold one of the two.
      const s = text.slice(a, b);
      if (s.endsWith(close) && !s.startsWith(open) && text.slice(at, a).endsWith(open)) a -= open.length;
      else if (s.startsWith(open) && !s.endsWith(close) && text.slice(b, end).startsWith(close)) b += close.length;
    }
    if ((a < b || from === to) && !skip(at) && !/^<!--.*-->$/.test(text.slice(a, b))) {
      const res = fn(text.slice(a, b), { before: text.slice(at, a), after: text.slice(b, end) });
      parts.push({ ...res, a, b, adds: !res.noop && res.text.length > b - a });
    }
    at = end + 1;
  }
  const adding = parts.some((r) => r.adds), edits = [];
  let shift = 0, start = null, stop = null;
  for (const r of parts) {
    const edit = !r.noop && r.adds === adding;
    const at = r.a - (edit ? r.dropBefore || 0 : 0) + shift;
    start ??= at + (edit ? r.caretStart : 0);
    stop = at + (edit ? r.caretEnd : r.b - r.a);
    if (!edit) continue;
    const e = { from: r.a - (r.dropBefore || 0), to: r.b + (r.dropAfter || 0), insert: r.text };
    edits.push(e);
    shift += e.insert.length - (e.to - e.from);
  }
  return edits.length ? { edits, from: start, to: stop } : null;
}
