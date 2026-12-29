import { MIN_QUOTE } from './plan.ts';

/**
 * Every text and number of a report gets a number of its own. The model names the numbers its findings
 * rest on, and code puts in the passages. So it can neither make one up nor change its words.
 */

export interface Passage {
  /** Where it stands in the report as it is stored, such as `causes.0.statement`. */
  path: string[];
  text: string;
}

/** What the model gets of each report, in characters. */
const MAX_REPORT = 60_000;
const MAX_QUOTE = 500;

export interface Numbered {
  /** The report as JSON, with `[subtask:7] ` before each passage. */
  text: string;
  isCut: boolean;
  /** Only passages that the text still holds. */
  passages: Map<string, Passage>;
}

export function numberPassages(subtask: string, report: unknown): Numbered {
  const passages = new Map<string, Passage>();
  const mark = (value: unknown, path: string[]): unknown => {
    if (Array.isArray(value)) return value.map((item, at) => mark(item, [...path, String(at)]));
    if (value && typeof value === 'object') {
      return Object.fromEntries(
        Object.entries(value).map(([key, item]) => [key, mark(item, [...path, key])]),
      );
    }
    // A short word, such as a status, says nothing without its surroundings.
    const isText = typeof value === 'string' && value.trim().length >= MIN_QUOTE;
    if (!isText && typeof value !== 'number') return value;
    const id = `${subtask}:${passages.size + 1}`;
    passages.set(id, { path, text: isText ? value : `${path.at(-1) ?? 'value'}: ${value}` });
    return `[${id}] ${value}`;
  };
  const all = JSON.stringify(mark(report ?? null, []));
  const text = all.slice(0, MAX_REPORT);
  const isCut = all.length > MAX_REPORT;
  if (isCut) {
    for (const id of passages.keys()) if (!text.includes(`"[${id}] `)) passages.delete(id);
  }
  return { text, isCut, passages };
}

export const quoteOf = ({ text }: Passage) =>
  text.length > MAX_QUOTE ? `${text.slice(0, MAX_QUOTE)}…` : text;
