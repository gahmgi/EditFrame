// Typing `- [ ]` and going straight on: the checkbox that appeared must stay a checkbox.
import test from "node:test";
import assert from "node:assert/strict";
import { EditorSelection, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { undo } from "@codemirror/commands";
import { createState } from "../src/index.js";
import { taskCloseInput, taskShorthandInput, backspaceMarker } from "../src/core/keys.js";
import { closesTask, scanBlock } from "../src/core/marks.js";
import { macSafari } from "../src/core/config.js";
import { isSmartPunctuation, dropSmartPunctuation, holdCaret, caretEvents, watchKeys } from "../src/core/replace.js";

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

test("spellcheck is on only in Safari on a Mac", () => {
  const was = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const as = (n) => { Object.defineProperty(globalThis, "navigator", { value: n, configurable: true }); return macSafari(); };
  try {
    assert.equal(as({ vendor: "Apple Computer, Inc.", platform: "MacIntel", maxTouchPoints: 0 }), true);
    assert.equal(as({ vendor: "Apple Computer, Inc.", platform: "MacIntel", maxTouchPoints: 5 }), false, "iPad");
    assert.equal(as({ vendor: "Apple Computer, Inc.", platform: "iPhone", maxTouchPoints: 5 }), false);
    assert.equal(as({ vendor: "Google Inc.", platform: "MacIntel", maxTouchPoints: 0 }), false, "Chrome on a Mac");
    assert.equal(as({ vendor: "Google Inc.", platform: "Win32", maxTouchPoints: 0 }), false);
    assert.equal(as(undefined), false);
  } finally { if (was) Object.defineProperty(globalThis, "navigator", was); else delete globalThis.navigator; }
});

test("smart quotes and dashes are dropped, registered replacements are not", () => {
  for (const [was, now] of [['"', "“"], ['"', "”"], ["'", "’"], ["--", "—"], ["---", "—"], ["--", "–"],
    ["----", "——"], ["------", "———"], ["-----", "——"], ["...", "…"], ["......", "……"]]) {
    assert.equal(isSmartPunctuation(was, now), true, `${was} ${now}`);
  }
  for (const [was, now] of [["->", "→"], ["<-", "←"], ["***", "•"], ["ㅂ", "바"], ["emd", "—"], ["", "—"], ["--", ""], ["-", "—"], ["..", "…"], ["--", "…a"]]) {
    assert.equal(isSmartPunctuation(was, now), false, `${was} ${now}`);
  }
  const v = viewOf("a -- ");
  assert.equal(dropSmartPunctuation(v, 2, 4, "—"), true);
  assert.equal(v.text(), "a -- ");
  assert.equal(v.state.selection.main.head, 5, "the caret stays where the user typed");
  assert.equal(dropSmartPunctuation(viewOf("a "), 2, 2, "—"), false, "a dash typed on purpose stays");
  v.dispatch({ selection: EditorSelection.range(2, 4) });
  assert.equal(dropSmartPunctuation(v, 2, 4, "—"), false, "typed over a selection");
});

test("the editor has the handlers, and a bare caret is needed for a swap", () => {
  const handlers = createState("").facet(EditorView.inputHandler);
  assert.ok(handlers.includes(dropSmartPunctuation) && handlers.includes(taskCloseInput) && handlers.includes(taskShorthandInput));
});

test("holdCaret puts back a caret WebKit moved, and nothing else", () => {
  const before = createState("a -- ").update({ selection: { anchor: 5 } }).state;
  const page = (state, over = {}) => {
    const v = {
      state, hasFocus: true, moved: null, contentDOM: { contains: () => true },
      dispatch: (spec) => { v.state = v.state.update(spec).state; },
      posAtDOM: (node, offset) => offset, domAtPos: (offset) => ({ node: {}, offset }),
      root: { getSelection: () => ({ focusNode: {}, focusOffset: over.shown ?? 4, collapse: (n, o) => { v.moved = o; } }) },
      ...over,
    };
    holdCaret(v, before);
    return [v.state.selection.main.head, v.moved];
  };
  const shifted = before.update({ selection: { anchor: 4 } }).state;
  assert.deepEqual(page(shifted), [5, 5], "moved on the page and in the editor");
  assert.deepEqual(page(before), [5, 5], "moved on the page only");
  assert.deepEqual(page(before, { shown: 5 }), [5, null], "already right");
  assert.deepEqual(page(shifted, { hasFocus: false }), [4, null], "the editor was left");
  assert.deepEqual(page(createState("other").update({ selection: { anchor: 2 } }).state), [2, null], "another document");
});

test("any edit forgets the pending space; a host that holds edits back gets no half marker", () => {
  const v = viewOf("").type("- [ ]");
  v.dispatch({ changes: { from: 0, insert: "a\n" } });
  assert.equal(v.type(" b").text(), "a\n- [ ]  b");
  const held = viewOf("- [ ", 4, { extensions: [EditorState.transactionFilter.of((tr) => (tr.docChanged ? [] : tr))] });
  assert.equal(taskCloseInput(held, 4, 4, "]"), true);
  assert.equal(held.text(), "- [ ");
});

// An editor on a page where WebKit has just moved the caret one place left of where the user typed.
const droppedView = (options) => {
  const v = viewOf("a -- ", 5, options), keys = [];
  v.put = [];
  Object.assign(v, {
    hasFocus: true, posAtDOM: () => 4, domAtPos: (offset) => ({ node: {}, offset }),
    contentDOM: { contains: () => true, addEventListener: (n, f, capture) => keys.push([n, f, capture]), removeEventListener: (n, f) => keys.splice(keys.findIndex((k) => k[1] === f), 1) },
    root: { getSelection: () => ({ focusNode: {}, focusOffset: 0, collapse: (n, o) => v.put.push(o) }) },
  });
  v.watch = watchKeys(v);
  v.key = () => { for (const [n, f] of keys) if (n === "keydown") f({}); };
  v.keys = keys;
  assert.equal(dropSmartPunctuation(v, 2, 4, "—"), true);
  return v;
};

test("the next key or composition puts the caret back without waiting for the timer, once", () => {
  const key = droppedView();
  key.key(); key.key();
  assert.deepEqual(key.put, [5], "a key");
  const compose = droppedView();
  assert.equal(caretEvents.compositionstart({}, compose), false);
  compose.key();
  assert.deepEqual(compose.put, [5], "a composition");
  const press = droppedView();
  assert.equal(caretEvents.mousedown({}, press), false);
  press.key();
  assert.deepEqual(press.put, [], "a press");
});

test("keys are heard on the element, before CodeMirror (which skips the first one after a composition)", () => {
  const v = droppedView();
  assert.equal(caretEvents.keydown, undefined);
  assert.deepEqual(v.keys.map(([n, , capture]) => [n, capture]), [["keydown", true]]);
  v.watch.destroy();
  assert.equal(v.keys.length, 0);
});

test("text that comes without a key goes in at the caret the user sees", () => {
  const press = (v, over = {}) => caretEvents.beforeinput({ inputType: "insertText", data: " ", ...over }, v);
  const moved = (options) => { const v = droppedView(options); v.dispatch({ selection: { anchor: 4 }, userEvent: "select" }); return v; };
  const v = moved();
  assert.equal(press(v), true, "WebKit does not put it in as well");
  assert.deepEqual([v.text(), v.state.selection.main.head, v.put], ["a --  ", 6, [5]]);
  assert.equal(press(v), false, "only the first one");
  assert.equal(press(moved(), { inputType: "insertCompositionText" }), false);
  assert.equal(press(viewOf("a")), false, "nothing was dropped");
  const seen = [];
  const host = moved({ extensions: [EditorView.inputHandler.of((view, from, to, text) => { seen.push([from, to, text]); return true; })] });
  assert.equal(press(host), true);
  assert.deepEqual([seen, host.text()], [[[5, 5, " "]], "a -- "], "the handlers get it first, like typed text");
});

test("a second swap in the same go is not taken when the first would have moved it", () => {
  const swap = { inputType: "insertReplacementText" };
  assert.equal(caretEvents.beforeinput(swap, droppedView()), true, "`--` to one dash: the place is one off");
  const quote = viewOf('"->', 3);
  assert.equal(dropSmartPunctuation(quote, 0, 1, "“"), true);
  assert.equal(caretEvents.beforeinput(swap, quote), false, "a quote keeps its length, so `->` still becomes an arrow");
  assert.equal(caretEvents.beforeinput(swap, viewOf("->")), false, "nothing was dropped");
});
