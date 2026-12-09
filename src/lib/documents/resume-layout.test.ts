import { describe, expect, it } from "vitest";
import { emptyIdentity } from "./company-header";
import { renderResumePdf } from "./resume-layout";

describe("resume layout", () => {
  it("renders_a_one_page_pdf_with_the_people_record", () => {
    const bytes = renderResumePdf({
      identity: emptyIdentity("Example Industries Pvt. Ltd."), name: "Asha Rao", headline: "Analyst · Finance",
      summary: "Analyst in Finance.", contact: ["asha.rao@example.com"], personal: [{ label: "Nationality", value: "India" }],
      experience: [{ from: "Jan 2024", to: null, employer: "Example Industries Pvt. Ltd.", designation: "Analyst", detail: "Finance" }],
      education: [{ degree: "BCom", institute: "Example College", year: "2020", highest: true }], generatedOn: "1 Jan 2026",
    });
    const text = Buffer.from(bytes).toString("latin1");
    expect(text.startsWith("%PDF")).toBe(true);
    expect(text).toContain("Asha Rao");
    expect(text.match(/\/Type \/Page\b/g)?.length).toBe(1);
  });
});
