import { test } from "node:test";
import assert from "node:assert/strict";
import { EditorView } from "@codemirror/view";
import { createState } from "../src/index.js";
import { toggleFold } from "../src/core/folds.js";

// Line folds (core/folds.js): the host says which lines to fold; EditFrame hides them only while read-only.
const DOC = ["## 장보기", "- 09:00 우유", "- 09:10 [메모] 자동 기록", "  이어진 줄", "- 09:20 빵", "## 다음"].join("\n");
const compute = () => [{ key: "장보기", label: "접힌 줄 1건", detail: "메모 1", lines: [[3, 4]], after: 5 }];

// Every DecorationSet the state provides (functions of the view are skipped: block folds are never those).
function decos(state) {
  const out = [];
  for (const d of state.facet(EditorView.decorations)) {
    if (typeof d === "function") continue;
    d.between(0, state.doc.length, (from, to, value) => { out.push({ from, to, spec: value.spec }); });
  }
  return out;
}
const hidden = (state) => decos(state).filter((d) => d.spec.block && !d.spec.widget).map((d) => state.sliceDoc(d.from, d.to));
const buttons = (state) => decos(state).filter((d) => d.spec.widget?.group).map((d) => d.spec.widget);
const dimmed = (state) => decos(state).filter((d) => d.spec.class === "ef-fold-line").length;

test("folds: read-only hides the host's lines and adds one button after the given line", () => {
  const s = createState(DOC, { readOnly: true, folds: { compute } });
  assert.deepEqual(hidden(s), ["- 09:10 [메모] 자동 기록\n  이어진 줄"]);
  const [b] = buttons(s);
  assert.equal(b.group.label, "접힌 줄 1건");
  assert.equal(b.open, false);
  assert.equal(s.sliceDoc(), DOC); // drawing only
});

test("folds: editing shows every line - nothing hidden that a selection could delete unseen", () => {
  const s = createState(DOC, { readOnly: false, folds: { compute } });
  assert.deepEqual(hidden(s), []);
  assert.equal(buttons(s).length, 0);
});

test("folds: toggling opens in place (dimmed lines), reports to the host, and closes again", () => {
  const seen = [];
  let s = createState(DOC, { readOnly: true, folds: { compute, onToggle: (k, on) => seen.push([k, on]) } });
  s = s.update({ effects: toggleFold.of("장보기") }).state;
  assert.deepEqual(hidden(s), []);
  assert.equal(dimmed(s), 2);
  assert.equal(buttons(s)[0].open, true);
  s = s.update({ effects: toggleFold.of("장보기") }).state;
  assert.equal(hidden(s).length, 1);
  assert.deepEqual(seen, [["장보기", true], ["장보기", false]]);
});

test("folds: the button sits after line `after` while closed and above the first folded line while open", () => {
  const at = (s) => decos(s).find((d) => d.spec.widget?.group);
  let s = createState(DOC, { readOnly: true, folds: { compute } });
  assert.equal(at(s).from, s.doc.line(5).to);
  assert.equal(at(s).spec.side, 1);
  s = s.update({ effects: toggleFold.of("장보기") }).state;
  assert.equal(at(s).from, s.doc.line(3).from);
  assert.equal(at(s).spec.side, -1);
  // several ranges: the earliest one, whatever their order
  const two = () => [{ key: "장보기", label: "x", lines: [[5, 5], [3, 4]], after: 5 }];
  s = createState(DOC, { readOnly: true, folds: { compute: two, isOpen: () => true } });
  assert.equal(at(s).from, s.doc.line(3).from);
  assert.equal(s.sliceDoc(), DOC);
});

test("folds: isOpen restores the host's remembered state; a doc change keeps it and recomputes lines", () => {
  let s = createState(DOC, { readOnly: true, folds: { compute: (t) => (t.includes("[메모]") ? compute() : []), isOpen: (k) => k === "장보기" } });
  assert.equal(buttons(s)[0].open, true);
  s = s.update({ changes: { from: DOC.indexOf("[메모]"), to: DOC.indexOf("[메모]") + 4, insert: "메모" } }).state;
  assert.equal(buttons(s).length, 0); // the host no longer folds anything
});

test("folds: a host that throws or returns junk folds nothing", () => {
  for (const c of [() => { throw new Error("x"); }, () => null, () => "no"]) {
    const s = createState(DOC, { readOnly: true, folds: { compute: c } });
    assert.deepEqual(hidden(s), []);
  }
  const s = createState(DOC, { readOnly: true, folds: { compute: () => [{ key: "a", label: "x", lines: [[99, 120], [0, -3]], after: 999 }] } });
  assert.deepEqual(hidden(s), []);       // out-of-range lines are ignored
  assert.equal(buttons(s).length, 1);    // the button clamps to the last line
});

test("folds: leaving read-only (the reader starts typing) unfolds at once; returning folds again", async () => {
  const { Compartment, EditorState } = await import("@codemirror/state");
  const slots = { preview: new Compartment(), readOnly: new Compartment() };
  let s = createState(DOC, { readOnly: true, folds: { compute } }, slots);
  assert.equal(hidden(s).length, 1);
  s = s.update({ effects: slots.readOnly.reconfigure([]) }).state;
  assert.deepEqual(hidden(s), []);
  s = s.update({ effects: slots.readOnly.reconfigure([EditorState.readOnly.of(true)]) }).state;
  assert.equal(hidden(s).length, 1);
});

// whileEditing: folds drawn while editable, hidden text guarded.
test("folds whileEditing: hidden while editable, user delete over hidden text is dropped and the group opens", () => {
  let s = createState(DOC, { readOnly: false, folds: { compute, whileEditing: true } });
  assert.deepEqual(hidden(s), ["- 09:10 [메모] 자동 기록\n  이어진 줄"]);
  // select all + delete (user event)
  s = s.update({ changes: { from: 0, to: s.doc.length }, userEvent: "delete.selection" }).state;
  assert.equal(s.sliceDoc(), DOC);
  assert.deepEqual(hidden(s), []);
  assert.equal(buttons(s)[0].open, true);
});

test("folds whileEditing: joining a visible line into hidden text is dropped (Delete at line end before, Backspace at line start after)", () => {
  const s0 = createState(DOC, { readOnly: false, folds: { compute, whileEditing: true } });
  const l2 = s0.doc.line(2), l5 = s0.doc.line(5);
  const a = s0.update({ changes: { from: l2.to, to: l2.to + 1 }, userEvent: "delete.forward" }).state;
  assert.equal(a.sliceDoc(), DOC);
  const b = s0.update({ changes: { from: l5.from - 1, to: l5.from }, userEvent: "delete.backward" }).state;
  assert.equal(b.sliceDoc(), DOC);
});

test("folds whileEditing: typing on visible lines, host changes and undo pass through", () => {
  const s0 = createState(DOC, { readOnly: false, folds: { compute, whileEditing: true } });
  const l5 = s0.doc.line(5);
  const t = s0.update({ changes: { from: l5.to, insert: "!" }, userEvent: "input.type" }).state;
  assert.ok(t.sliceDoc().includes("09:20 빵!"));
  assert.deepEqual(hidden(t), ["- 09:10 [메모] 자동 기록\n  이어진 줄"]);
  const h = s0.update({ changes: { from: 0, to: s0.doc.length, insert: "## 새 글" } }).state; // no userEvent = host
  assert.equal(h.sliceDoc(), "## 새 글");
});

// 2026-12-13: host-driven hiding without a button, refreshed on demand (About Log: one editor shows one section).
test("folds: a group with button:false hides its lines (and guards them) without drawing a button", async () => {
  const { openFolds } = await import("../src/core/folds.js");
  const c = () => [{ key: "out", label: "", lines: [[1, 1], [5, 6]], after: 6, button: false }];
  let s = createState(DOC, { readOnly: false, folds: { compute: c, whileEditing: true } });
  assert.deepEqual(hidden(s), ["## 장보기", "- 09:20 빵\n## 다음"]);
  assert.equal(buttons(s).length, 0);
  const tr = s.update({ changes: { from: 0, to: s.doc.length }, userEvent: "delete.selection" });
  assert.equal(tr.state.sliceDoc(), DOC);
  assert.ok(tr.effects.some((e) => e.is(openFolds) && e.value.includes("out")), "the guard reports the opened key");
  assert.deepEqual(hidden(tr.state), []);
});

test("folds: refreshFolds re-runs compute without a document change and keeps the text", async () => {
  const { refreshFolds } = await import("../src/index.js");
  let which = 3;
  const c = () => [{ key: "k" + which, label: "", lines: [[which, which]], after: which, button: false }];
  let s = createState(DOC, { readOnly: false, folds: { compute: c, whileEditing: true } });
  assert.deepEqual(hidden(s), ["- 09:10 [메모] 자동 기록"]);
  which = 5;
  assert.deepEqual(hidden(s.update({}).state), ["- 09:10 [메모] 자동 기록"]); // nothing asked: unchanged
  s = s.update({ effects: refreshFolds.of(null) }).state;
  assert.deepEqual(hidden(s), ["- 09:20 빵"]);
  assert.equal(s.sliceDoc(), DOC);
});

test("folds: compute receives the transaction, so a host can map a tracked range and see the new selection", () => {
  const seen = [];
  const c = (text, tr) => { seen.push(tr ? { changed: tr.docChanged, mapped: tr.changes.mapPos(3), head: tr.newSelection.main.head } : null); return []; };
  let s = createState(DOC, { readOnly: false, folds: { compute: c, whileEditing: true } });
  s = s.update({ changes: { from: 0, insert: "ab" }, selection: { anchor: 2 } }).state;
  assert.equal(seen[0], null, "state creation has no transaction");
  assert.deepEqual(seen[1], { changed: true, mapped: 5, head: 2 });
});

test("folds whileEditing: hiding a single empty line does not break caret movement (no empty atomic range)", async () => {
  const doc = "## a\n- x\n";
  const c = () => [{ key: "k", label: "", lines: [[3, 3]], after: 2, button: false }];
  const s = createState(doc, { readOnly: false, folds: { compute: c, whileEditing: true } });
  for (const f of s.facet(EditorView.atomicRanges)) {
    const set = f({ state: s });
    assert.doesNotThrow(() => set.between(0, s.doc.length, () => {}));
  }
});
