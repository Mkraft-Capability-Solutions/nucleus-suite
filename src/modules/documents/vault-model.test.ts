import { describe, expect, it } from "vitest";
import {
  EMPTY_FILTERS, buildExplorer, daysUntil, departmentLabel, departmentNameMap, docStatus, expiringSoon, expiryTone, filterDocuments,
  findPerson, nextRotation, pdfFragment, peopleWithoutDocuments, zoomBy, ZOOM_MAX, ZOOM_MIN, pruneSelection, recentUploads, searchExplorer, sortDocuments, vaultStats, type TreeShape, type VaultDocument,
} from "./vault-model";

const TODAY = "2026-11-24";

function doc(overrides: Partial<VaultDocument>): VaultDocument {
  return {
    id: "d0", title: "Doc", code: null, type: "Passport", typeId: "t1", classification: "employment",
    employeeId: "e1", employeeCode: "E001", employeeName: "Asha Rao", designation: null, department: "OU-110", companyId: "c1", company: "Alpha Ltd", former: false,
    mime: "application/pdf", sizeBytes: 10, fileName: "a.pdf", hasFile: true, uploadedAt: "2026-11-01T00:00:00Z", uploadedBy: null, source: "hr",
    verification: "verified", issuedOn: null, expiresOn: null, isPayslip: false, canDelete: false, ...overrides,
  };
}

const tree: TreeShape = {
  companies: [{
    id: "c1", name: "Alpha Ltd", departments: [
      { name: "OU-110", employees: [{ id: "e1", code: "E001", name: "Asha Rao", designation: null, former: false }, { id: "e2", code: "E002", name: "Bala K", designation: null, former: false }] },
      { name: "OU-120", employees: [{ id: "e3", code: "E003", name: "Chitra M", designation: null, former: false }] },
    ],
  }],
};
const names = departmentNameMap([{ attributes: { code: "OU-110", name: "Machining" } }, { attributes: { code: "OU-120", name: "Quality" } }]);

describe("expiry", () => {
  it("counts days and grades the tone at 15 and 30 days", () => {
    expect(daysUntil("2026-12-09", TODAY)).toBe(15);
    expect(daysUntil(null, TODAY)).toBeNull();
    expect(daysUntil("garbage", TODAY)).toBeNull();
    expect(expiryTone(-1)).toBe("expired");
    expect(expiryTone(0)).toBe("danger");
    expect(expiryTone(15)).toBe("danger");
    expect(expiryTone(16)).toBe("warning");
    expect(expiryTone(30)).toBe("warning");
    expect(expiryTone(31)).toBe("ok");
    expect(expiryTone(null)).toBe("none");
  });

  it("derives status with server precedence", () => {
    expect(docStatus({ verification: "rejected", expiresOn: "2020-01-01" }, TODAY)).toBe("rejected");
    expect(docStatus({ verification: "verified", expiresOn: "2020-01-01" }, TODAY)).toBe("expired");
    expect(docStatus({ verification: "available", expiresOn: null }, TODAY)).toBe("verified");
    expect(docStatus({ verification: "quarantined", expiresOn: null }, TODAY)).toBe("pending");
    expect(docStatus({ verification: "replaced", expiresOn: "2020-01-01" }, TODAY)).toBe("replaced");
  });
});

describe("department names", () => {
  it("resolves codes to names and keeps the code for a tooltip", () => {
    expect(departmentLabel("OU-110", names)).toEqual({ name: "Machining", code: "OU-110" });
    expect(departmentLabel("ou-110", names).name).toBe("Machining");
    expect(departmentLabel("Machining", names)).toEqual({ name: "Machining", code: null });
    expect(departmentLabel("OU-999", names)).toEqual({ name: "OU-999", code: null });
  });
});

describe("explorer", () => {
  const documents = [
    doc({ id: "a", employeeId: "e1", expiresOn: "2026-12-01" }),
    doc({ id: "b", employeeId: "e1", expiresOn: "2026-01-01" }),
    // Wrong id, right code: matched by employee code.
    doc({ id: "c", employeeId: "stale", employeeCode: " e003 ", department: "OU-120" }),
    // Person missing from the tree: filed under its own company and department.
    doc({ id: "d", employeeId: "e9", employeeCode: "E009", employeeName: "Zed", companyId: "c2", company: "Beta Ltd", department: "OU-120" }),
  ];
  const explorer = buildExplorer(tree, documents, names, TODAY);

  it("counts documents per person, department and company", () => {
    const alpha = explorer.companies.find((entry) => entry.id === "c1")!;
    expect(alpha.documents).toBe(3);
    expect(alpha.people).toBe(3);
    const machining = alpha.departments.find((entry) => entry.raw === "OU-110")!;
    expect(machining.name).toBe("Machining");
    expect(machining.documents).toBe(2);
    expect(machining.expired).toBe(1);
    expect(machining.expiring).toBe(1);
    expect(findPerson(explorer, "e3")?.person.documents).toBe(1);
    expect(findPerson(explorer, "e2")?.person.documents).toBe(0);
  });

  it("files orphan documents and totals everything", () => {
    expect(explorer.companies.map((entry) => entry.name)).toEqual(["Alpha Ltd", "Beta Ltd"]);
    expect(findPerson(explorer, "e9")?.department.name).toBe("Quality");
    expect(explorer.total).toEqual({ documents: 4, expired: 1, expiring: 1, people: 4, covered: 3 });
  });

  it("searches people, departments and companies", () => {
    expect(searchExplorer(explorer, "")).toHaveLength(2);
    expect(searchExplorer(explorer, "quality").flatMap((c) => c.departments.map((d) => d.name))).toEqual(["Quality", "Quality"]);
    const bala = searchExplorer(explorer, "bala");
    expect(bala).toHaveLength(1);
    expect(bala[0].departments[0].persons.map((p) => p.name)).toEqual(["Bala K"]);
    expect(searchExplorer(explorer, "OU-110")[0].departments[0].name).toBe("Machining");
  });

  it("lists people without documents", () => {
    expect(peopleWithoutDocuments(explorer).rows.map((row) => row.person.id)).toEqual(["e2"]);
  });
});

describe("filters, sort, stats", () => {
  const documents = [
    doc({ id: "1", title: "Bravo", typeId: "t1", uploadedAt: "2026-10-01", expiresOn: "2026-12-01" }),
    doc({ id: "2", title: "alpha", typeId: "t2", uploadedAt: "2026-11-10", expiresOn: "2026-12-20", employeeId: "e2", employeeName: "Bala", verification: "pending" }),
    doc({ id: "3", title: "Charlie", typeId: "t1", uploadedAt: "2026-09-01", expiresOn: "2025-01-01", classification: "immigration", companyId: "c2" }),
    doc({ id: "4", title: "Delta", typeId: "t2", uploadedAt: "2026-11-20", expiresOn: null }),
  ];

  it("filters by scope, type, classification, status, expiry and search", () => {
    const ids = (list: VaultDocument[]) => list.map((entry) => entry.id);
    expect(ids(filterDocuments(documents, { employee: "e2" }, EMPTY_FILTERS, TODAY))).toEqual(["2"]);
    expect(ids(filterDocuments(documents, { company: "c2" }, EMPTY_FILTERS, TODAY))).toEqual(["3"]);
    expect(ids(filterDocuments(documents, {}, { ...EMPTY_FILTERS, typeId: "t2" }, TODAY))).toEqual(["2", "4"]);
    expect(ids(filterDocuments(documents, {}, { ...EMPTY_FILTERS, classification: "immigration" }, TODAY))).toEqual(["3"]);
    expect(ids(filterDocuments(documents, {}, { ...EMPTY_FILTERS, status: "pending" }, TODAY))).toEqual(["2"]);
    expect(ids(filterDocuments(documents, {}, { ...EMPTY_FILTERS, expiry: "danger" }, TODAY))).toEqual(["1"]);
    expect(ids(filterDocuments(documents, {}, { ...EMPTY_FILTERS, expiry: "warning" }, TODAY))).toEqual(["1", "2"]);
    expect(ids(filterDocuments(documents, {}, { ...EMPTY_FILTERS, expiry: "none" }, TODAY))).toEqual(["4"]);
    expect(ids(filterDocuments(documents, {}, { ...EMPTY_FILTERS, search: "BALA" }, TODAY))).toEqual(["2"]);
  });

  it("sorts with no-expiry last and stable ties", () => {
    expect(sortDocuments(documents, "title", "asc").map((entry) => entry.id)).toEqual(["2", "1", "3", "4"]);
    expect(sortDocuments(documents, "uploaded", "desc").map((entry) => entry.id)).toEqual(["4", "2", "1", "3"]);
    expect(sortDocuments(documents, "expiry", "asc").map((entry) => entry.id)).toEqual(["3", "1", "2", "4"]);
    expect(sortDocuments(documents, "expiry", "desc").map((entry) => entry.id)).toEqual(["2", "1", "3", "4"]);
  });

  it("computes stats and overview lists", () => {
    expect(vaultStats(documents, TODAY)).toEqual({ total: 4, peopleCovered: 2, expiring30: 2, expired: 1, pending: 1 });
    expect(recentUploads(documents, 2).map((entry) => entry.id)).toEqual(["4", "2"]);
    expect(expiringSoon(documents, TODAY).map((entry) => entry.id)).toEqual(["1", "2"]);
  });

  it("prunes selection to visible documents", () => {
    expect([...pruneSelection(new Set(["1", "9"]), documents)]).toEqual(["1"]);
  });
});

describe("large viewer", () => {
  it("clamps and snaps zoom", () => {
    expect(zoomBy(1, 0.25)).toBe(1.25);
    expect(zoomBy(ZOOM_MAX, 0.25)).toBe(ZOOM_MAX);
    expect(zoomBy(ZOOM_MIN, -0.25)).toBe(ZOOM_MIN);
    expect(zoomBy(1.1, 0.25)).toBe(1.25);
  });
  it("rotates in quarter turns", () => {
    expect(nextRotation(0)).toBe(90);
    expect(nextRotation(270)).toBe(0);
  });
  it("builds PDF fragments", () => {
    expect(pdfFragment(2, "width", 1)).toBe("#page=2&view=FitH");
    expect(pdfFragment(0, "page", 1)).toBe("#page=1&view=Fit");
    expect(pdfFragment(3, "custom", 1.5)).toBe("#page=3&zoom=150");
  });
});
