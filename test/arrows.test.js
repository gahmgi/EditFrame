// Typed arrows: `->` and `<- ` become one character, everything else stays as typed.
import test from "node:test";
import assert from "node:assert/strict";
import { EditorSelection, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { undo } from "@codemirror/commands";
import { createState } from "../src/index.js";
import { worknotePreset } from "../src/presets/worknote.js";
import { arrowInput } from "../src/core/keys.js";
import { typedArrow } from "../src/core/marks.js";

const viewOf = (doc, at = doc.length, options = {}) => {
  let state = createState(doc, { presets: [worknotePreset()], ...options });
  state = state.update({ selection: { anchor: at } }).state;
  const v = {
    composing: false,
    get state() { return state; },
    dispatch: (spec) => { state = (spec.state ? spec : state.update(spec)).state; },
    type(text) {
      for (const ch of text) {
        const { from, to } = state.selection.main;
        if (state.facet(EditorView.inputHandler).some((take) => take(v, from, to, ch, () => null))) continue;
        v.dispatch({ changes: { from, to, insert: ch }, selection: { anchor: from + 1 }, userEvent: "input.type" });
      }
      return v;
    },
    undo: () => { undo({ state, dispatch: (tr) => { state = tr.state; } }); return v.text(); },
    text: () => state.sliceDoc(),
  };
  return v;
};
const typed = (doc, text, at) => { const v = viewOf(doc, at).type(text); return [v.text(), v.state.selection.main.head]; };

test("`->` turns as `>` is typed, `<-` once a space follows, and typing goes on behind the arrow", () => {
  assert.deepEqual(typed("", "a -> b"), ["a → b", 5]);
  assert.deepEqual(typed("", "a->b"), ["a→b", 3]);
  assert.deepEqual(typed("", "->"), ["→", 1]);
  assert.deepEqual(typed("- [ ] ", "안건 -> 회신"), ["- [ ] 안건 → 회신", 13]);
  assert.deepEqual(typed("", "a <- b"), ["a ← b", 5]);
  assert.deepEqual(typed("", '"확인"->진행 끝'), ['"확인"→진행 끝', 9]);
  assert.deepEqual(typed("앞 뒤", "->", 2), ["앞 →뒤", 3]);
  assert.deepEqual(typed("one\ntwo", " ->", 3), ["one →\ntwo", 5], "not the last line");
});

test("left as typed: longer rows, code, web addresses, comments", () => {
  for (const text of ["a --> b", "a <-> b", "<!-- x -->", "a <-- b", "a <-b", "a <-1 b", "a >- b", "`a->b`", "``a -> b``", "`a <- b`", "https://a.kr/x->y", "- > b", "=> b"]) {
    assert.equal(typed("", text)[0], text, text);
  }
  assert.equal(typed("", "`a` -> b")[0], "`a` → b", "after the code");
  assert.equal(typed("", "``a`b`` -> c")[0], "``a`b`` -> c", "a backtick inside code: left alone rather than guessed");
  assert.equal(typed("", "https://a.kr -> b")[0], "https://a.kr → b", "after the address");
  assert.equal(typed("```\n", "a -> b <- c")[0], "```\na -> b <- c", "a code block");
});

test("one undo gives back what was typed, and typing on leaves it", () => {
  const v = viewOf("").type("a ->");
  assert.equal(v.undo(), "a ->");
  assert.equal(v.type(" b").text(), "a -> b");
  const on = viewOf("").type("a -> b");
  assert.equal(on.undo(), "a →");
  assert.equal(on.undo(), "a ->");
  const left = viewOf("").type("a <- ");
  assert.equal(left.undo(), "a <- ");
});

test("not while composing, over a selection, read-only, or when the host holds edits back", () => {
  const c = viewOf("a -");
  c.composing = true;
  assert.equal(arrowInput(c, 3, 3, ">"), false);
  assert.equal(arrowInput(viewOf("a -b"), 3, 4, ">"), false);
  assert.equal(arrowInput(viewOf("a -", 3, { readOnly: true }), 3, 3, ">"), false);
  const two = viewOf("a -\nb -", 3, { extensions: [EditorState.allowMultipleSelections.of(true)] });
  two.dispatch({ selection: EditorSelection.create([EditorSelection.cursor(3), EditorSelection.cursor(7)]) });
  assert.equal(arrowInput(two, 3, 3, ">"), false);
  const held = viewOf("a -", 3, { extensions: [EditorState.transactionFilter.of((tr) => (tr.docChanged ? [] : tr))] });
  assert.equal(arrowInput(held, 3, 3, ">"), true);
  assert.equal(held.text(), "a -");
});

test("only with the preset, and CRLF line breaks are kept", () => {
  assert.ok(!createState("").facet(EditorView.inputHandler).includes(arrowInput));
  assert.ok(createState("", { presets: [worknotePreset()] }).facet(EditorView.inputHandler).includes(arrowInput));
  const v = viewOf("a\r\nb ", 4).type("->");
  assert.equal(v.text(), "a\r\nb →");
});

test("typedArrow", () => {
  assert.deepEqual(typedArrow("a -", ">"), { from: 2, insert: "→" });
  assert.deepEqual(typedArrow("a <-", " "), { from: 2, insert: "← " });
  for (const [before, key] of [["", ">"], ["a", ">"], ["--", ">"], ["<-", ">"], ["<--", " "], ["-", " "], ["a -", "x"], [null, ">"]]) assert.equal(typedArrow(before, key), null, `${before}${key}`);
});
