// Keyboard behaviour that makes hidden markers usable.

import { Prec, EditorSelection, EditorState, StateEffect, StateField } from "@codemirror/state";
import { keymap, EditorView } from "@codemirror/view";
import { isolateHistory } from "@codemirror/commands";
import { continueList, scanBlock, taskShorthand, typedArrow, closesTask, isListItem, isEmptySubItem, indentItem, outdentItem, itemChanges } from "./marks.js";
import { toggleBoldSelection, toggleStrikeSelection, toggleUnderlineSelection } from "./format.js";
import { backspaceAfterTable, withLineBreaks, inFence } from "./table.js";
import { tablesOf, preview, refresh } from "./preview.js";

export const INDENT_UNIT = "  ";

// Indent and outdent are commands, not typing: the preview must redraw the line at its new depth at once.
// CodeMirror's own name for an outdent is "delete.dedent", but the IME guard (preview.js) treats every
// "delete…" as typing and holds decorations still for HOT_MS — an item that stepped out kept being drawn one
// level in while the user typed on. These keys never run during a composition (keymaps skip composing
// events), and Tab ("input.indent") and Enter ("input") already redraw at once.
const INDENT_EVENT = "input.indent";
const OUTDENT_EVENT = "input.dedent";

// The lines before line `n`, nearest first — read one at a time, only as far as the judgement walks.
const linesAbove = (doc, n) => ({
  *[Symbol.iterator]() { for (let k = n - 1; k >= 1; k--) yield doc.line(k).text; },
});

// Changes that move the list item on line `n` one nesting level in (dir > 0) or out. null when the line is
// not a list item or has nowhere to go (marks.js indentItem / outdentItem).
function itemShift(state, n, dir) {
  const line = state.doc.line(n);
  const above = linesAbove(state.doc, n);
  const shape = dir > 0 ? indentItem(line.text, above) : outdentItem(line.text, above);
  if (!shape) return null;
  const at = (c) => ({ from: line.from + c.from, to: line.from + c.to, insert: c.insert });
  return {
    cols: Math.abs(shape.indent - scanBlock(line.text).from),
    changes: itemChanges(line.text, shape).map(at),
    // The same move without the renumbering — for an item that moves as part of a selected block.
    indentOnly: itemChanges(line.text, { indent: shape.indent }).map(at),
  };
}

// Tab / Shift+Tab, line-wise.
//   - A list item moves by nesting level (two columns under `- `, three under `1. `), never past a child of
//     the line above; a lone ordered item is renumbered for its new level. Where it cannot nest, Tab does
//     nothing — more spaces would only turn the item into a code block or a stray paragraph.
//   - A selection that starts on a list item moves as a block by that item's step, so its shape is kept.
//   - Other lines move by two spaces. Empty lines are left alone inside a multi-line selection, but a bare
//     caret on an empty line still indents (otherwise "Tab does nothing").
export function shiftLines(view, dir) {
  const { state } = view;
  if (state.readOnly) return false;
  const changes = [];
  const seen = new Set();
  for (const r of state.selection.ranges) {
    const first = state.doc.lineAt(r.from).number;
    let last = state.doc.lineAt(r.to).number;
    // A selection that ends at the very start of a line does not include that line.
    if (last > first && r.to === state.doc.line(last).from) last -= 1;
    let unit = INDENT_UNIT.length;
    let from = first;
    // A first line another range already moved is skipped on its own; the rest of this range still moves.
    if (!seen.has(first) && isListItem(state.doc.line(first).text) && !/^[ ]*\t/.test(state.doc.line(first).text)) {
      const step = itemShift(state, first, dir);
      if (!step) { for (let n = first; n <= last; n++) seen.add(n); continue; }
      seen.add(first);
      // The number changes only when the item moves alone; inside a block the lines keep their text.
      changes.push(...(first === last ? step.changes : step.indentOnly));
      unit = step.cols;
      from = first + 1;
    }
    for (let n = from; n <= last; n++) {
      if (seen.has(n)) continue;
      seen.add(n);
      const line = state.doc.line(n);
      if (dir > 0) {
        if (line.length || r.empty) changes.push({ from: line.from, insert: " ".repeat(unit) });
      } else {
        let k = 0;
        while (k < unit && line.text[k] === " ") k++;
        if (k) changes.push({ from: line.from, to: line.from + k });
      }
    }
  }
  if (changes.length) view.dispatch({ changes, userEvent: dir > 0 ? INDENT_EVENT : OUTDENT_EVENT });
  return true;
}

// Move an item out one level and keep its marker (Enter and Backspace on an empty sub-item, Backspace before a
// nested number).
function outdentEmptyItem(view, line) {
  const step = itemShift(view.state, line.number, -1);
  if (!step || !step.changes.length) return false;
  view.dispatch({ changes: step.changes, userEvent: OUTDENT_EVENT, scrollIntoView: true });
  return true;
}

// Where formatting starts: past the line marker when a one-line selection begins on it.
export function formatStart(state, from, to) {
  const line = state.doc.lineAt(from);
  if (to > line.to) return from; // multi-line selection: leave as is
  const b = scanBlock(line.text);
  const content = b ? line.from + b.to : line.from;
  return from < content && to > content ? content : from;
}

// Ctrl/⌘+B · U, Alt+Shift+5 (strike). Mixed selections are left untouched (noop).
function formatWith(fn) {
  return (view) => {
    const { state } = view;
    if (state.readOnly) return false;
    let r = state.selection.main;
    // A selection that starts on a line marker (`- [ ] `, `- `, `## `…) formats the content only: wrapping the
    // marker would turn `- [ ] task` into `~~- [ ] task~~`, which is no longer a task.
    const from = formatStart(state, r.from, r.to);
    // Context is the surrounding line(s): inline marks never span lines in this editor.
    const res = fn(state.sliceDoc(from, r.to), {
      before: state.sliceDoc(state.doc.lineAt(from).from, from),
      after: state.sliceDoc(r.to, state.doc.lineAt(r.to).to),
    });
    if (res.noop) return true;
    const start = from - (res.dropBefore || 0), end = r.to + (res.dropAfter || 0);
    view.dispatch({
      changes: { from: start, to: end, insert: res.text },
      selection: EditorSelection.range(start + res.caretStart, start + res.caretEnd),
      userEvent: "input.format",
    });
    return true;
  };
}

// Enter continues a list (the marker is hidden, so a new line must get it automatically).
// Enter on an empty item steps out one level; at the top level it ends the list.
export function enterList(view) {
  const { state } = view;
  if (state.readOnly) return false;
  const r = state.selection.main;
  if (!r.empty || state.selection.ranges.length > 1) return false;
  const line = state.doc.lineAt(r.head);
  const res = continueList(line.text, r.head - line.from);
  if (!res) return false;
  if (res.outdent) {
    outdentEmptyItem(view, line);
  } else if (res.clear) {
    view.dispatch({ changes: { from: line.from + res.clear[0], to: line.from + res.clear[1] }, userEvent: "delete" });
  } else {
    view.dispatch(state.replaceSelection(withLineBreaks(state, res.insert)), { scrollIntoView: true, userEvent: "input" });
  }
  return true;
}

// Backspace right after a hidden marker (before the first content letter) removes the whole marker.
// Deleting an invisible `- [ ] ` one character at a time leaves half-states (`- [ `) the user cannot see.
export function backspaceMarker(view) {
  const { state } = view;
  if (state.readOnly) return false;
  const r = state.selection.main;
  if (!r.empty || state.selection.ranges.length > 1) return false;
  const line = state.doc.lineAt(r.head);
  const b = scanBlock(line.text);
  // Right before the number of a nested ordered item only its (hidden) indentation is left of the caret.
  if (b?.type === "ordered" && b.from > 0 && r.head === line.from + b.from) return outdentEmptyItem(view, line);
  if (!b || r.head !== line.from + b.to || b.to <= b.from) return false;
  // On an empty sub-item, removing the marker would leave the indentation behind: the screen shows a plain
  // line while the text still belongs to the item above. Step out one level instead.
  if (isEmptySubItem(line.text) && outdentEmptyItem(view, line)) return true;
  view.dispatch({ changes: { from: line.from + b.from, to: line.from + b.to }, userEvent: "delete.backward" });
  return true;
}

// Typing `[]` and a space at the start of a line writes the GFM task marker `- [ ] ` instead (marks.js
// taskShorthand). The user typed it, so this is an edit, not a silent rewrite — and it is its own undo step:
// the space goes in as plain typing first, then the marker replaces it, so one undo gives back `[] `.
// Brackets and the space are never part of a Hangul composition; while one is active nothing is done.
export function taskShorthandInput(view, from, to, text) {
  const { state } = view;
  if (text !== " " || from !== to || state.readOnly || view.composing) return false;
  if (state.selection.ranges.length > 1) return false;
  const line = state.doc.lineAt(from);
  const res = taskShorthand(line.text.slice(0, from - line.from));
  if (!res) return false;
  view.dispatch({ changes: { from, insert: " " }, selection: { anchor: from + 1 }, userEvent: "input.type" });
  const start = line.from + res.from;
  view.dispatch({
    changes: { from: start, to: from + 1, insert: res.insert },
    selection: { anchor: start + res.insert.length },
    userEvent: "input.shorthand",
    scrollIntoView: true,
  });
  return true;
}
export const taskShorthandHandler = EditorView.inputHandler.of(taskShorthandInput);

// Typed arrows (marks.js typedArrow), for hosts that want them (presets/worknote.js). The editor does this itself, on
// every device: letting macOS do it means spellcheck, and with it smart quotes and dashes (see index.js). The typed
// character goes in first and the arrow is its own undo step, so one undo gives back `->`.
export function arrowInput(view, from, to, text) {
  const { state } = view;
  if ((text !== ">" && text !== " ") || from !== to || state.readOnly || view.composing) return false;
  if (state.selection.ranges.length > 1) return false;
  const line = state.doc.lineAt(from);
  const arrow = typedArrow(line.text.slice(0, from - line.from), text);
  if (!arrow || inFence(state, from)) return false;
  view.dispatch({ changes: { from, insert: text }, selection: { anchor: from + 1 }, userEvent: "input.type" });
  if (view.state.doc === state.doc) return true; // the host is holding edits back (a transaction filter)
  const start = line.from + arrow.from;
  view.dispatch({
    changes: { from: start, to: from + 1, insert: arrow.insert },
    selection: { anchor: start + arrow.insert.length },
    annotations: isolateHistory.of("full"),
    userEvent: "input.shorthand",
    scrollIntoView: true,
  });
  return true;
}
export const arrowHandler = EditorView.inputHandler.of(arrowInput);

// Typing the `]` of `- [ ]` at the end of a line adds the space the marker needs (marks.js closesTask), so the
// checkbox that appears stays one whatever is typed next. `]` is never part of a Hangul composition, which is why
// the space goes in here and not in front of the first letter. It is its own undo step, also apart from what is typed
// next: undoing that leaves the space, or the letters typed instead would turn the checkbox back into a bullet.
// Someone who types the space anyway gets one space, not two: the first space right after is taken as the one
// already there. `closedAt` holds that caret position until any edit or caret move.
const markClosed = StateEffect.define();
export const closedAt = StateField.define({
  create: () => -1,
  update(at, tr) {
    for (const e of tr.effects) if (e.is(markClosed)) return e.value;
    return tr.docChanged || tr.selection ? -1 : at;
  },
});
export function taskCloseInput(view, from, to, text) {
  const { state } = view;
  if ((text !== "]" && text !== " ") || from !== to || state.readOnly || view.composing) return false;
  if (state.selection.ranges.length > 1) return false;
  if (text === " ") {
    if (state.field(closedAt, false) !== from) return false;
    view.dispatch({ effects: markClosed.of(-1) });
    return true;
  }
  const line = state.doc.lineAt(from);
  if (from !== line.to || !closesTask(line.text.slice(0, from - line.from)) || inFence(state, from)) return false;
  view.dispatch({ changes: { from, insert: "]" }, selection: { anchor: from + 1 }, userEvent: "input.type" });
  if (view.state.doc === state.doc) return true; // the host is holding edits back (a transaction filter)
  view.dispatch({
    changes: { from: from + 1, insert: " " },
    selection: { anchor: from + 2 },
    effects: markClosed.of(from + 2),
    annotations: isolateHistory.of("full"),
    userEvent: "input.shorthand",
    scrollIntoView: true,
  });
  return true;
}
export const taskCloseHandler = [closedAt, EditorView.inputHandler.of(taskCloseInput)];

// List lines: the hidden part at the line start is one unit (preview.js atomicRanges) - indentation and marker of
// a task or bullet, the indentation of an ordered item (its number is visible text). Its left edge is the line
// start, where typing would put text before the marker (`text- [ ] `), so ← and Home do not stop there:
//   ←     from the first position after it goes to the end of the line above (stays put on the first line or under
//         a heading)
//   Home  goes to the first position after it
// null: nothing hidden here (other lines, fenced code, raw mode).
function hiddenLead(state, pos) {
  if (!state.field(preview, false)) return null;
  const line = state.doc.lineAt(pos);
  const b = scanBlock(line.text);
  if (!b || !["task", "bullet", "ordered"].includes(b.type)) return null;
  const at = line.from + (b.type === "ordered" ? b.from : b.to);
  return at > line.from && !inFence(state, pos) ? { line, at } : null;
}
// Where a caret meant for `pos` should rest: past the hidden part. For hosts that place the caret themselves.
export function caretStop(state, pos) {
  const m = hiddenLead(state, pos);
  return m && pos < m.at ? m.at : pos;
}
export function leftOfMarker(view) {
  const { state } = view, r = state.selection.main;
  if (state.selection.ranges.length > 1 || !r.empty) return false;
  const m = hiddenLead(state, r.head);
  if (!m || r.head !== m.at) return false;
  // Under a heading it stays put too: one stray ← and the next letters would be typed into the heading.
  if (m.line.number === 1 || scanBlock(state.doc.line(m.line.number - 1).text)?.type === "heading") return true;
  // One step left of the line start is CodeMirror's own move, so tables and folded lines above are skipped.
  const next = view.moveByChar(EditorSelection.cursor(m.line.from), false);
  view.dispatch({ selection: next, scrollIntoView: true, userEvent: "select" });
  return true;
}
export function homeToContent(view) {
  const { state } = view, r = state.selection.main;
  if (state.selection.ranges.length > 1) return false;
  const m = hiddenLead(state, r.head);
  if (!m || r.head < m.at) return false;
  // In a wrapped line Home first goes to the start of the visual row.
  const row = view.moveToLineBoundary(EditorSelection.cursor(r.head, r.assoc), false);
  if (row.head > m.at) return false;
  view.dispatch({ selection: EditorSelection.cursor(m.at), scrollIntoView: true, userEvent: "select" });
  return true;
}

// Every other way to land on the marker's left edge (click, ↑ ↓, → from the line above) goes to the first
// content letter as well. From the first content letter the line start itself stays reachable, so no motion
// command can get stuck.
// Only bare carets moved by the user: selections, edits and host changes are left alone, and so is a composition.
// During a composition nothing is moved; a caret that landed on a marker right after the last syllable is put right
// by the refresh that ends it.
export const caretPastMarker = EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged && !tr.selection && tr.startState.field(preview, false)?.frozen === "compose" && tr.effects.some((e) => e.is(refresh))) {
    const { selection, readOnly } = tr.startState, head = selection.main.head;
    const at = readOnly || selection.ranges.length > 1 || !selection.main.empty ? head : caretStop(tr.startState, head);
    return at === head ? tr : [tr, { selection: EditorSelection.cursor(at), sequential: true }];
  }
  if (!tr.selection || tr.docChanged || !tr.isUserEvent("select")) return tr;
  if (tr.startState.readOnly || tr.startState.field(preview, false)?.frozen === "compose") return tr;
  const sel = tr.newSelection;
  if (sel.ranges.length > 1 || !sel.main.empty) return tr;
  const m = hiddenLead(tr.startState, sel.main.head);
  if (!m || sel.main.head >= m.at) return tr;
  if (m.line.number > 1 && sel.main.head === m.line.from && tr.startState.selection.main.head === m.at) return tr;
  return [tr, { selection: EditorSelection.cursor(m.at), sequential: true }];
});

export const editKeys = Prec.high(keymap.of([
  { key: "Enter", run: enterList },
  { key: "Backspace", run: backspaceAfterTable(tablesOf) },
  { key: "Backspace", run: backspaceMarker, shift: backspaceMarker },
  { key: "Ctrl-Backspace", mac: "Alt-Backspace", run: backspaceMarker },
  { key: "ArrowLeft", run: leftOfMarker },
  { key: "Ctrl-ArrowLeft", mac: "Alt-ArrowLeft", run: leftOfMarker },
  { key: "Home", run: homeToContent },
  { mac: "Cmd-ArrowLeft", run: homeToContent },
  { key: "Tab", run: (v) => shiftLines(v, 1), shift: (v) => shiftLines(v, -1) },
  { key: "Mod-b", run: formatWith(toggleBoldSelection) },
  { key: "Mod-u", run: formatWith(toggleUnderlineSelection) },
  // Alt+Shift+5 as in Google Docs. Ctrl/⌘+Shift+X was too close to Ctrl+X (cut). CodeMirror matches the
  // shifted digit through its keyCode fallback, so "%" on US layouts and other layouts both work.
  { key: "Alt-Shift-5", run: formatWith(toggleStrikeSelection) },
]));
