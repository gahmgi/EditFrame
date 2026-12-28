// Typing `- [ ]` and going straight on: the checkbox that appeared must stay a checkbox.
import test from "node:test";
import assert from "node:assert/strict";
import { EditorSelection, EditorState, Transaction } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { undo } from "@codemirror/commands";
import { createState } from "../src/index.js";
import { taskCloseInput, taskShorthandInput, backspaceMarker } from "../src/core/keys.js";
import { closesTask, scanBlock } from "../src/core/marks.js";
import { macSafari } from "../src/core/config.js";
import { isSmartPunctuation, dropSmartPunctuation, plainPunctuation, swapCaret, SwapCaret } from "../src/core/replace.js";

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
  v.plugin = () => null;
  return v;
};

const MAC_SAFARI = { vendor: "Apple Computer, Inc.", platform: "MacIntel", maxTouchPoints: 0 };
const withNavigator = (n, run) => {
  const was = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", { value: n, configurable: true });
  try { return run(); } finally { if (was) Object.defineProperty(globalThis, "navigator", was); else delete globalThis.navigator; }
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

test("spellcheck is on, and swaps are watched, only in Safari on a Mac", () => {
  const as = (n) => withNavigator(n, () => [macSafari(), createState("").facet(EditorView.inputHandler).includes(dropSmartPunctuation)]);
  assert.deepEqual(as(MAC_SAFARI), [true, true]);
  assert.deepEqual(as({ ...MAC_SAFARI, maxTouchPoints: 5 }), [false, false], "iPad");
  assert.deepEqual(as({ vendor: "Apple Computer, Inc.", platform: "iPhone", maxTouchPoints: 5 }), [false, false]);
  assert.deepEqual(as({ vendor: "Google Inc.", platform: "MacIntel", maxTouchPoints: 0 }), [false, false], "Chrome on a Mac");
  assert.deepEqual(as({ vendor: "Google Inc.", platform: "Win32", maxTouchPoints: 0 }), [false, false]);
  assert.deepEqual(as(undefined), [false, false]);
  assert.ok(plainPunctuation.includes(swapCaret), "dropping a swap needs the caret kept");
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

test("the editor has the handlers", () => {
  const handlers = createState("").facet(EditorView.inputHandler);
  assert.ok(handlers.includes(taskCloseInput) && handlers.includes(taskShorthandInput));
});

test("any edit forgets the pending space; a host that holds edits back gets no half marker", () => {
  const v = viewOf("").type("- [ ]");
  v.dispatch({ changes: { from: 0, insert: "a\n" } });
  assert.equal(v.type(" b").text(), "a\n- [ ]  b");
  const held = viewOf("- [ ", 4, { extensions: [EditorState.transactionFilter.of((tr) => (tr.docChanged ? [] : tr))] });
  assert.equal(taskCloseInput(held, 4, 4, "]"), true);
  assert.equal(held.text(), "- [ ");
});

// An editor on a page, with the listeners SwapCaret puts on it. `page` is where the page shows the caret.
const pageOf = (doc, at = doc.length, options) => {
  const v = viewOf(doc, at, options), on = {};
  Object.assign(v, {
    hasFocus: true, page: at, posAtDOM: (node, offset) => offset, domAtPos: (offset) => ({ node: {}, offset }),
    contentDOM: {
      contains: () => true,
      addEventListener: (type, f, capture) => { assert.equal(capture, true, "before CodeMirror's own listeners"); (on[type] ??= []).push(f); },
      removeEventListener: (type, f, capture) => { if (capture) on[type] = on[type].filter((x) => x !== f); },
    },
    root: { getSelection: () => ({ focusNode: {}, get focusOffset() { return v.page; }, collapse: (n, o) => { v.page = o; } }) },
    dispatch: (...specs) => {
      const tr = v.state.update(...specs), changed = tr.docChanged;
      if (changed) v.typed = tr.annotation(Transaction.userEvent);
      v.state = tr.state;
      v.caret.update({ docChanged: changed, changes: tr.changes, transactions: [tr], state: tr.state });
    },
  });
  v.caret = new SwapCaret(v);
  v.plugin = (p) => (p === swapCaret ? v.caret : null);
  v.on = on;
  // Returns whether the event was taken from WebKit.
  // Like the browser, it lets waiting work (`v.later`: CodeMirror reading the page) run after each listener.
  v.fire = (type, e = {}) => {
    let taken = 0;
    for (const f of on[type] ?? []) { f({ preventDefault: () => taken++, stopImmediatePropagation: () => taken++, ...e }); const work = v.later; v.later = null; work?.(); }
    return taken === 2;
  };
  v.swap = (end, start = end - 1) => v.fire("beforeinput", { inputType: "insertReplacementText", getTargetRanges: () => (end == null ? [] : [{ startContainer: {}, startOffset: start, endContainer: {}, endOffset: end }]) });
  v.webkit = (head) => { v.page = head; v.dispatch({ selection: { anchor: head }, userEvent: "select" }); };
  v.carets = () => [v.state.selection.main.head, v.page];
  return v;
};
// `a -- ` where the dash was dropped and WebKit moved the caret one place left.
const dropped = (options) => {
  const v = pageOf("a -- ", 5, options);
  assert.equal(v.swap(4), false);
  assert.equal(dropSmartPunctuation(v, 2, 4, "—"), true);
  v.webkit(4);
  return v;
};

test("the next key, composition or timer puts the caret back, each on its own", async () => {
  for (const type of ["keydown", "compositionstart"]) {
    const v = dropped();
    v.fire(type);
    assert.deepEqual(v.carets(), [5, 5], type);
    v.webkit(2);
    v.fire(type);
    assert.deepEqual(v.carets(), [2, 2], "once");
  }
  const v = dropped();
  await new Promise((done) => setTimeout(done, 5));
  assert.deepEqual(v.carets(), [5, 5], "timer");
  const right = pageOf("a -> ");
  right.swap(4); right.fire("keydown"); right.webkit(1); right.fire("keydown");
  assert.deepEqual(right.carets(), [1, 1], "nothing to put back, and the arrow key after it counts");
});

test("the caret is put back on the page too when WebKit has not reported its move", () => {
  const v = pageOf("a -- ");
  v.swap(4); dropSmartPunctuation(v, 2, 4, "—");
  v.page = 4;
  v.fire("keydown");
  assert.deepEqual(v.carets(), [5, 5]);
});

test("a swap that goes through keeps the user's caret as well, also when a dropped one follows", () => {
  const v = pageOf('- "a"->b');
  v.swap(7);
  v.dispatch({ changes: { from: 5, to: 7, insert: "→" }, selection: { anchor: 6 }, userEvent: "input.type" }); // where WebKit leaves it on a bullet line
  v.fire("keydown");
  assert.deepEqual([v.text(), ...v.carets()], ['- "a"→b', 7, 7]);
  const q = pageOf('***"');
  q.swap(3);
  q.dispatch({ changes: { from: 0, to: 3, insert: "•" }, selection: { anchor: 1 }, userEvent: "input.type" });
  q.swap(2);
  assert.equal(dropSmartPunctuation(q, 1, 2, "“"), true);
  q.fire("keydown");
  assert.deepEqual([q.text(), ...q.carets()], ['•"', 2, 2]);
});

test("a caret put elsewhere on purpose is not taken back", () => {
  const press = dropped();
  press.fire("mousedown"); press.webkit(1); press.fire("keydown");
  assert.deepEqual(press.carets(), [1, 1], "a press");
  const host = dropped();
  host.dispatch({ selection: { anchor: 1 } }); host.page = 1; host.fire("keydown");
  assert.deepEqual(host.carets(), [1, 1], "the host");
  const left = dropped();
  left.hasFocus = false; left.fire("keydown");
  assert.deepEqual(left.carets(), [4, 4], "the editor was left");
});

test("text that comes without a key goes in at the user's caret", () => {
  const type = (v, over) => v.fire("beforeinput", { inputType: "insertText", data: " ", ...over });
  const v = dropped();
  assert.equal(type(v), true, "WebKit does not put it in as well");
  assert.deepEqual([v.text(), v.state.selection.main.head], ["a --  ", 6]);
  assert.equal(v.typed, "input.type", "undo groups it with typing");
  assert.equal(type(v), false, "only the first one");
  assert.equal(type(dropped(), { inputType: "insertCompositionText" }), false);
  assert.equal(type(dropped(), { data: null }), false);
  assert.equal(type(pageOf("a")), false, "no swap");
  const cell = dropped();
  cell.hasFocus = false;
  assert.equal(type(cell), false, "an input inside the editor (table cell)");
  const seen = [];
  const host = dropped({ extensions: [EditorView.inputHandler.of((view, from, to, text) => { seen.push([from, to, text]); return true; })] });
  assert.equal(type(host), true);
  assert.deepEqual([seen, host.text()], [[[5, 5, " "]], "a -- "], "the handlers get it first, like typed text");
});

test("the next swap in the same go is stopped only when the dropped one moved its place", () => {
  assert.equal(dropped().swap(3), true, "`--` to one dash: one off");
  assert.equal(dropped().swap(null), true, "place unknown");
  // `음... ` typed before `-- 끝`: the swap of `--` comes two places early, on `. `, which ends at the caret.
  const before = pageOf("음... -- 끝", 5);
  before.swap(4, 1);
  assert.equal(dropSmartPunctuation(before, 1, 4, "…"), true);
  assert.equal(before.swap(5, 3), true, "the swap of a `--` after the caret");
  assert.equal(before.swap(5), true, "a space is no letter");
  const syllable = pageOf("음...네");
  syllable.swap(4, 1);
  assert.equal(dropSmartPunctuation(syllable, 1, 4, "…"), true);
  assert.equal(syllable.swap(4), true, "not at the caret");
  assert.equal(syllable.swap(6, 4), true, "past the caret");
  assert.equal(syllable.swap(5), false, "an input method changing the syllable before the caret");
  const word = pageOf("음...가나");
  word.swap(4, 1);
  assert.equal(dropSmartPunctuation(word, 1, 4, "…"), true);
  assert.equal(word.swap(6, 4), true, "two letters");
  const late = pageOf("...')");
  late.swap(3);
  late.later = () => dropSmartPunctuation(late, 0, 3, "…");
  assert.equal(late.swap(2), true, "the first one is read only when the second comes");
  const quote = pageOf('"-> ');
  quote.swap(1);
  assert.equal(dropSmartPunctuation(quote, 0, 1, "“"), true);
  assert.equal(quote.swap(3), false, "a quote keeps its length, so `->` still becomes an arrow");
  const picked = pageOf("a -- ");
  picked.dispatch({ selection: EditorSelection.range(2, 4) });
  picked.swap(4);
  assert.equal(picked.caret.swap, null, "typed over a selection");
  const ro = pageOf("a", 1, { readOnly: true });
  ro.swap(1);
  assert.equal(ro.caret.swap, null);
});

test("nothing is left on the page when the editor goes away", () => {
  const v = dropped();
  v.caret.destroy();
  assert.deepEqual(Object.values(v.on).flat(), []);
  assert.equal(v.caret.swap, null);
});
