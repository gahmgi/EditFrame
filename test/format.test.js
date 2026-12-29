import { test } from "node:test";
import assert from "node:assert/strict";
import { deleteCharBackward, insertNewlineAndIndent, undo } from "@codemirror/commands";
import { EditorState } from "@codemirror/state";
import { formatEdits, caretFormat, breakMarks } from "../src/core/format.js";
import { scanLine, createScanner } from "../src/core/marks.js";
import { backspaceMarker, enterList } from "../src/core/keys.js";
import { toggleFold } from "../src/core/folds.js";
import { createState, toggleFormat, worknotePreset } from "../src/index.js";

const apply = (text, edits) => {
  let out = "", at = 0;
  for (const e of edits) {
    assert.ok(e.from >= at && e.to >= e.from, `edits in order: ${JSON.stringify([text, edits])}`);
    out += text.slice(at, e.from) + e.insert;
    at = e.to;
  }
  return out + text.slice(at);
};
// One press on the letters [from, to) of a line. null: nothing may change.
function press(line, from, to, kind = "bold") {
  const r = formatEdits(line, from, to, kind);
  return r && { line: apply(line, r.edits), sel: [r.from, r.to] };
}
const pressed = (...args) => press(...args)?.line ?? null;

test("strike: wrap a selection, and the result renders as strikethrough", () => {
  const { line, sel } = press("지난 일정 정리", 0, 5, "strike");
  assert.equal(line, "~~지난 일정~~ 정리");
  assert.equal(line.slice(...sel), "지난 일정", "selection stays on the letters");
  assert.deepEqual(scanLine(line).inline.map((e) => e.type), ["strike"]);
});

test("strike: toggling twice restores the text (selection of the letters inside, or of the whole span)", () => {
  const src = "할 일 정리";
  const once = press(src, 0, 3, "strike");
  assert.equal(pressed(once.line, ...once.sel, "strike"), src);
  assert.equal(pressed("~~할 일~~ 정리", 0, 7, "strike"), src);
});

test("strike: empty selection inserts a pair with the caret in the middle", () => {
  assert.deepEqual(caretFormat("a ", 2, "strike"), { edits: [{ from: 2, to: 2, insert: "~~~~" }], at: 4 });
});

test("some of the selected letters have it: all of them get it, without stacking marks", () => {
  assert.equal(pressed("가 ~~나~~ 다", 0, 9, "strike"), "~~가 나 다~~");
  assert.equal(pressed("~~a~~ 와 ~~b~~", 0, 13, "strike"), "~~a 와 b~~");
  assert.equal(pressed("**a** and **b**", 0, 15), "**a and b**");
  assert.equal(pressed("가 **나 다** 라", 0, 5), "**가 나 다** 라", "part of the bold words is selected: they are joined");
});

test("strike, underline and bold are independent; bold goes inside", () => {
  assert.equal(pressed("~~취소~~", 2, 4), "~~**취소**~~");
  assert.equal(pressed("**굵게**", 2, 4, "strike"), "~~**굵게**~~");
  assert.equal(pressed("**굵게**", 2, 4, "underline"), "<u>**굵게**</u>");
  assert.equal(pressed("**~~굵게~~**", 4, 6, "strike"), "**굵게**");
  // Whichever comes off first, with the selection left where it was.
  for (const order of [["bold", "underline", "strike"], ["strike", "bold", "underline"], ["underline", "strike", "bold"]]) {
    for (const off of [order, [...order].reverse()]) {
      let at = { line: "장보기 목록", sel: [0, 3] };
      for (const kind of order) at = press(at.line, ...at.sel, kind);
      assert.equal(at.line, "<u>~~**장보기**~~</u> 목록");
      for (const kind of off) at = press(at.line, ...at.sel, kind);
      assert.equal(at.line, "장보기 목록");
    }
  }
});

test("bold keeps its behaviour after sharing the helper", () => {
  assert.equal(pressed("가나다", 0, 3), "**가나다**");
  assert.equal(pressed("**가나다**", 2, 5), "가나다");
  assert.equal(pressed("가", 0, 1, "underline"), "<u>가</u>");
  assert.equal(pressed("a ** b", 0, 6), "**a ** b**", "stars with spaces around them are text");
  assert.equal(pressed("2**3", 0, 4), "**2******3**", "so are stars between two words: the bold goes around them");
});

test("where the marks go: next to letters, never between punctuation and a word, around another format when they can", () => {
  assert.equal(pressed("우유, 빵", 2, 5), "우유, **빵**");
  assert.equal(pressed("2(층) 방", 1, 6), "2(**층) 방**", "markdown reads no bold in `2**(`");
  assert.equal(pressed("가 (나)2", 0, 5), "**가 (나**)2", "nor in `)**2`");
  assert.equal(pressed("숙소(예약)는", 0, 6), "**숙소(예약)**는", "Hangul particles are let off");
  assert.equal(pressed("우유.**", 2, 3), null, "only punctuation: nothing to make bold, and nothing is taken away");
  assert.equal(pressed("2 ** 3", 0, 4), "**2** ** 3");
  assert.equal(pressed("가 <u>나</u>", 0, 6), "**가 <u>나</u>**");
  assert.equal(pressed("<u>가</u> 나", 3, 10), "**<u>가</u> 나**");
  assert.equal(pressed("**가**나", 5, 6), "**가나**", "right behind bold letters: one phrase");
  assert.equal(pressed("*하나 둘*", 1, 3), "***하나** 둘*");
  assert.equal(pressed("*하나 둘* 셋", 4, 8), "***하나 둘* 셋**", "italics are not cut in two");
});

test("one word of a longer phrase comes off, or goes on, by itself", () => {
  const once = press("**내일 오전 산책** 준비", 5, 7);
  assert.equal(once.line, "**내일** 오전 **산책** 준비");
  assert.equal(once.line.slice(...once.sel), "오전");
  assert.equal(pressed(once.line, ...once.sel), "**내일** **오전** **산책** 준비", "the spaces were not selected");
  assert.equal(pressed("**내일 오전 산책**", 2, 4), "내일 **오전 산책**");
  assert.equal(pressed("**내일 오전 산책**", 8, 10), "**내일 오전** 산책");
  assert.equal(pressed("~~지난 **일정** 표~~", 7, 9, "strike"), "~~지난~~ **일정** ~~표~~");
});

test("what stood between two pieces of the same format comes off: they become one, and links stay two", () => {
  const on = (line, word, kind) => pressed(line, line.indexOf(word), line.indexOf(word) + word.length, kind);
  assert.equal(on("**one**~~**two**~~**three**", "two", "strike"), "**onetwothree**");
  assert.equal(on("~~one~~**~~two~~**", "two"), "~~onetwo~~", "`~~~~` in between is not even drawn");
  assert.equal(on("~~**one**~~<u>~~**two**~~</u>", "two", "underline"), "~~**onetwo**~~", "and what is inside them");
  assert.equal(on("<u>one two</u>~~<u>three</u>~~", "two", "strike"), "<u>one ~~two~~</u><u>~~three~~</u>", "not when a mark goes in between");
  assert.equal(on("[one](http://a.b)**[two](http://a.b)**", "two"), "[one](http://a.b)[two](http://a.b)");
  const line = "~~one~~**~~two~~**", r = caretFormat(line, line.indexOf("wo"), "bold");
  assert.deepEqual([apply(line, r.edits), r.at], ["~~onetwo~~", 6], "a caret in the word");
});

test("italics: bold goes on and comes off again", () => {
  for (const line of ["*하나 둘*", "_하나 둘_"]) for (const [a, b] of [[1, 5], [0, 7]]) {
    const on = press(line, a, b);
    assert.equal(on.line, `**${line}**`);
    assert.equal(pressed(on.line, ...on.sel), line, "the star left next to `**` is not a letter");
  }
  assert.equal(pressed("***하나 둘***", 0, 11), "*하나 둘*");
});

test("stars that may be text stay on the screen", () => {
  const whole = (line, want) => {
    const on = press(line, 0, line.length);
    assert.equal(on?.line ?? null, want);
    if (on) assert.equal(pressed(on.line, ...on.sel), line, "and the text comes back");
  };
  whole("하나** 둘 셋", "**하나**** **둘 셋**"); // a note, or letters hidden: the marks go around them
  whole("끝자리 ****", "**끝자리** ****");
  whole("번호 010-****", "**번호 010-******");
  whole("010-****-1234", "**010-******-**1234**");
  whole("별 *** 셋", "**별** *** **셋**");
  whole("*** 하나", "*** **하나**");
  whole("19**년 봄", "**19******년 봄**");
  whole("하나**2 셋", "**하나******2 셋**");
  whole("가**나 다", "**가******나 다**");
  whole("하나**, 둘**, 셋", "**하나****, **둘****, **셋**"); // the comma goes with the stars: in one row nobody could tell which are which
  whole("010-12**-34** 메모", "**010-12****-**34**** **메모**");
  whole("010-**34-**78", "**010**-****34**-****78**");
  whole("1234-****-****-5678", "**1234-******-****-**5678**");
  whole("하나**(1), 둘**(2) 셋", "**하나****(**1), 둘****(**2) 셋**");
  assert.equal(pressed("하나** 둘 셋", 5, 6), "하나** **둘** 셋");
  assert.equal(pressed("하나** 둘 셋", 0, 2), "**하나** 둘 셋", "unless they are right next to the letters picked");
  assert.equal(pressed("ab**cd 끝", 4, 6), "ab**cd** 끝");
  assert.equal(pressed("하나~~ 둘 셋", 0, 8, "strike"), null, "no two marks fit next to tildes");
  assert.equal(pressed("하나</u> 둘 셋", 0, 10, "underline"), "<u>하나 둘 셋</u>", "a tag is never text");
  assert.equal(pressed("가**(나)", 3, 6), "가**(나)**", "stars right in front of the letters picked are their marks");
  assert.equal(pressed("하나**, 둘 **셋", 0, 11), "**하나****, **둘 셋**", "the second one was opened, the first was not");
  whole("별점*****", "**별점*******");
  whole("서버****12", "**서버********12**");
  whole("gil***", "**gil*****");
  whole("***12 셋", "*****12 셋**");
  assert.equal(pressed("별점**** 넷", 0, 8), "**별점 넷**", "an even row behind a Hangul letter is what a shortcut left there");
  // Whatever is selected around a row that stays, it is there after one press, and so is the whole line after two.
  for (const row of ["****", "***", "*****"]) for (const line of [`번호 010-${row} 확인`, `하나 ${row} 둘 셋`, `(${row}) 하나`, `12-${row}-34 둘`, `**하나** ${row} 둘`]) for (const kind of KINDS) {
    const at = line.indexOf(row, line.startsWith("**") ? 6 : 0), shown = (s) => screen(s).map((x) => x.c).join("");
    for (let a = 0; a < line.length; a++) for (let b = a + 1; b <= line.length; b++) {
      if ((a > at && a < at + row.length) || (b > at && b < at + row.length) || cutsMark(line, a) || cutsMark(line, b)) continue;
      const one = press(line, a, b, kind);
      if (!one) continue;
      assert.equal(shown(one.line), shown(line), JSON.stringify([kind, line, line.slice(a, b), one.line]));
      const two = pressed(one.line, ...one.sel, kind);
      if (!line.startsWith("**")) assert.equal(two, line, JSON.stringify([kind, line.slice(a, b), one.line]));
    }
  }
});

test("a selection the marks cannot cover to its very ends is still switched on and off", () => {
  const on = press("표(2) 사기(내일).", 1, 7); // stars in front of this `(` point to a note
  assert.equal(on.line, "표(**2) 사기**(내일).");
  assert.equal(pressed(on.line, ...on.sel), "표(2) 사기(내일).");
  const cut = press("가격 ~~100~~200", 0, 8); // nor can they stand between `~~` and a digit
  assert.equal(cut.line, "**가격** ~~**100**~~200");
  assert.equal(pressed(cut.line, ...cut.sel), "가격 ~~100~~200");
  assert.equal(pressed("가격 ~~100~~원", 0, 8), "**가격 ~~100~~**원");
  assert.equal(pressed("2~~100~~ 원", 3, 10), "2~~**100**~~ **원**");
});

test("code, addresses and links take a format as a whole", () => {
  const line = "실행은 `npm test` 로";
  for (const [a, b] of [[5, 8], [4, 14], [6, 13]]) {
    assert.equal(pressed(line, a, b), "실행은 **`npm test`** 로");
    assert.equal(pressed("실행은 **`npm test`** 로", a + 2, b + 2), line);
  }
  assert.equal(pressed("참고 https://a.b/c", 0, 16, "strike"), "~~참고 https://a.b/c~~");
  assert.equal(scanLine("~~참고 https://a.b/c~~").inline.find((e) => e.type === "url").href, "https://a.b/c", "the mark is not part of the address");
  assert.equal(pressed("표 [지도](https://a.b) 끝", 0, 21), "**표 [지도](https://a.b) 끝**");
  assert.equal(pressed("표 [지도](https://a.b) 끝", 3, 5), "표 [**지도**](https://a.b) 끝");
  assert.equal(pressed("표 [지도](https://a.b) 끝", 0, 4), "**표** [**지**도](https://a.b) 끝", "never across a bracket");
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

test("a strikethrough that would start a code block is not made", async () => {
  assert.equal(pressed("~12/31 마감", 0, 9, "strike"), null);
  assert.equal(await typed("|가나", "S"), "|가나");
  assert.equal(await typed("- |가나", "S"), "- ~~|~~가나");
  assert.equal(await typed("- |가나", "S", "S"), "- |가나");
});

// ---------- what is on the screen ----------
// Each visible character of a line with the formats it is drawn in.
const KINDS = ["bold", "strike", "underline"];
function screen(text, scan = scanLine) {
  const { inline, ops } = scan(text), hidden = new Set(), tag = new Set();
  for (const [a, b] of [...ops, ...inline.flatMap((e) => e.hide)]) for (let i = a; i < b; i++) hidden.add(i);
  for (const m of text.matchAll(/<\/?u>/g)) tag.add(m.index + m[0].indexOf("u"));
  return [...text].map((c, i) => ({ c, i, word: /[\p{L}\p{N}]/u.test(c) && !tag.has(i), on: KINDS.filter((k) => inline.some((e) => e.type === k && e.from <= i && i < e.to)) }))
    .filter((x) => !hidden.has(x.i));
}
const bare = (shown) => (shown.map((x) => x.c).join("").match(/\*\*|~~|<\/?u>/g) || []).length;
const plain = (s) => s.replace(/\*\*|~~|<\/?u>/g, "");
const isWord = (x) => x.word;
// Checks one press against the screen before it, and a second one against the first. Returns whether anything changed.
let stuck = 0; // went on and does not come off: `**one.**<u>two</u>` needs its `<u>`
function check(text, from, to, kind) {
  const why = (r) => JSON.stringify([kind, text.slice(0, from) + "[" + text.slice(from, to) + "]" + text.slice(to), r?.line]);
  const before = screen(text), words = before.filter((x) => from <= x.i && x.i < to && isWord(x)), one = press(text, from, to, kind);
  if (!one) return false;
  const after = screen(one.line), inside = (x) => one.sel[0] <= x.i && x.i < one.sel[1];
  assert.equal(plain(one.line), plain(text), `no letter changes: ${why(one)}`);
  assert.ok(bare(after) <= bare(before), `no new mark shows: ${why(one)}`);
  const got = after.filter((x) => inside(x) && isWord(x)), on = got.filter((x) => x.on.includes(kind)).length;
  assert.ok(got.length >= words.length && (on === 0 || on === got.length), `the selected letters look the same: ${why(one)}`);
  assert.equal(plain(after.map((x) => x.c).join("")), plain(before.map((x) => x.c).join("")), `the line reads the same: ${why(one)}`);
  if (words.some((x) => !x.on.includes(kind))) assert.ok(on, `letters without it get it: ${why(one)}`);
  // Everything else is drawn as it was.
  const rest = (shown, skip) => shown.filter(isWord).map((x) => x.c + x.on.filter((k) => k !== kind) + (skip(x) ? "" : x.on.includes(kind))).join(" ");
  const lead = after.filter((x) => isWord(x) && x.i < one.sel[0]).length, seen = before.filter(isWord), picked = new Set(seen.slice(lead, lead + got.length));
  assert.equal(rest(after, inside), rest(before, (x) => picked.has(x)), `the other letters stay as they are: ${why(one)}`);
  const two = press(one.line, ...one.sel, kind);
  if (on && !two) stuck++;
  if (two && got.length) assert.equal(screen(two.line).some((x) => two.sel[0] <= x.i && x.i < two.sel[1] && isWord(x) && x.on.includes(kind)), !on, `a second press is the opposite: ${why(two)}`);
  return true;
}
// Offsets in the middle of a mark are left out: nobody can put a caret there without seeing the mark.
const cutsMark = (text, at) => [...text.matchAll(/\*\*|~~|<\/?u>/g)].some((m) => m.index < at && at < m.index + m[0].length);

test("whatever is selected in a line with marks in it: the letters picked change, nothing else does", () => {
  const lines = [
    "오늘 **장보기** 메모", "**내일 오전 산책** 준비", "가 **나** 다 **라** 마", "**가**, **나**", "표(2) 사기(내일).", "**숙소(예약)**는",
    "실행은 `npm test` 로", "**먼저 `npm test`** 하기", "참고 https://a.b/c 보기", "[지도](https://a.b) 와 **[표](https://c.d)**",
    "<u>**장보기**</u> 목록", "~~지난 **일정** 표~~ 끝", "<u>밑줄</u>과 ~~빼기~~ 사이", "**가 <u>나 다</u> 라** 마", "~~**<u>셋</u> 다**~~",
    "**우유 사기", "빵 사기**", "**장보기 ** 목록", "오늘 ** 장보기**", "**하나 둘 **셋", "a * b", "2 ** 3",
  ];
  for (const text of lines) for (const kind of KINDS) for (let a = 0; a < text.length; a++) for (let b = a + 1; b <= text.length; b++) {
    if (cutsMark(text, a) || cutsMark(text, b)) continue;
    if (!check(text, a, b, kind)) assert.ok(!/[가-힣]/.test(plain(text.slice(a, b))), `letters are selected: ${JSON.stringify([text, text.slice(a, b), kind])}`);
  }
  assert.equal(stuck, 0);
});

test("random lines: a press, a caret or a break never changes a letter or leaves a mark bare", () => {
  let seed = 20261229;
  const pick = (n) => { // mulberry32
    seed = (seed + 0x6d2b79f5) | 0;
    let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) % n;
  };
  const words = ["가", "나다", "라", " ", " ", "(마)", "바.", ", ", "`코드`", "[글](http://a.b)", "http://a.b/c", "12"];
  const marks = [["**", "**"], ["~~", "~~"], ["<u>", "</u>"]], halves = ["**", "** ", " **", "~~", "<u>", "</u>"];
  const piece = () => {
    const w = words[pick(words.length)], [o, c] = marks[pick(3)], [o2, c2] = marks[pick(3)];
    if (!w.trim() || pick(3)) return w;
    return pick(4) || o === o2 ? o + w + c : o2 + o + w + c + c2;
  };
  let changed = 0;
  for (let i = 0; i < 12000; i++) {
    const broken = pick(2), parts = Array.from({ length: 1 + pick(6) }, () => (broken && !pick(4) ? halves[pick(6)] : piece())), text = parts.join("");
    const at = parts.slice(0, pick(parts.length + 1)).join("").length, a = pick(text.length), b = a + 1 + pick(text.length - a), kind = KINDS[pick(3)];
    if (/\*{3}|~{3}|``/.test(text)) continue; // marks run together: which is which is anyone's guess
    if (!cutsMark(text, a) && !cutsMark(text, b) && check(text, a, b, kind)) changed++;
    const c = caretFormat(text, at, kind), broke = breakMarks(text, at);
    if (c) assert.equal(plain(apply(text, c.edits)), plain(text), JSON.stringify([text, at, kind]));
    if (broke) assert.equal(plain(broke.left) + plain(broke.right), plain(text), JSON.stringify([text, at]));
  }
  assert.ok(changed > 5000 && stuck < changed / 200, `${changed} presses changed something, ${stuck} could not be taken back`);
});

// ---------- the command the keys and buttons use ----------
const editor = (doc, from, to = from, options = {}) => {
  const view = {
    state: createState(doc, options).update({ selection: { anchor: from, head: to } }).state,
    dispatch: (...specs) => { view.state = (specs[0].state ? specs[0] : view.state.update(...specs)).state; },
  };
  return {
    view, press: (kind = "bold") => toggleFormat(view, kind), undo: () => undo(view),
    get doc() { return view.state.sliceDoc(); },
    get picked() { const r = view.state.selection.main; return view.state.sliceDoc(r.from, r.to); },
  };
};
const LIST = "- [ ] 장보기\n  1. 우유 사기\n  2. 빵 사기\n\n## 주말 계획\n끝";
const span = (doc, a, b) => [doc.indexOf(a), doc.indexOf(b) + b.length];

test("a line picked with a triple click or Shift+Down: the line break stays outside the marks", () => {
  const e = editor(LIST, LIST.indexOf("  1."), LIST.indexOf("  2."));
  assert.ok(e.press());
  assert.equal(e.doc, LIST.replace("우유 사기", "**우유 사기**"));
  assert.equal(e.picked, "우유 사기", "the selection stays on the letters");
  assert.ok(e.press());
  assert.equal(e.doc, LIST, "pressing again takes it off");
});

test("spaces at the ends of a selection stay outside the marks", () => {
  for (const [kind, a, b] of [["bold", "**", "**"], ["underline", "<u>", "</u>"], ["strike", "~~", "~~"]]) {
    const e = editor("오늘 장보기 메모  ", 2, 7);
    e.press(kind);
    assert.equal(e.doc, `오늘 ${a}장보기${b} 메모  `, kind);
  }
  const blank = editor("가  나", 1, 3);
  assert.equal(blank.press(), false, "nothing but spaces: nothing to format");
  assert.equal(blank.doc, "가  나");
});

test("several lines: each line is formatted on its own, past its marker, in one undo step", () => {
  const e = editor(LIST, ...span(LIST, "보기", "빵 사기"));
  assert.ok(e.press());
  assert.equal(e.doc, "- [ ] 장**보기**\n  1. **우유 사기**\n  2. **빵 사기**\n\n## 주말 계획\n끝");
  assert.ok(e.press());
  assert.equal(e.doc, LIST, "every line has it: it comes off");
  e.undo(); e.undo();
  assert.equal(e.doc, LIST);
});

test("a heading is formatted when it is selected alone, not along with other lines", () => {
  const all = editor(LIST, 0, LIST.length);
  all.press();
  assert.equal(all.doc, "- [ ] **장보기**\n  1. **우유 사기**\n  2. **빵 사기**\n\n## 주말 계획\n**끝**");
  const one = editor(LIST, ...span(LIST, "## ", "계획"));
  one.press("strike");
  assert.equal(one.doc, LIST.replace("주말 계획", "~~주말 계획~~"));
});

test("several lines, some formatted already: the others get it, then all lose it", () => {
  const doc = "**가나**\n다라\n**마바**", e = editor(doc, 2, doc.length - 2);
  e.press();
  assert.equal(e.doc, "**가나**\n**다라**\n**마바**");
  assert.equal(e.picked, "가나**\n**다라**\n**마바", "first and last line had it: the selection still covers all three");
  e.press();
  assert.equal(e.doc, "가나\n다라\n마바");
  e.press("strike");
  assert.equal(e.doc, "~~가나~~\n~~다라~~\n~~마바~~");
  const two = editor("**가** **나**\n다", 0, 13);
  two.press();
  assert.equal(two.doc, "**가** **나**\n**다**", "a line that has it already is not rewritten");
});

test("a selection that holds one of the two hidden marks counts as the formatted word", () => {
  const one = editor("가 **나다** 라", 4, 8); // 나다**
  one.press();
  assert.equal(one.doc, "가 나다 라");
  const two = editor("**가나**\n**다라**", 2, 11); // 가나** / **다라
  two.press();
  assert.equal(two.doc, "가나\n다라");
});

test("code, rules, tables and comment lines are left alone", () => {
  const doc = "앞\n```\ncode\n```\n---\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\n<!-- wn-op:x -->\n뒤";
  const e = editor(doc, 0, doc.length);
  e.press();
  assert.equal(e.doc, doc.replace("앞", "**앞**").replace("뒤", "**뒤**"));
  const code = editor(doc, doc.indexOf("code"), doc.indexOf("code") + 4);
  assert.equal(code.press(), false, "marks in code would only be letters");
  assert.equal(code.doc, doc);
});

test("line markers stay outside: task, heading, number, quote with a list in it", () => {
  for (const [line, want] of [["- [ ] 장보기", "- [ ] **장보기**"], ["## 제목", "## **제목**"], ["10. 열째", "10. **열째**"], ["> - 인용", "> - **인용**"], ["- [ ]  두 칸", "- [ ]  **두 칸**"]]) {
    const e = editor(line, 0, line.length);
    e.press();
    assert.equal(e.doc, want);
  }
  assert.equal(editor("- [ ] 장보기", 0, 6).press(), false, "only the marker is selected");
});

test("lines the old command broke become whole again", () => {
  for (const [doc, want] of [
    ["**우유 사기\n**빵 사기", "**우유 사기**\n**빵 사기**"],
    ["**우유 사기\n빵 사기**", "**우유 사기**\n**빵 사기**"],
    ["**- 장보기 \n**- 짐 싸기", "- **장보기** \n- **짐 싸기**"],
    ["**- [ ] 장보기\n- [ ] 짐 싸기**", "- [ ] **장보기**\n- [ ] **짐 싸기**"],
    ["**1. 숙소\n**2. 표", "1. **숙소**\n2. **표**"],
    ["- **장보기 **", "- **장보기** "],
    ["- 오늘 **우유\n- 빵**", "- **오늘 우유**\n- **빵**"],
    ["**  - 우유\n** **  1. 빵", "  - **우유**\n   1. **빵**"],
    ["- 우유 확인**하기\n숙소 정**하고 표** 사기", "- **우유 확인하기**\n**숙소 정하고 표 사기**"],
    ["우유** 두 개 **사기", "**우유 두 개 사기**"],
    ["**우유 **두 개", "**우유 두 개**"],
    ["- **우유** 두 개****", "- **우유 두 개**"],
  ]) {
    const e = editor(doc, 0, doc.length);
    assert.ok(e.press());
    assert.equal(e.doc, want);
    e.press();
    assert.equal(e.doc, want.replaceAll("**", ""), "and it comes off again");
  }
  // Only the letters selected, next to the half mark.
  assert.equal(pressed("**우유 사기", 2, 7), "**우유 사기**");
  assert.equal(pressed("빵 사기**", 0, 4), "**빵 사기**");
  assert.equal(pressed("**장보기 ** 목록", 2, 5), "**장보기**  목록");
  assert.equal(pressed("목록**우유 사기", 4, 9), "목록**우유 사기**", "a mark right behind a word");
  assert.equal(pressed("**우유 두 개**", 0, 4), "우유 **두 개**", "the other half is further on: that is a whole pair");
  assert.equal(pressed("우유** 두 개 **사기", 5, 8), "우유 **두 개** 사기");
  assert.equal(pressed("우유**와 빵사기", 8, 9), "우유와 빵사**기**", "a mark left in a word goes when it is in the way");
  assert.equal(pressed("**우유******", 0, 10), "우유", "an empty pair behind the bold is not text");
});

test("a caret: an empty pair to type into, also in an empty first line", () => {
  const e = editor("\n가", 0);
  e.press();
  assert.equal(e.doc, "****\n가");
  assert.equal(e.view.state.selection.main.head, 2);
  e.press();
  assert.equal(e.doc, "\n가", "pressing again takes the empty pair away");
});

test("a document with Windows line breaks keeps them", () => {
  const e = editor("가\r\n나 \r\n다", 0, 5);
  e.press();
  assert.equal(e.doc, "**가**\r\n**나** \r\n다");
});

test("whatever is selected over several lines, no mark is left bare on the screen, and pressing twice gives the text back", () => {
  const doc = "여행 준비 메모\n- [ ] 표 사기 \n  - 창가 자리\n\n1. 숙소 정하기\n   2. 짐 챙기기  \n> 인용 한 줄\n## 둘째 날\n끝";
  for (let a = 0; a <= doc.length; a++) for (let b = a + 1; b <= doc.length; b++) {
    const e = editor(doc, a, b);
    if (!e.press()) { assert.equal(e.doc, doc); assert.ok(doc.slice(a, b).split("\n").every((l) => /^[\s\-\[\]\d.>#]*$/.test(l)), JSON.stringify(doc.slice(a, b))); continue; }
    for (const line of e.doc.split("\n")) {
      const { inline } = scanLine(line), marks = line.split("**").length - 1;
      assert.equal(marks, 2 * inline.filter((x) => x.type === "bold").length, JSON.stringify([doc.slice(a, b), line]));
    }
    e.press();
    assert.equal(e.doc, doc);
  }
});

test("lines folded away do not change, and stay folded", () => {
  const doc = "가\n- 장보기\n  우유\n  빵\n나", folds = { compute: () => [{ key: "a", label: "x", lines: [[3, 4]], after: 2 }], whileEditing: true };
  const e = editor(doc, 0, doc.length, { folds });
  assert.ok(e.press());
  assert.equal(e.doc, "**가**\n- **장보기**\n  우유\n  빵\n**나**");
  const open = editor(doc, 0, doc.length, { folds });
  open.view.dispatch({ effects: toggleFold.of("a") });
  open.press();
  assert.equal(open.doc, "**가**\n- **장보기**\n  **우유**\n  **빵**\n**나**");
});

test("what the host keeps at the start of a line stays outside, unless it is all that is selected", () => {
  const lineHead = (text) => /^- \d\d:\d\d /.exec(text)?.[0].length ?? 0, doc = "- 09:10 산책\n- 10:20 장보기\n- 메모";
  const e = editor(doc, 0, doc.length, { lineHead });
  e.press();
  assert.equal(e.doc, "- 09:10 **산책**\n- 10:20 **장보기**\n- **메모**");
  const time = editor(doc, 2, 7, { lineHead });
  time.press();
  assert.equal(time.doc, doc.replace("09:10", "**09:10**"));
  assert.equal(editor(doc, 2, 2, { lineHead }).press(), false, "a caret in front of it: letters typed there are not the line's text");
});

test("a chip of the host's rules is one piece", () => {
  const presets = [worknotePreset()], chip = "[[독서 메모|0b7c9a52-3f1e-4c2a-9d84-6a1f2e3b4c5d]]", doc = `자료 ${chip} 읽기`;
  const e = editor(doc, 5, 7, { presets });
  e.press();
  assert.equal(e.doc, `자료 **${chip}** 읽기`);
  e.press();
  assert.equal(e.doc, doc);
  const { rules, alwaysHide } = worknotePreset(), scan = createScanner({ rules, alwaysHide });
  assert.ok(screen(`**자료 ${chip}**`, scan).every((x) => x.on.includes("bold")));
});

test("false when nothing changed: read-only, an unknown kind, an open composition, a host that holds edits back", () => {
  const view = { state: createState("가나", { readOnly: true }).update({ selection: { anchor: 0, head: 2 } }).state, dispatch() { assert.fail("dispatched"); } };
  assert.equal(toggleFormat(view, "bold"), false);
  const e = editor("가나", 0, 2);
  assert.equal(e.press("blink"), false);
  assert.equal(e.press("toString"), false);
  e.view.composing = true;
  assert.equal(e.press(), false);
  assert.equal(e.doc, "가나");
  const held = { extensions: [EditorState.changeFilter.of((tr) => !tr.isUserEvent("input"))] };
  assert.equal(editor("가나", 0, 2, held).press(), false);
  assert.equal(editor("가나 ", 3, 3, held).press(), false);
});

// ---------- nothing selected: typed into a format ----------
// `|` is the caret. Runs the steps ("B" and "S" press the shortcuts, "\n" is Enter, "<" is Backspace, the rest is typed) and shows the
// text with the caret.
async function typed(start, ...steps) {
  const e = editor(start.replace("|", ""), start.indexOf("|"));
  for (const s of steps) {
    if (s === "B" || s === "S") e.press(s === "B" ? "bold" : "strike");
    else if (s === "undo") undo(e.view);
    else if (s === "\n") enterList(e.view) || insertNewlineAndIndent(e.view);
    else if (s === "<") backspaceMarker(e.view) || deleteCharBackward(e.view);
    else for (const c of s) { const at = e.view.state.selection.main.head; e.view.dispatch({ changes: { from: at, insert: c }, selection: { anchor: at + c.length }, userEvent: "input.type" }); }
  }
  const at = e.view.state.selection.main.head;
  return e.doc.slice(0, at) + "|" + e.doc.slice(at);
}

test("typed into an empty pair: a second press ends the bold instead of adding a pair", async () => {
  assert.equal(await typed("- 오늘 |", "B", "우유", "B", "와 빵"), "- 오늘 **우유**와 빵|");
  assert.equal(await typed("- 오늘 |", "B", "우유 ", "B", "빵"), "- 오늘 **우유** 빵|", "the space typed last stays outside");
  assert.equal(await typed("|", "B", "우유", "B", "B", " 두 개"), "**우유 두 개|**", "and a third goes back in");
  assert.equal(await typed("**우|유** 빵", "B"), "우|유 빵", "inside the word the format comes off");
  assert.equal(await typed("**우유|", "B"), "**우유**|", "a mark that was never closed is closed");
  assert.equal(await typed("|**우유** 빵", "B"), "**|우유** 빵", "right in front of it: into it");
  assert.equal(await typed("우유**와 빵 |", "B"), "우유**와 빵 **|**", "stars behind a word were never opened");
  assert.equal(await typed("**우유 ** 두 개|", "B"), "**우유 ** 두 개**|**", "nor is this one still open");
  assert.equal(await typed("하나**, 둘 |", "B"), "하나**, 둘 **|**");
  assert.equal(await typed("one|", "B", "B"), "one|", "an empty pair behind a word goes again");
  assert.equal(await typed("---|", "B"), "---|", "a rule stays a rule");
});

test("a caret in the middle of a word or of code: all of it", async () => {
  assert.equal(await typed("장보|기 목록", "B"), "**장보|기** 목록");
  assert.equal(await typed("장보|기 목록", "B", "B"), "장보|기 목록");
  assert.equal(await typed("먼저 `npm| test`", "B"), "먼저 **`npm| test`**");
  assert.equal(await typed("먼저 **`npm| test`**", "B"), "먼저 `npm| test`");
  assert.equal(await typed("**먼저 `npm| test` 하기**", "B"), "먼저 `npm| test` 하기", "inside bold it comes off");
});

test("Enter inside bold: whole marks on both lines, one undo", async () => {
  assert.equal(await typed("- 오늘 |", "B", "우유", "\n", "빵"), "- 오늘 **우유**\n- 빵|");
  assert.equal(await typed("- [ ] |", "B", "우유 ", "\n"), "- [ ] **우유** \n- [ ] |");
  assert.equal(await typed("**우유|빵** 끝", "\n"), "**우유**\n|**빵** 끝");
  assert.equal(await typed("1. **우유| 빵**", "\n"), "1. **우유**\n2. | **빵**");
  assert.equal(await typed("- **|우유**", "\n"), "- \n- |**우유**", "in front of the word the mark moves along");
  assert.equal(await typed("- **~~우유|~~** 빵", "\n"), "- **~~우유~~**\n- | 빵", "one format in another");
  assert.equal(await typed("- <u>우유|빵</u>", "\n"), "- <u>우유</u>\n- |<u>빵</u>");
  assert.equal(await typed("우유~~, 빵|과 잼~~", "\n"), "우유~~, 빵~~\n|~~과 잼~~", "tildes open in front of a comma, stars do not");
  assert.equal(await typed("- **우유|빵**", "\n", "undo"), "- **우유|빵**");
  assert.equal(await typed("a **b** 우|유 **c**", "\n"), "a **b** 우\n|유 **c**", "between two bold words nothing is added");
  assert.equal(await typed("```\n**우|유**\n```", "\n"), "```\n**우\n|유**\n```", "code stays as typed");
  assert.equal(await typed("2 ** 3 | ** 4", "\n"), "2 ** 3 \n|** 4", "stars that are not marks");
  assert.equal(await typed("하나**, 둘| 셋**", "\n"), "하나**, 둘\n|셋**");
  assert.equal(await typed("하나**(1), 둘|셋**(2)", "\n"), "하나**(1), 둘\n|셋**(2)");
  assert.equal(await typed("010-12**-3|4**", "\n"), "010-12**-3\n|4**");
  assert.equal(await typed("먼저 `**a|b**` 끝", "\n"), "먼저 `**a\n|b**` 끝", "nor are those in code");
});

test("the line break of a format touches nothing but the marks", () => {
  const e = editor("**우유빵** 끝", 4), at = (tr) => { const out = []; tr.changes.iterChanges((a, b, _, __, t) => out.push([a, b, t.toString()])); return out; };
  assert.deepEqual(at(e.view.state.update({ changes: { from: 4, insert: "\n" }, userEvent: "input" })), [[4, 4, "**\n**"]], "positions kept elsewhere stay where they are");
  assert.deepEqual(at(e.view.state.update({ changes: { from: 4, insert: "x\ny" }, userEvent: "input" })), [[4, 4, "x\ny"]], "text with a line break in it is not Enter");
  const two = editor("**가** **나**", 5);
  two.view.dispatch({ changes: { from: 5, to: 6 }, userEvent: "input.host" });
  assert.equal(two.doc, "**가****나**", "nor is a host's edit a Backspace");
});

test("Enter over a selection inside formats: whole marks on both sides, also from one line to another", async () => {
  const over = (doc, a, b) => { const e = editor(doc, a, b); insertNewlineAndIndent(e.view); return e.doc; };
  assert.equal(over("**우유 두 개**", 4, 5), "**우유**\n**두 개**");
  assert.equal(over("**우유 두 개**\n**빵 한 개**", 4, 15), "**우유**\n**한 개**");
  assert.equal(over("**우유 두 개**\n빵 한 개", 4, 13), "**우유**\n한 개");
  assert.equal(over("우유 두 개\n**빵 한 개**", 2, 11), "우유\n**한 개**");
  assert.equal(over("```\n**우유\n두 개**\n```", 6, 9), "```\n**\n두 개**\n```", "code stays as typed");
});

test("in raw view the marks are plain text: Enter and Backspace leave them alone", () => {
  const raw = (doc, at, run) => { const e = editor(doc, at, at, { raw: true }); run(e.view); return e.doc; };
  assert.equal(raw("**우유빵**", 4, insertNewlineAndIndent), "**우유\n빵**");
  assert.equal(raw("**가** **나**", 6, deleteCharBackward), "**가****나**");
});

test("Backspace after that Enter: one bold phrase again", async () => {
  assert.equal(await typed("**우유|빵** 끝", "\n", "<"), "**우유|빵** 끝");
  assert.equal(await typed("- **우유|빵**", "\n", "<", "<"), "- **우유|빵**");
  assert.equal(await typed("- <u>~~우유|빵~~</u>", "\n", "<", "<"), "- <u>~~우유|빵~~</u>");
  assert.equal(await typed("**우유** |**빵**", "<"), "**우유|빵**", "the space between two bold words");
  assert.equal(await typed("**우유** |**빵**", "<", "undo"), "**우유** |**빵**");
  assert.equal(await typed("**우유** |~~빵~~", "<"), "**우유**|~~빵~~", "two different ones stay apart");
  assert.equal(await typed("**우유** |****", "<"), "**우유**|****", "nothing in there to become one with");
  assert.equal(await typed("```\n**가** |**나**\n```", "<"), "```\n**가**|**나**\n```", "code stays as typed");
});

test("a line break the host puts in is left alone", () => {
  const e = editor("**우유**", 2);
  e.view.dispatch({ changes: { from: 3, insert: "\n" }, userEvent: "input.host" });
  assert.equal(e.doc, "**우\n유**");
});

test("Enter inside a bold that ends in a sign, with a digit right behind it", () => {
  assert.deepEqual(breakMarks("**시간 맞춤:**10시", 5), { left: "**시간** ", right: "**맞춤:**10시" });
  assert.equal(breakMarks("(가+나)**2 + (다+라)**2", 9), null); // no format there
});
