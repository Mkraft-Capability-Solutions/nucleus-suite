import { describe, expect, it } from "vitest";
import { dynamicProgress, initialDynamicValues, optionsOf, submitValues, validateDynamic } from "./dynamic-form-values";
import type { FormSchemaSpec } from "./types";

const schema: FormSchemaSpec = {
  formId: "f", title: "T",
  sections: [{ id: "s", title: "S", fields: [
    { key: "name", label: "Name", type: "text", required: true },
    { key: "mail", label: "Mail", type: "email" },
    { key: "amount", label: "Amount", type: "currency", min: 1, max: 10 },
    { key: "active", label: "Active", type: "switch" },
    { key: "tags", label: "Tags", type: "multi-select", options: [{ value: "a", label: "a" }, { value: "b", label: "Bee" }, { value: "a", label: "a" }] },
  ] }],
};

describe("dynamic form values", () => {
  it("seeds defaults per type and keeps given initial values", () => {
    expect(initialDynamicValues(schema, { name: "Ann" })).toEqual({ name: "Ann", mail: "", amount: "", active: false, tags: [] });
  });

  it("flags required, email and numeric range issues", () => {
    expect(validateDynamic(schema, { name: "", mail: "x", amount: "20", active: false, tags: [] })).toEqual({ name: "required", mail: "email", amount: "max" });
    expect(validateDynamic(schema, { name: "A", mail: "a@b.co", amount: "5", active: true, tags: [] })).toEqual({});
  });

  it("deduplicates options and submits numbers as numbers", () => {
    expect(optionsOf(schema.sections[0]!.fields[4]!, () => []).map((o) => o.value)).toEqual(["a", "b"]);
    expect(submitValues(schema, { amount: "5" }).amount).toBe(5);
  });

  it("shows option labels in the summary", () => {
    const items = dynamicProgress(schema, { name: "A", tags: ["b"], active: true }, {}, () => [], "Yes");
    expect(items.find((i) => i.key === "tags")?.display).toBe("Bee");
    expect(items.find((i) => i.key === "active")?.display).toBe("Yes");
  });
});
