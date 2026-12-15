import { test } from "node:test";
import assert from "node:assert/strict";
import { EditorSelection } from "@codemirror/state";
import { createState, worknotePreset } from "../src/index.js";
import { preview, setFocused } from "../src/core/preview.js";

// An editor that lost focus shows the finished page: no raw markers next to the caret. A host with several
// editors (one per box) otherwise keeps a just-pasted link raw in the box the writer moved away from.

const DOC = "- [ ] 자료 [[독서 메모|0b7c9a52-3f1e-4c2a-9d84-6a1f2e3b4c5d]]\n- [ ] 장보기";
const END = DOC.indexOf("\n");
// Is the note chip drawn (brackets and id hidden), or is its source shown (markers painted as ef-mark)?
const chipDrawn = (state) => {
  let revealed = false;
  state.field(preview).deco.between(0, END, (from, to, d) => { if (d.spec.class === "ef-mark") revealed = true; });
  return !revealed;
};
const opts = { presets: [worknotePreset()] };

test("caret right after a note link: raw while focused, drawn once the editor loses focus, raw again on focus", () => {
  const s0 = createState(DOC, opts).update({ selection: EditorSelection.cursor(END) }).state;
  assert.equal(chipDrawn(s0), false, "before any focus change: as before (revealed next to the caret)");
  const focused = s0.update({ effects: setFocused.of(true) }).state;
  assert.equal(chipDrawn(focused), false, "focused: revealed");
  const left = focused.update({ effects: setFocused.of(false) }).state;
  assert.equal(chipDrawn(left), true, "blurred: drawn as a chip");
  const back = left.update({ effects: setFocused.of(true) }).state;
  assert.equal(chipDrawn(back), false, "focused again: revealed");
  assert.equal(back.sliceDoc(), DOC, "drawing only - the text is unchanged");
});

test("caret elsewhere: the chip is drawn whether focused or not", () => {
  const s0 = createState(DOC, opts).update({ selection: EditorSelection.cursor(DOC.length) }).state;
  assert.equal(chipDrawn(s0.update({ effects: setFocused.of(true) }).state), true);
  assert.equal(chipDrawn(s0.update({ effects: setFocused.of(false) }).state), true);
});
