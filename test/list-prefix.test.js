// The hidden list marker is one unit for the caret, and list depth follows nesting, not raw columns.
import test from "node:test";
import assert from "node:assert/strict";
import { createState, caretStop } from "../src/index.js";
import { createListDepth, scanBlock } from "../src/core/marks.js";
import { backspaceMarker } from "../src/core/keys.js";
import { preview, refresh } from "../src/core/preview.js";

const depths = (text) => { const f = createListDepth(); return text.split("\n").map((l) => f(l, scanBlock(l))); };
const moveTo = (state, pos, userEvent = "select") => state.update({ selection: { anchor: pos }, userEvent }).state;

test("depth grows by one per nesting level", () => {
  assert.deepEqual(depths("1. a\n   1. b\n      1. c\n         1. d\n   2. e\n2. f"), [0, 1, 2, 3, 1, 0]);
  assert.deepEqual(depths("- a\n  - [ ] b\n    - c"), [0, 1, 2]);
  assert.deepEqual(depths("1. a\n   - b\n     - c"), [0, 1, 2], "bullets under a number");
});

test("depth: blank lines keep the list, text at the margin ends it", () => {
  assert.deepEqual(depths("1. a\n\n   1. b"), [0, null, 1]);
  assert.deepEqual(depths("1. a\ntext\n  - b"), [0, null, 1], "no item above: column-based level");
  assert.deepEqual(depths("- a\n - b\n - c"), [0, 0, 0], "one extra space is a sibling");
  assert.deepEqual(depths("1. a\n  1. b\n    1. c"), [0, 1, 2]);
});

test("a caret put on or inside a task or bullet marker moves to the content", () => {
  const s = createState("## h\n- [ ] \n- item");
  const task = s.doc.line(2), bullet = s.doc.line(3);
  for (let c = 0; c <= 6; c++) assert.equal(moveTo(s, task.from + c).selection.main.head, task.from + 6, `task column ${c}`);
  for (let c = 0; c <= 2; c++) assert.equal(moveTo(s, bullet.from + c).selection.main.head, bullet.from + 2);
});

test("typing right after such a move keeps the task", () => {
  const s = moveTo(createState("## h\n- [ ] "), 10);
  assert.equal(s.update(s.replaceSelection("글")).state.sliceDoc(), "## h\n- [ ] 글");
});

test("selections, host moves, raw mode and a caret already at the content are left alone", () => {
  const doc = "## h\n- [ ] a";
  const s = createState(doc);
  assert.equal(s.update({ selection: { anchor: 5, head: 11 }, userEvent: "select" }).state.selection.main.from, 5);
  assert.equal(s.update({ selection: { anchor: 7 } }).state.selection.main.head, 7, "no user event");
  assert.equal(moveTo(createState(doc, { raw: true }), 7).selection.main.head, 7);
  assert.equal(moveTo(moveTo(s, 11), 5).selection.main.head, 5, "not stuck");
});

test("fenced code is plain text for the caret", () => {
  const s = createState("```\n- foo\n```\n- bar");
  assert.equal(moveTo(s, 4).selection.main.head, 4);
  assert.equal(caretStop(s, 5), 5);
  assert.equal(caretStop(s, 14), 16);
});

test("ordered items: the caret skips the hidden indentation only", () => {
  const s = createState("1. a\n   1. b\nx");
  assert.equal(moveTo(s, 5).selection.main.head, 8);
  assert.equal(moveTo(s, 9).selection.main.head, 9);
  assert.equal(moveTo(s, 0).selection.main.head, 0);
});

test("Backspace before a nested number moves the item out", () => {
  let s = moveTo(createState("1. a\n   1. b\nx"), 8);
  const view = { get state() { return s; }, dispatch(...t) { s = s.update(...t).state; } };
  assert.equal(backspaceMarker(view), true);
  assert.equal(s.sliceDoc(), "1. a\n2. b\nx");
});

test("first line: ↑ or Ctrl+Home from the content does not reach the marker's left edge", () => {
  const s = moveTo(createState("- [ ] a\nb"), 6);
  assert.equal(moveTo(s, 0).selection.main.head, 6);
});

test("after a composition the refresh puts a caret on a marker right", () => {
  let s = createState("\n- [ ] ");
  s = s.update({ changes: { from: 0, insert: "글" }, selection: { anchor: 1 }, userEvent: "input.type.compose" }).state;
  assert.equal(s.field(preview).frozen, "compose");
  s = moveTo(s, 2);
  assert.equal(s.selection.main.head, 2, "untouched while composing");
  s = s.update({ effects: refresh.of(null) }).state;
  assert.equal(s.selection.main.head, 8);
});
