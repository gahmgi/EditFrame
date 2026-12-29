import { test } from "node:test";
import assert from "node:assert/strict";
import { scanLine, scanBlock, indentLevel, isFence, isHr, touches, revealsPrefix, continueList, toggledCheckChar, createScanner, shortUrl, taskShorthand, isListItem, isEmptySubItem, indentItem, outdentItem, itemChanges } from "../src/core/marks.js";
import { worknotePreset, WN_LINK_RE, WN_OP_RE } from "../src/presets/worknote.js";

// Live-preview judgement. Each test cuts the hidden ranges and checks the letters left over — an
// off-by-one shows on screen only as one missing letter or one leftover marker fragment.
// Tests 1–12 are ported from the WorkNote editor lab (editor-lab-marks.test.js).

// Reference implementations of WorkNote's own helpers (connections.js), so the preset is checked
// against the same behaviour without importing the app.
const parseInternalLinks = (body) => [...String(body).matchAll(new RegExp(WN_LINK_RE.source, "gi"))].map((m) => ({ title: m[1].trim(), id: m[2].toLowerCase() }));
const stripOpMarkers = (body) => String(body).replace(/\n?[ \t]*<!--\s*wn-op:.*?-->/gi, "");

const wn = worknotePreset();
const scanWN = createScanner({ rules: wn.rules, alwaysHide: wn.alwaysHide });

function visible(text, ranges) {
  const cut = [...ranges].sort((a, b) => a[0] - b[0]);
  let out = "", at = 0;
  for (const [a, b] of cut) { out += text.slice(at, Math.max(at, a)); at = Math.max(at, b); }
  return out + text.slice(at);
}
const hidesOf = (sc) => [...(sc.block ? [[sc.block.from, sc.block.to]] : []), ...sc.ops, ...sc.inline.flatMap((e) => e.hide)];

test("1 heading: hiding `## ` leaves the title", () => {
  const b = scanBlock("## 오늘의 계획");
  assert.deepEqual(b, { type: "heading", level: 2, from: 0, to: 3 });
  assert.equal(visible("## 오늘의 계획", [[b.from, b.to]]), "오늘의 계획");
  assert.equal(scanBlock("##붙은것"), null, "# without a space is not a heading");
});

test("2 task: indent, state, marker range", () => {
  assert.deepEqual(scanBlock("- [ ] 할 일"), { type: "task", level: 0, checked: false, from: 0, to: 6, box: 2, marker: "-" });
  assert.deepEqual(scanBlock("  - [x] 완료"), { type: "task", level: 1, checked: true, from: 2, to: 8, box: 4, marker: "-" });
  assert.equal(scanBlock("    - [X] 대문자").checked, true);
  assert.deepEqual(scanBlock("- [ ]"), { type: "task", level: 0, checked: false, from: 0, to: 5, box: 2, marker: "-" });
  assert.equal(scanBlock("- [ ]뒤붙음").type, "bullet", "`- [ ]text` is a bullet, not a task");
});

test("3 bullet: `-` `*` `+`, two columns per level (tab = two)", () => {
  assert.deepEqual(scanBlock("- 항목"), { type: "bullet", level: 0, from: 0, to: 2, marker: "-" });
  assert.deepEqual(scanBlock("    - 항목"), { type: "bullet", level: 2, from: 4, to: 6, marker: "-" });
  // Changed from the WorkNote lab: the generic core also accepts `*` and `+` bullets.
  assert.equal(scanBlock("* 별표").type, "bullet");
  assert.equal(scanBlock("+ 더하기").marker, "+");
  assert.equal(scanBlock("-붙음"), null);
  assert.equal(scanBlock("* * *"), null, "a rule is not a bullet");
  assert.equal(indentLevel("\t"), 1);
  assert.equal(indentLevel("   "), 1);
});

test("4 bold and underline: only the letters remain", () => {
  const t = "회의 **다음 주 일정** 확정 <u>금요일</u>";
  const sc = scanLine(t);
  assert.deepEqual(sc.inline.map((e) => e.type), ["bold", "underline"]);
  assert.equal(visible(t, hidesOf(sc)), "회의 다음 주 일정 확정 금요일");
  assert.equal(scanLine("** 띄운 것 **").inline.length, 0, "content starting/ending with a space is not bold");
  assert.equal(scanLine("하나**, 둘**").inline.length, 0, "stars behind a word and in front of a comma open nothing");
  assert.deepEqual(scanLine("**하나**, **둘**").inline.map((e) => [e.from, e.to]), [[0, 6], [8, 13]]);
});

test("5 WorkNote link: title only, same token as WorkNote's parser", () => {
  const id = "0b7c9a52-3f1e-4c2a-9d84-6a1f2e3b4c5d";
  const t = `- [ ] [[독서 메모|${id}]] 다시 읽기`;
  const sc = scanWN(t);
  const link = sc.inline.find((e) => e.type === "wnlink");
  assert.equal(link.id, id);
  assert.equal(visible(t, hidesOf(sc)), "독서 메모 다시 읽기");
  assert.deepEqual(parseInternalLinks(t).map((l) => l.id), sc.inline.filter((e) => e.type === "wnlink").map((e) => e.id));
  assert.equal(scanWN("[[제목만]]").inline.length, 0, "no UUID, no token");
  assert.equal(scanLine(t).inline.filter((e) => e.type === "wnlink").length, 0, "the core alone does not know this syntax");
});

test("6 markdown link shows text only; bare URL keeps its text and gets link styling", () => {
  const t = "[여행 계획](https://example.org/x) 정리, 참고 https://example.com/a?id=42.";
  const sc = scanLine(t);
  assert.deepEqual(sc.inline.map((e) => e.type), ["mdlink", "url"]);
  assert.equal(sc.inline[0].href, "https://example.org/x");
  assert.equal(sc.inline[1].href, "https://example.com/a?id=42", "a trailing period is not part of the URL");
  assert.equal(visible(t, hidesOf(sc)), "여행 계획 정리, 참고 https://example.com/a?id=42.");
});

test("7 wn-op markers: inline and whole-line, same result as WorkNote stripOpMarkers", () => {
  const inline = "- 11:05 정리 <!-- wn-op:abc-1 -->";
  const sc = scanWN(inline);
  assert.equal(sc.opOnly, false);
  assert.equal(visible(inline, sc.ops), stripOpMarkers(inline));
  assert.equal(scanWN("  <!-- wn-op:abc-2 -->").opOnly, true);
  assert.equal(scanWN("<!-- 그냥 주석 -->").ops.length, 0, "other comments are untouched");
  assert.equal(scanLine(inline).ops.length, 0, "the core alone does not hide them");
});

// What is left on the screen, with the bold letters in ⟦ ⟧. (Single stars are not looked at.)
function boldOf(text, scan = scanLine) {
  const { inline } = scan(text), hidden = new Uint8Array(text.length), bold = new Uint8Array(text.length + 1);
  for (const e of inline) if (e.type !== "italic") for (const [a, b] of e.hide) hidden.fill(1, a, b);
  for (const e of inline) if (e.type === "bold") bold.fill(1, e.from, e.to);
  let out = "", on = 0;
  for (let i = 0; i <= text.length; i++) {
    if (hidden[i]) continue;
    if (bold[i] !== on) out += (on = bold[i]) ? "⟦" : "⟧";
    out += text[i] ?? "";
  }
  return out;
}

test("bold is paired as in markdown: stars that hide letters or point to a note stay text", () => {
  for (const [line, want] of [
    ["one **two** three", "one ⟦two⟧ three"], ["o**n**e", "o⟦n⟧e"], ["**one** **two**", "⟦one⟧ ⟦two⟧"],
    ["one**, two**, three", "one**, two**, three"], ["one**, two** and **three**", "one**, two** and ⟦three⟧"],
    ["010-12**-34**", "010-12**-34**"], ["010-**34-**78", "010-**34-**78"], ["010-****-1234", "010-****-1234"], ["19**년", "19**년"],
    ["**kwargs **one**", "**kwargs ⟦one⟧"], ["one** **two**", "one** ⟦two⟧"], ["**** **one**", "**** ⟦one⟧"],
    ["** one **", "** one **"], ["**one **", "**one **"], ["** one**", "** one**"], ["2 ** 3 ** 4", "2 ** 3 ** 4"],
    ["**one****two**", "⟦one****two⟧"], ["****one****", "⟦one⟧"], ["**one******", "⟦one⟧****"], ["****one**", "**⟦one⟧"], ["**one****", "⟦one⟧**"],
    ["\\**one**", "\\**one**"],
    ["**one `**` two**", "⟦one ** two⟧"], ["one `**two` three**", "one **two three**"], ["http://a.b/**c**d", "http://a.b/**c**d"], ["![**one**](http://a.b)", "**one**"],
    ["[**one**](http://a.b)", "⟦one⟧"], ["**[one](http://a.b)**", "⟦one⟧"], ["**one [two** three](http://a.b)", "**one two** three"], ["**one [two** three](http://a.b) four**", "⟦one two** three four⟧"], ["[one](http://a.b/**c) two**", "one two**"],
    ["**a (b)**2", "**a (b)**2"], ["2**(b)**", "2**(b)**"], ["**(b)** 2", "⟦(b)⟧ 2"],
    ["**one)**👍", "⟦one)⟧👍"], ["**one👍**a", "**one👍**a"], ["**one👍** a", "⟦one👍⟧ a"], ["👍**(one)**", "👍⟦(one)⟧"],
  ]) assert.equal(boldOf(line), want, line);
});

test("bold next to Hangul: particles are written right behind a word", () => {
  for (const [line, want] of [
    ["**숙소(예약)**는", "⟦숙소(예약)⟧는"], ["오늘**(내일)**", "오늘⟦(내일)⟧"], ["**숙소(예약)**/**식당**", "⟦숙소(예약)⟧/⟦식당⟧"], ["**/**식당**", "**/⟦식당⟧"], ["**완료👍**는", "⟦완료👍⟧는"],
    ["하나**, 둘**, 셋**", "하나**, 둘**, 셋**"], ["하나**: 둘**", "하나**: 둘**"], ["하나**(1), 둘**(2) 셋", "하나**(1), 둘**(2) 셋"],
    ["**하나****, **둘****, **셋**", "⟦하나⟧**, ⟦둘⟧**, ⟦셋⟧"], ["**하나****(**1) 둘**", "⟦하나⟧**(⟦1) 둘⟧"], ["**하나(**는", "**하나(**는"],
    ["**시간:**10시", "⟦시간:⟧10시"], ["(**「필수」**A4)", "(⟦「필수」⟧A4)"], ["**12월.**3일", "⟦12월.⟧3일"], ["**10%**3개", "**10%**3개"], ["(가+나)**2 + (다+라)**2", "(가+나)**2 + (다+라)**2"],
    ["**시간(**10시", "**시간(**10시"], ["**시간:** **10시**", "⟦시간:⟧ ⟦10시⟧"],
  ]) assert.equal(boldOf(line), want, line);
});

test("8 overlap: bold link keeps both; `**` inside a link target is not bold", () => {
  const id = "0b7c9a52-3f1e-4c2a-9d84-6a1f2e3b4c5d";
  const t = `**[[제목|${id}]]**`;
  const sc = scanWN(t);
  assert.deepEqual(sc.inline.map((e) => e.type).sort(), ["bold", "wnlink"]);
  assert.equal(visible(t, hidesOf(sc)), "제목");
  assert.deepEqual(scanLine("[글](https://x.com/**a**)").inline.map((e) => e.type), ["mdlink"]);
});

test("marks that cross each other or a code span: one is drawn, the other stays text", () => {
  const types = (s) => scanLine(s).inline.map((e) => e.type);
  assert.deepEqual(types("**가 ~~나** 다~~"), ["bold"]);
  assert.deepEqual(types("`가 **나` 다**"), ["code"]);
  assert.deepEqual(types("**가 `나** 다`"), ["code"]);
  assert.deepEqual(types("~~가 http://a.b/~~c"), ["url"], "a mark inside an address");
  assert.deepEqual(types("**가 `나` 다**"), ["bold", "code"], "around a whole code span they are fine");
});

test("9 fences and rules are recognised", () => {
  assert.ok(isFence("```js"));
  assert.ok(!isFence("`인라인`"));
  assert.ok(isHr("---"));
  assert.ok(isHr("* * *"));
  assert.ok(!isHr("-- 두 개"));
});

test("10 reveal: inline marks on touch; a caret right after a line marker does not reveal it", () => {
  assert.equal(touches([{ from: 5, to: 5 }], 5, 10), true);
  assert.equal(touches([{ from: 10, to: 10 }], 5, 10), true);
  assert.equal(touches([{ from: 11, to: 11 }], 5, 10), false);
  assert.equal(touches([{ from: 0, to: 20 }], 5, 10), true, "a covering selection reveals");
  assert.equal(revealsPrefix([{ from: 106, to: 106 }], 100, 106), false, "caret of a new item — keep hidden");
  assert.equal(revealsPrefix([{ from: 100, to: 100 }], 100, 106), true, "caret at line start reveals");
  assert.equal(revealsPrefix([{ from: 103, to: 103 }], 100, 106), true);
  assert.equal(revealsPrefix([{ from: 104, to: 110 }], 100, 106), true, "a selection over the marker reveals");
  assert.equal(revealsPrefix([{ from: 107, to: 107 }], 100, 106), false);
});

test("11 Enter: continue the list at the same indent; an empty item steps out, at the top level it ends the list", () => {
  assert.deepEqual(continueList("- [x] 끝난 일", 9), { insert: "\n- [ ] " }, "after a done item comes an empty box");
  assert.deepEqual(continueList("  - 하위", 6), { insert: "\n  - " });
  assert.deepEqual(continueList("- [ ] ", 6), { clear: [0, 6] });
  assert.deepEqual(continueList("  - ", 4), { outdent: true }, "empty sub-item: one level out, marker kept");
  assert.deepEqual(continueList("   2. ", 6), { outdent: true });
  assert.deepEqual(continueList("  - [ ] ", 8), { outdent: true });
  assert.deepEqual(continueList("\t- ", 3), { clear: [1, 3] }, "tab indentation: columns are ambiguous, old behaviour");
  assert.deepEqual(continueList("  > ", 4), { clear: [2, 4] }, "quotes do not nest by indentation");
  assert.equal(continueList("## 제목", 5), null, "headings: plain newline");
  assert.equal(continueList("그냥 문장", 3), null);
  assert.equal(continueList("- [ ] 할 일", 3), null, "caret inside the marker: default");
  assert.deepEqual(continueList("* 별표 항목", 7), { insert: "\n* " }, "keeps the bullet character");
  assert.deepEqual(continueList("9. 아홉째", 6), { insert: "\n10. " }, "ordered lists count up");
  assert.deepEqual(continueList("> 인용", 4), { insert: "\n> " });
});

test("12 checkbox toggle changes one character (done is a lowercase x)", () => {
  assert.equal(toggledCheckChar("- [ ] a", 2), "x");
  assert.equal(toggledCheckChar("- [x] a", 2), " ");
  assert.equal(toggledCheckChar("- [X] a", 2), " ");
});

test("italic, strikethrough, inline code; code content is not parsed", () => {
  const t = "*기울임* 과 _밑줄표기_ 와 ~~취소~~ 그리고 `**코드**`";
  const sc = scanLine(t);
  assert.deepEqual(sc.inline.map((e) => e.type), ["italic", "italic", "strike", "code"]);
  assert.equal(visible(t, hidesOf(sc)), "기울임 과 밑줄표기 와 취소 그리고 **코드**");
  const around = "**빵과 `우유` 사기** ~~`표`~~ **나 `다** 라`";
  assert.deepEqual(scanLine(around).inline.map((e) => e.type), ["bold", "code", "strike", "code", "code"], "marks around a code span, none that end inside one");
  assert.equal(visible(around, hidesOf(scanLine(around))), "빵과 우유 사기 표 **나 다** 라");
  assert.equal(scanLine("snake_case_name").inline.length, 0, "underscores inside words are not italic");
  assert.equal(scanLine("2 * 3 * 4").inline.length, 0);
});

test("ordered list and quote markers", () => {
  assert.deepEqual(scanBlock("  3. 셋째"), { type: "ordered", level: 1, from: 2, to: 5, number: 3, delim: "." });
  assert.deepEqual(scanBlock("> 인용문"), { type: "quote", level: 0, from: 0, to: 2 });
});

test("long bare URLs get a short label; short ones none", () => {
  assert.equal(shortUrl("https://example.com/a"), null);
  const label = shortUrl("https://www.example.com/very/long/path/to/some/resource?with=query&and=more");
  assert.ok(label.startsWith("example.com/very/long"));
  assert.ok(label.length <= 40 && label.endsWith("…"));
});

test("preset regexes are reusable across calls", () => {
  assert.ok(WN_LINK_RE.global && WN_OP_RE.global);
  const id = "0b7c9a52-3f1e-4c2a-9d84-6a1f2e3b4c5d";
  for (let k = 0; k < 3; k++) assert.equal(scanWN(`[[가|${id}]] [[나|${id}]]`).inline.length, 2);
});

test("task shorthand: only `[]` at the line start becomes `- [ ] `", () => {
  assert.deepEqual(taskShorthand("[]"), { from: 0, insert: "- [ ] " });
  assert.deepEqual(taskShorthand("  []"), { from: 2, insert: "- [ ] " }, "indentation is kept");
  assert.deepEqual(taskShorthand("\t[]"), { from: 1, insert: "- [ ] " });
  for (const s of ["[ ]", "- []", "-[ ]", "-[]", "[x]", "* []", "- [ ]", "메모 []", "1. []", "[링크]", "[[]", ""]) {
    assert.equal(taskShorthand(s), null, JSON.stringify(s) + " stays as typed");
  }
  assert.equal(scanBlock("- [ ] 할 일").type, "task");
});

// ---------- list nesting (Tab / Shift+Tab / Enter and Backspace on an empty sub-item) ----------
// `above` is nearest first. `moved` applies the judged changes to the line, as keys.js does.
const moved = (text, shape) => {
  let out = text;
  for (const c of [...itemChanges(text, shape)].reverse()) out = out.slice(0, c.from) + c.insert + out.slice(c.to);
  return out;
};
const tab = (text, above) => { const s = indentItem(text, above); return s ? moved(text, s) : null; };
const untab = (text, above) => { const s = outdentItem(text, above); return s ? moved(text, s) : null; };

test("list items and empty sub-items are told apart from other lines", () => {
  for (const t of ["- a", "  * b", "- [ ] c", "3. d", "   1) e"]) assert.ok(isListItem(t), t);
  for (const t of ["plain", "# h", "> q", "", "- - -", "  text"]) assert.ok(!isListItem(t), t);
  assert.ok(isEmptySubItem("  - "));
  assert.ok(isEmptySubItem("   1. "));
  assert.ok(isEmptySubItem("  - [ ] "));
  assert.ok(!isEmptySubItem("- "), "top level");
  assert.ok(!isEmptySubItem("  - x"), "has content");
  assert.ok(!isEmptySubItem("  "), "not an item");
});

test("Tab nests one level under the line above and no further", () => {
  assert.equal(tab("- first", []), null, "first line: nothing to nest under");
  assert.equal(tab("- first", ["plain text"]), null, "line above is not a list");
  assert.equal(tab("- first", ["", "- a"]), null, "a blank line above: not a list line");
  assert.equal(tab("- b", ["- a"]), "  - b");
  assert.equal(tab("  - b", ["- a"]), null, "already a child of the line above — six spaces would be a code block");
  assert.equal(tab("- [ ] b", ["- [ ] a"]), "  - [ ] b", "a task nests under the bullet column, not the box");
  assert.equal(tab("- b", ["- [x] a"]), "  - b");
});

test("Tab walks through the levels of the list above, nearest column first", () => {
  const above = ["    - c", "  - b", "- a"];
  assert.equal(tab("- d", above), "  - d", "sibling of b");
  assert.equal(tab("  - d", above), "    - d", "sibling of c");
  assert.equal(tab("    - d", above), "      - d", "child of c");
  assert.equal(tab("      - d", above), null);
});

test("Tab under an ordered item uses its content column and restarts the number", () => {
  assert.equal(tab("2. sub", ["1. one"]), "   1. sub", "three columns under `1. `");
  assert.equal(tab("11. sub", ["10. ten"]), "    1. sub", "four columns under `10. `");
  assert.equal(tab("- sub", ["1. one"]), "   - sub", "a bullet under a number needs three columns too");
  assert.equal(tab("3. c", ["   1. b", "1. a"]), "   2. c", "continues the ordered sibling at the new level");
  assert.equal(tab("3. c", ["   - b", "1. a"]), "   1. c", "the siblings there are bullets: start at 1");
  assert.equal(tab("2) sub", ["1) one"]), "   1) sub", "the delimiter is kept");
  assert.equal(tab("1. sub", ["- a"]), "  1. sub", "no change of number when it is already right");
});

test("Shift+Tab moves an item out to its parent's column", () => {
  assert.equal(untab("- a", []), null, "top level");
  assert.equal(untab("  - b", ["- a"]), "- b");
  assert.equal(untab("   - b", ["1. a"]), "- b", "all three columns under a number");
  assert.equal(untab("    - c", ["  - b", "- a"]), "  - c");
  assert.equal(untab("    - d", ["    - c", "  - b", "- a"]), "  - d", "skips siblings to find the parent");
  assert.equal(untab("  - b", ["plain"]), "- b", "no parent: two columns");
  assert.equal(untab("    - b", []), "  - b");
  assert.equal(untab("  - b", ["", "- a"]), "- b", "a blank line inside a loose list is skipped");
  assert.equal(untab("\t- b", ["- a"]), null, "tab indentation is left to the plain behaviour");
});

test("Shift+Tab renumbers only the item itself", () => {
  assert.equal(untab("   2. c", ["   1. b", "1. a"]), "2. c", "follows `1. a`");
  assert.equal(untab("   1. b", ["1. a"]), "2. b");
  assert.equal(untab("   1. b", ["- a"]), "1. b", "the level above is bullets");
  assert.equal(untab("  1. b", ["text"]), "1. b");
});

test("item changes are minimal: spaces at the line start, digits only when the number changes", () => {
  assert.deepEqual(itemChanges("- b", { indent: 2 }), [{ from: 0, to: 0, insert: "  " }]);
  assert.deepEqual(itemChanges("    - b", { indent: 2 }), [{ from: 0, to: 2, insert: "" }]);
  assert.deepEqual(itemChanges("12. sub", { indent: 4, number: 1 }), [{ from: 0, to: 0, insert: "    " }, { from: 0, to: 2, insert: "1" }]);
  assert.deepEqual(itemChanges("   2. c", { indent: 0, number: 3 }), [{ from: 0, to: 3, insert: "" }, { from: 3, to: 4, insert: "3" }]);
});

test("Shift+Tab finds the parent past the item's own paragraph lines", () => {
  assert.equal(untab("    - x", ["  para", "- a"]), "- x", "an indented paragraph belongs to the item above");
  assert.equal(untab("   2. x", ["   more", "   1. b", "1. a"]), "2. x");
  assert.equal(untab("  - x", ["para", "- a"]), "- x", "unindented text ends the list: two columns");
});
