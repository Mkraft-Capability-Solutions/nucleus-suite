/**
 * Pure model for the document vault (no React, no fetch): matches documents to the
 * company → department → person explorer, derives counts, expiry tones, stats, filters and sort.
 *
 * Counts are derived from the documents themselves (GET /api/v1/documents/library), not trusted from
 * the folder tree, so a person, department or company always shows exactly the documents the
 * caller can open. A document is matched to its person by employee id first, then by employee code;
 * a document whose person is missing from the tree is still filed under its own company/department.
 */

export type VaultDocument = {
  id: string; title: string; code: string | null; type: string; typeId: string | null; classification: string | null;
  employeeId: string; employeeCode: string; employeeName: string; designation: string | null;
  department: string; companyId: string; company: string; former: boolean;
  mime: string | null; sizeBytes: number | null; fileName: string | null; hasFile: boolean;
  uploadedAt: string; uploadedBy: string | null; source: "hr" | "self" | "system" | "record";
  verification: string; issuedOn: string | null; expiresOn: string | null; isPayslip: boolean; canDelete: boolean;
};

export type TreeEmployee = { id: string; code: string; name: string; designation: string | null; former: boolean };
export type TreeShape = { companies: ReadonlyArray<{ id: string; name: string; departments: ReadonlyArray<{ name: string; employees: ReadonlyArray<TreeEmployee> }> }> };

/** Days within which an expiry is shown as danger / warning, and the overview's horizon. */
export const EXPIRY_DANGER_DAYS = 15;
export const EXPIRY_WARNING_DAYS = 30;
export const OVERVIEW_ITEMS = 6;
const DAY_MS = 86_400_000;

export const todayIso = (now: Date = new Date()) => now.toISOString().slice(0, 10);

/* ------------------------------------------------------------------ */
/* Expiry and status                                                   */
/* ------------------------------------------------------------------ */

export function daysUntil(expiresOn: string | null | undefined, today: string): number | null {
  const day = expiresOn?.slice(0, 10);
  if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  return Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY_MS);
}

export type ExpiryTone = "expired" | "danger" | "warning" | "ok" | "none";

export function expiryTone(days: number | null): ExpiryTone {
  if (days === null) return "none";
  if (days < 0) return "expired";
  if (days <= EXPIRY_DANGER_DAYS) return "danger";
  if (days <= EXPIRY_WARNING_DAYS) return "warning";
  return "ok";
}

export type DocStatus = "verified" | "pending" | "rejected" | "expired" | "replaced";
export const DOC_STATUSES: readonly DocStatus[] = ["verified", "pending", "rejected", "expired", "replaced"];

/** Same precedence as the server's deriveDocumentState: replaced > rejected > expired > verified > pending. */
export function docStatus(document: Pick<VaultDocument, "verification" | "expiresOn">, today: string): DocStatus {
  const value = document.verification.trim().toLowerCase();
  if (value === "replaced") return "replaced";
  if (value === "rejected") return "rejected";
  const days = daysUntil(document.expiresOn, today);
  if (days !== null && days < 0) return "expired";
  if (value === "verified" || value === "available") return "verified";
  return "pending";
}

/* ------------------------------------------------------------------ */
/* Department names                                                    */
/* ------------------------------------------------------------------ */

export type DepartmentRecord = { id?: string; attributes?: { name?: unknown; code?: unknown } | null };

/** code → name (and name → name) from the organisation master; keys are matched case-insensitively. */
export function departmentNameMap(records: ReadonlyArray<DepartmentRecord> | null | undefined): Map<string, string> {
  const map = new Map<string, string>();
  for (const record of records ?? []) {
    const name = typeof record.attributes?.name === "string" ? record.attributes.name.trim() : "";
    const code = typeof record.attributes?.code === "string" ? record.attributes.code.trim() : "";
    if (!name) continue;
    if (code) map.set(code.toLowerCase(), name);
    map.set(name.toLowerCase(), name);
  }
  return map;
}

/** The display name for a department value held on an employee (a code such as OU-110, or a name). */
export function departmentLabel(raw: string, names: ReadonlyMap<string, string>): { name: string; code: string | null } {
  const name = names.get(raw.trim().toLowerCase());
  if (!name) return { name: raw, code: null };
  return { name, code: name.toLowerCase() === raw.trim().toLowerCase() ? null : raw };
}

/* ------------------------------------------------------------------ */
/* Explorer                                                            */
/* ------------------------------------------------------------------ */

export type Tally = { documents: number; expired: number; expiring: number };
export type ExplorerPerson = TreeEmployee & Tally;
export type ExplorerDepartment = Tally & { key: string; raw: string; name: string; code: string | null; companyId: string; people: number; persons: ExplorerPerson[] };
export type ExplorerCompany = Tally & { id: string; name: string; people: number; departments: ExplorerDepartment[] };
export type Explorer = { companies: ExplorerCompany[]; total: Tally & { people: number; covered: number } };

const blank = (): Tally => ({ documents: 0, expired: 0, expiring: 0 });
const departmentKey = (companyId: string, raw: string) => `${companyId}|${raw}`;

function add(target: Tally, source: Tally) {
  target.documents += source.documents; target.expired += source.expired; target.expiring += source.expiring;
}

/** Tallies per employee id; documents are matched by id, then by employee code. */
export function tallyByPerson(tree: TreeShape, documents: ReadonlyArray<VaultDocument>, today: string) {
  const ids = new Set<string>();
  const byCode = new Map<string, string>();
  for (const company of tree.companies) for (const department of company.departments) for (const employee of department.employees) {
    ids.add(employee.id);
    if (employee.code) byCode.set(employee.code.trim().toLowerCase(), employee.id);
  }
  const tallies = new Map<string, Tally>();
  const orphans: VaultDocument[] = [];
  for (const document of documents) {
    const id = ids.has(document.employeeId) ? document.employeeId : byCode.get(document.employeeCode.trim().toLowerCase());
    if (!id) { orphans.push(document); continue; }
    const tally = tallies.get(id) ?? blank();
    tally.documents += 1;
    const tone = expiryTone(daysUntil(document.expiresOn, today));
    if (tone === "expired") tally.expired += 1;
    else if (tone === "danger" || tone === "warning") tally.expiring += 1;
    tallies.set(id, tally);
  }
  return { tallies, orphans };
}

export function buildExplorer(tree: TreeShape, documents: ReadonlyArray<VaultDocument>, names: ReadonlyMap<string, string>, today: string): Explorer {
  const { tallies, orphans } = tallyByPerson(tree, documents, today);
  const companies = new Map<string, ExplorerCompany>();
  const company = (id: string, name: string) => {
    let entry = companies.get(id);
    if (!entry) { entry = { id, name, people: 0, departments: [], ...blank() }; companies.set(id, entry); }
    return entry;
  };
  const department = (owner: ExplorerCompany, raw: string) => {
    const key = departmentKey(owner.id, raw);
    let entry = owner.departments.find((item) => item.key === key);
    if (!entry) { entry = { key, raw, companyId: owner.id, ...departmentLabel(raw, names), people: 0, persons: [], ...blank() }; owner.departments.push(entry); }
    return entry;
  };
  const place = (owner: ExplorerCompany, group: ExplorerDepartment, person: ExplorerPerson) => {
    group.persons.push(person); group.people += 1; owner.people += 1;
    add(group, person); add(owner, person);
  };

  for (const source of tree.companies) {
    const owner = company(source.id, source.name);
    for (const group of source.departments) {
      const target = department(owner, group.name);
      for (const employee of group.employees) place(owner, target, { ...employee, ...(tallies.get(employee.id) ?? blank()) });
    }
  }
  // Documents whose person the tree does not list are still filed, under their own company and department.
  const extra = new Map<string, { document: VaultDocument; tally: Tally }>();
  for (const document of orphans) {
    const entry = extra.get(document.employeeId) ?? { document, tally: blank() };
    entry.tally.documents += 1;
    const tone = expiryTone(daysUntil(document.expiresOn, today));
    if (tone === "expired") entry.tally.expired += 1; else if (tone === "danger" || tone === "warning") entry.tally.expiring += 1;
    extra.set(document.employeeId, entry);
  }
  for (const { document, tally } of extra.values()) {
    const owner = company(document.companyId, document.company);
    place(owner, department(owner, document.department), {
      id: document.employeeId, code: document.employeeCode, name: document.employeeName, designation: document.designation, former: document.former, ...tally,
    });
  }

  const list = [...companies.values()];
  const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
  for (const entry of list) {
    entry.departments.sort(byName);
    for (const group of entry.departments) group.persons.sort((a, b) => Number(a.former) - Number(b.former) || byName(a, b));
  }
  list.sort(byName);
  const total = { ...blank(), people: 0, covered: 0 };
  for (const entry of list) {
    add(total, entry); total.people += entry.people;
    for (const group of entry.departments) for (const person of group.persons) if (person.documents > 0) total.covered += 1;
  }
  return { companies: list, total };
}

/** Narrow the explorer by a person / department / company search; parents of a match stay visible. */
export function searchExplorer(explorer: Explorer, query: string): ExplorerCompany[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return explorer.companies;
  const hit = (value: string | null | undefined) => Boolean(value && value.toLowerCase().includes(needle));
  return explorer.companies.flatMap((company) => {
    if (hit(company.name)) return [company];
    const departments = company.departments.flatMap((group) => {
      if (hit(group.name) || hit(group.code)) return [group];
      const persons = group.persons.filter((person) => hit(person.name) || hit(person.code));
      return persons.length ? [{ ...group, persons }] : [];
    });
    return departments.length ? [{ ...company, departments }] : [];
  });
}

export function findPerson(explorer: Explorer, employeeId: string | null | undefined) {
  if (!employeeId) return null;
  for (const company of explorer.companies) for (const group of company.departments) {
    const person = group.persons.find((entry) => entry.id === employeeId);
    if (person) return { person, department: group, company };
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Filters, sort, stats                                                */
/* ------------------------------------------------------------------ */

export type ExpiryWindow = "" | "expired" | "danger" | "warning" | "none";
export type VaultScope = { company?: string; department?: string; employee?: string };
export type VaultFilters = { search: string; typeId: string; classification: string; status: DocStatus | ""; expiry: ExpiryWindow };
export const EMPTY_FILTERS: VaultFilters = { search: "", typeId: "", classification: "", status: "", expiry: "" };

export function inScope(document: VaultDocument, scope: VaultScope): boolean {
  if (scope.employee) return document.employeeId === scope.employee;
  if (scope.company && document.companyId !== scope.company) return false;
  if (scope.department && document.department !== scope.department) return false;
  return true;
}

export function filterDocuments(documents: ReadonlyArray<VaultDocument>, scope: VaultScope, filters: VaultFilters, today: string): VaultDocument[] {
  const needle = filters.search.trim().toLowerCase();
  return documents.filter((document) => {
    if (!inScope(document, scope)) return false;
    if (filters.typeId && document.typeId !== filters.typeId) return false;
    if (filters.classification && (document.classification ?? "") !== filters.classification) return false;
    if (filters.status && docStatus(document, today) !== filters.status) return false;
    if (filters.expiry) {
      const tone = expiryTone(daysUntil(document.expiresOn, today));
      if (filters.expiry === "none" ? tone !== "none" : filters.expiry === "warning" ? tone !== "warning" && tone !== "danger" : tone !== filters.expiry) return false;
    }
    if (needle) {
      const haystack = [document.title, document.code, document.type, document.employeeName, document.employeeCode, document.fileName].filter(Boolean).join(" ").toLowerCase();
      if (!haystack.includes(needle)) return false;
    }
    return true;
  });
}

export type SortKey = "uploaded" | "title" | "expiry" | "person" | "type";
export const SORT_KEYS: readonly SortKey[] = ["uploaded", "title", "expiry", "person", "type"];
export type SortDirection = "asc" | "desc";

export function sortDocuments(documents: ReadonlyArray<VaultDocument>, key: SortKey, direction: SortDirection): VaultDocument[] {
  const sign = direction === "asc" ? 1 : -1;
  const value = (document: VaultDocument): string => {
    switch (key) {
      case "uploaded": return document.uploadedAt;
      case "title": return document.title.toLowerCase();
      case "expiry": return document.expiresOn?.slice(0, 10) ?? "";
      case "person": return document.employeeName.toLowerCase();
      case "type": return document.type.toLowerCase();
      default: { const never: never = key; return never; }
    }
  };
  return [...documents].sort((a, b) => {
    const left = value(a); const right = value(b);
    // Documents without an expiry go last whichever way expiry is sorted.
    if (key === "expiry" && (left === "" || right === "")) return left === right ? 0 : left === "" ? 1 : -1;
    return (left < right ? -1 : left > right ? 1 : 0) * sign || a.id.localeCompare(b.id);
  });
}

export type VaultStats = { total: number; peopleCovered: number; expiring30: number; expired: number; pending: number };

export function vaultStats(documents: ReadonlyArray<VaultDocument>, today: string): VaultStats {
  const people = new Set<string>();
  const stats: VaultStats = { total: documents.length, peopleCovered: 0, expiring30: 0, expired: 0, pending: 0 };
  for (const document of documents) {
    people.add(document.employeeId);
    const status = docStatus(document, today);
    const tone = expiryTone(daysUntil(document.expiresOn, today));
    if (tone === "expired") stats.expired += 1;
    else if (tone === "danger" || tone === "warning") stats.expiring30 += 1;
    if (status === "pending") stats.pending += 1;
  }
  stats.peopleCovered = people.size;
  return stats;
}

export function recentUploads(documents: ReadonlyArray<VaultDocument>, count = OVERVIEW_ITEMS): VaultDocument[] {
  return sortDocuments(documents, "uploaded", "desc").slice(0, count);
}

/** Documents expiring within the warning window (soonest first), then already-expired ones. */
export function expiringSoon(documents: ReadonlyArray<VaultDocument>, today: string, count = OVERVIEW_ITEMS): VaultDocument[] {
  const upcoming = documents.filter((document) => { const tone = expiryTone(daysUntil(document.expiresOn, today)); return tone === "danger" || tone === "warning"; });
  return sortDocuments(upcoming, "expiry", "asc").slice(0, count);
}

/** People in the explorer with no document on file (the API has no mandatory-document rule to check against). */
export function peopleWithoutDocuments(explorer: Explorer, count = OVERVIEW_ITEMS) {
  const rows: Array<{ person: ExplorerPerson; department: ExplorerDepartment; company: ExplorerCompany }> = [];
  for (const company of explorer.companies) for (const department of company.departments) for (const person of department.persons) {
    if (person.documents === 0 && !person.former) rows.push({ person, department, company });
  }
  return { total: rows.length, rows: rows.slice(0, count) };
}

export function classifications(documents: ReadonlyArray<VaultDocument>): string[] {
  return [...new Set(documents.map((document) => document.classification).filter((value): value is string => Boolean(value)))].sort();
}

/** Keep only selected ids that are still visible. */
export function pruneSelection(selected: ReadonlySet<string>, visible: ReadonlyArray<VaultDocument>): Set<string> {
  const ids = new Set(visible.map((document) => document.id));
  return new Set([...selected].filter((id) => ids.has(id)));
}

/* ------------------------------------------------------------------ */
/* Large viewer                                                        */
/* ------------------------------------------------------------------ */

export type FitMode = "page" | "width" | "custom";
export const ZOOM_MIN = 0.25;
export const ZOOM_MAX = 4;
export const ZOOM_STEP = 0.25;
const QUARTER_TURN = 90;
const FULL_TURN = 360;

export function zoomBy(value: number, step: number): number {
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round((value + step) / ZOOM_STEP) * ZOOM_STEP));
}

export function nextRotation(degrees: number): number {
  return (degrees + QUARTER_TURN) % FULL_TURN;
}

/** Open-parameters fragment understood by browser PDF viewers (page, zoom, fit). */
export function pdfFragment(page: number, fit: FitMode, zoom: number): string {
  const view = fit === "width" ? "&view=FitH" : fit === "page" ? "&view=Fit" : `&zoom=${Math.round(zoom * 100)}`;
  return `#page=${Math.max(1, Math.floor(page))}${view}`;
}
