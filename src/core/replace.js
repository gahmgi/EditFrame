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
import { EditorView } from "@codemirror/view";

// The dash setting also turns `...` into an ellipsis and a longer row of dashes into several long ones.
const SMART_RE = /^(?:[“”„‘’‚«»‹›]|[–—]+|…+)$/;
const PLAIN_RE = /^(?:["']|-{2,}|\.{3,})$/;
export function isSmartPunctuation(was, now) { return SMART_RE.test(now) && PLAIN_RE.test(was); }

// Selected text typed over with a quote or dash is a user edit, not a swap: a swap happens beside a bare caret.
export function dropSmartPunctuation(view, from, to, text) {
  const { state } = view;
  if (!state.selection.main.empty || !isSmartPunctuation(state.sliceDoc(from, to), text)) return false;
  dropped.set(view, state);
  setTimeout(() => settle(view), 0);
  return true;
}

// The caret is put back as soon as WebKit is done, and at the latest when the next key goes down: on a busy page that
// key comes before the timer, and its letter would go in at the wrong place. An input method (Korean) starts composing
// before WebKit reports the key, so that counts as the next key too. A press puts the caret elsewhere anyway.
const dropped = new WeakMap(); // view → the state whose caret counts
export function settle(view) {
  const was = dropped.get(view);
  dropped.delete(view);
  if (was) holdCaret(view, was);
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
export const caretEvents = {
  keydown(e, view) { settle(view); return false; },
  compositionstart(e, view) { settle(view); return false; },
  mousedown(e, view) { dropped.delete(view); return false; },
};
export const plainPunctuation = [
  EditorView.inputHandler.of(dropSmartPunctuation),
  Prec.highest(EditorView.domEventHandlers(caretEvents)),
];
