"use client";

/**
 * Client-side paging for a table's rows: renders only the current page (never the whole set in the DOM) and returns
 * the shared TablePagination bar to place under the table. The page resets when the row count changes. The bar is
 * omitted while the set fits on one page.
 */
import { useState, type ReactNode } from "react";
import TablePagination from "@/components/Common/TablePagination";

import { DEFAULT_PAGE_SIZE, PAGE_SIZE_OPTIONS } from "@/lib/pagination";

export { PAGE_SIZE_OPTIONS };

export function usePagedRows<T>(rows: readonly T[] | null | undefined, initialPageSize: number = DEFAULT_PAGE_SIZE): { pageRows: readonly T[]; pager: ReactNode } {
  const all = rows ?? [];
  const [pageSize, setPageSize] = useState(initialPageSize);
  const [page, setPage] = useState(1);
  // Reset to page 1 only when the result set changes size (a new filter or search), not on every parent re-render
  // that passes a new array with the same rows.
  const [pagedLength, setPagedLength] = useState(all.length);
  if (pagedLength !== all.length) { setPagedLength(all.length); setPage(1); }
  const pageCount = Math.max(1, Math.ceil(all.length / pageSize));
  const current = Math.min(page, pageCount);
  const pageRows = all.slice((current - 1) * pageSize, current * pageSize);
  const pager = all.length > DEFAULT_PAGE_SIZE
    ? <TablePagination currentPage={current} totalItems={all.length} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={setPageSize} pageSizeOptions={[...PAGE_SIZE_OPTIONS]} />
    : null;
  return { pageRows, pager };
}

/**
 * Render-prop form of usePagedRows for tables that sit inside loops, conditionals or early returns, where a hook
 * cannot be called directly. Children receive the current page rows and the pager to render after the table.
 */
export function PagedRows<T>({ rows, children }: { rows: readonly T[] | null | undefined; children: (pageRows: readonly T[], pager: ReactNode) => ReactNode }) {
  const { pageRows, pager } = usePagedRows(rows);
  return <>{children(pageRows, pager)}</>;
}
