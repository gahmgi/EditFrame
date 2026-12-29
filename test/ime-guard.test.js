import { test } from "node:test";
import assert from "node:assert/strict";
import { EditorSelection } from "@codemirror/state";
import { createState } from "../src/index.js";
import { preview, compositionWatch } from "../src/core/preview.js";
import { keyAfterSyllable } from "../src/core/keys.js";

// The IME guard at state level: while composing or "hot" (just typed), decorations are only mapped,
// never recomputed. Browser behaviour (CodeMirror reading real IME input) is covered by
// scripts/replay-traces.mjs; real iOS needs a device.

const countDeco = (state) => { let n = 0; state.field(preview).deco.between(0, state.doc.length, () => { n++; }); return n; };
const type = (state, text, userEvent = "input.type") => {
  const h = state.selection.main.head;
  return state.update({ changes: { from: h, insert: text }, selection: EditorSelection.cursor(h + text.length), userEvent }).state;
};

test("typing makes the field hot and maps decorations instead of rebuilding them", () => {
  let s = createState("- [ ] 장보기\n두 번째 줄");
  s = s.update({ selection: EditorSelection.cursor(s.doc.line(1).to) }).state;
  const before = countDeco(s);
  s = type(s, " **굵");
  assert.equal(s.field(preview).frozen, "hot");
  assert.equal(countDeco(s), before, "no new bold decoration while hot");
  s = type(s, "게**");
  assert.equal(countDeco(s), before);
  assert.equal(s.sliceDoc(), "- [ ] 장보기 **굵게**\n두 번째 줄");
  // Caret leaves the line → recompute now (bold markers get hidden).
  s = s.update({ selection: EditorSelection.cursor(s.doc.length) }).state;
  assert.equal(s.field(preview).frozen, false);
  assert.ok(countDeco(s) > before);
});

test("selection moves within the hot line keep the frozen set", () => {
  let s = createState("가나다\n라");
  s = s.update({ selection: EditorSelection.cursor(3) }).state;
  s = type(s, "마");
  const frozen = s.field(preview);
  s = s.update({ selection: EditorSelection.cursor(1) }).state;
  assert.equal(s.field(preview), frozen);
});

test("composition transactions freeze as 'compose'; insertReplacementText-style replace stays mapped", () => {
  let s = createState("**굵게** ");
  s = type(s, "ㅌ", "input.type.compose");
  assert.equal(s.field(preview).frozen, "compose");
  // WebKit replacement: the previous letter is replaced (arrives as a DOM change → input.type).
  const h = s.selection.main.head;
  s = s.update({ changes: { from: h - 1, to: h, insert: "테" }, selection: EditorSelection.cursor(h), userEvent: "input.type" }).state;
  assert.equal(s.field(preview).frozen, "compose", "still composing — not downgraded to hot");
  assert.equal(s.sliceDoc(), "**굵게** 테");
});

test("non-typing edits (Enter list continuation, checkbox, undo) recompute immediately", () => {
  let s = createState("- [ ] 가");
  s = type(s, "나");
  assert.equal(s.field(preview).frozen, "hot");
  s = s.update({ changes: { from: s.doc.length, insert: "\n- [ ] " }, selection: EditorSelection.cursor(s.doc.length + 7), userEvent: "input" }).state;
  assert.equal(s.field(preview).frozen, false);
});

// The view side of the guard, with a stand-in view: `composing` is what CodeMirror reports.
const watched = (doc) => {
  const view = { state: createState(doc), composing: true, redraws: 0 };
  const watch = compositionWatch.create(view);
  view.dispatch = (spec) => {
    const tr = view.state.update(spec);
    if (!tr.docChanged) view.redraws++;
    view.state = tr.state;
    watch.update({ state: tr.state, docChanged: tr.docChanged, transactions: [tr], view });
  };
  return { view, stop: () => watch.destroy() };
};
const typed = (view, text, userEvent) => { const h = view.state.selection.main.head; view.dispatch({ changes: { from: h, insert: text }, selection: EditorSelection.cursor(h + text.length), userEvent }); };

test("a command right after a syllable is drawn at once; typing after it is still held", async () => {
  for (const userEvent of ["input", "input.indent", "input.dedent", "input.format"]) {
    const { view, stop } = watched("- [ ] ");
    typed(view, "한", "input.type.compose");
    view.composing = false; // compositionend; the refresh that follows it has not run yet
    typed(view, "\n- [ ] ", userEvent);
    await null;
    assert.equal(view.state.field(preview).frozen, false, userEvent);
    assert.equal(view.redraws, 1);
    stop();
  }
  const { view, stop } = watched("- [ ] ");
  typed(view, "한", "input.type.compose");
  view.composing = false;
  typed(view, ".", "input.type");
  await null;
  assert.equal(view.state.field(preview).frozen, "compose", "typing");
  view.composing = true;
  typed(view, "\n", "input");
  await null;
  assert.equal(view.state.field(preview).frozen, "compose", "a syllable is open: never redrawn");
  assert.equal(view.redraws, 0);
  stop();
});

test("a redraw that comes due while the next syllable is open is skipped", async () => {
  const { view, stop } = watched("- [ ] ");
  typed(view, "한", "input.type.compose");
  view.composing = false;
  typed(view, ".", "input.type"); // due in 300 ms
  view.composing = true;
  await wait(340);
  assert.equal(view.redraws, 0);
  assert.equal(view.state.field(preview).frozen, "compose");
  stop();
});

// The key that ends a syllable. Real browsers are covered by scripts/replay-traces.mjs (Chrome, also under Safari's name).
const listening = () => {
  const win = { listeners: [], addEventListener(...l) { this.listeners.push(l); }, removeEventListener(...l) { this.listeners = this.listeners.filter((x) => x.some((v, i) => v !== l[i])); } };
  const contentDOM = { sent: [], dispatchEvent(e) { this.sent.push(e); } };
  const view = { dom: { ownerDocument: { defaultView: win } }, contentDOM, composing: false, hasFocus: true };
  const plugin = keyAfterSyllable.create(view);
  const key = (o, safari = false) => { const e = { target: contentDOM, key: "", code: "", keyCode: 0, isComposing: false, stopped: false, preventDefault() { this.stopped = true; }, ...o }; plugin.key(e, safari); return e; };
  return { view, plugin, key, sent: contentDOM.sent };
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
globalThis.KeyboardEvent ??= class { constructor(type, o) { Object.assign(this, { type }, o); } };

test("Safari on a Mac: the key right after a syllable is handed to CodeMirror, a candidate picked with 229 is not", () => {
  const { key, view } = listening();
  assert.equal(key({ key: "Tab", keyCode: 9 }, true).synthetic, true);
  assert.equal(key({ key: "Enter", keyCode: 13 }, true).synthetic, true);
  assert.equal(key({ key: "Enter", keyCode: 229 }, true).synthetic, undefined);
  assert.equal(key({ key: "Enter", keyCode: 13 }, false).synthetic, undefined, "other browsers: untouched");
  assert.equal(key({ key: "Enter", keyCode: 13, target: {} }, true).synthetic, undefined, "another field on the page");
  view.composing = true;
  assert.equal(key({ key: "Enter", keyCode: 13 }, true).synthetic, undefined, "CodeMirror still sees a composition");
});

test("Tab while a syllable is open: the focus stays, and the browser's own second Tab is the one that counts", async () => {
  const a = listening();
  assert.ok(a.key({ key: "Process", code: "Tab", keyCode: 229, isComposing: true }).stopped);
  a.plugin.ended("각");
  a.key({ key: "Tab", keyCode: 9 });
  await wait(60);
  assert.equal(a.sent.length, 0, "not pressed twice");

  const b = listening();
  b.key({ key: "Tab", code: "Tab", keyCode: 9, isComposing: true, shiftKey: true });
  b.plugin.ended("각");
  await wait(60);
  assert.deepEqual(b.sent.map((e) => [e.key, e.shiftKey, e.synthetic]), [["Tab", true, true]], "the browser sent none: pressed here");
});

test("a Tab the syllable did not end with is forgotten", async () => {
  for (const act of [
    (l) => { l.key({ key: "ㅏ", keyCode: 229, isComposing: true }); l.plugin.ended("가"); },   // typing went on
    (l) => { l.plugin.ended("候補"); },                                                       // an input method that uses Tab itself
    (l) => { l.plugin.ended("각"); l.view.hasFocus = false; },
    (l) => { l.plugin.tab.at -= 1000; l.plugin.ended("각"); },                                 // ended much later, by a click
  ]) {
    const l = listening();
    l.key({ key: "Tab", code: "Tab", keyCode: 229, isComposing: true });
    act(l);
    await wait(60);
    assert.equal(l.sent.length, 0);
  }
  const l = listening();
  assert.equal(l.key({ key: "Tab", code: "Tab", keyCode: 229, isComposing: true, ctrlKey: true }).stopped, false, "Ctrl+Tab belongs to the browser");
});

test("an editor that is gone listens to no key and presses no Tab", async () => {
  const { view, plugin, key, sent } = listening(), win = view.dom.ownerDocument.defaultView;
  assert.equal(win.listeners.length, 1);
  key({ key: "Tab", code: "Tab", keyCode: 229, isComposing: true });
  plugin.ended("각");
  plugin.destroy();
  await wait(60);
  assert.equal(win.listeners.length, 0);
  assert.equal(sent.length, 0);
});
