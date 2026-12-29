/** Where code stands: a passage in its file, and the lines that a patch adds. */

const MIN_QUOTE = 5;

/** First line on which the quoted lines stand one after another, whatever their indentation. */
export function lineOf(quote: string, text: string): number | null {
  const wanted = quote
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  if (wanted.join('').length < MIN_QUOTE) return null;
  // Empty lines are skipped on both sides, so the place of each line is kept beside it.
  const lines = text
    .split('\n')
    .map((line, index) => ({ line: line.trim(), number: index + 1 }))
    .filter(({ line }) => line);
  const fits = (start: number) =>
    wanted.every((line, index) => {
      const found = lines[start + index]?.line;
      // The model may quote part of a single line, but not leave parts out in the middle.
      return found !== undefined && (wanted.length === 1 ? found.includes(line) : found === line);
    });
  const start = lines.findIndex((_, index) => fits(index));
  return start < 0 ? null : lines[start]!.number;
}

/** The lines of each file that a patch adds or changes, numbered as in the new version. */
export function addedLines(patch: string): Record<string, number[]> {
  const added: Record<string, number[]> = {};
  let file: string | undefined;
  let line = 0;
  let left = 0;
  for (const text of patch.split('\n')) {
    // Inside a hunk a line can look like a header, so the hunk's own length decides.
    if (left > 0 && !text.startsWith('-') && !text.startsWith('\\')) {
      if (text.startsWith('+') && file) (added[file] ??= []).push(line);
      line++;
      left--;
      continue;
    }
    const name = /^\+\+\+ "?b\/(.+?)"?\t?$/.exec(text)?.[1];
    if (left === 0 && name) file = name;
    const hunk = /^@@ -\S+ \+(\d+)(?:,(\d+))? @@/.exec(text);
    if (left === 0 && hunk) {
      line = Number(hunk[1]);
      left = Number(hunk[2] ?? 1);
    }
  }
  return added;
}
