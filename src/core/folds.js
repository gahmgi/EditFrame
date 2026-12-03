// Host-supplied line folds, drawn only while the editor is read-only.
//
// The host decides WHAT to fold; EditFrame only draws it. `options.folds.compute(text)` returns groups:
//   { key, label, detail?, lines: [[fromLine, toLine], …] (1-based, inclusive), after: lineNumber }
// A closed group hides its lines and shows one block button after line `after`; an open group shows the
// lines with the class `ef-fold-line` (hosts dim them) and the same button.
//
// Folds exist only while read-only. In editing mode every line is visible, so a selection can never span
// hidden text and delete it unseen. The document text is never changed.

import { StateField, StateEffect } from "@codemirror/state";
import { EditorView, Decoration, WidgetType } from "@codemirror/view";

export const toggleFold = StateEffect.define(); // value: group key

class FoldWidget extends WidgetType {
  constructor(group, open) { super(); this.group = group; this.open = open; }
  eq(o) { return o.group.key === this.group.key && o.group.label === this.group.label && o.group.detail === this.group.detail && o.open === this.open; }
  toDOM(view) {
    const wrap = document.createElement("div");
    wrap.className = "ef-fold";
    const b = document.createElement("button");
    b.type = "button";
    b.className = "ef-fold-btn";
    b.setAttribute("aria-expanded", String(this.open));
    const chev = document.createElement("span");
    chev.className = "ef-fold-chev";
    chev.setAttribute("aria-hidden", "true");
    const label = document.createElement("span");
    label.textContent = this.group.label;
    b.append(chev, label);
    if (this.group.detail) {
      const d = document.createElement("span");
      d.className = "ef-fold-detail";
      d.textContent = this.group.detail;
      b.append(d);
    }
    const key = this.group.key;
    b.addEventListener("click", (e) => {
      e.preventDefault(); e.stopPropagation();
      view.dispatch({ effects: toggleFold.of(key) });
    });
    wrap.append(b);
    return wrap;
  }
  ignoreEvent() { return true; }
}

function safeGroups(compute, text) {
  try { const g = compute(text); return Array.isArray(g) ? g : []; } catch { return []; }
}

function build(state, groups, open) {
  if (!state.readOnly || !groups.length) return Decoration.none;
  const n = state.doc.lines;
  const out = [];
  for (const g of groups) {
    const after = Math.min(Math.max(1, g.after | 0), n);
    const isOpen = open.has(g.key);
    for (const [a0, b0] of g.lines || []) {
      const a = Math.max(1, a0 | 0), b = Math.min(n, b0 | 0);
      if (a > b) continue;
      if (isOpen) {
        for (let i = a; i <= b; i++) out.push(Decoration.line({ class: "ef-fold-line" }).range(state.doc.line(i).from));
      } else {
        out.push(Decoration.replace({ block: true }).range(state.doc.line(a).from, state.doc.line(b).to));
      }
    }
    out.push(Decoration.widget({ widget: new FoldWidget(g, isOpen), block: true, side: 1 }).range(state.doc.line(after).to));
  }
  return Decoration.set(out, true);
}

/**
 * @param {{ compute: (text: string) => object[], isOpen?: (key: string) => boolean, onToggle?: (key: string, open: boolean) => void }} spec
 */
export function lineFolds(spec) {
  const compute = spec.compute;
  const isOpen = spec.isOpen || (() => false);
  const onToggle = spec.onToggle || (() => {});
  const field = StateField.define({
    create(state) {
      const groups = state.readOnly ? safeGroups(compute, state.sliceDoc()) : [];
      const open = new Set(groups.filter((g) => isOpen(g.key)).map((g) => g.key));
      return { groups, open, deco: build(state, groups, open) };
    },
    update(v, tr) {
      let { groups, open } = v;
      let dirty = false;
      const roChanged = tr.startState.readOnly !== tr.state.readOnly;
      if (tr.docChanged || roChanged) {
        groups = tr.state.readOnly ? safeGroups(compute, tr.state.sliceDoc()) : [];
        if (roChanged && tr.state.readOnly) open = new Set(groups.filter((g) => isOpen(g.key)).map((g) => g.key));
        dirty = true;
      }
      for (const e of tr.effects) {
        if (!e.is(toggleFold)) continue;
        open = new Set(open);
        const on = !open.has(e.value);
        if (on) open.add(e.value); else open.delete(e.value);
        onToggle(e.value, on);
        dirty = true;
      }
      return dirty ? { groups, open, deco: build(tr.state, groups, open) } : v;
    },
    provide: (f) => EditorView.decorations.from(f, (v) => v.deco),
  });
  return field;
}

// For tests and hosts: the groups and open keys currently drawn (empty while editable).
export function foldsOf(state, field) {
  const v = state.field(field, false);
  return v ? { groups: v.groups, open: [...v.open] } : { groups: [], open: [] };
}

