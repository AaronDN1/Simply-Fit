/** Pages a whole log table. The dashboard load stays on a one-year window; this does not. */
export const EXPORT_PAGE_SIZE = 1000;
export const EXPORT_MAX_PAGES = 100;

export function pageBounds(page: number, size = EXPORT_PAGE_SIZE) {
  const from = page * size;
  return { from, to: from + size - 1 };
}

export async function collectPages<T>(
  load: (from: number, to: number) => Promise<T[]>,
  size = EXPORT_PAGE_SIZE,
  maxPages = EXPORT_MAX_PAGES
): Promise<{ rows: T[]; complete: boolean }> {
  const rows: T[] = [];
  for (let page = 0; page < maxPages; page += 1) {
    const { from, to } = pageBounds(page, size);
    const batch = await load(from, to);
    rows.push(...batch);
    if (batch.length < size) return { rows, complete: true };
  }
  return { rows, complete: false };
}

/** Reads every page of a newest-first query, then returns oldest first. A capped read still includes the latest rows. */
export async function loadNewestFirst<T>(load: (from: number, to: number) => Promise<T[]>): Promise<T[]> {
  const { rows } = await collectPages(load);
  return rows.reverse();
}
