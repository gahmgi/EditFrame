// Typing `- [ ]` and going straight on: the checkbox that appeared must stay a checkbox.
import test from "node:test";
import assert from "node:assert/strict";
import { EditorSelection, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { undo } from "@codemirror/commands";
import { createState } from "../src/index.js";
import { taskCloseInput, taskShorthandInput, backspaceMarker } from "../src/core/keys.js";
import { closesTask, scanBlock } from "../src/core/marks.js";

const viewOf = (doc, at = doc.length, options) => {
  const v = { state: createState(doc, options), dispatch: (...specs) => { v.state = v.state.update(...specs).state; } };
  v.dispatch({ selection: EditorSelection.cursor(at) });
  // The same order as the editor: the handlers first, plain insertion when none takes the text.
  v.type = (s) => {
    for (const ch of s) {
      const at = v.state.selection.main.head;
      if (taskShorthandInput(v, at, at, ch) || taskCloseInput(v, at, at, ch)) continue;
      v.dispatch({ ...v.state.replaceSelection(ch), userEvent: "input.type" });
    }
    return v;
  };
  v.text = () => v.state.sliceDoc();
  return v;
};

test("closesTask: one `]` short of an empty marker", () => {
  for (const s of ["- [ ", "  - [ ", "* [ ", "+ [ ", "\t- [ "]) assert.equal(closesTask(s), true, JSON.stringify(s));
  for (const s of ["[ ", "- [", "- [x", "-[ ", "1. [ ", "- a [ ", "- [ ]", "", null]) assert.equal(closesTask(s), false, JSON.stringify(s));
});

test("text typed right after `- [ ]` stays a task", () => {
  assert.equal(viewOf("").type("- [ ]12:00").text(), "- [ ] 12:00");
  assert.equal(viewOf("- ").type("[ ]12:00").text(), "- [ ] 12:00", "on a bullet that was already there");
  assert.equal(viewOf("## h\n- [ ] a\n  - ").type("[ ]글").text(), "## h\n- [ ] a\n  - [ ] 글");
  assert.equal(scanBlock(viewOf("").type("- [ ]1").text()).type, "task");
});

test("typing the space as well gives one space, and only that one is taken", () => {
  assert.equal(viewOf("").type("- [ ] 12:00").text(), "- [ ] 12:00");
  assert.equal(viewOf("").type("- [ ]  a").text(), "- [ ]  a");
  assert.equal(viewOf("").type("- [ ] a b").text(), "- [ ] a b");
  assert.equal(viewOf("- [ ] ").type(" a").text(), "- [ ]  a", "a marker that was not just closed");
  assert.equal(viewOf("").type("[] a").text(), "- [ ] a", "the `[] ` shorthand is unchanged");
});

test("a caret move forgets the pending space", () => {
  const v = viewOf("x\n").type("- [ ]");
  v.dispatch({ selection: EditorSelection.cursor(0) });
  v.dispatch({ selection: EditorSelection.cursor(v.state.doc.length) });
  assert.equal(v.type(" a").text(), "x\n- [ ]  a");
});

test("left as typed: links, checked boxes, the middle of a line, code, other forms", () => {
  assert.equal(viewOf("").type("- [x](u)").text(), "- [x](u)");
  assert.equal(viewOf("").type("a [ ]b").text(), "a [ ]b");
  assert.equal(viewOf("").type("[ ]b").text(), "[ ]b");
  assert.equal(viewOf("- ").type("[]b").text(), "- []b");
  assert.equal(viewOf("- [ 뒤", 4).type("]").text(), "- [ ]뒤", "text after the caret");
  assert.equal(viewOf("```\n").type("- [ ]b").text(), "```\n- [ ]b");
  const ro = viewOf("- [ ", 4, { readOnly: true });
  assert.equal(taskCloseInput(ro, 4, 4, "]"), false);
  const composing = viewOf("- [ ");
  composing.composing = true;
  assert.equal(taskCloseInput(composing, 4, 4, "]"), false);
});

test("one undo takes back only the added space; Backspace removes the whole marker", () => {
  const v = viewOf("").type("- [ ]");
  assert.equal(v.text(), "- [ ] ");
  assert.ok(undo(v));
  assert.equal(v.text(), "- [ ]");
  const t = viewOf("").type("- [ ]12");
  assert.ok(undo(t));
  assert.equal(t.text(), "- [ ] ", "undoing what was typed next leaves the space");
  assert.equal(t.type("34").text(), "- [ ] 34");
  const b = viewOf("").type("- [ ]");
  assert.ok(backspaceMarker(b));
  assert.equal(b.text(), "");
});

test("a \\r\\n document keeps its line breaks", () => {
  assert.equal(viewOf("앞\r\n- ", 4).type("[ ]a").text(), "앞\r\n- [ ] a");
});

test("the editor has the handlers, and spellcheck stays off (it lets in the smart quotes and dashes of macOS)", () => {
  const state = createState("");
  const handlers = state.facet(EditorView.inputHandler);
  assert.ok(handlers.includes(taskCloseInput) && handlers.includes(taskShorthandInput));
  assert.ok(state.facet(EditorView.contentAttributes).some((a) => a.spellcheck === "false"));
  assert.ok(!state.facet(EditorView.contentAttributes).some((a) => a.spellcheck === "true"));
});

test("any edit forgets the pending space; a host that holds edits back gets no half marker", () => {
  const v = viewOf("").type("- [ ]");
  v.dispatch({ changes: { from: 0, insert: "a\n" } });
  assert.equal(v.type(" b").text(), "a\n- [ ]  b");
  const held = viewOf("- [ ", 4, { extensions: [EditorState.transactionFilter.of((tr) => (tr.docChanged ? [] : tr))] });
  assert.equal(taskCloseInput(held, 4, 4, "]"), true);
  assert.equal(held.text(), "- [ ");
});
