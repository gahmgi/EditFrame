import { test } from "node:test";
import assert from "node:assert/strict";
import { toggleBoldSelection, toggleStrikeSelection, toggleUnderlineSelection } from "../src/core/format.js";
import { scanLine } from "../src/core/marks.js";

// Apply a toggle result to a line the way keys.js formatWith does.
function apply(fn, line, from, to) {
  const res = fn(line.slice(from, to), { before: line.slice(0, from), after: line.slice(to) });
  if (res.noop) return { line, res };
  const start = from - (res.dropBefore || 0), end = to + (res.dropAfter || 0);
  return { line: line.slice(0, start) + res.text + line.slice(end), res, sel: [start + res.caretStart, start + res.caretEnd] };
}

test("strike: wrap a selection, and the result renders as strikethrough", () => {
  const { line, sel } = apply(toggleStrikeSelection, "지난 일정 정리", 0, 5);
  assert.equal(line, "~~지난 일정~~ 정리");
  assert.equal(line.slice(...sel), "지난 일정", "selection stays on the letters");
  assert.deepEqual(scanLine(line).inline.map((e) => e.type), ["strike"]);
});

test("strike: toggling twice restores the text (selection of the letters inside, or of the whole span)", () => {
  const src = "할 일 정리";
  const once = apply(toggleStrikeSelection, src, 0, 3);
  const back = apply(toggleStrikeSelection, once.line, ...once.sel);
  assert.equal(back.line, src);
  assert.equal(apply(toggleStrikeSelection, "~~할 일~~ 정리", 0, 7).line, src);
});

test("strike: empty selection inserts a pair with the caret in the middle", () => {
  const r = toggleStrikeSelection("", { before: "a ", after: "" });
  assert.deepEqual(r, { text: "~~~~", caretStart: 2, caretEnd: 2 });
});

test("strike: mixed markers are left alone (no stacking, no half-unwrap)", () => {
  assert.ok(toggleStrikeSelection("가 ~~나~~ 다", { before: "", after: "" }).noop);
  assert.ok(toggleStrikeSelection("~~a~~ 와 ~~b~~", { before: "", after: "" }).noop);
});

test("strike and bold are independent", () => {
  const bold = apply(toggleBoldSelection, "~~취소~~", 2, 4);
  assert.equal(bold.line, "~~**취소**~~");
  const strike = apply(toggleStrikeSelection, "**굵게**", 2, 4);
  assert.equal(strike.line, "**~~굵게~~**");
  // Unwrap strike from inside a bold+strike span.
  assert.equal(apply(toggleStrikeSelection, "**~~굵게~~**", 4, 6).line, "**굵게**");
});

test("bold keeps its behaviour after sharing the helper", () => {
  assert.equal(apply(toggleBoldSelection, "가나다", 0, 3).line, "**가나다**");
  assert.equal(apply(toggleBoldSelection, "**가나다**", 2, 5).line, "가나다");
  assert.ok(toggleBoldSelection("**a** and **b**", { before: "", after: "" }).noop);
  assert.ok(toggleBoldSelection("a ** b", { before: "", after: "" }).noop);
  assert.equal(apply(toggleUnderlineSelection, "가", 0, 1).line, "<u>가</u>");
});

test("strike: one or two tildes render as strike, like marked; tilde runs of three do not", () => {
  const types = (s) => scanLine(s).inline.map((e) => e.type);
  assert.deepEqual(types("~- [ ] 지난 일~"), ["strike"]);
  assert.deepEqual(types("~~두 개~~ 와 ~하나~"), ["strike", "strike"]);
  assert.deepEqual(types("10~20"), []);
  assert.deepEqual(types("~ 띄운 것 ~"), []);
  assert.deepEqual(types("~~~펜스 아님~~~"), []);
  const one = scanLine("~하나~").inline[0];
  assert.deepEqual(one.hide.map(([a, b]) => b - a), [1, 1], "one tilde hidden on each side");
});

// ---- what a selection really covers (format.js formatEdits, through the command the keys and buttons use) ----
const editor = async (doc, from, to = from) => {
  const { createState, toggleFormat } = await import("../src/index.js");
  const { undo } = await import("@codemirror/commands");
  const view = {
    state: createState(doc).update({ selection: { anchor: from, head: to } }).state,
    dispatch: (spec) => { view.state = (spec.state ? spec : view.state.update(spec)).state; },
  };
  return {
    view, press: (kind = "bold") => toggleFormat(view, kind), undo: () => undo(view),
    get doc() { return view.state.sliceDoc(); },
    get picked() { const r = view.state.selection.main; return view.state.sliceDoc(r.from, r.to); },
  };
};
const LIST = "- [ ] 장보기\n  1. 우유 사기\n  2. 빵 사기\n\n## 주말 계획\n끝";
const span = (doc, a, b) => [doc.indexOf(a), doc.indexOf(b) + b.length];

test("a line picked with a triple click or Shift+Down: the line break stays outside the marks", async () => {
  const at = LIST.indexOf("  1."), next = LIST.indexOf("  2.");
  const e = await editor(LIST, at, next);
  assert.ok(e.press());
  assert.equal(e.doc, LIST.replace("우유 사기", "**우유 사기**"));
  assert.equal(e.picked, "우유 사기", "the selection stays on the letters");
  assert.ok(e.press());
  assert.equal(e.doc, LIST, "pressing again takes it off");
});

test("spaces at the ends of a selection stay outside the marks", async () => {
  for (const [kind, a, b] of [["bold", "**", "**"], ["underline", "<u>", "</u>"], ["strike", "~~", "~~"]]) {
    const e = await editor("오늘 장보기 메모  ", 2, 7);
    e.press(kind);
    assert.equal(e.doc, `오늘 ${a}장보기${b} 메모  `, kind);
  }
  const blank = await editor("가  나", 1, 3);
  assert.equal(blank.press(), false, "nothing but spaces: nothing to format");
  assert.equal(blank.doc, "가  나");
});

test("several lines: each line is formatted on its own, past its marker, in one undo step", async () => {
  const e = await editor(LIST, ...span(LIST, "보기", "주말 계획"));
  assert.ok(e.press());
  assert.equal(e.doc, "- [ ] 장**보기**\n  1. **우유 사기**\n  2. **빵 사기**\n\n## **주말 계획**\n끝");
  assert.ok(e.press());
  assert.equal(e.doc, LIST, "every line has it: it comes off");
  e.undo(); e.undo();
  assert.equal(e.doc, LIST);
});

test("several lines, some formatted already: the others get it, then all lose it", async () => {
  const doc = "가나\n**다라**\n마바";
  const e = await editor(doc, 0, doc.length);
  e.press();
  assert.equal(e.doc, "**가나**\n**다라**\n**마바**");
  e.press();
  assert.equal(e.doc, "가나\n다라\n마바");
  e.press("strike");
  assert.equal(e.doc, "~~가나~~\n~~다라~~\n~~마바~~", "the selection still covers all three lines");
});

test("a selection that holds one of the two hidden marks counts as the formatted word", async () => {
  const one = await editor("가 **나다** 라", 4, 8); // 나다**
  one.press();
  assert.equal(one.doc, "가 나다 라");
  const two = await editor("**가나**\n**다라**", 2, 11); // 가나** / **다라
  two.press();
  assert.equal(two.doc, "가나\n다라");
});

test("code, rules, tables and comment lines are left alone", async () => {
  const doc = "앞\n```\ncode\n```\n---\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\n<!-- wn-op:x -->\n뒤";
  const e = await editor(doc, 0, doc.length);
  e.press();
  assert.equal(e.doc, doc.replace("앞", "**앞**").replace("뒤", "**뒤**"));
  const code = await editor(doc, doc.indexOf("code"), doc.indexOf("code") + 4);
  assert.equal(code.press(), false, "marks in code would only be letters");
  assert.equal(code.doc, doc);
});

test("line markers stay outside: task, heading, number, quote with a list in it", async () => {
  for (const [line, want] of [["- [ ] 장보기", "- [ ] **장보기**"], ["## 제목", "## **제목**"], ["10. 열째", "10. **열째**"], ["> - 인용", "> - **인용**"], ["- [ ]  두 칸", "- [ ]  **두 칸**"]]) {
    const e = await editor(line, 0, line.length);
    e.press();
    assert.equal(e.doc, want);
  }
  const marker = await editor("- [ ] 장보기", 0, 6);
  assert.equal(marker.press(), false, "only the marker is selected");
});

test("a caret: an empty pair to type into, also in an empty first line", async () => {
  const e = await editor("\n가", 0);
  e.press();
  assert.equal(e.doc, "****\n가");
  assert.equal(e.view.state.selection.main.head, 2);
  e.press();
  assert.equal(e.doc, "\n가", "pressing again takes the empty pair away");
});

test("a document with Windows line breaks keeps them", async () => {
  const e = await editor("가\r\n나 \r\n다", 0, 5);
  e.press();
  assert.equal(e.doc, "**가**\r\n**나** \r\n다");
});

test("whatever is selected, no mark is left bare on the screen, and pressing twice gives the text back", async () => {
  const doc = "여행 준비 메모\n- [ ] 표 사기 \n  - 창가 자리\n\n1. 숙소 정하기\n   2. 짐 챙기기  \n> 인용 한 줄\n## 둘째 날\n끝";
  for (let a = 0; a <= doc.length; a++) for (let b = a + 1; b <= doc.length; b++) {
    const e = await editor(doc, a, b);
    if (!e.press()) { assert.equal(e.doc, doc); assert.ok(doc.slice(a, b).split("\n").every((l) => /^[\s\-\[\]\d.>#]*$/.test(l)), JSON.stringify(doc.slice(a, b))); continue; }
    for (const line of e.doc.split("\n")) {
      const { inline } = scanLine(line), marks = line.split("**").length - 1;
      assert.equal(marks, 2 * inline.filter((x) => x.type === "bold").length, JSON.stringify([doc.slice(a, b), line]));
    }
    e.press();
    assert.equal(e.doc, doc);
  }
});

test("read-only: nothing changes", async () => {
  const { createState, toggleFormat } = await import("../src/index.js");
  const view = { state: createState("가나", { readOnly: true }).update({ selection: { anchor: 0, head: 2 } }).state, dispatch() { assert.fail("dispatched"); } };
  assert.equal(toggleFormat(view, "bold"), false);
});
