import { sectionInfo, type Section } from './chordpro';

export interface ArrangementItem {
  /** Section id (label) as produced by parseChordPro. */
  section: string;
  repeat?: number;
}

export interface ResolvedItem {
  section: Section;
  repeat: number;
}

/** Find a section by id, label, or short code ("V1", "C", "PC"). */
export function findSection(sections: Section[], token: string): Section | null {
  const t = token.trim().toLowerCase();
  if (!t) return null;
  const exact =
    sections.find((s) => s.id.toLowerCase() === t) ??
    sections.find((s) => s.label.toLowerCase() === t) ??
    sections.find((s) => s.short.toLowerCase() === t);
  if (exact) return exact;
  // "Chorus" or "C" when the song only has "Chorus 1": pick the first of that kind.
  const info = sectionInfo(token);
  const kind = info.kind !== 'other' ? info.kind : sectionInfo(expandShort(token)).kind;
  if (kind === 'other') return null;
  const hasNumber = /\d/.test(token);
  if (hasNumber) return null;
  return sections.find((s) => s.kind === kind) ?? null;
}

const SHORT_TO_NAME: Record<string, string> = {
  i: 'Intro', v: 'Verse', pc: 'Pre-Chorus', poc: 'Post-Chorus', c: 'Chorus', b: 'Bridge', t: 'Tag',
  it: 'Interlude', ins: 'Instrumental', inst: 'Instrumental', al: 'Adlib', o: 'Outro', e: 'Ending',
  r: 'Refrain', h: 'Hook', vp: 'Vamp', ta: 'Turnaround', br: 'Break', co: 'Coda',
};

function expandShort(token: string): string {
  const m = /^([a-z]+)(\d*[a-z]?)$/i.exec(token.trim());
  if (!m) return token;
  const name = SHORT_TO_NAME[m[1].toLowerCase()];
  return name ? `${name} ${m[2]}`.trim() : token;
}

/**
 * Parse arrangement shorthand like "B V1 C V2 C*2 T" or "Bridge -> Verse 1 -> Chorus x2".
 * Repeats: "C*2", "Cx2", "C x2", "C (x2)".
 */
export function parseShorthand(
  text: string,
  sections: Section[],
): { items: ArrangementItem[]; errors: string[] } {
  const items: ArrangementItem[] = [];
  const errors: string[] = [];
  const parts = text
    .replace(/→|->|>|,|\||;/g, '\n')
    .split('\n')
    .map((p) => p.trim())
    .filter(Boolean);
  // Each part may be several space-separated short tokens ("V1 C V2") or one long name ("Verse 1").
  for (const part of parts) {
    const whole = tryToken(part, sections);
    if (whole) {
      items.push(whole);
      continue;
    }
    const words = part.split(/\s+/);
    let i = 0;
    while (i < words.length) {
      // Try two-word names first ("Verse 1", "Chorus x2"), then single tokens.
      const two = i + 1 < words.length ? tryToken(words[i] + ' ' + words[i + 1], sections) : null;
      if (two) {
        items.push(two);
        i += 2;
        continue;
      }
      const one = tryToken(words[i], sections);
      if (one) {
        items.push(one);
      } else if (/^[x*×]\d+$/i.test(words[i]) && items.length) {
        items[items.length - 1].repeat = parseInt(words[i].slice(1), 10);
      } else {
        errors.push(words[i]);
      }
      i += 1;
    }
  }
  return { items, errors };
}

function tryToken(token: string, sections: Section[]): ArrangementItem | null {
  const m = /^(.*?)(?:\s*\(?\s*[x*×]\s*(\d+)\s*\)?)?$/i.exec(token.trim());
  if (!m) return null;
  const name = m[1].trim();
  const repeat = m[2] ? parseInt(m[2], 10) : undefined;
  const s = findSection(sections, name) ?? findSection(sections, expandShort(name));
  if (!s) return null;
  return repeat && repeat > 1 ? { section: s.id, repeat } : { section: s.id };
}

export function resolveArrangement(items: ArrangementItem[], sections: Section[]): ResolvedItem[] {
  const out: ResolvedItem[] = [];
  for (const it of items) {
    const s = sections.find((x) => x.id === it.section) ?? findSection(sections, it.section);
    if (s) out.push({ section: s, repeat: Math.max(1, it.repeat ?? 1) });
  }
  return out;
}

export function arrangementToShorthand(items: ArrangementItem[], sections: Section[]): string {
  return items
    .map((it) => {
      const s = sections.find((x) => x.id === it.section);
      const code = s?.short || s?.label || it.section;
      return it.repeat && it.repeat > 1 ? `${code}*${it.repeat}` : code;
    })
    .join(' ');
}

/** Turn a list of labels (e.g. from collapseRepeatedSections) into items, merging adjacent repeats. */
export function orderToArrangement(order: string[]): ArrangementItem[] {
  const out: ArrangementItem[] = [];
  for (const label of order) {
    const last = out[out.length - 1];
    if (last && last.section === label) last.repeat = (last.repeat ?? 1) + 1;
    else out.push({ section: label });
  }
  return out;
}
