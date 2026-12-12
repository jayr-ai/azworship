// Read the text of a PDF chart (loaded only when someone opens a PDF).
// Chords over lyrics are rebuilt by position: each chord goes above the lyric letter
// it sits over on the page, so the chart comes out aligned even in proportional fonts.
import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { isChordOnlyLine } from '@azworship/core';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

interface Item {
  str: string;
  x: number;
  y: number;
  w: number;
  h: number;
}
interface Row {
  y: number;
  h: number;
  text: string;
  /** Page x of each character of text. */
  xs: number[];
}

function buildRows(items: Item[], charW: number): Row[] {
  const sorted = items.slice().sort((a, b) => b.y - a.y || a.x - b.x);
  const groups: Item[][] = [];
  for (const it of sorted) {
    const g = groups[groups.length - 1];
    if (g && Math.abs(g[0].y - it.y) <= Math.max(2, Math.min(g[0].h, it.h) * 0.45)) g.push(it);
    else groups.push([it]);
  }
  return groups.map((g) => {
    g.sort((a, b) => a.x - b.x);
    let text = '';
    const xs: number[] = [];
    let end = -Infinity;
    for (const it of g) {
      const gap = it.x - end;
      if (text && gap > charW * 0.3) {
        // Keep the visual gap as spaces.
        const n = Math.max(1, Math.round(gap / charW));
        for (let k = 0; k < n; k++) {
          xs.push(end + (gap * k) / n);
          text += ' ';
        }
      }
      const per = it.str.length ? it.w / it.str.length : charW;
      for (let k = 0; k < it.str.length; k++) xs.push(it.x + per * k);
      text += it.str;
      end = it.x + it.w;
    }
    return { y: g[0].y, h: Math.max(...g.map((i) => i.h)), text: text.replace(/\s+$/, ''), xs };
  });
}

/** Rewrite a chord row so each chord starts at the column of the lyric letter under it. */
function alignChords(chords: Row, lyric: Row): string {
  let out = '';
  const re = /\S+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(chords.text))) {
    const x = chords.xs[m.index];
    let col = 0;
    let best = Infinity;
    lyric.xs.forEach((lx, i) => {
      const d = Math.abs(lx - x);
      if (d < best) {
        best = d;
        col = i;
      }
    });
    if (x > (lyric.xs[lyric.xs.length - 1] ?? 0) + 4) col = lyric.text.length + Math.round((x - lyric.xs[lyric.xs.length - 1]) / 6);
    col = Math.max(col, out.length ? out.length + 1 : 0);
    out = out.padEnd(col, ' ') + m[0];
  }
  return out;
}

export async function pdfToText(file: File): Promise<{ text: string; pages: number }> {
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const pages: string[] = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    const items: Item[] = [];
    for (const raw of content.items) {
      if (!('str' in raw) || !raw.str) continue;
      items.push({ str: raw.str, x: raw.transform[4], y: raw.transform[5], w: raw.width, h: raw.height || Math.abs(raw.transform[3]) || 10 });
    }
    if (!items.length) continue;
    const widths = items.filter((i) => i.str.trim().length >= 3).map((i) => i.w / i.str.length).sort((a, b) => a - b);
    const charW = widths[Math.floor(widths.length / 2)] || 5;
    const rows = buildRows(items, charW);
    const lines: string[] = [];
    rows.forEach((row, i) => {
      const prev = rows[i - 1];
      // A bigger vertical gap than usual is a blank line (between sections).
      if (prev && prev.y - row.y > Math.max(prev.h, row.h) * 2.1) lines.push('');
      const next = rows[i + 1];
      if (row.text.trim() && isChordOnlyLine(row.text) && next && next.text.trim() && !isChordOnlyLine(next.text) && row.y - next.y < row.h * 2.2) {
        lines.push(alignChords(row, next));
      } else lines.push(row.text);
    });
    pages.push(lines.join('\n'));
  }
  return { text: pages.join('\n\n'), pages: doc.numPages };
}
