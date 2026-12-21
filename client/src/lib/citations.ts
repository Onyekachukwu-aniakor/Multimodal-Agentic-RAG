export type AnswerPart = { type: "text"; text: string } | { type: "cite"; n: number };

/**
 * Splits an answer into text and `[n]` citation markers. Marker `[n]` refers to `sources[n - 1]`;
 * a marker with no matching source (e.g. "[2024]" in the text) stays plain text.
 */
export function splitCitations(answer: string, sourceCount: number): AnswerPart[] {
  const parts: AnswerPart[] = [];
  let last = 0;
  const push = (text: string) => {
    if (!text) return;
    const prev = parts.at(-1);
    if (prev?.type === "text") prev.text += text;
    else parts.push({ type: "text", text });
  };
  for (const m of answer.matchAll(/\[(\d{1,3})\]/g)) {
    const n = Number(m[1]);
    push(answer.slice(last, m.index));
    if (n >= 1 && n <= sourceCount) parts.push({ type: "cite", n });
    else push(m[0]);
    last = m.index + m[0].length;
  }
  push(answer.slice(last));
  return parts;
}

/** "report.pdf, page 2" / "notes.md" */
export function sourceTitle(s: { filename: string; page?: number }): string {
  return s.page != null ? `${s.filename}, page ${s.page}` : s.filename;
}
