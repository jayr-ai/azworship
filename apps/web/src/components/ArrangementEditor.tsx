import { useEffect, useMemo, useState } from 'react';
import { DndContext, PointerSensor, TouchSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, arrayMove, horizontalListSortingStrategy, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { arrangementToShorthand, parseShorthand, type ArrangementItem, type Section } from '@azworship/core';

interface Props {
  sections: Section[];
  value: ArrangementItem[];
  onChange: (items: ArrangementItem[]) => void;
}

type Keyed = ArrangementItem & { _k: string };
let seq = 0;
const keyed = (items: ArrangementItem[]): Keyed[] => items.map((i) => ({ ...i, _k: `k${seq++}` }));
const strip = (items: Keyed[]): ArrangementItem[] =>
  items.map(({ section, repeat }) => (repeat && repeat > 1 ? { section, repeat } : { section }));

function Chip({ item, label, onRepeat, onRemove }: { item: Keyed; label: string; onRepeat: () => void; onRemove: () => void }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: item._k });
  return (
    <div
      ref={setNodeRef}
      className={`chip arr-chip ${isDragging ? 'dragging' : ''}`}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      {...attributes}
      {...listeners}
    >
      <span>{label}</span>
      <button className="chip-btn" onPointerDown={(e) => e.stopPropagation()} onClick={onRepeat} title="Repeat count">
        x{item.repeat ?? 1}
      </button>
      <button className="chip-btn" onPointerDown={(e) => e.stopPropagation()} onClick={onRemove} aria-label="Remove">✕</button>
    </div>
  );
}

/** Drag-and-drop chips + shorthand text box ("B V1 C V2 C*2 T"). */
export function ArrangementEditor({ sections, value, onChange }: Props) {
  const [items, setItems] = useState<Keyed[]>(() => keyed(value));
  const [text, setText] = useState(() => arrangementToShorthand(value, sections));
  const [errors, setErrors] = useState<string[]>([]);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 6 } }));
  const labelOf = useMemo(() => new Map(sections.map((s) => [s.id, s.short || s.label])), [sections]);

  useEffect(() => {
    const cur = JSON.stringify(strip(items));
    if (cur !== JSON.stringify(value)) {
      setItems(keyed(value));
      setText(arrangementToShorthand(value, sections));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  const commit = (next: Keyed[]) => {
    setItems(next);
    setText(arrangementToShorthand(strip(next), sections));
    setErrors([]);
    onChange(strip(next));
  };

  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return;
    const from = items.findIndex((i) => i._k === e.active.id);
    const to = items.findIndex((i) => i._k === e.over!.id);
    commit(arrayMove(items, from, to));
  };

  const applyText = () => {
    const r = parseShorthand(text, sections);
    setErrors(r.errors);
    const next = keyed(r.items);
    setItems(next);
    onChange(r.items);
  };

  return (
    <div className="arr-editor">
      <div className="arr-palette">
        <span className="muted small">Tap to add:</span>
        {sections.map((s) => (
          <button key={s.id} className="chip add" onClick={() => commit([...items, ...keyed([{ section: s.id }])])} title={s.label}>
            {s.short || s.label}
          </button>
        ))}
      </div>
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext items={items.map((i) => i._k)} strategy={horizontalListSortingStrategy}>
          <div className="arr-track">
            {items.length === 0 && <span className="muted small">No sections yet. Tap sections above or type below.</span>}
            {items.map((it, idx) => (
              <Chip
                key={it._k}
                item={it}
                label={labelOf.get(it.section) ?? it.section}
                onRepeat={() => {
                  const next = items.slice();
                  const r = (it.repeat ?? 1) % 4 + 1;
                  next[idx] = { ...it, repeat: r };
                  commit(next);
                }}
                onRemove={() => commit(items.filter((_, i) => i !== idx))}
              />
            ))}
          </div>
        </SortableContext>
      </DndContext>
      <div className="row">
        <input
          className="grow mono"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && applyText()}
          placeholder="e.g. B V1 C V2 C*2 T"
        />
        <button className="btn" onClick={applyText}>Apply</button>
      </div>
      {errors.length > 0 && <p className="error small">Not recognised: {errors.join(', ')}</p>}
    </div>
  );
}
