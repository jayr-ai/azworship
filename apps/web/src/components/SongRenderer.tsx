import { useMemo } from 'react';
import {
  parseChordPro, resolveArrangement, transformSection, viewKeys, type ArrangementItem, type Line, type Section, type Song,
} from '@azworship/core';
import type { Prefs } from '../prefs';

interface Props {
  song: Song;
  playKey: string | null;
  capo: number;
  sequence: ArrangementItem[] | null;
  prefs: Prefs;
  onChordTap?: (chord: string) => void;
  activeSection?: string | null;
  onSectionTap?: (id: string) => void;
  /** Live Mode: highlight by block position (repeats of the same section are separate blocks). */
  activeBlock?: number | null;
  onBlockTap?: (index: number) => void;
  /** This device's private notes for this song, by section id. */
  privateNotes?: Record<string, string>;
  /** When set, each section shows a "Note" button (note editing mode). */
  onEditNote?: (section: Section) => void;
}

export function useRenderedSections(song: Song, playKey: string | null, capo: number, sequence: ArrangementItem[] | null, prefs: Prefs) {
  return useMemo(() => {
    const parsed = parseChordPro(song.content);
    const keys = viewKeys(song.key, playKey, capo);
    const sections = parsed.sections.map((s) => transformSection(s, keys, prefs.chordMode));
    let blocks: { section: Section; repeat: number; key: string }[];
    if (sequence && sequence.length && prefs.arrangementDisplay === 'follow') {
      const resolved = resolveArrangement(sequence, sections);
      blocks = [];
      resolved.forEach((r, i) => {
        if (prefs.expandRepeats) for (let n = 0; n < r.repeat; n++) blocks.push({ section: r.section, repeat: 1, key: `${i}-${n}` });
        else blocks.push({ section: r.section, repeat: r.repeat, key: String(i) });
      });
    } else {
      blocks = sections.map((s, i) => ({ section: s, repeat: 1, key: String(i) }));
    }
    return { blocks, keys, allSections: sections };
  }, [song.content, song.key, playKey, capo, sequence, prefs.chordMode, prefs.arrangementDisplay, prefs.expandRepeats]);
}

function LineView({ line, onChordTap }: { line: Line; onChordTap?: (c: string) => void }) {
  if (line.type === 'empty') return <div className="ln-empty" />;
  if (line.type === 'comment') return <div className="ln-comment">{line.text}</div>;
  const chordsOnly = line.type === 'chords';
  return (
    <div className={chordsOnly ? 'ln ln-chords' : 'ln'}>
      {line.segments.map((seg, i) => (
        <span className="seg" key={i}>
          {seg.chord !== null && (
            <span className="chord" onClick={onChordTap ? () => onChordTap(seg.chord!) : undefined}>
              {seg.chord || ' '}
            </span>
          )}
          <span className="lyric">{chordsOnly ? seg.text.replace(/ /g, ' ') || ' ' : seg.text || (seg.chord ? ' ' : '')}</span>
        </span>
      ))}
    </div>
  );
}

export function SongRenderer({ song, playKey, capo, sequence, prefs, onChordTap, activeSection, onSectionTap, activeBlock, onBlockTap, privateNotes, onEditNote }: Props) {
  const { blocks } = useRenderedSections(song, playKey, capo, sequence, prefs);
  const hasChords = prefs.chordMode !== 'hidden';
  return (
    <div className={`song-body ${prefs.twoColumns ? 'two-col' : ''} ${hasChords ? '' : 'no-chords'}`}>
      {blocks.map(({ section, repeat, key }, i) => (
        <section
          key={key}
          className={`sec ${activeSection === section.id || activeBlock === i ? 'active' : ''}`}
          data-section={section.id}
          data-block={i}
          onClick={onBlockTap ? () => onBlockTap(i) : onSectionTap ? () => onSectionTap(section.id) : undefined}
        >
          {section.label && (
            <div className="sec-label">
              {section.label}
              {repeat > 1 && <span className="repeat-badge">x{repeat}</span>}
              {onEditNote && (
                <button className="note-add" onClick={(e) => { e.stopPropagation(); onEditNote(section); }}>
                  {section.notes?.length || privateNotes?.[section.id] ? '✎ Edit note' : '+ Note'}
                </button>
              )}
            </div>
          )}
          {section.notes?.map((n, j) => <div key={`s${j}`} className="note-shared">📌 {n}</div>)}
          {privateNotes?.[section.id] && <div className="note-private">🔒 {privateNotes[section.id]}</div>}
          {section.lines.map((l, i) => (
            <LineView key={i} line={l} onChordTap={onChordTap} />
          ))}
        </section>
      ))}
    </div>
  );
}
