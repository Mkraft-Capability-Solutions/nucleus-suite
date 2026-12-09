/**
 * Client-side table paging: the page sizes a user can pick and the default. Every pager
 * (TablePagination, usePagedRows) reads these so the choices are the same on every screen.
 */
export const PAGE_SIZE_OPTIONS = [25, 50, 100] as const;
export type PageSize = (typeof PAGE_SIZE_OPTIONS)[number];
export const DEFAULT_PAGE_SIZE: PageSize = PAGE_SIZE_OPTIONS[0];
