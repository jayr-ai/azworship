import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { DndContext, PointerSensor, TouchSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, arrayMove, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  ALL_KEYS, ALL_MINOR_KEYS, arrangementToShorthand, getSingerKeys, parseChordPro, type Arrangement, type SetlistItem, type Song,
} from '@azworship/core';
import { db } from '../db';
import { useKnownSingers } from '../components/SingerKeys';
import {
  deleteSetlist, deleteSetlistItem, formatServiceDate, newSetlist, newSetlistItem, saveSetlist, saveSetlistItems,
} from '../repo';
import { useCanEdit } from '../hooks';
import { isHostApp } from '../App';
import { ArrangementEditor } from '../components/ArrangementEditor';
import { MyRequests, NotifyTeam, RosterPanel, RosterView } from '../components/Roster';

export function SetlistsPage() {
  const canEdit = useCanEdit();
  const nav = useNavigate();
  const setlists = useLiveQuery(
    () => db.setlists.filter((s) => !s.deletedAt && (canEdit || s.published)).toArray(),
    [canEdit],
  ) ?? [];
  const counts = useLiveQuery(async () => {
    const m = new Map<string, number>();
    await db.setlistItems.filter((i) => !i.deletedAt).each((i) => m.set(i.setlistId, (m.get(i.setlistId) ?? 0) + 1));
    return m;
  }, []);
  const sorted = setlists.slice().sort((a, b) => (b.serviceDate ?? '').localeCompare(a.serviceDate ?? ''));
  const create = async () => {
    const s = newSetlist();
    await saveSetlist(s);
    nav(`/sets/${s.id}`);
  };
  return (
    <div className="page">
      <header className="page-head">
        <h1>Setlists</h1>
        {canEdit && <button className="btn primary round" onClick={create} aria-label="New setlist">＋</button>}
      </header>
      <MyRequests />
      {sorted.length === 0 && <p className="empty">No setlists yet.{canEdit ? ' Tap ＋ to plan this Sunday.' : ' Published setlists appear here after Sync.'}</p>}
      <ul className="list">
        {sorted.map((s) => (
          <li key={s.id}>
            <Link to={`/sets/${s.id}`} className="list-item">
              <div className="li-main">
                <div className="li-title">{s.name}</div>
                <div className="li-sub">{formatServiceDate(s.serviceDate)} · {counts?.get(s.id) ?? 0} songs</div>
              </div>
              {canEdit && <span className={`pill ${s.published ? 'ok' : ''}`}>{s.published ? 'Published' : 'Draft'}</span>}
            </Link>
            {isHostApp && <Link className="btn small primary load-live" to={`/host?load=${s.id}`} title="Put every song of this setlist in Live Mode, in order">▶ Load in Live</Link>}
          </li>
        ))}
      </ul>
    </div>
  );
}

function SortableRow({ id, children }: { id: string; children: (handle: Record<string, unknown>) => React.ReactNode }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id });
  return (
    <li ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }} className={isDragging ? 'dragging' : ''}>
      {children({ ...attributes, ...listeners })}
    </li>
  );
}

export function SetlistEditPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const canEdit = useCanEdit();
  const setlist = useLiveQuery(() => (id ? db.setlists.get(id) : undefined), [id]);
  const items = useLiveQuery(() => (id ? db.setlistItems.where('setlistId').equals(id).filter((i) => !i.deletedAt).sortBy('position') : []), [id]) ?? [];
  const songs = useLiveQuery(() => db.songs.filter((s) => !s.deletedAt).toArray(), []) ?? [];
  const arrangements = useLiveQuery(() => db.arrangements.filter((a) => !a.deletedAt).toArray(), []) ?? [];
  const songById = useMemo(() => new Map(songs.map((s) => [s.id, s])), [songs]);
  const [picking, setPicking] = useState(false);
  const [openItem, setOpenItem] = useState<string | null>(null);
  const [justPublished, setJustPublished] = useState(false);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 6 } }));

  if (setlist === undefined) return <div className="page muted">Loading…</div>;
  if (!setlist || setlist.deletedAt) return <div className="page">Setlist not found. <Link to="/sets">Back</Link></div>;

  const update = (patch: Partial<typeof setlist>) => saveSetlist({ ...setlist, ...patch });
  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return;
    const from = items.findIndex((i) => i.id === e.active.id);
    const to = items.findIndex((i) => i.id === e.over!.id);
    void saveSetlistItems(arrayMove(items, from, to));
  };
  const addSong = async (song: Song) => {
    await saveSetlistItems([...items, newSetlistItem(setlist.id, song.id, items.length)]);
  };
  const addText = async () => {
    const text = prompt('Text item (e.g. "Prayer", "Offering", "Announcements")');
    if (text?.trim()) await saveSetlistItems([...items, { ...newSetlistItem(setlist.id, null, items.length), text: text.trim() }]);
  };
  const saveItem = (it: SetlistItem, patch: Partial<SetlistItem>) => saveSetlistItems(items.map((x) => (x.id === it.id ? { ...x, ...patch } : x)));

  return (
    <div className="page">
      <header className="page-head">
        <button className="btn ghost" onClick={() => nav('/sets')}>‹</button>
        {canEdit ? (
          <input className="title-input grow" value={setlist.name} onChange={(e) => update({ name: e.target.value })} />
        ) : (
          <h1 className="grow">{setlist.name}</h1>
        )}
        {items.length > 0 && <Link className="btn" to={`/print?set=${setlist.id}`} title="Print or save the whole setlist as one PDF">🖨 PDF</Link>}
        {items.length > 0 && !isHostApp && <Link className="btn primary" to={`/set/${setlist.id}/0`}>▶ Play</Link>}
        {items.length > 0 && isHostApp && <Link className="btn primary" to={`/host?load=${setlist.id}`} title="Put every song of this setlist in Live Mode, in order">▶ Load in Live</Link>}
      </header>
      {canEdit ? (
        <div className="row wrap">
          <label>Service date<input type="date" value={setlist.serviceDate ?? ''} onChange={(e) => update({ serviceDate: e.target.value || null })} /></label>
          <label className="check big">
            <input type="checkbox" checked={setlist.published} onChange={(e) => { void update({ published: e.target.checked }); setJustPublished(e.target.checked); }} />
            {setlist.published ? 'Published to team' : 'Draft (only you see it)'}
          </label>
          {setlist.published && !justPublished && <NotifyTeam setlistId={setlist.id} justPublished={false} />}
        </div>
      ) : (
        <p className="muted">{formatServiceDate(setlist.serviceDate)}</p>
      )}
      {canEdit ? (
        <textarea className="notes-input" rows={2} placeholder="Notes for the team (e.g. soft start, build on chorus 2)" value={setlist.notes ?? ''} onChange={(e) => update({ notes: e.target.value || null })} />
      ) : (
        setlist.notes && <div className="notes">{setlist.notes}</div>
      )}

      {canEdit && justPublished && setlist.published && <NotifyTeam setlistId={setlist.id} justPublished onDone={() => setJustPublished(false)} />}
      {canEdit ? <RosterPanel setlistId={setlist.id} published={setlist.published} /> : <RosterView setlistId={setlist.id} />}

      {canEdit && items.some((i) => i.songId) && <LeaderBar items={items} songById={songById} onApply={(next) => saveSetlistItems(next)} />}

      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext items={items.map((i) => i.id)} strategy={verticalListSortingStrategy}>
          <ol className="list set-items">
            {items.map((it, idx) => {
              const song = it.songId ? songById.get(it.songId) : null;
              const arr = it.arrangementId ? arrangements.find((a) => a.id === it.arrangementId) : null;
              const secs = song ? parseChordPro(song.content).sections.filter((s) => s.label) : [];
              const orderText = arr ? arr.name : it.sequence?.length ? arrangementToShorthand(it.sequence, secs) : null;
              return (
                <SortableRow key={it.id} id={it.id}>
                  {(handle) => (
                    <div className="set-item">
                      <div className="list-item">
                        {canEdit && <span className="drag" {...handle} aria-label="Drag to reorder">⋮⋮</span>}
                        <span className="num">{idx + 1}</span>
                        <Link className="li-main" to={`/set/${setlist.id}/${idx}`}>
                          <div className="li-title">{song ? song.title : it.text ?? '(missing song)'}</div>
                          {song && (
                            <div className="li-sub">
                              {song.artist}{orderText ? ` · ${orderText}` : ''}{it.notes ? ` · ${it.notes}` : ''}
                            </div>
                          )}
                        </Link>
                        {song && <span className="key-pill">{it.keyOverride ?? song.playKey ?? song.key}</span>}
                        {canEdit && <button className="btn ghost small" onClick={() => setOpenItem(openItem === it.id ? null : it.id)}>{openItem === it.id ? 'Close' : 'Edit'}</button>}
                      </div>
                      {canEdit && openItem === it.id && (
                        <ItemEditor item={it} song={song ?? null} arrangements={arrangements.filter((a) => a.songId === it.songId)} onSave={(p) => saveItem(it, p)} onRemove={() => deleteSetlistItem(it.id)} />
                      )}
                    </div>
                  )}
                </SortableRow>
              );
            })}
          </ol>
        </SortableContext>
      </DndContext>

      {canEdit && (
        <div className="row">
          <button className="btn primary" onClick={() => setPicking(true)}>＋ Add song</button>
          <button className="btn" onClick={addText}>＋ Text item</button>
          <span className="grow" />
          <button className="btn danger ghost" onClick={async () => { if (confirm('Delete this setlist?')) { await deleteSetlist(setlist.id); nav('/sets'); } }}>Delete setlist</button>
        </div>
      )}
      {picking && <SongPicker songs={songs} onPick={(s) => { void addSong(s); }} onClose={() => setPicking(false)} already={new Set(items.map((i) => i.songId ?? ''))} />}
    </div>
  );
}

/** Pick this service's worship leader: their key is set on every song they have one for. */
function LeaderBar({ items, songById, onApply }: { items: SetlistItem[]; songById: Map<string, Song>; onApply: (items: SetlistItem[]) => void }) {
  const singers = useKnownSingers();
  const [leader, setLeader] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  if (singers.length === 0) return null;
  const apply = () => {
    let changed = 0;
    let missing = 0;
    const next = items.map((it) => {
      const song = it.songId ? songById.get(it.songId) : null;
      if (!song) return it;
      const k = getSingerKeys(song.content).find((x) => x.singer.toLowerCase() === leader.toLowerCase());
      if (!k) {
        missing++;
        return it;
      }
      if (it.keyOverride !== k.key) changed++;
      return { ...it, keyOverride: k.key };
    });
    onApply(next);
    setMsg(`${changed} key${changed === 1 ? '' : 's'} set for ${leader}.${missing ? ` ${missing} song${missing === 1 ? ' has' : 's have'} no key for ${leader} (unchanged).` : ''}`);
  };
  return (
    <div className="leader-bar card">
      <span>Worship leader</span>
      <select value={leader} onChange={(e) => { setLeader(e.target.value); setMsg(null); }}>
        <option value="">Choose…</option>
        {singers.map((n) => <option key={n}>{n}</option>)}
      </select>
      <button className="btn small primary" disabled={!leader} onClick={apply}>Use their keys</button>
      {msg && <span className="muted small">{msg}</span>}
    </div>
  );
}

function ItemEditor({ item, song, arrangements, onSave, onRemove }: {
  item: SetlistItem; song: Song | null; arrangements: Arrangement[]; onSave: (p: Partial<SetlistItem>) => void; onRemove: () => void;
}) {
  const sections = song ? parseChordPro(song.content).sections.filter((s) => s.label) : [];
  const mode = item.arrangementId ? item.arrangementId : item.sequence ? 'custom' : 'default';
  return (
    <div className="item-editor card">
      {song && (
        <>
          {getSingerKeys(song.content).length > 0 && (
            <div className="singer-chips">
              <span className="muted small">Sung by:</span>
              {getSingerKeys(song.content).map((k) => (
                <button key={k.singer} className={`btn small ${item.keyOverride === k.key ? 'primary' : ''}`} onClick={() => onSave({ keyOverride: k.key })}>
                  {k.singer} ({k.key})
                </button>
              ))}
            </div>
          )}
          <div className="row wrap">
            <label>Key for this service
              <select value={item.keyOverride ?? ''} onChange={(e) => onSave({ keyOverride: e.target.value || null })}>
                <option value="">Song key ({song.playKey ?? song.key})</option>
                {[...ALL_KEYS, ...ALL_MINOR_KEYS].map((k) => <option key={k}>{k}</option>)}
              </select>
            </label>
            <label>Order
              <select
                value={mode}
                onChange={(e) => {
                  const v = e.target.value;
                  if (v === 'default') onSave({ arrangementId: null, sequence: null });
                  else if (v === 'custom') onSave({ arrangementId: null, sequence: item.sequence ?? arrangements.find((a) => a.isDefault)?.sequence ?? [] });
                  else onSave({ arrangementId: v, sequence: null });
                }}
              >
                <option value="default">Song default</option>
                {arrangements.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                <option value="custom">Custom for this setlist…</option>
              </select>
            </label>
          </div>
          {mode === 'custom' && <ArrangementEditor sections={sections} value={item.sequence ?? []} onChange={(sequence) => onSave({ sequence })} />}
        </>
      )}
      {!song && <label>Text<input value={item.text ?? ''} onChange={(e) => onSave({ text: e.target.value })} /></label>}
      <label>Note<input value={item.notes ?? ''} placeholder="e.g. Ate Joy leads, start acoustic" onChange={(e) => onSave({ notes: e.target.value || null })} /></label>
      <button className="btn danger ghost small" onClick={onRemove}>Remove from setlist</button>
    </div>
  );
}

function SongPicker({ songs, onPick, onClose, already }: { songs: Song[]; onPick: (s: Song) => void; onClose: () => void; already: Set<string> }) {
  const [q, setQ] = useState('');
  const list = songs
    .filter((s) => `${s.title} ${s.artist}`.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => a.title.localeCompare(b.title));
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet tall" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <input className="search grow" autoFocus placeholder="Find a song" value={q} onChange={(e) => setQ(e.target.value)} />
          <button className="btn" onClick={onClose}>Done</button>
        </div>
        <ul className="list">
          {list.map((s) => (
            <li key={s.id}>
              <button className="list-item" onClick={() => onPick(s)}>
                <div className="li-main">
                  <div className="li-title">{s.title}</div>
                  <div className="li-sub">{s.artist}</div>
                </div>
                {already.has(s.id) ? <span className="pill ok">Added</span> : <span className="key-pill">{s.playKey ?? s.key}</span>}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
