// Text replacement in Safari on a Mac.
//
// Spellcheck has to be on for the replacements registered in macOS to work (config.js macSafari), and that also lets
// in macOS "smart quotes and dashes": `"a" -- b` became `“a” — b`, `---` (a rule, a table's second row) a dash and
// `...` an ellipsis - in the word before the caret even when it was there already. The markdown must stay what was
// typed, so those swaps are dropped (as a change the editor does not take: it then draws its own text again) and every
// other replacement goes through. Native inputs (table cells) do not go through the editor and keep spellcheck off.
//
// After a swap WebKit puts the caret where it reckons it was. That is wrong when the swap was dropped or cancelled (it
// moves by the length the swap would have changed) and, on a bullet line, also after one that went through. The next
// letters would land in the middle of the text, so the editor keeps the caret itself (SwapCaret).
import { Transaction } from "@codemirror/state";
import { EditorView, ViewPlugin } from "@codemirror/view";

// The dash setting also turns `...` into an ellipsis and a longer row of dashes into several long ones.
const SMART_RE = /^(?:[“”„‘’‚«»‹›]|[–—]+|…+)$/;
const PLAIN_RE = /^(?:["']|-{2,}|\.{3,})$/;
export function isSmartPunctuation(was, now) { return SMART_RE.test(now) && PLAIN_RE.test(was); }

// Selected text typed over with a quote or dash is a user edit, not a swap: a swap happens beside a bare caret.
export function dropSmartPunctuation(view, from, to, text) {
  const { state } = view;
  if (!state.selection.main.empty || !isSmartPunctuation(state.sliceDoc(from, to), text)) return false;
  const swap = view.plugin(swapCaret)?.begin();
  if (swap && text.length !== to - from) swap.shifted = true;
  return true;
}

// Notes where the user's caret is when a swap begins, carries it along with the changes, and puts it back as soon as
// WebKit is done: from a timer, or before the next key, composition (Korean starts one before WebKit reports the key) or
// keyless text, since on a busy page those come before the timer. A caret put elsewhere on purpose stays there.
//
// It listens on the element itself: in Safari CodeMirror passes over the first key within 100 ms after a composition
// ends (it may be the Enter that confirmed it), and that is the very key typed after `...네`.
export class SwapCaret {
  constructor(view) {
    this.view = view;
    this.swap = null; // { head: where the user's caret belongs, shifted: a dropped swap had another length }
    const settle = () => this.settle();
    // The empty one comes first: WebKit may send the next swap before CodeMirror has read the last one, and the browser
    // catches up (microtasks) between two listeners.
    this.on = [["beforeinput", () => {}], ["beforeinput", (e) => this.input(e)], ["keydown", settle], ["compositionstart", settle], ["mousedown", () => { this.swap = null; }]];
    for (const [type, f] of this.on) view.contentDOM.addEventListener(type, f, true);
  }

  destroy() {
    this.swap = null;
    for (const [type, f] of this.on) this.view.contentDOM.removeEventListener(type, f, true);
  }

  begin() {
    if (!this.swap) {
      this.swap = { head: this.view.state.selection.main.head, shifted: false };
      setTimeout(() => this.settle(), 0);
    }
    return this.swap;
  }

  update(u) {
    if (!this.swap) return;
    if (u.docChanged) this.swap.head = u.changes.mapPos(this.swap.head, 1);
    // WebKit's own move arrives as a plain "select".
    else if (u.transactions.some((t) => t.selection && t.annotation(Transaction.userEvent) !== "select")) this.swap = null;
  }

  // In the editor and on the page (WebKit may not have reported its move yet).
  settle() {
    const { view, swap } = this;
    this.swap = null;
    if (!swap || !view.hasFocus) return;
    const { head } = swap;
    if (view.state.selection.main.head !== head) view.dispatch({ selection: { anchor: head } });
    const sel = view.root.getSelection?.() ?? document.getSelection();
    if (!sel?.focusNode || !view.contentDOM.contains(sel.focusNode) || view.posAtDOM(sel.focusNode, sel.focusOffset) === head) return;
    const at = view.domAtPos(head);
    sel.collapse(at.node, at.offset);
  }

  input(e) {
    const { view, swap } = this, { state } = view;
    if (state.readOnly || !view.hasFocus) return;
    if (e.inputType === "insertReplacementText") {
      // The next swap in the same go (`...'` then `)`, or `... ` typed before a `--`) is placed as if the dropped one had
      // happened and would hit the wrong letters. An input method changing the syllable it just put in is no such swap.
      if (swap?.shifted && !this.changesLetter(e)) stop(e);
      else if (state.selection.main.empty) this.begin();
    } else if (swap && e.inputType === "insertText" && e.data) {
      // Text without a key (an input method that commits a syllable and a space in one go): WebKit chose its place
      // before it told us, so it is put in here instead.
      stop(e);
      this.settle();
      const { from, to } = view.state.selection.main;
      const insert = () => view.state.update(view.state.replaceSelection(e.data), { userEvent: "input.type", scrollIntoView: true });
      if (!view.state.facet(EditorView.inputHandler).some((take) => take(view, from, to, e.data, insert))) view.dispatch(insert());
    }
  }

  // One letter, right before the caret.
  changesLetter(e) {
    const { view, swap } = this, range = e.getTargetRanges?.()[0];
    if (!range || view.posAtDOM(range.endContainer, range.endOffset) !== swap.head) return false;
    return /^\p{L}$/u.test(view.state.sliceDoc(view.posAtDOM(range.startContainer, range.startOffset), swap.head));
  }
}
function stop(e) { e.preventDefault(); e.stopImmediatePropagation(); }

export const swapCaret = ViewPlugin.fromClass(SwapCaret);
export const plainPunctuation = [EditorView.inputHandler.of(dropSmartPunctuation), swapCaret];
