// Host-supplied line folds, drawn only while the editor is read-only.
//
// The host decides WHAT to fold; EditFrame only draws it. `options.folds.compute(text)` returns groups:
//   { key, label, detail?, lines: [[fromLine, toLine], …] (1-based, inclusive), after: lineNumber }
// A closed group hides its lines and shows one block button after line `after`; an open group shows the
// lines with the class `ef-fold-line` (hosts dim them) and the same button above its first line.
//
// With `whileEditing: true` (2026-12-07, About Log PC daily) folds are drawn while editable too.
// Closed ranges are atomic for the cursor, and a user change that touches hidden text is not applied: the
// touched group opens instead, so nothing hidden is ever deleted or typed into unseen. Undo/redo and host
// (programmatic) changes pass through.
//
// Without whileEditing, folds exist only while read-only. In editing mode every line is visible, so a selection can never span
// hidden text and delete it unseen. The document text is never changed.

import { Facet, StateField, StateEffect, EditorState, RangeSet, Transaction } from "@codemirror/state";
import { EditorView, Decoration, WidgetType } from "@codemirror/view";

export const toggleFold = StateEffect.define(); // value: group key
export const openFolds = StateEffect.define(); // value: group keys opened because an edit touched them (not persisted)
// Host asks for compute() to run again without a document change (its fold choice changed, e.g. which
// section an editor shows). Value ignored. Open keys are kept; a host that wants a fresh group uses a new key.
export const refreshFolds = StateEffect.define();

// What is folded away right now, [{ from, to }], for a command that leaves unseen lines alone.
export const foldedText = Facet.define({ combine: (reads) => (state) => reads.flatMap((read) => read(state)) });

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
    b.addEventListener("mousedown", (e) => e.preventDefault()); // keep the caret where it is
    b.addEventListener("click", (e) => {
      e.preventDefault(); e.stopPropagation();
      view.dispatch({ effects: toggleFold.of(key) });
    });
    wrap.append(b);
    return wrap;
  }
  ignoreEvent() { return true; }
}

// compute(text, tr): tr is the transaction being applied (undefined when a state is created), so a host that
// tracks a range by position can map it with tr.changes and see the new selection (tr.newSelection).
function safeGroups(compute, text, tr) {
  try { const g = compute(text, tr); return Array.isArray(g) ? g : []; } catch { return []; }
}

// Closed hidden ranges as document offsets: [{ key, from, to }]
function hiddenRanges(state, groups, open) {
  const n = state.doc.lines, out = [];
  for (const g of groups) {
    if (open.has(g.key)) continue;
    for (const [a0, b0] of g.lines || []) {
      const a = Math.max(1, a0 | 0), b = Math.min(n, b0 | 0);
      if (a > b) continue;
      out.push({ key: g.key, from: state.doc.line(a).from, to: state.doc.line(b).to });
    }
  }
  return out;
}

// The smallest valid folded line of a group, or 0 when none is in range.
function firstLine(g, n) {
  let first = 0;
  for (const [a0, b0] of g.lines || []) {
    const a = Math.max(1, a0 | 0), b = Math.min(n, b0 | 0);
    if (a <= b && (!first || a < first)) first = a;
  }
  return first;
}

function build(state, groups, open, active) {
  if (!active || !groups.length) return Decoration.none;
  const n = state.doc.lines;
  const out = [];
  for (const g of groups) {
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
    // `button: false` (2026-12-13): the host hides lines without a fold button - it shows and hides them itself
    // (About Log daily: the editor shows one section and the host moves it between section boxes).
    if (g.button === false) continue;
    // Closed: the button sits after line `after`. Open: it moves above the first shown line, so the person
    // closes the group from its top instead of scrolling to its end (2026-12-12, About Log daily).
    const first = isOpen ? firstLine(g, n) : 0;
    if (first) {
      out.push(Decoration.widget({ widget: new FoldWidget(g, isOpen), block: true, side: -1 }).range(state.doc.line(first).from));
    } else {
      const after = Math.min(Math.max(1, g.after | 0), n);
      out.push(Decoration.widget({ widget: new FoldWidget(g, isOpen), block: true, side: 1 }).range(state.doc.line(after).to));
    }
  }
  return Decoration.set(out, true);
}

/**
 * Groups may carry `button: false`: their lines hide (and are guarded) like any closed group, but no button is drawn.
 * @param {{ compute: (text: string) => object[], isOpen?: (key: string) => boolean, onToggle?: (key: string, open: boolean) => void, whileEditing?: boolean }} spec
 */
export function lineFolds(spec) {
  const compute = spec.compute;
  const isOpen = spec.isOpen || (() => false);
  const onToggle = spec.onToggle || (() => {});
  const editing = !!spec.whileEditing;
  const on = (state) => editing || state.readOnly;
  const make = (state, groups, open) => {
    const active = on(state);
    return { groups, open, deco: build(state, groups, open, active), hidden: active ? hiddenRanges(state, groups, open) : [] };
  };
  const field = StateField.define({
    create(state) {
      const groups = on(state) ? safeGroups(compute, state.sliceDoc()) : [];
      const open = new Set(groups.filter((g) => isOpen(g.key)).map((g) => g.key));
      return make(state, groups, open);
    },
    update(v, tr) {
      let { groups, open } = v;
      let dirty = false;
      const roChanged = tr.startState.readOnly !== tr.state.readOnly;
      const refresh = tr.effects.some((e) => e.is(refreshFolds));
      if (tr.docChanged || roChanged || refresh) {
        groups = on(tr.state) ? safeGroups(compute, tr.state.sliceDoc(), tr) : [];
        if (roChanged && tr.state.readOnly && !editing) open = new Set(groups.filter((g) => isOpen(g.key)).map((g) => g.key));
        dirty = true;
      }
      for (const e of tr.effects) {
        if (e.is(toggleFold)) {
          open = new Set(open);
          const now = !open.has(e.value);
          if (now) open.add(e.value); else open.delete(e.value);
          onToggle(e.value, now);
          dirty = true;
        } else if (e.is(openFolds)) {
          open = new Set([...open, ...e.value]);
          dirty = true;
        }
      }
      return dirty ? make(tr.state, groups, open) : v;
    },
    provide: (f) => [
      EditorView.decorations.from(f, (v) => v.deco),
      foldedText.of((state) => state.field(f, false)?.hidden || []),
      EditorView.atomicRanges.of((view) => {
        const v = view.state.field(f, false);
        if (!v || !v.hidden.length) return RangeSet.empty;
        // A hidden single empty line is an empty range: nothing to skip, and an empty mark throws.
        const ranges = v.hidden.filter((r) => r.from < r.to);
        return ranges.length ? Decoration.set(ranges.map((r) => Decoration.mark({}).range(r.from, r.to)), true) : RangeSet.empty;
      }),
    ],
  });
  if (!editing) return field;
  // A user change touching hidden text is dropped; the groups it touched open so the person sees what they would change.
  const guard = EditorState.transactionFilter.of((tr) => {
    if (!tr.docChanged || tr.isUserEvent("undo") || tr.isUserEvent("redo")) return tr;
    if (!tr.annotation(Transaction.userEvent)) return tr;
    const v = tr.startState.field(field, false);
    if (!v || !v.hidden.length) return tr;
    const hit = new Set();
    tr.changes.iterChangedRanges((fA, tA) => {
      for (const r of v.hidden) {
        const touches = fA < tA ? fA <= r.to && tA >= r.from : fA >= r.from && fA <= r.to;
        if (touches) hit.add(r.key);
      }
    });
    if (!hit.size) return tr;
    return { effects: openFolds.of([...hit]), selection: tr.startState.selection };
  });
  return [field, guard];
}

// For tests and hosts: the groups and open keys currently drawn (empty while folds are inactive).
export function foldsOf(state, field) {
  const v = state.field(Array.isArray(field) ? field[0] : field, false);
  return v ? { groups: v.groups, open: [...v.open] } : { groups: [], open: [] };
}
