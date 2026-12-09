import { demoOptionsSchema } from "@/server/demo-data/options";
import { SUPPORTED_COUNTRIES } from "@/server/demo-data/names";
import { describe, expect, it } from "vitest";
import { ALL_COMPANIES_CONFIRMATION, buildCleanupRequest, buildOptions, COUNTRY_CODES, mapServerErrors, buildSeedRequest, confirmationPhrase, initialWizardState, isScopeComplete, logoError, toggle, validateAll, validateStep, type WizardState } from "./options";

const base = (patch: Partial<WizardState> = {}): WizardState => ({ ...initialWizardState(["people", "payroll"], "2026-11-24"), tenantSlug: "acme", ...patch });

describe("validateStep", () => {
  it("accepts the defaults once a tenant is chosen", () => {
    expect(validateAll(base())).toEqual([]);
  });
  it("requires tenant, countries and a new entity name", () => {
    const errors = validateStep(1, base({ tenantSlug: "", countries: [], entityMode: "new", entityName: " " }));
    expect(errors.map((e) => e.field)).toEqual(["tenantSlug", "countries", "entityName"]);
  });
  it("checks headcount bounds, percents and date order", () => {
    const fields = validateStep(2, base({ headcount: "0", femalePercent: "120", joiningFrom: "2026-01-02", joiningTo: "2025-01-01", historyMonths: "1.5" })).map((e) => e.field);
    expect(fields).toEqual(["headcount", "femalePercent", "joiningTo", "historyMonths"]);
  });
  it("requires department shares to total 100", () => {
    expect(validateStep(2, base({ departments: [{ name: "Ops", percent: "60" }, { name: "Sales", percent: "30" }] }))[0]?.key).toBe("err_department_total");
    expect(validateStep(2, base({ departments: [{ name: "Ops", percent: "60" }, { name: "Sales", percent: "40" }] }))).toEqual([]);
    expect(validateStep(2, base({ departments: [{ name: "", percent: "100" }] }))[0]?.key).toBe("err_department_row");
  });
  it("validates multi-currency settings and manual rates", () => {
    expect(validateStep(3, base({ multiCurrency: true, currencies: ["INR"] }))[0]?.key).toBe("err_currencies");
    const manual = validateStep(3, base({ multiCurrency: true, currencies: ["INR", "USD"], fxSource: "manual", manualRates: { INR: "1" } }));
    expect(manual).toEqual([{ field: "rate_USD", key: "err_rate", params: { currency: "USD" } }]);
  });
  it("requires one module", () => {
    expect(validateStep(4, base({ modules: [] }))[0]?.key).toBe("err_modules");
  });
});

describe("buildOptions", () => {
  it("converts percents to shares and omits optional fields", () => {
    const options = buildOptions(base({ femalePercent: "45", expatPercent: "5" }), true);
    expect(options.genderRatio).toBe(0.45);
    expect(options.expatShare).toBe(0.05);
    expect(options.headcount).toBe(100);
    expect(options.legalEntity).toBe("auto");
    expect(options.departmentMix).toBeUndefined();
    expect(options.logo).toBeUndefined();
    expect(options.multiCurrency.enabled).toBe(false);
    expect(options.dryRun).toBe(true);
  });
  it("includes entity, departments, manual rates and logo", () => {
    const options = buildOptions(base({ entityMode: "new", entityName: " Acme GmbH ", departments: [{ name: " Ops ", percent: "100" }], multiCurrency: true, currencies: ["INR", "EUR"], fxSource: "manual", manualRates: { INR: "1", EUR: "92.5" }, splitPayPercent: "10", logo: "data:image/png;base64,AA" }), false);
    expect(options.legalEntity).toBe("auto");
    expect(options.newLegalEntityName).toBe("Acme GmbH");
    expect(options.departmentMix).toEqual({ Ops: 1 });
    expect(options.multiCurrency).toEqual({ enabled: true, currencies: ["INR", "EUR"], assignment: "entity", splitPayShare: 0.1, fxSource: "manual", manualRates: { INR: 1, EUR: 92.5 } });
    expect(options.logo).toContain("data:image/png");
  });
  it("builds a seed request", () => {
    const request = buildSeedRequest(base(), true);
    expect(request.mode).toBe("seed");
    expect(request.scope).toEqual({ kind: "tenant", tenantSlug: "acme" });
  });
});

describe("cleanup scope", () => {
  it("uses ALL for all companies and the slug otherwise", () => {
    expect(confirmationPhrase({ kind: "all" })).toBe(ALL_COMPANIES_CONFIRMATION);
    expect(confirmationPhrase({ kind: "tenant", tenantSlug: "acme" })).toBe("acme");
    expect(confirmationPhrase({ kind: "legal_entity", tenantSlug: "acme", legalEntityId: "e1" })).toBe("acme");
  });
  it("knows when a scope is complete", () => {
    expect(isScopeComplete({ kind: "tenant", tenantSlug: "" })).toBe(false);
    expect(isScopeComplete({ kind: "legal_entity", tenantSlug: "acme", legalEntityId: " " })).toBe(false);
    expect(isScopeComplete({ kind: "all" })).toBe(true);
  });
  it("sends confirm only on the real run", () => {
    const scope = { kind: "legal_entity", tenantSlug: "acme", legalEntityId: " e1 " } as const;
    const dry = buildCleanupRequest("clean-transactional", scope, true, "acme");
    expect(dry.confirm).toBeUndefined();
    expect(dry.scope).toEqual({ kind: "legal_entity", tenantSlug: "acme", legalEntityId: "e1" });
    const real = buildCleanupRequest("clean-demo", { kind: "all" }, false, "ALL");
    expect(real.confirm).toBe("ALL");
    expect(real.dryRun).toBe(false);
  });
});

const ENTITY_ID = "6f1c1c1e-3b0a-4c1d-8f5e-0a1b2c3d4e5f";

describe("wire contract with the server schema", () => {
  const seedCases: Array<[string, Partial<WizardState>]> = [
    ["defaults with a chosen tenant", {}],
    ["multi-currency on", { multiCurrency: true, currencies: ["INR", "USD"], splitPayPercent: "10" }],
    ["multi-currency with manual rates", { multiCurrency: true, currencies: ["INR", "USD"], fxSource: "manual", manualRates: { INR: "1", USD: "83.2" } }],
    ["new legal entity", { entityMode: "new", entityName: "Acme Labs" }],
    ["an existing legal entity id", { entityMode: "existing", entityId: ENTITY_ID }],
    ["department mix and logo", { departments: [{ name: "Ops", percent: "100" }], logo: "data:image/png;base64,AA" }],
  ];
  it.each(seedCases)("seed request passes demoOptionsSchema: %s", (_name, patch) => {
    for (const dryRun of [true, false]) {
      const parsed = demoOptionsSchema.safeParse(buildSeedRequest(base(patch), dryRun));
      expect(parsed.error?.issues ?? []).toEqual([]);
      expect(parsed.success).toBe(true);
    }
  });
  it("carries the chosen entity, tenant and new entity name through the schema", () => {
    expect(demoOptionsSchema.parse(buildSeedRequest(base({ entityMode: "existing", entityId: ENTITY_ID }), true)).legalEntity).toBe(ENTITY_ID);
    const created = demoOptionsSchema.parse(buildSeedRequest(base({ entityMode: "new", entityName: " Acme Labs " }), true));
    expect(created.newLegalEntityName).toBe("Acme Labs");
    expect(created.scope).toEqual({ kind: "tenant", tenantSlug: "acme" });
  });
  it("offers only countries the server supports", () => {
    expect(COUNTRY_CODES.map((c) => c.toLowerCase()).filter((c) => !SUPPORTED_COUNTRIES.includes(c))).toEqual([]);
  });
  it.each(["clean-demo", "clean-transactional"] as const)("%s requests pass demoOptionsSchema", (mode) => {
    const scopes = [{ kind: "tenant", tenantSlug: "acme" }, { kind: "legal_entity", tenantSlug: "acme", legalEntityId: ENTITY_ID }, { kind: "all" }] as const;
    for (const scope of scopes) {
      expect(demoOptionsSchema.safeParse(buildCleanupRequest(mode, scope, true, "")).success).toBe(true);
      expect(demoOptionsSchema.safeParse(buildCleanupRequest(mode, scope, false, scope.kind === "all" ? "ALL" : "acme")).success).toBe(true);
    }
  });
});

describe("mapServerErrors", () => {
  it("maps dotted server paths onto wizard steps and fields", () => {
    const mapped = mapServerErrors([
      { field: "multiCurrency.manualRates.USD", issue: "Manual rate missing." },
      { field: "joiningDateRange", issue: "from must not be after to" },
      { field: "countries.0", issue: "Invalid" },
      { field: "headcount", issue: "too_large" },
      { field: "unknown.path", issue: "x" },
    ]);
    expect(mapped.map((e) => [e.step, e.field, e.key])).toEqual([
      [1, "countries", "err_countries"],
      [2, "joiningFrom", "err_date"],
      [2, "headcount", "err_headcount_too_large"],
      [3, "rate_USD", "err_rate"],
    ]);
  });
  it("returns nothing when no path is recognised", () => {
    expect(mapServerErrors([{ field: "mode", issue: "x" }])).toEqual([]);
  });
});

describe("helpers", () => {
  it("toggles list membership", () => {
    expect(toggle(["a"], "b", true)).toEqual(["a", "b"]);
    expect(toggle(["a", "b"], "a", false)).toEqual(["b"]);
    expect(toggle(["a"], "a", true)).toEqual(["a"]);
  });
  it("validates logo type and size", () => {
    expect(logoError({ type: "image/gif", size: 10 })).toBe("err_logo_type");
    expect(logoError({ type: "image/png", size: 600 * 1024 })).toBe("err_logo_size");
    expect(logoError({ type: "image/svg+xml", size: 1024 })).toBeNull();
  });
});
