import { test } from "node:test";
import assert from "node:assert/strict";
import { EditorSelection } from "@codemirror/state";
import { undo } from "@codemirror/commands";
import { createState } from "../src/index.js";
import { enterList, backspaceMarker, shiftLines } from "../src/core/keys.js";
import { preview } from "../src/core/preview.js";

// List keys on a real EditorState: what the text is after a run of keys. Each case is typed the way a user
// types it — letters, Enter, Tab, Shift+Tab, Backspace — and the whole document is compared.
// The first four are the cases that felt wrong in use (2026-11-27): the screen showed one thing and the
// text was another.

const viewOf = (state) => {
  const v = { state, dispatch: (...specs) => { v.state = v.state.update(...specs).state; } };
  return v;
};
const KEYS = {
  Enter: (v) => enterList(v) || v.dispatch(v.state.replaceSelection(v.state.lineBreak)),
  Tab: (v) => shiftLines(v, 1),
  ShiftTab: (v) => shiftLines(v, -1),
  Backspace: (v) => {
    if (backspaceMarker(v)) return;
    const at = v.state.selection.main.head;
    const line = v.state.doc.lineAt(at);
    // At a line start the whole line break goes (two characters in a CRLF document).
    const from = at > line.from ? at - 1 : Math.max(0, line.from - v.state.lineBreak.length);
    v.dispatch({ changes: { from, to: at }, userEvent: "delete.backward" });
  },
};
// Steps are key names or text to type. The caret starts at the end of `doc`.
function run(doc, ...steps) {
  const s0 = createState(doc);
  const v = viewOf(s0.update({ selection: { anchor: s0.doc.length } }).state);
  for (const step of steps) {
    if (KEYS[step]) KEYS[step](v);
    else v.dispatch(v.state.replaceSelection(step), { userEvent: "input.type" });
  }
  return v;
}
const text = (v) => v.state.sliceDoc();
const lines = (...l) => l.join("\n");

test("1 Enter on an empty sub-item steps out and keeps the bullet", () => {
  const v = run("", "- a", "Enter", "Tab", "b", "Enter", "Enter", "c");
  assert.equal(text(v), lines("- a", "  - b", "- c"));
});

test("1 Enter on an empty top-level item still ends the list", () => {
  const v = run("", "- a", "Enter", "Enter", "c");
  assert.equal(text(v), lines("- a", "c"));
  const deep = run("", "- a", "Enter", "Tab", "b", "Enter", "Enter", "Enter", "c");
  assert.equal(text(deep), lines("- a", "  - b", "c"), "out one level, then out of the list");
});

test("2 Backspace on an empty sub-item steps out and keeps the bullet", () => {
  const v = run("", "- a", "Enter", "Tab", "Backspace", "x");
  assert.equal(text(v), lines("- a", "- x"));
  const top = run("", "- a", "Enter", "Backspace", "x");
  assert.equal(text(top), lines("- a", "x"), "top level: the marker goes, as before");
  const full = run(lines("- a", "  - b"));
  full.dispatch({ selection: { anchor: full.state.doc.line(2).from + 4 } });
  KEYS.Backspace(full);
  assert.equal(text(full), lines("- a", "  b"), "an item with content: only the marker goes, as before");
});

test("3 Tab stops one level below the line above", () => {
  assert.equal(text(run("- first", "Tab", "Tab", "Tab")), "- first", "nothing above: Tab does not indent");
  assert.equal(text(run(lines("para", "- first"), "Tab", "Tab", "Tab")), lines("para", "- first"));
  assert.equal(text(run(lines("- a", "- first"), "Tab", "Tab", "Tab")), lines("- a", "  - first"));
});

test("4 a sub-item under a numbered item starts at 1, three columns in", () => {
  const v = run("", "1. one", "Enter", "Tab", "sub");
  assert.equal(text(v), lines("1. one", "   1. sub"));
  const more = run("", "1. one", "Enter", "Tab", "sub", "Enter", "next", "Enter", "Enter", "two");
  assert.equal(text(more), lines("1. one", "   1. sub", "   2. next", "2. two"), "stepping out continues the outer numbers");
});

test("Tab then Shift+Tab gives the line back byte for byte", () => {
  for (const doc of [lines("- a", "- b"), lines("1. one", "2. two"), lines("10. ten", "11. eleven"), lines("- [ ] a", "- [x] b"), lines("1. one", "- b")]) {
    assert.equal(text(run(doc, "Tab", "ShiftTab")), doc, JSON.stringify(doc));
  }
});

test("other lines are never rewritten: later siblings keep their numbers", () => {
  const v = run(lines("1. a", "2. b", "3. c"));
  v.dispatch({ selection: { anchor: v.state.doc.line(2).to } });
  KEYS.Tab(v);
  assert.equal(text(v), lines("1. a", "   1. b", "3. c"));
});

test("a selected block moves by the first item's step and keeps its shape and numbers", () => {
  const doc = lines("1. a", "2. b", "   - x", "3. c", "after");
  const v = run(doc);
  v.dispatch({ selection: EditorSelection.range(v.state.doc.line(2).from, v.state.doc.line(4).to) });
  KEYS.Tab(v);
  assert.equal(text(v), lines("1. a", "   2. b", "      - x", "   3. c", "after"));
  KEYS.Tab(v);
  assert.equal(text(v), lines("1. a", "   2. b", "      - x", "   3. c", "after"), "cannot nest deeper: nothing moves");
  KEYS.ShiftTab(v);
  assert.equal(text(v), doc);
});

test("plain lines keep the two-space Tab", () => {
  assert.equal(text(run("plain", "Tab")), "  plain");
  assert.equal(text(run("  plain", "ShiftTab")), "plain");
  assert.equal(text(run("", "Tab")), "  ", "a bare caret on an empty line still indents");
  assert.equal(text(run("\t- b", "Tab")), "  \t- b", "tab-indented items are not judged by column");
});

test("read-only: the keys change nothing", () => {
  const s0 = createState(lines("- a", "  - "), { readOnly: true });
  const v = viewOf(s0.update({ selection: { anchor: s0.doc.length } }).state);
  assert.equal(shiftLines(v, -1), false);
  assert.equal(enterList(v), false);
  assert.equal(backspaceMarker(v), false);
  assert.equal(text(v), lines("- a", "  - "));
});

test("each step is one undo", () => {
  const v = run("", "1. one", "Enter", "Tab");
  assert.equal(text(v), lines("1. one", "   1. "));
  undo(v);
  assert.equal(text(v), lines("1. one", "2. "), "indent and renumber come back together");
});

test("CRLF documents: the same keys, the same text, every break still \\r\\n", () => {
  const crlf = (...l) => l.join("\r\n");
  const a = run(crlf("- a", "  - b"), "Enter", "Enter", "c");
  assert.equal(text(a), crlf("- a", "  - b", "- c"));
  assert.equal(a.state.doc.lines, 3);
  const b = run(crlf("1. one", "2. "), "Tab", "sub");
  assert.equal(text(b), crlf("1. one", "   1. sub"));
  const c = run(crlf("- a", "  - "), "Backspace", "x");
  assert.equal(text(c), crlf("- a", "- x"));
  assert.equal(c.state.doc.lines, 2);
  const d = run(crlf("- first", "- second"), "Tab", "Tab");
  assert.equal(text(d), crlf("- first", "  - second"));
});

test("stepping in or out redraws at once — it is not held back as typing", () => {
  // Typing leaves the preview "hot" (decorations held still for the IME). A list key must not: the item
  // would keep its old depth on screen while the text has already moved.
  const typed = run("", "- a", "Enter", "Tab", "b");
  assert.equal(typed.state.field(preview).frozen, "hot", "plain typing is still guarded");
  for (const keys of [["Enter", "Enter"], ["Enter", "Backspace"], ["ShiftTab"], ["Enter", "Tab"]]) {
    const v = run("", "- a", "Enter", "Tab", "b", ...keys);
    assert.equal(v.state.field(preview).frozen, false, keys.join(" "));
  }
});

test("two selections that share a line: every selected line still moves once", () => {
  const v = run(lines("- a", "- b", "- c", "- d", "- e"));
  const L = (n) => v.state.doc.line(n);
  v.dispatch({ selection: EditorSelection.create([EditorSelection.range(L(2).from, L(3).to), EditorSelection.range(L(3).from + 1, L(5).to)]) });
  KEYS.Tab(v);
  assert.equal(text(v), lines("- a", "  - b", "  - c", "  - d", "  - e"));
});

test("a selection that ends at the start of the next line leaves that line alone", () => {
  const v = run(lines("- a", "- b", "- c"));
  v.dispatch({ selection: EditorSelection.range(v.state.doc.line(2).from, v.state.doc.line(3).from) });
  KEYS.Tab(v);
  assert.equal(text(v), lines("- a", "  - b", "- c"));
  const p = run(lines("one", "two"));
  p.dispatch({ selection: EditorSelection.range(0, p.state.doc.line(2).from) });
  KEYS.Tab(p);
  assert.equal(text(p), lines("  one", "two"));
});
