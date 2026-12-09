"use client";

import { useMemo, useState } from "react";
import {
  flexRender, getCoreRowModel, getFilteredRowModel, getPaginationRowModel, getSortedRowModel, useReactTable,
  type ColumnDef, type FilterFn, type SortingState, type VisibilityState, type RowSelectionState,
} from "@tanstack/react-table";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, ChevronsUpDown, Columns3, Download, Eye, MoreHorizontal, Pencil, Search, UserPlus, Users, X } from "lucide-react";
import { useTranslation } from "@/context/I18nContext";
import { downloadCSV } from "@/utils/exportUtils";
import { ActionMenu, Avatar, Badge, Button, EmptyState, ErrorState, IconButton, SkeletonRows, cx, ui } from "@/design/redesign/ui";
import { directoryCsv, formatDate, STATUS_LABELS, statusLabel, useDepartments, usePeople, type DirectoryRow } from "../data";
import { DEFAULT_PAGE_SIZE, PAGE_SIZE_OPTIONS } from "@/lib/pagination";
import { FilledField } from "@/components/Common/FilledField";
import styles from "./Directory.module.css";
import own from './Directory.module.css';
import NotAvailable from "@/components/Common/NotAvailable";

export type PersonRow = DirectoryRow & { name: string; sample?: boolean };

type Props = {
  rows: PersonRow[];
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  canEdit: boolean;
  onOpen: (row: PersonRow) => void;
  onEdit: (row: PersonRow) => void;
  onAdd: () => void;
};

const globalSearch: FilterFn<PersonRow> = (row, _columnId, value) => {
  const query = String(value ?? "").trim().toLowerCase();
  if (!query) return true;
  const person = row.original;
  return [person.name, person.employee_code, person.designation, person.department, person.location, person.manager_name, person.work_email]
    .some((field) => String(field ?? "").toLowerCase().includes(query));
};

const NS = "modules.CoreHr.Directory";
const COLUMN_IDS = ["employee", "designation", "department", "location", "manager", "joined", "status"];
const SKELETON_ROWS = 8;
const SKELETON_COLUMNS = 6;

export default function Directory({ rows, loading, error, onRetry, canEdit, onOpen, onEdit, onAdd }: Props) {
  const { t, locale } = useTranslation();
  const [search, setSearch] = useState("");
  const [department, setDepartment] = useState("");
  const [location, setLocation] = useState("");
  const [status, setStatus] = useState("active");
  const [sorting, setSorting] = useState<SortingState>([{ id: "employee", desc: false }]);
  const [visibility, setVisibility] = useState<VisibilityState>({});
  const [selection, setSelection] = useState<RowSelectionState>({});
  const [pagination, setPagination] = useState<{ pageIndex: number; pageSize: number }>({ pageIndex: 0, pageSize: DEFAULT_PAGE_SIZE });

  // Filter choices come from the organisation masters (departments API, locations in the people payload);
  // rows only show a name the master no longer holds (or the master list when the caller cannot read it).
  const departmentMaster = useDepartments();
  const people = usePeople();
  const departments = useMemo(() => {
    const master = (departmentMaster.data ?? []).map((record) => record.attributes?.name ?? record.attributes?.code).filter((value): value is string => Boolean(value));
    const used = rows.map((row) => row.department).filter((value): value is string => Boolean(value));
    return [...new Set([...master, ...used])].sort((a, b) => a.localeCompare(b, locale));
  }, [departmentMaster.data, rows, locale]);
  const locations = useMemo(() => {
    const master = (people.data?.locations ?? []).map((entry) => entry.name || entry.code).filter(Boolean);
    const used = rows.map((row) => row.location).filter((value): value is string => Boolean(value));
    return [...new Set([...master, ...used])].sort((a, b) => a.localeCompare(b, locale));
  }, [people.data, rows, locale]);

  const filtered = useMemo(() => rows.filter((row) =>
    (!department || row.department === department) && (!location || row.location === location) && (!status || row.status === status),
  ), [rows, department, location, status]);

  const columns = useMemo<ColumnDef<PersonRow>[]>(() => [
    {
      id: "select",
      enableSorting: false,
      enableHiding: false,
      header: ({ table }) => (
        <input type="checkbox" aria-label={t(NS, "select_all")} checked={table.getIsAllPageRowsSelected()}
          ref={(node) => { if (node) node.indeterminate = table.getIsSomePageRowsSelected(); }}
          onChange={table.getToggleAllPageRowsSelectedHandler()} onClick={(event) => event.stopPropagation()} />
      ),
      cell: ({ row }) => (
        <input type="checkbox" aria-label={t(NS, "select_one", { name: row.original.name })} checked={row.getIsSelected()} onChange={row.getToggleSelectedHandler()} onClick={(event) => event.stopPropagation()} />
      ),
    },
    {
      id: "employee", accessorFn: (row) => row.name, header: t(NS, "col_employee"), enableHiding: false,
      cell: ({ row }) => (
        <div className={styles.person}>
          <Avatar name={row.original.name} />
          <div className={styles.personText}>
            <span className={styles.personName}>{row.original.name}</span>
            <span className={styles.personMeta}>{row.original.employee_code}{row.original.work_email ? ` · ${row.original.work_email}` : ""}{row.original.sample ? ` · ${t(NS, "sample_data")}` : ""}</span>
          </div>
        </div>
      ),
    },
    { id: "designation", accessorFn: (row) => row.designation ?? "", header: t(NS, "col_designation"), cell: ({ getValue }) => getValue<string>() || <NotAvailable /> },
    { id: "department", accessorFn: (row) => row.department ?? "", header: t(NS, "col_department"), cell: ({ getValue }) => getValue<string>() || <NotAvailable /> },
    { id: "location", accessorFn: (row) => row.location ?? "", header: t(NS, "col_location"), cell: ({ getValue }) => getValue<string>() || <NotAvailable /> },
    { id: "manager", accessorFn: (row) => row.manager_name ?? "", header: t(NS, "col_manager"), cell: ({ getValue }) => getValue<string>() || <span className={ui.muted}>{t(NS, "no_manager")}</span> },
    { id: "joined", accessorFn: (row) => row.joining_date ?? "", header: t(NS, "col_joined"), cell: ({ getValue }) => <span className={ui.nowrap}>{formatDate(getValue<string>(), locale) || <NotAvailable />}</span> },
    {
      id: "status", accessorKey: "status", header: t(NS, "col_status"),
      cell: ({ row }) => { const meta = STATUS_LABELS[row.original.status]; return <Badge tone={meta.tone} dot>{statusLabel(t, row.original.status)}</Badge>; },
    },
    {
      id: "actions", enableSorting: false, enableHiding: false, header: () => <span className={styles.srOnly}>{t(NS, "col_actions")}</span>,
      cell: ({ row }) => (
        <ActionMenu label={t(NS, "actions_for", { name: row.original.name })} trigger={<MoreHorizontal aria-hidden="true" />} actions={[
          { label: t(NS, "view_profile"), icon: Eye, onSelect: () => onOpen(row.original) },
          { label: t(NS, "edit"), icon: Pencil, onSelect: () => onEdit(row.original), disabled: !canEdit || row.original.sample },
        ]} />
      ),
    },
  ], [canEdit, onEdit, onOpen, t, locale]);

  // eslint-disable-next-line react-hooks/incompatible-library -- TanStack Table returns non-memoisable functions by design.
  const table = useReactTable({
    data: filtered,
    columns,
    state: { sorting, columnVisibility: visibility, rowSelection: selection, globalFilter: search, pagination },
    getRowId: (row) => row.id,
    onSortingChange: setSorting,
    onColumnVisibilityChange: setVisibility,
    onRowSelectionChange: setSelection,
    onPaginationChange: setPagination,
    onGlobalFilterChange: setSearch,
    globalFilterFn: globalSearch,
    enableRowSelection: true,
    getCoreRowModel: getCoreRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
  });

  const visibleRows = table.getRowModel().rows;
  const total = table.getFilteredRowModel().rows.length;
  const selected = table.getSelectedRowModel().rows.map((row) => row.original);
  const { pageIndex, pageSize } = table.getState().pagination;
  const from = total === 0 ? 0 : pageIndex * pageSize + 1;
  const to = Math.min(total, (pageIndex + 1) * pageSize);
  const filtersActive = Boolean(search || department || location || status !== "active");

  function exportRows(list: PersonRow[]) {
    const csv = directoryCsv(t, list);
    downloadCSV(csv.fileName, csv.headers, csv.rows);
  }

  function clearFilters() {
    setSearch(""); setDepartment(""); setLocation(""); setStatus("active");
    table.setPageIndex(0);
  }

  return (
    <section className={cx(ui.panel, ui.fill)} aria-labelledby="directory-title">
      <div className={styles.toolbar}>
        <h2 id="directory-title" className={styles.srOnly}>{t(NS, "title")}</h2>
        <FilledField compact type="search" id="directory-search" className={styles.search} label={t(NS, "search_placeholder")} aria-label={t(NS, "search_aria")} value={search}
          endAdornment={<Search aria-hidden="true" />} onChange={(event) => { setSearch(event.target.value); table.setPageIndex(0); }} />
        <div className={styles.filters}>
          <FilledField as="select" compact id="directory-department" label={t(NS, "col_department")} value={department} onChange={(event) => { setDepartment(event.target.value); table.setPageIndex(0); }}>
            <option value="">{t(NS, "all_departments")}</option>
            {departments.map((value) => <option key={value} value={value}>{value}</option>)}
          </FilledField>
          <FilledField as="select" compact id="directory-location" label={t(NS, "col_location")} value={location} onChange={(event) => { setLocation(event.target.value); table.setPageIndex(0); }}>
            <option value="">{t(NS, "all_locations")}</option>
            {locations.map((value) => <option key={value} value={value}>{value}</option>)}
          </FilledField>
          <FilledField as="select" compact id="directory-status" label={t(NS, "col_status")} value={status} onChange={(event) => { setStatus(event.target.value); table.setPageIndex(0); }}>
            <option value="">{t(NS, "all_statuses")}</option>
            {(Object.keys(STATUS_LABELS) as Array<keyof typeof STATUS_LABELS>).map((value) => <option key={value} value={value}>{statusLabel(t, value)}</option>)}
          </FilledField>
          {filtersActive && <Button variant="ghost" icon={X} onClick={clearFilters}>{t(NS, "clear")}</Button>}
        </div>
        <div className={styles.toolbarEnd}>
          <ActionMenu label={t(NS, "choose_columns")} trigger={<Columns3 aria-hidden="true" />} actions={table.getAllLeafColumns().filter((column) => column.getCanHide()).map((column) => ({
            label: t(NS, column.getIsVisible() ? "hide_column" : "show_column", { column: COLUMN_IDS.includes(column.id) ? t(NS, `col_${column.id}`) : column.id }),
            onSelect: () => column.toggleVisibility(),
          }))} />
        </div>
      </div>

      {selected.length > 0 && (
        <div className={styles.selectionBar} role="status">
          <span>{t(NS, "selected_count", { count: selected.length })}</span>
          <Button size="sm" icon={Download} onClick={() => exportRows(selected)}>{t(NS, "export_selected")}</Button>
          <Button size="sm" variant="ghost" onClick={() => setSelection({})}>{t(NS, "clear_selection")}</Button>
        </div>
      )}

      {error ? <div className={own.dynPadding} ><ErrorState message={error} onRetry={onRetry} /></div>
        : loading ? <SkeletonRows rows={SKELETON_ROWS} columns={SKELETON_COLUMNS} />
        : rows.length === 0 ? (
          <EmptyState icon={Users} title={t(NS, "empty_title")} action={canEdit ? <Button variant="primary" icon={UserPlus} onClick={onAdd}>{t(NS, "add_employee")}</Button> : undefined}>
            {t(NS, "empty_body")}
          </EmptyState>
        ) : total === 0 ? (
          <EmptyState icon={Search} title={t(NS, "no_match_title")} action={<Button onClick={clearFilters}>{t(NS, "clear_filters")}</Button>}>
            {t(NS, "no_match_body")}
          </EmptyState>
        ) : (
          <>
            <div className={cx(ui.tableWrap, styles.desktop)}>
              <table className={ui.table}>
                <thead>
                  {table.getHeaderGroups().map((group) => (
                    <tr key={group.id}>
                      {group.headers.map((header) => {
                        const sorted = header.column.getIsSorted();
                        return (
                          <th key={header.id} className={header.id === "select" ? styles.selectCell : header.id === "actions" ? styles.actionsCell : undefined}
                            aria-sort={sorted === "asc" ? "ascending" : sorted === "desc" ? "descending" : undefined}>
                            {header.column.getCanSort() ? (
                              <button type="button" className={ui.sortButton} onClick={header.column.getToggleSortingHandler()}>
                                {flexRender(header.column.columnDef.header, header.getContext())}
                                {sorted === "asc" ? <ArrowUp aria-hidden="true" /> : sorted === "desc" ? <ArrowDown aria-hidden="true" /> : <ChevronsUpDown aria-hidden="true" className={ui.muted} />}
                              </button>
                            ) : flexRender(header.column.columnDef.header, header.getContext())}
                          </th>
                        );
                      })}
                    </tr>
                  ))}
                </thead>
                <tbody>
                  {visibleRows.map((row) => (
                    <tr key={row.id} className={ui.rowClickable} onClick={() => onOpen(row.original)} aria-selected={row.getIsSelected() || undefined}>
                      {row.getVisibleCells().map((cell) => (
                        <td key={cell.id} className={cell.column.id === "select" ? styles.selectCell : cell.column.id === "actions" ? styles.actionsCell : undefined}>
                          {cell.column.id === "employee"
                            ? <button type="button" className={styles.rowLink} onClick={(event) => { event.stopPropagation(); onOpen(row.original); }}>{flexRender(cell.column.columnDef.cell, cell.getContext())}</button>
                            : flexRender(cell.column.columnDef.cell, cell.getContext())}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <ul className={styles.mobileList} aria-label={t(NS, "employees_aria")}>
              {visibleRows.map((row) => {
                const person = row.original;
                const meta = STATUS_LABELS[person.status];
                return (
                  <li key={row.id} className={styles.mobileItem}>
                    <button type="button" className={styles.mobileMain} onClick={() => onOpen(person)}>
                      <Avatar name={person.name} size={36} />
                      <span className={styles.personText}>
                        <span className={styles.personName}>{person.name}</span>
                        <span className={styles.personMeta}>{[person.designation, person.department].filter(Boolean).join(" · ") || person.employee_code}</span>
                        <span className={styles.personMeta}>{person.employee_code}{person.location ? ` · ${person.location}` : ""}{person.sample ? ` · ${t(NS, "sample_data")}` : ""}</span>
                      </span>
                      <Badge tone={meta.tone} dot>{statusLabel(t, person.status)}</Badge>
                    </button>
                    {canEdit && !person.sample && <IconButton label={t(NS, "edit_person", { name: person.name })} icon={Pencil} onClick={() => onEdit(person)} />}
                  </li>
                );
              })}
            </ul>

            <div className={styles.pagination}>
              <span className={styles.paginationText} aria-live="polite">{t(NS, "range", { from, to, total })}</span>
              <FilledField as="select" compact id="directory-page-size" className={styles.pageSize} label={t(NS, "rows_per_page")} value={pageSize} onChange={(event) => table.setPageSize(Number(event.target.value))}>
                {PAGE_SIZE_OPTIONS.map((size) => <option key={size} value={size}>{size}</option>)}
              </FilledField>
              <div className={ui.actions}>
                <IconButton label={t(NS, "previous_page")} icon={ChevronLeft} variant="secondary" onClick={() => table.previousPage()} disabled={!table.getCanPreviousPage()} />
                <IconButton label={t(NS, "next_page")} icon={ChevronRight} variant="secondary" onClick={() => table.nextPage()} disabled={!table.getCanNextPage()} />
              </div>
              <Button variant="ghost" size="sm" icon={Download} onClick={() => exportRows(table.getFilteredRowModel().rows.map((row) => row.original))}>{t(NS, "export_total", { count: total })}</Button>
            </div>
          </>
        )}
    </section>
  );
}
