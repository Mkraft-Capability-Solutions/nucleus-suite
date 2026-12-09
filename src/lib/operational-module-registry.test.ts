import { describe, expect, it } from "vitest";
import { getOperationalModule, getOperationalModules } from "./operational-module-registry";

type RegistryModule = { id?: unknown; formId?: string; screenId?: string; [field: string]: unknown };

/** The original linear lookup (first module matching any rule, in registry order): the reference behaviour. */
function linearLookup(id: string): RegistryModule | undefined {
  const cleanId = id.toLowerCase().replace(/-/g, "_");
  return (getOperationalModules() as RegistryModule[]).find((item) =>
    item.id === id ||
    item.id === cleanId ||
    item.formId?.toLowerCase() === id.toLowerCase() ||
    item.formId?.toLowerCase().replace(/-/g, "_") === cleanId ||
    item.screenId?.toLowerCase() === id.toLowerCase() ||
    item.screenId?.toLowerCase().replace(/-/g, "_") === cleanId,
  );
}

describe("getOperationalModule", () => {
  const modules = getOperationalModules() as RegistryModule[];
  const keys = modules.flatMap((item) => [item.id, item.formId, item.screenId].filter((key): key is string => typeof key === "string"));

  it("finds the same module as the linear lookup for every id, form id and screen id spelling", () => {
    expect(keys.length).toBeGreaterThan(0);
    const spellings = keys.flatMap((key) => [key, key.toUpperCase(), key.replace(/_/g, "-"), key.replace(/-/g, "_")]);
    for (const id of [...spellings, "synthetic-unknown-module", "dashboard"]) {
      expect(getOperationalModule(id)).toEqual(linearLookup(id));
    }
  });

  it("gives every caller its own copy", () => {
    const first = getOperationalModule(keys[0]) as RegistryModule;
    first.synthetic = "changed";
    expect(getOperationalModule(keys[0])).not.toHaveProperty("synthetic");
  });

  it("returns undefined for an empty or non-string id", () => {
    expect(getOperationalModule("")).toBeUndefined();
    expect(getOperationalModule(undefined)).toBeUndefined();
    expect(getOperationalModule(42)).toBeUndefined();
  });
});
