import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CalendarRange, Sun, Sunset } from "lucide-react";
import { ChoiceCards, DialogBody, DialogFrame, FootStatus, Meter, PersonChip, Segmented, WizardRail, initials } from "./index";

const noop = () => undefined;

describe("DialogFrame", () => {
  it("renders a labelled form with a close button, the footer sentence and the actions", () => {
    const html = renderToStaticMarkup(h(DialogFrame, {
      titleId: "demo-title", title: "Apply", subtitle: "Sub", icon: CalendarRange, onClose: noop, closeLabel: "Close",
      onSubmit: noop, status: { tone: "ready", text: "Ready to go" }, actions: h("button", { type: "submit" }, "Submit"),
      children: h(DialogBody, { children: h("p", null, "Body") }),
    }));
    expect(html).toMatch(/^<form[^>]*novalidate/i);
    expect(html).toContain('<h2 id="demo-title"');
    expect(html).toContain('aria-label="Close"');
    expect(html).toContain('role="status"');
    expect(html).toContain("Ready to go");
    expect(html).toContain("Submit");
  });

  it("renders a div shell for read-only popups and leaves the footer out when there is nothing to show", () => {
    const html = renderToStaticMarkup(h(DialogFrame, { as: "div", titleId: "t", title: "View", icon: CalendarRange, onClose: noop, closeLabel: "Close", children: "x" }));
    expect(html.startsWith("<div")).toBe(true);
    expect(html).not.toContain("<footer");
  });
});

describe("DialogBody", () => {
  it("adds the labelled summary column and the after part only when an aside is given", () => {
    const plain = renderToStaticMarkup(h(DialogBody, { after: h("p", null, "Notes"), children: "Main" }));
    expect(plain).not.toContain("<aside");
    expect(plain).toContain("Notes");
    const split = renderToStaticMarkup(h(DialogBody, { aside: "Summary", asideLabel: "Leave summary", after: "Notes", children: "Main" }));
    expect(split).toContain('data-split="true"');
    expect(split).toContain('data-after="true"');
    expect(split).toContain('<aside class="');
    expect(split).toContain('aria-label="Leave summary"');
  });
});

describe("ChoiceCards", () => {
  it("is a labelled radio group with the selected option checked and the first radio addressable", () => {
    const html = renderToStaticMarkup(h(ChoiceCards<"a" | "b">, {
      name: "kind", labelledBy: "kind-head", firstId: "kind-first", value: "b", onChange: noop,
      options: [{ value: "a", label: "Alpha", icon: Sun }, { value: "b", label: "Beta", description: "Second", disabled: false }],
    }));
    expect(html).toContain('role="radiogroup"');
    expect(html).toContain('aria-labelledby="kind-head"');
    expect(html).toMatch(/id="kind-first"[^>]*value="a"/);
    expect(html).toMatch(/<input[^>]*value="b"[^>]*checked=""|<input[^>]*checked=""[^>]*value="b"/);
    expect(html).toContain("Second");
  });
});

describe("Segmented", () => {
  it("renders a fieldset with a legend and disabled options", () => {
    const html = renderToStaticMarkup(h(Segmented<"full" | "half">, {
      name: "span", legend: "Duration", value: "full", onChange: noop,
      options: [{ value: "full", label: "Full day", icon: Sun }, { value: "half", label: "Half day", icon: Sunset, disabled: true }],
    }));
    expect(html).toContain("<fieldset");
    expect(html).toContain("Duration</legend>");
    expect(html).toMatch(/<input[^>]*value="full"[^>]*checked=""|<input[^>]*checked=""[^>]*value="full"/);
    expect(html).toMatch(/<input[^>]*disabled=""[^>]*value="half"|<input[^>]*value="half"[^>]*disabled=""/);
  });
});

describe("PersonChip and initials", () => {
  it("shows initials, the name and a joined meta line, skipping empty parts", () => {
    const html = renderToStaticMarkup(h(PersonChip, { label: "Employee", name: "asha mehta rao", meta: ["E-104", null, "Finance"], locale: "en" }));
    expect(html).toContain(">AR<");
    expect(html).toContain("E-104 · Finance");
  });

  it("shows the missing text when there is no person and the loading text while loading", () => {
    expect(renderToStaticMarkup(h(PersonChip, { label: "Employee", name: null, missingText: "Not linked" }))).toContain("Not linked");
    expect(renderToStaticMarkup(h(PersonChip, { label: "Employee", name: null, loading: true, loadingText: "Loading" }))).toContain("Loading");
    expect(initials("  ")).toBe("");
  });
});

describe("FootStatus, Meter and WizardRail", () => {
  it("announces a failure as an alert", () => {
    expect(renderToStaticMarkup(h(FootStatus, { tone: "failed", text: "Could not save" }))).toContain('role="alert"');
  });

  it("clamps the meter and exposes its value", () => {
    const html = renderToStaticMarkup(h(Meter, { value: 1.5, label: "Used", valueText: "150%" }));
    expect(html).toContain('aria-valuenow="100"');
    expect(html).toContain('aria-valuetext="150%"');
    expect(html).toContain("--fill:1");
  });

  it("marks the current step and keeps future steps out of reach", () => {
    const html = renderToStaticMarkup(h(WizardRail, {
      label: "Steps", onStep: noop, stepLabel: (index: number, step: { label: string }) => `Step ${index + 1}: ${step.label}`,
      steps: [{ id: "a", label: "Details", state: "done" }, { id: "b", label: "Review", state: "current" }, { id: "c", label: "Send", state: "todo" }],
    }));
    expect(html).toContain('aria-current="step"');
    expect(html).toMatch(/disabled=""[^>]*aria-label="Step 3: Send"|aria-label="Step 3: Send"[^>]*disabled=""/);
  });
});
