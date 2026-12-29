# Changelog

## Unreleased - 2026-12-29

- Bold, underline and strikethrough go by what is on the screen: which letters are selected, and which of them have the
  format. When all of them have it, it comes off; otherwise all of them get it, also when some had it before (that used to
  do nothing). The marks went to the edges of the selection, judged by the characters next to it, and in all these cases
  only the marks were visible: a triple click or Shift+Down (it ends at the start of the next line), a trailing space
  (`**word **`), several lines, a word with two formats, one word of a longer bold phrase, a word in a code span or a chip.
  - Spaces, line breaks and the line marker stay outside, and each line is formatted on its own. Headings only when
    nothing else is selected with them. Code spans and chips take a format as a whole. Code blocks, tables, rules and
    lines folded away are left alone.
  - A line that was broken before (`**milk`, `**- milk `, `- **milk **`) becomes whole when it is selected and pressed. The
    stars right next to the selection are used as its pair. Two formats broken together may leave a mark behind.
  - Stars that are text stay: `010-****-1234`, `one**, two**`, `2 ** 3`. So does a row of three or more that pairs with
    nothing, unless it is the empty pairs the old shortcut left behind a Hangul word (`**one******`).
  - What stood between two pieces of a format comes off: they become one. `**one**~~**two**~~` without the strike is
    `**onetwo**`; `****` in the middle of a word is not a mark in markdown.
  - A result that would not be drawn as meant is not applied (`core/format.js` `formatEdits`).
- With nothing selected, the shortcut starts a format to type into, and a second press ends it; it used to add a pair
  (`**word****`). A space typed last goes outside. In the middle of a word it is the word, and inside a format
  the whole format comes off. Enter inside a format, or over a selection that ends in one, gives each line marks of its own,
  and Backspace joins them again (`caretFormat`, `breakMarks`, `joinMarks`). In raw view neither key touches the marks.
- New export `toggleFormat(view, kind)`: the shortcut's own command, for a host's toolbar buttons, so that the two cannot
  drift apart. `false` when it could do nothing. It replaces `formatStart` in `core/keys.js` (never exported).
- New option `lineHead(text, from, state)`: what the host keeps at the start of a line (a time stamp) stays outside formats.
- The key that ends a Hangul syllable works like any other. Tab, Enter and formatting right after a syllable are drawn at
  once instead of 300 ms later. Safari on a Mac: that first key was skipped, so Tab left the editor and Enter broke the
  list off. Other browsers: a Tab pressed while the syllable is open keeps the focus and indents once
  (`core/keys.js` `keyAfterSyllable`, `core/preview.js` `isCommand`). Typing itself is drawn as before.
- Bold is paired as markdown pairs it (`core/marks.js` `boldPairs`), not by the first `**` found: `010-12**-34**` and
  `one**, two**` hid their stars and showed bold, a rendered page did not. Next to Hangul, where particles are written right
  behind a word, a mark may also stand between a sign and a letter: `**one(two)**` followed by a particle.
  A bold that starts after a space also ends behind the signs of a Hangul word when a digit or a Latin letter follows: `**시간:**10시`.
- Marks around a whole code span are drawn: `**use `npm` here**` kept its raw `**`. A bare address ends before the marks
  around it (`**see https://a.b**`), as in GFM.
- `scripts/replay-traces.mjs` checks these keys, bold on whole lines and typed into, and Safari's key order (Chrome under
  Safari's name). It runs on a Mac too.
- `dist/editframe.mjs` 327.9 KB raw / 108.8 KB gzip. `node scripts/bench.mjs`: within budget, same as before.

## Unreleased - 2026-12-28

- The WorkNote preset turns typed arrows into one character: `->` into `→` as the `>` is typed, `<-` into `←` once a
  space follows. The editor does it itself, on every device; one undo gives back what was typed (`core/keys.js`
  `arrowInput`, `core/marks.js` `typedArrow`). Longer rows (`-->`, `<->`, `<!-- -->`), code and web addresses stay as
  typed. Not in table cells (native inputs), and not without the preset.
- `dist/editframe.mjs` 315.6 KB raw / 103.4 KB gzip. `node scripts/bench.mjs`: within budget.

## Unreleased - 2026-12-27

- Typing the `]` of `- [ ]` at the end of a line adds the space the marker needs. The checkbox was already drawn at
  that point, and the next letter typed right away turned the line back into a bullet with a literal `[ ]`. Typing the
  space as well still gives one space (`closedAt`). `[] ` is unchanged, and `[ ] ` / `- [] ` stay as typed.
- macOS text replacements (`->` to `→`) were let in by turning spellcheck on in Safari on a Mac, and are out again
  (2026-12-28). Spellcheck also turns on smart quotes, dashes and ellipses; refusing those leaves WebKit's caret and its
  next swap in the wrong place, and three reviews in a row each found another way for letters to get mixed up.
  The attempt is on the branch `fix/safari-key-after-ime`. Spellcheck is off everywhere, as before.
- `dist/editframe.mjs` 314.8 KB raw / 103.2 KB gzip. `node scripts/bench.mjs`: within budget.

## Unreleased - 2026-12-23

- The hidden marker of a task or bullet is one unit for the caret. Before, one ← on an empty `- [ ] ` put the
  caret between `]` and the space, and typing there made `- [ ]text` - a bullet, not a task. The marker is now
  in `atomicRanges`; ← from the first content letter goes to the line above (it stays put under a heading or on
  the first line), Home goes to the first content letter, and a bare caret the user moves onto the marker lands
  after it. The hidden indentation of an ordered item works the same way. Backspace still removes the marker (with
  Shift or Ctrl too); before a nested number it moves the item out one level. Fenced code and raw mode are unchanged.
- New export `caretStop(state, pos)`: where a caret meant for `pos` should rest, for hosts that place it themselves.
- List depth follows nesting instead of counting two columns per level. Ordered items nest three columns in, so
  the third level was drawn one step too deep. The typed spaces before a number are hidden like those of the
  other lists - the padding alone draws the indent, one equal step per level.

## Unreleased - 2026-12-15

- An editor that lost focus shows the finished page, like read-only: no raw markers next to the caret. Before,
  a link pasted right before leaving stayed raw (`[[title|id]]`) because the caret still touched it. Focus is
  tracked by a state field (`focusState`, `setFocused` effect from `EditorView.focusChangeEffect`); until the
  first focus change it behaves as before. A focus change recomputes the decorations, except while composing.
  First use: About Log daily desk sheet, one editor per box.
- `dist/editframe.mjs` 311.7 KB raw / 102.3 KB gzip. `node scripts/bench.mjs`: recompute median 1.8 ms.

## Unreleased - 2026-12-13

- Line folds for hosts that show part of a document: a group with `button: false` hides (and guards) its lines
  without a fold button; the new `refreshFolds` effect re-runs `folds.compute` without a text change; `openFolds`
  (the effect the `whileEditing` guard adds when it opens hidden text) is exported so a host's update listener can
  notice it. First use: About Log daily, where one editor moves between section boxes and shows one section.
- `folds.compute(text, tr)` also receives the transaction being applied (undefined when a state is created), so a
  host that tracks the shown range by position maps it with `tr.changes` and can keep the new caret line visible.
- Fix: hiding a single empty line (an empty range) no longer throws in the caret skip (`atomicRanges`) - arrow keys kept working.
- `dist/editframe.mjs` 311.4 KB raw / 102.2 KB gzip.

## Unreleased - 2026-12-12

- Exports `Decoration` and `ViewPlugin` from the bundled CodeMirror, so a host can draw view-only line styling
  through `extensions` (decorations never touch the text). First use: About Log daily section boxes.
- Line folds: an open group's button moves above its first folded line, so the reader closes the group from its
  top instead of scrolling to its end. Closed, the button stays after line `after`. First use: About Log daily
  AI log folds.

## Unreleased - 2026-12-07

- Line folds `whileEditing: true`: folds are drawn while editable too. Closed ranges are atomic for the caret
  (arrow keys skip them), and a user change that touches hidden text (select all + delete, Backspace/Delete at the
  edge, paste over it) is not applied: the touched group opens instead, so nothing hidden is deleted or typed into
  unseen. Undo/redo and host changes (no user event) pass through. Default stays read-only-only.
  First use: About Log PC daily, where the editor opens editable (UX case 2026-12-04, option A1).

## Unreleased - 2026-12-04

- Line folds (`options.folds`, `src/core/folds.js`). The host decides which lines to fold and EditFrame draws them:
  `compute(text)` returns groups `{ key, label, detail?, lines: [[from, to]], after }` (1-based, inclusive). A closed
  group hides its lines and shows one text button after line `after`; open, the lines stay in place with the class
  `ef-fold-line`. `isOpen(key)` restores a remembered state and `onToggle(key, open)` reports clicks.
  Folds are drawn **only while read-only**: in editing mode every line is visible, so a selection can never span
  hidden text and delete it unseen. Leaving read-only unfolds at once. Nothing rewrites text: the round-trip test
  gained a `readOnly+folds` option set; `test/folds.test.js` covers hiding, toggling, the read-only switch and a
  host that throws or returns lines out of range.
  First use: WorkNote folds lines that AI tools wrote into a daily log, so a reader on a phone sees their own notes.

## Unreleased — 2026-11-27

- List keys follow markdown's nesting columns instead of "two spaces". Four cases where the screen and the text
  disagreed:
  - Enter on an empty sub-item steps out one level and keeps the marker (`- a` / `  - b` / `- c`; it used to leave
    `  c`, a continuation of `b` that looked like a plain line). On an empty top-level item it still ends the list.
  - Backspace on an empty sub-item does the same. An item with content still loses only its marker.
  - Tab nests a list item at most one level under the line above, and not at all when that line is not a list
    item (six spaces before `- first` is a code block in marked). It walks the levels of the list above, nearest
    first. Plain lines keep the two-space Tab.
  - A child of a numbered item starts at the parent's content column — three under `1. `, four under `10. ` — and
    at `1.` (`1. one` / `  2. sub` renders as a flat list). Bullets under a number get the same column.
  - Shift+Tab moves an item out to its parent's column. An ordered item that moves alone is renumbered for its
    new level; no other line is touched (later siblings keep their numbers). A selected block moves by its first
    item's step and keeps its text.
  Judgement in marks.js (`indentItem`, `outdentItem`, `itemChanges`, `isEmptySubItem`), keys in keys.js;
  `test/marks.test.js`, `test/list-keys.test.js` (typed key runs, CRLF included).
  A selection that ends at the very start of a line no longer moves that line.
  Known: the drawn depth is still `columns / 2`, so a child of `10. ` (four columns) is drawn two steps in.
- Outdent redraws at once. It was dispatched as `delete.dedent`, which the IME guard counts as typing, so an item
  that stepped out kept its old depth on screen until 400 ms after the user stopped typing (Shift+Tab had the same
  lag). Outdent is now `input.dedent`, like Tab's `input.indent`. The guard itself is unchanged; plain typing still
  freezes (`test/list-keys.test.js`, `test/ime-guard.test.js`).
- Task shorthand: typing `[]` and a space at the start of a line (after indentation) writes the GFM marker
  `- [ ] `. Nothing else is rewritten (`[ ] `, `- [] `, brackets inside a sentence stay as typed). It is its own
  undo step: one undo gives back `[] `. `taskShorthand` in marks.js, `taskShorthandInput` in keys.js;
  `test/marks.test.js`, `test/table-edit.test.js`.

## Unreleased — 2026-11-16

- Read-only reveals no markers around the selection. A host that reads and writes with the same editor (WorkNote
  phones: read-only until tapped) showed raw markers on whatever line the selection sat on (the document end on
  load), and the page jumped when writing started. `test/open-button.test.js`.

## Unreleased — 2026-11-11

- Strikethrough toggle: Alt+Shift+5 (as in Google Docs; first shipped as Ctrl/⌘+Shift+X, moved away from Ctrl+X/cut) wraps the selection in `~~…~~` and unwraps it on a second press
  (same rules as Ctrl/⌘+B: unwraps from inside a span, never stacks markers, mixed selections are left alone).
  Bold and strike share one symmetric-marker helper in `format.js`. `test/format.test.js`; the replay script
  presses the real keys (`format keys`).
- Strike also renders with one tilde (`~a~`), matching GFM/marked — a WorkNote note written as `~- [ ] …~` showed raw
  markers in the editor while the view mode struck it.
- Formatting a one-line selection that starts on a line marker (`- [ ] `, `- `, `## `…) wraps the content only
  (`- [ ] ~~task~~`, still a task) — `formatStart` in keys.js.
- `setDoc` releases open table widgets' document/viewport listeners first (found while wiring WorkNote).

## Unreleased — 2026-11-10

- Completion criteria and non-goals documented (README 「완성 기준」, CLAUDE.md), each tied to a test.
- Tables: one «⋯» handle on the focused cell opens 위/아래에 줄 넣기 · 왼쪽/오른쪽에 열 넣기 · 이 줄/이 열 지우기
  (header protected, only column protected). Row edits touch one line; column edits one cell segment per
  row. One undo step per action. Ctrl/⌘+Enter in a cell adds a row below.
- Paste: HTML tables (rowspan repeated, colspan into the first cell) and spreadsheet TSV become GFM tables;
  pasting inside a cell becomes one line.
- Touch: 「열기 ↗」 next to the link / note chip holding the caret (`openButton` option, default on coarse
  pointers; never while typing or composing). 3+-finger `touchmove` no longer scrolls (iOS undo gesture).
- `scripts/bench.mjs` long-note benchmark; lab samples 「표 편집해 보기」 and 「긴 글 불러오기」;
  `scripts/cdp.mjs` shared by the replay and bench scripts.
- Review fixes: inserted line breaks follow the document's separator (CRLF documents no longer get a bare
  `\n` inside a line — table rows, appended rows, pasted tables, list continuation, leaving a table); HTML
  paste converts only a clipboard that is exactly one data table; no conversion inside fenced code or on
  Ctrl/⌘+Shift+V; table widgets release their document/viewport listeners on destroy; inserted rows keep the
  table's indentation; pasted `\` before `|` is escaped; on fine pointers the table menu blurs the cell
  (OS IME commit) before the edit; the 3-finger guard adds its non-passive touchmove only during 3+-finger
  touches.
- `dist/editframe.mjs` 303.9 KB raw / 99.7 KB gzip.

## 0.1.0 — 2026-11-09

First version, extracted from the WorkNote editor lab (same author) and generalised.

- Live preview core: headings, bold/italic/underline/strike, inline code, tasks (one-character toggle),
  bullets (`-` `*` `+`), ordered lists, quotes, rules, markdown links, bare URLs (long ones shortened),
  fenced code blocks left as text.
- GFM tables as a widget; cells edited in native `<input>`s with cell-precise byte edits
  (alignment row and padding preserved; Atomic Editor issue #18 avoided).
- Keys: list continuation on Enter, Backspace removes a hidden marker whole, Tab/Shift+Tab indent,
  Ctrl/⌘+B · U, Backspace after a table selects it.
- IME guard: decorations frozen (mapped only) while composing **and** for 400 ms after typing changes
  (WebKit Korean input without composition events), with a lost-`compositionend` fallback.
- Presets: `worknotePreset()` (`[[Title|uuid]]` chips, always-hidden `<!-- wn-op:… -->`).
- `dist/editframe.mjs` single-file ESM bundle (290.3 KB raw / 95.1 KB gzip).
- Lab with checklist, raw toggle, round-trip indicator and an input-trace recorder;
  `scripts/replay-traces.mjs` replays traces in headless Chrome via CDP.
