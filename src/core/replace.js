// Text replacement in Safari on a Mac.
//
// Spellcheck has to be on for the replacements registered in macOS to work (config.js macSafari), and that also lets
// in macOS "smart quotes and dashes": `"a" -- b` became `“a” — b`, `---` (a rule, a table's second row) a dash and
// `...` an ellipsis - in the word before the caret even when it was there already. The markdown must stay what was typed, so those swaps are dropped and every other replacement goes through.
//
// They are dropped here, as a change the editor does not take: it then draws its own text again. Dropped or cancelled
// (beforeinput), WebKit still moves the caret afterwards by the length the swap would have changed, and the next
// letters would land inside the dash - so the caret is put back once WebKit is done. Native inputs (table cells) do
// not go through the editor and keep spellcheck off.
import { Prec } from "@codemirror/state";
import { EditorView, ViewPlugin } from "@codemirror/view";

// The dash setting also turns `...` into an ellipsis and a longer row of dashes into several long ones.
const SMART_RE = /^(?:[“”„‘’‚«»‹›]|[–—]+|…+)$/;
const PLAIN_RE = /^(?:["']|-{2,}|\.{3,})$/;
export function isSmartPunctuation(was, now) { return SMART_RE.test(now) && PLAIN_RE.test(was); }

// Selected text typed over with a quote or dash is a user edit, not a swap: a swap happens beside a bare caret.
export function dropSmartPunctuation(view, from, to, text) {
  const { state } = view;
  if (!state.selection.main.empty || !isSmartPunctuation(state.sliceDoc(from, to), text)) return false;
  dropped.set(view, { was: state, shorter: text.length !== to - from });
  setTimeout(() => settle(view), 0);
  return true;
}

// The caret is put back as soon as WebKit is done, and at the latest when the next key goes down: on a busy page that
// key comes before the timer, and its letter would go in at the wrong place. An input method (Korean) starts composing
// before WebKit reports the key, so that counts as the next key too. A press puts the caret elsewhere anyway.
const dropped = new WeakMap(); // view → { was: the state whose caret counts, shorter: the swap had another length }
export function settle(view) {
  const last = dropped.get(view);
  dropped.delete(view);
  if (last) holdCaret(view, last.was);
}

// Put the caret back where `was` had it, in the editor and on the page (WebKit may not have reported its move yet).
export function holdCaret(view, was) {
  if (view.state.doc !== was.doc || !view.hasFocus) return; // typed on, moved to another note, or left the editor
  const { head } = was.selection.main;
  if (view.state.selection.main.head !== head) view.dispatch({ selection: { anchor: head } });
  const sel = view.root.getSelection?.() ?? document.getSelection();
  if (!sel?.focusNode || !view.contentDOM.contains(sel.focusNode) || view.posAtDOM(sel.focusNode, sel.focusOffset) === head) return;
  const at = view.domAtPos(head);
  sel.collapse(at.node, at.offset);
}

// What WebKit sends before the caret is back. A second swap in the same go (`...'` then `)`) counts its place as if the
// first had happened and would hit the wrong letters, so it is not taken. Text that comes without a key (an input method
// that commits a syllable and a space in one go) already has its place too: it is put in here, where the user's caret is.
function beforeCaretIsBack(e, view) {
  const last = dropped.get(view);
  if (!last || view.state.readOnly) return false;
  if (e.inputType === "insertReplacementText") return last.shorter;
  if (e.inputType !== "insertText" || !e.data) return false;
  settle(view);
  const { from, to } = view.state.selection.main;
  const insert = () => view.state.update(view.state.replaceSelection(e.data), { userEvent: "input.type", scrollIntoView: true });
  if (!view.state.facet(EditorView.inputHandler).some((take) => take(view, from, to, e.data, insert))) view.dispatch(insert());
  return true;
}

export const caretEvents = {
  compositionstart(e, view) { settle(view); return false; },
  beforeinput: beforeCaretIsBack,
  mousedown(e, view) { dropped.delete(view); return false; },
};

// Keys are listened to on the element itself: in Safari CodeMirror passes over the first key within 100 ms after a
// composition ends (it may be the Enter that confirmed it), and that is the very key typed after `...네`.
export function watchKeys(view) {
  const next = () => settle(view);
  view.contentDOM.addEventListener("keydown", next, true);
  return { destroy: () => view.contentDOM.removeEventListener("keydown", next, true) };
}

export const plainPunctuation = [
  EditorView.inputHandler.of(dropSmartPunctuation),
  Prec.highest(EditorView.domEventHandlers(caretEvents)),
  ViewPlugin.define(watchKeys),
];
