import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ sqlClient: { query: vi.fn() } }));
vi.mock("@/server/organization/active-entity", () => ({ activeCompanyScope: vi.fn() }));
vi.mock("@/server/ops-modules/records", () => ({ listRecords: vi.fn() }));
vi.mock("@/server/platform/access", () => ({ enforce: vi.fn(), tenantTx: vi.fn() }));

import { REPORT_CATALOG } from "@/lib/ai/report-catalog";
import { chooseMeasures, dimensionSql, isReportTool, REPORT_DIMENSIONS, REPORT_SUBJECTS, reportWindow, resolveRegister, SUBJECTS, summarise } from "./report-tools";

describe("report tools", () => {
  it("recognises_only_the_report_tools", () => {
    expect(isReportTool("custom_report")).toBe(true);
    expect(isReportTool("query_module_records")).toBe(true);
    expect(isReportTool("payslip_list")).toBe(false);
  });

  it("builds_a_window_and_the_equal_window_before_it", () => {
    expect(reportWindow("2026-12-10", { months: 6 })).toEqual({ from: "2026-06-11", to: "2026-12-10", previousFrom: "2025-12-10", previousTo: "2026-06-10" });
    expect(reportWindow("2026-12-10", { from: "2026-10-01", to: "2026-10-31" })).toEqual({ from: "2026-10-01", to: "2026-10-31", previousFrom: "2026-08-31", previousTo: "2026-09-30" });
  });

  it("never_reports_past_today_and_ignores_a_start_after_the_end", () => {
    const window = reportWindow("2026-12-10", { from: "2027-01-01", to: "2027-02-01", months: 1 });
    expect(window.to).toBe("2026-12-10");
    expect(window.from).toBe("2026-11-11");
  });

  it("summarises_total_change_and_extremes", () => {
    const summary = summarise("Headcount", [{ group: "Finance", value: 10 }, { group: "Operations", value: 30 }, { group: "HR", value: 5 }], 45, 40);
    expect(summary).toEqual({ measure: "Headcount", total: 45, previousTotal: 40, changePercent: 12.5, groups: 3, highest: { group: "Operations", value: 30 }, lowest: { group: "HR", value: 5 } });
  });

  it("gives_no_change_figure_without_a_previous_period", () => {
    expect(summarise("Headcount", [{ group: "Finance", value: 10 }], 10, null).changePercent).toBeNull();
    expect(summarise("Headcount", [{ group: "Finance", value: 10 }], 10, 0).changePercent).toBeNull();
    expect(summarise("Headcount", [{ group: "Finance", value: 10 }], 10, 0).lowest).toBeNull();
  });

  it("has_a_grouping_expression_for_every_subject_and_dimension", () => {
    for (const subject of REPORT_SUBJECTS) {
      expect(SUBJECTS[subject].measures.length).toBeGreaterThan(0);
      for (const dimension of REPORT_DIMENSIONS) expect(dimensionSql(subject, dimension).length).toBeGreaterThan(10);
    }
    expect(dimensionSql("payroll", "parent_entity")).toContain("parent_legal_entity_id");
    expect(dimensionSql("workforce", "project")).toContain("metadata->'project'");
    expect(dimensionSql("recruitment", "department")).toContain("q.department_id");
  });

  it("resolves_a_register_by_id_or_by_name", () => {
    const modules = [{ id: "gate_passes", title: "Gate pass register" }, { id: "helpdesk_ticket", title: "Helpdesk ticket" }];
    expect(resolveRegister("gate_passes", modules)?.id).toBe("gate_passes");
    expect(resolveRegister("Helpdesk ticket", modules)?.id).toBe("helpdesk_ticket");
    expect(resolveRegister("gate pass", modules)?.id).toBe("gate_passes");
    expect(resolveRegister("canteen menu", modules)).toBeNull();
  });

  it("keeps_the_catalogue_and_the_sql_in_step", () => {
    for (const subject of REPORT_SUBJECTS) {
      expect(SUBJECTS[subject].measures.map(({ key, label, kind }) => ({ key, label, kind }))).toEqual(REPORT_CATALOG[subject].measures);
      expect(SUBJECTS[subject].dimensions).toEqual(REPORT_CATALOG[subject].dimensions);
      expect(SUBJECTS[subject].title).toBe(REPORT_CATALOG[subject].title);
      expect(SUBJECTS[subject].origin).toBe(REPORT_CATALOG[subject].origin);
    }
    expect(isReportTool("report_options")).toBe(true);
  });

  it("chooses_figures_by_key_or_label_and_reports_unknown_ones", () => {
    const available = SUBJECTS.payroll.measures;
    expect(chooseMeasures(available, undefined).chosen).toHaveLength(available.length);
    const picked = chooseMeasures(available, ["Net pay", "gross", "bonus pool"]);
    expect(picked.chosen.map((m) => m.key)).toEqual(["gross", "net"]);
    expect(picked.unknown).toEqual(["bonus pool"]);
    expect(chooseMeasures(available, ["nothing here"]).chosen).toHaveLength(available.length);
  });
});
