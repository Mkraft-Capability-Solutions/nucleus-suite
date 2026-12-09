/** The people API returns at most 100 rows a page; lists that need everyone read every page (up to 5,000 people). */
export const PEOPLE_PAGE_SIZE = 100;
const MAX_PAGES = 50;

export type PeoplePagesResult<T> = { ok: true; rows: T[] } | { ok: false; status: number | null };

/** Every row of GET /api/v1/people, page by page, following `meta.nextCursor`. */
export async function fetchAllPeople<T = Record<string, unknown>>(init?: RequestInit): Promise<PeoplePagesResult<T>> {
  const rows: T[] = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    let response: Response;
    try {
      response = await fetch(`/api/v1/people?pageSize=${PEOPLE_PAGE_SIZE}&page=${page}`, init);
    } catch {
      return { ok: false, status: null };
    }
    if (!response.ok) return { ok: false, status: response.status };
    const json = (await response.json()) as { data?: T[]; meta?: { nextCursor?: string | null } };
    const pageRows = Array.isArray(json.data) ? json.data : [];
    rows.push(...pageRows);
    if (!json.meta?.nextCursor || pageRows.length < PEOPLE_PAGE_SIZE) break;
  }
  return { ok: true, rows };
}
