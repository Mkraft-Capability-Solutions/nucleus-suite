import { describe, expect, it } from "vitest";
import { extractResume } from "@/lib/resume/extract";
import { initialRows, initialValues } from "./fields";
import { applyResume } from "./resumeMap";

const TODAY = "2026-12-09";
const TEXT = `Priya Nair
priya.nair.test@example.org
9123456780
Chennai, Tamil Nadu 600042
Experience
Senior Analyst at Deloitte (Mar 2019 – Present)
Education
MBA, Indian Institute of Management Kozhikode, 2016
DOB: 3rd March 1993
Sex: F`;

describe("applyResume", () => {
  it("fills fields across steps and rows, and marks them", () => {
    const out = applyResume(initialValues(TODAY), initialRows(), extractResume(TEXT, TODAY), TODAY);
    expect(out.values).toMatchObject({ firstName: "Priya", lastName: "Nair", personalEmail: "priya.nair.test@example.org", mobile: "9123456780", gender: "female", dateOfBirth: "1993-03-03", presentState: "tamil_nadu", presentCity: "Chennai", presentPin: "600042", presentCountry: "india", designation: "Senior Analyst" });
    expect(out.filled).toEqual(expect.arrayContaining(["firstName", "dateOfBirth", "presentPin"]));
    expect(out.rows.experience[0]).toMatchObject({ employer: "Deloitte", designation: "Senior Analyst", fromDate: "2019-03-01" });
    expect(out.rows.education[0]).toMatchObject({ degree: "MBA", level: "post_graduate", passingYear: "2016", isHighest: true });
    expect(out.rowsAdded).toEqual({ education: 1, experience: 1 });
  });

  it("never overwrites typed values and reports them as conflicts", () => {
    const values = { ...initialValues(TODAY), firstName: "Priyanka", personalEmail: "priya.nair.test@example.org" };
    const out = applyResume(values, initialRows(), extractResume(TEXT, TODAY), TODAY);
    expect(out.values.firstName).toBe("Priyanka");
    expect(out.conflicts).toEqual([{ key: "firstName", current: "Priyanka", proposed: "Priya" }]);
    expect(out.filled).not.toContain("firstName");
  });

  it("does not duplicate rows when applied twice", () => {
    const found = extractResume(TEXT, TODAY);
    const once = applyResume(initialValues(TODAY), initialRows(), found, TODAY);
    const twice = applyResume(once.values, once.rows, found, TODAY);
    expect(twice.rows.education).toHaveLength(1);
    expect(twice.rows.experience).toHaveLength(1);
  });
});
