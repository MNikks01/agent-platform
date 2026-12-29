const DAY_MS = 86_400_000;
/** More than this and the page is not worth believing. */
const MAX_DATES = 5;

const daysBetween = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / DAY_MS;

/** "2026-05-14T09:00:00Z" and "2026/5/14" both become "2026-05-14". Anything else is not a date. */
function dayOf(text: string, now: number): string[] {
  const parts = /^\s*(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?!\d)/.exec(text)?.slice(1).map(Number);
  if (!parts) return [];
  const [year, month, day] = parts as [number, number, number];
  const time = Date.UTC(year, month - 1, day);
  const date = new Date(time);
  // The 31st of June would silently become the 1st of July. Tomorrow is only another time zone.
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day || time > now + DAY_MS)
    return [];
  return [date.toISOString().slice(0, 10)];
}

/**
 * What a page says about its age. Several publication dates mean that it contradicts itself. Dates
 * one day apart count as one, because time zones differ.
 */
export function pageDates(found: { published: string[]; modified: string[] }, now = Date.now()) {
  const days = (texts: string[]) => [...new Set(texts.flatMap((text) => dayOf(text, now)))].sort();
  const published = days(found.published)
    .filter((day, index, all) => index === 0 || daysBetween(day, all[index - 1]!) > 1)
    .slice(0, MAX_DATES);
  const modified = days(found.modified).at(-1);
  const isLater = modified && modified > (published.at(-1) ?? '');
  return { published, ...(isLater && { modified }) };
}
