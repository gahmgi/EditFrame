// EditFrame — a framework-free CodeMirror 6 live-preview markdown editor.
//
// Public API (keep it small):
//   createEditor(parent, options) → handle         the usual entry point
//   createState(doc, options)     → EditorState    same document + extensions, without a view
//                                                   (tests, or hosts that build their own EditorView)
//   worknotePreset(options)       → preset object  WorkNote-only syntax
//   toggleTaskAt(state, pos)      → transaction spec flipping one checkbox character, or null
//   toggleFormat(view, kind)      → bold / underline / strike of the selection, or on and off at the caret, for toolbar buttons:
//                                   the same command as the shortcut. false when it could do nothing
//   caretStop(state, pos)         → position where a caret meant for `pos` should rest (past a hidden list
//                                   marker); for hosts that place the caret themselves
//   VERSION
//   refreshFolds, openFolds       fold effects: re-run compute / notice a guard opening hidden lines
//   EditorView, EditorState       re-exported so hosts that pass `extensions` use the CodeMirror copy
//                                 bundled here (two copies of @codemirror/state break instanceof checks)
//
// The markdown text is the source of truth. Nothing in EditFrame rewrites text the user did not edit:
// opening and closing a document without edits returns it byte for byte (read it back with getDoc() /
// state.sliceDoc(), which keep the document's own line separator).

import { EditorState, EditorSelection, Compartment } from "@codemirror/state";
import { EditorView, keymap, Decoration, ViewPlugin } from "@codemirror/view";
import { history, historyKeymap, defaultKeymap } from "@codemirror/commands";
import { efConfig, coarsePointer } from "./core/config.js";
import { preview, focusState, compositionWatch, clickHandlers, toggleTaskAt, threeFingerUndo } from "./core/preview.js";
import { editKeys, keyAfterSyllable, taskShorthandHandler, taskCloseHandler, caretPastMarker, breakFormats, joinFormats, caretStop, toggleFormat } from "./core/keys.js";
import { pasteTables, releaseTable } from "./core/table.js";
import { editFrameTheme } from "./core/theme.js";
import { lineFolds, refreshFolds, openFolds } from "./core/folds.js";

export { worknotePreset } from "./presets/worknote.js";
export { toggleTaskAt, toggleFormat, caretStop, EditorView, EditorState };
// Decoration · ViewPlugin: hosts that draw view-only line styling (e.g. section boxes) through `extensions`.
// Decorations never touch the document text.
export { Decoration, ViewPlugin };
// refreshFolds: dispatch it to make the host's folds.compute run again without a text change.
// openFolds: the effect a whileEditing guard adds when a user edit touched hidden text (value: the opened keys),
// so a host can notice from an update listener that its hidden lines came back into view.
export { refreshFolds, openFolds };
export const VERSION = "0.1.0";

// Live preview pieces: decorations + IME guard + checkbox/link clicks + base theme.
const LIVE = [focusState, preview, compositionWatch, clickHandlers, editFrameTheme];
const readOnlyExt = (on) => (on ? [EditorState.readOnly.of(true), EditorView.editable.of(false)] : []);

// CodeMirror splits lines on \r\n, \r and \n and joins with \n unless told otherwise. A document that
// uses \r\n throughout keeps it; a document mixing separators is normalised to \n (documented limitation).
function lineSeparatorFor(doc) {
  return /\r\n/.test(doc) && !/(^|[^\r])\n/.test(doc) && !/\r(?!\n)/.test(doc) ? "\r\n" : null;
}

/**
 * Build an EditorState with every EditFrame extension.
 * @param {string} doc
 * @param {object} [options] same as createEditor (presets, onLinkClick, lineHead, openButton, readOnly, raw, ariaLabel, folds, extensions, onChange)
 */
export function createState(doc, options = {}, slots = { preview: new Compartment(), readOnly: new Compartment() }) {
  const text = String(doc ?? "");
  const sep = lineSeparatorFor(text);
  const presets = options.presets || [];
  const state = EditorState.create({
    doc: text,
    extensions: [
      ...(sep ? [EditorState.lineSeparator.of(sep)] : []),
      history(),
      editKeys,
      keyAfterSyllable,
      taskShorthandHandler,
      taskCloseHandler,
      caretPastMarker,
      breakFormats,
      joinFormats,
      keymap.of([...defaultKeymap, ...historyKeymap]),
      EditorView.lineWrapping,
      threeFingerUndo,
      pasteTables, // also in raw mode: the result is plain GFM text
      // Spellcheck stays off: on a Mac it brings in "smart" quotes, dashes and ellipses, and refusing those one by one
      // leaves the caret where WebKit thinks it is - letters ended up in the wrong place.
      EditorView.contentAttributes.of({ spellcheck: "false", autocorrect: "off", autocapitalize: "off", "aria-label": options.ariaLabel || "본문" }),
      // The host's own link handler runs before preset handlers.
      efConfig.of({ onLinkClick: options.onLinkClick, lineHead: options.lineHead, openButton: typeof options.openButton === "boolean" ? options.openButton : coarsePointer() }),
      ...presets.map((p) => efConfig.of(p)),
      slots.preview.of(options.raw ? [] : LIVE),
      slots.readOnly.of(readOnlyExt(!!options.readOnly)),
      ...presets.flatMap((p) => p.extensions || []),
      ...(options.folds && typeof options.folds.compute === "function" ? [lineFolds(options.folds)] : []),
      ...(options.extensions || []),
      EditorView.updateListener.of((u) => {
        if (u.docChanged && options.onChange) options.onChange(u.state.sliceDoc(), { composing: u.view.composing });
      }),
    ],
  });
  // Start with the caret at the end: at 0 the first heading's `## ` would be revealed on open.
  return state.update({ selection: EditorSelection.cursor(state.doc.length) }).state;
}

/**
 * Create an editor inside `parent`.
 *
 * @param {HTMLElement} parent
 * @param {object} [options]
 * @param {string}   [options.doc=""]        initial markdown
 * @param {object[]} [options.presets=[]]    e.g. [worknotePreset()]
 * @param {(doc: string, info: { composing: boolean }) => void} [options.onChange]
 *        called after every document change. `composing` is true while an IME composition is active —
 *        hosts that save should debounce and may skip saves while composing.
 * @param {boolean}  [options.readOnly=false]
 * @param {boolean}  [options.raw=false]     start in raw-markdown mode (no live preview)
 * @param {(info: { type: string, href: string|null, id: string|null, event: MouseEvent }) => boolean|void} [options.onLinkClick]
 *        Ctrl/⌘-click on a link (any click when read-only). Return false to fall back to the default
 *        (http/https opens in a new tab). The 「열기 ↗」 button goes through the same handler.
 * @param {(text: string, from: number, state: EditorState) => number} [options.lineHead]
 *        how many characters at the start of a line are the host's own, such as a time stamp it reads back (marker included; 0: none).
 *        Formats leave them out unless only they are selected.
 * @param {boolean}  [options.openButton]    show a small 「열기 ↗」 button next to the link or note chip the
 *        caret is in (never while typing or composing). Default: on for touch screens (pointer: coarse).
 * @param {string}   [options.ariaLabel="본문"]
 * @param {{ compute: (text: string) => { key: string, label: string, detail?: string, lines: number[][], after: number }[],
 *           isOpen?: (key: string) => boolean, onToggle?: (key: string, open: boolean) => void, whileEditing?: boolean }} [options.folds]
 *        line folds (see core/folds.js). The host decides what to fold: `lines` are 1-based inclusive ranges to
 *        hide, `after` is the line the fold button follows. Drawn only while read-only unless `whileEditing`:
 *        then closed ranges are skipped by the caret and a user edit touching them opens the group instead.
 * @param {object[]} [options.extensions=[]] extra CodeMirror extensions (build them with the re-exported
 *        EditorView / EditorState)
 * @returns {{ view: EditorView, getDoc(): string, setDoc(text: string): void, setRaw(on: boolean): void,
 *             isRaw(): boolean, setReadOnly(on: boolean): void, focus(): void, destroy(): void }}
 */
export function createEditor(parent, options = {}) {
  const slots = { preview: new Compartment(), readOnly: new Compartment() };
  let raw = !!options.raw;
  let readOnly = !!options.readOnly;
  const makeState = (doc) => createState(doc, { ...options, raw, readOnly }, slots);
  const view = new EditorView({ state: makeState(options.doc), parent });

  return {
    view,
    getDoc: () => view.state.sliceDoc(),
    // Replace the document. Undo history starts fresh; onChange is not called.
    // An open table menu holds document/viewport listeners — release them before the widgets go away.
    setDoc(text) {
      for (const wrap of view.dom.querySelectorAll(".ef-table")) releaseTable(wrap);
      view.setState(makeState(text));
    },
    // Raw mode shows the markdown as-is (editing still works).
    setRaw(on) {
      raw = !!on;
      view.dispatch({ effects: slots.preview.reconfigure(raw ? [] : LIVE) });
    },
    isRaw: () => raw,
    setReadOnly(on) {
      readOnly = !!on;
      view.dispatch({ effects: slots.readOnly.reconfigure(readOnlyExt(readOnly)) });
    },
    focus: () => view.focus(),
    // Table widgets register document/viewport listeners while their menu is open: release them first.
    destroy() {
      for (const wrap of view.dom.querySelectorAll(".ef-table")) releaseTable(wrap);
      view.destroy();
    },
  };
}
