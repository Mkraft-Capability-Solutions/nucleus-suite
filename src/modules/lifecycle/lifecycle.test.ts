import { describe, expect, it } from "vitest";
import { getMessagesForLocale, translate } from "@/lib/i18n";
import { templateSteps } from "@/server/lifecycle/service";
import { groupCases, type ClearanceItem } from "./data";
import {
  daysUntil, exitState, isOpenJoiner, joinerState, monthBounds, progress, taskKey, validateExit, validateTemplateDetails, validateTemplateSteps, withUniqueKeys,
} from "./format";

const item = (patch: Partial<ClearanceItem>): ClearanceItem => ({
  id: "i", case_id: "c1", leaver_code: "TG1", leaver_name: "A", owner_code: "it", owner_name: null, item_name: "IT assets", blocking: false,
  cleared_on: null, recovery_amount_minor: null, recovery_description: null, waive_reason: null, status: "open", last_working_day: "2026-12-07",
  resigned_on: "2026-11-07", ff_state: null, case_status: "clearance_active", ...patch,
});

describe("joiners", () => {
  it("is ready once every required step is done", () => {
    const tasks = [{ required: true, status: "done" }, { required: false, status: "pending" }];
    expect(joinerState({ status: "active", total: 2, done: 1, tasks }).key).toBe("ready");
    expect(joinerState({ status: "active", total: 2, done: 0, tasks: [{ required: true, status: "pending" }, { required: true, status: "pending" }] }).key).toBe("not_started");
    expect(joinerState({ status: "active", total: 2, done: 1, tasks: [{ required: true, status: "done" }, { required: true, status: "pending" }] }).key).toBe("in_progress");
    expect(joinerState({ status: "active", total: 0, done: 0, tasks: [] }).key).toBe("no_steps");
    expect(joinerState({ status: "completed", total: 0, done: 0, tasks: [] }).key).toBe("completed");
    expect(isOpenJoiner({ status: "completed", total: 0, done: 0, tasks: [] })).toBe(false);
    expect(isOpenJoiner({ status: "active", total: 1, done: 0, tasks: [{ required: true, status: "pending" }] })).toBe(true);
    expect(progress({ total: 7, done: 5 })).toBe(71);
  });

  it("starts onboarding from the template's own steps", () => {
    expect(templateSteps([{ code: "T1", title: "Sign the offer" }, { key: "it", title: "Laptop", required: false, owner: "it" }, { title: "" }])).toEqual([
      { key: "T1", title: "Sign the offer", required: true, owner: "hr" },
      { key: "it", title: "Laptop", required: false, owner: "it" },
    ]);
    expect(templateSteps(null).length).toBeGreaterThan(0);
    expect(taskKey("Laptop and access card")).toBe("laptop-and-access-card");
  });
});

describe("exits", () => {
  it("groups clearance items by case and counts what is settled", () => {
    const cases = groupCases([item({ id: "a" }), item({ id: "b", status: "cleared" }), item({ id: "c", status: "waived", blocking: true }), item({ id: "d", blocking: true }), item({ id: "e", case_id: "c2", status: "cleared", case_status: "settled" })]);
    expect(cases).toHaveLength(2);
    const first = cases.find((entry) => entry.caseId === "c1")!;
    expect(first).toMatchObject({ settled: 2, blockingOpen: 1, settledCase: false });
    expect(cases.find((entry) => entry.caseId === "c2")!.settledCase).toBe(true);
  });

  it("allows settlement only when every item is cleared or waived", () => {
    expect(exitState({ settledCase: false, items: 3, settled: 3, blockingOpen: 0 }).canSettle).toBe(true);
    expect(exitState({ settledCase: false, items: 3, settled: 2, blockingOpen: 1 })).toMatchObject({ canSettle: false, key: "pending" });
    expect(exitState({ settledCase: true, items: 3, settled: 3, blockingOpen: 0 })).toMatchObject({ canSettle: false, key: "settled" });
    expect(daysUntil("2026-12-07", "2026-11-23")).toBe(14);
    expect(daysUntil(null)).toBeNull();
  });
});

describe("forms", () => {
  it("returns locale keys for missing exit fields", () => {
    expect(validateExit({ employeeId: "", lastWorkingDate: "", reason: " " })).toEqual({ employee: "err_employee", date: "err_last_day", reason: "err_reason" });
    expect(validateExit({ employeeId: "e", lastWorkingDate: "2026-12-01", reason: "Resigned" })).toEqual({});
  });

  it("validates the checklist editor step by step", () => {
    expect(validateTemplateDetails({ code: "", name: "" }, true)).toEqual({ code: "err_code", name: "err_name" });
    expect(validateTemplateDetails({ code: "", name: "Plant" }, false)).toEqual({});
    expect(validateTemplateSteps([])).toEqual({ tasks: "err_no_steps" });
    expect(validateTemplateSteps([{ title: " " }])).toEqual({ tasks: "err_step_title" });
    expect(validateTemplateSteps([{ title: "Badge" }])).toEqual({});
  });

  it("gives every step a unique key", () => {
    const keyed = withUniqueKeys([{ key: "", title: "Laptop" }, { key: "", title: "Laptop " }, { key: "x", title: "Badge" }]);
    expect(keyed.map((task) => task.key)).toEqual(["laptop", "laptop-2", "x"]);
  });

  it("bounds the current month", () => {
    expect(monthBounds(new Date(2026, 1, 10))).toEqual({ from: "2026-02-01", to: "2026-02-28" });
  });
});

describe("lifecycle locale keys", () => {
  const namespaces = ["Common", "Workspace", "Joiners", "Exits", "Templates", "Forms"].map((name) => `modules.Lifecycle.${name}`);
  const params = { count: 3, days: 30, min: 20, max: 500, n: 1, label: "L", checklist: "K", done: 1, total: 2, name: "A", code: "C", date: "D", number: 1, item: "I", reason: "R", text: "T", template: "T", organisation: "O", designation: "D", resigned: "D" };

  it("has the same keys and placeholders in every locale and formats without error", () => {
    const english = getMessagesForLocale("en");
    for (const locale of ["hi", "mr", "ta", "te", "bn", "es", "fr", "de", "ja", "ar"]) {
      const messages = getMessagesForLocale(locale);
      for (const namespace of namespaces) {
        for (const [key, source] of Object.entries(english[namespace] as Record<string, string>)) {
          const text = (messages[namespace] as Record<string, string> | undefined)?.[key];
          expect(text, `${locale} ${namespace}.${key}`).toBeTypeOf("string");
          const names = (value: string) => [...new Set([...value.matchAll(/(?<!(?:zero|one|two|few|many|other|=\d+)\s?)\{(\w+)[,}]/g)].map((match) => match[1]))].sort().join();
          expect(names(text as string), `${locale} ${namespace}.${key} placeholders`).toBe(names(source));
          expect(translate(messages, namespace, key, params), `${locale} ${namespace}.${key}`).not.toMatch(/\{\w+/);
        }
      }
    }
  });
});
