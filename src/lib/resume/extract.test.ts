import { describe, expect, it } from "vitest";
import { extractResume, parseFullDate, parseMonthYear } from "./extract";

const TODAY = "2026-12-09";

// Synthetic resumes only: no real person, every identifier is a made-up test pattern.
const CLASSIC = `RAHUL KUMAR SHARMA
Senior Software Engineer
Email: rahul.sharma.test@example.com | Phone: +91 98765 43210 | linkedin.com/in/rahul-sharma-test | github.com/rahulsharma-test
Address: Flat 402, Green Park Apartments, Koramangala, Bengaluru, Karnataka - 560034, India

PROFESSIONAL SUMMARY
Backend engineer with 7+ years of experience building payment systems.

WORK EXPERIENCE
Infosys Limited | Senior Software Engineer | Jan 2021 - Present
• Led a team of five engineers.
Tata Consultancy Services | Software Engineer | Jun 2017 - Dec 2020
• Built microservices.

EDUCATION
B.Tech in Computer Science, National Institute of Technology Trichy, 2017, CGPA 8.4/10
12th, Kendriya Vidyalaya, CBSE, 2013, 92%

SKILLS
Java, Spring Boot, PostgreSQL, Kafka, AWS

LANGUAGES
English, Hindi, Kannada

PERSONAL DETAILS
Date of Birth: 14/05/1995
Gender: Male
Marital Status: Married
Father's Name: Suresh Kumar Sharma
Nationality: Indian
PAN: ABCDE1234F
Notice Period: 60 days
Current CTC: 18 LPA
Expected CTC: 24 LPA`;

const SAMPLE_STYLE = `Priya Nair
priya.nair.test@example.org
9123456780
Chennai, Tamil Nadu 600042

Experience
Senior Analyst at Deloitte (Mar 2019 – Present)
Analyst at Accenture Solutions Pvt Ltd (Jul 2016 – Feb 2019)

Education
MBA, Indian Institute of Management Kozhikode, 2016
B.Com, Loyola College, 2014, 78%

Skills: Excel, SQL, Power BI, Financial modelling
Languages Known: English (Fluent), Tamil (Native), Malayalam
DOB: 3rd March 1993
Sex: F
Notice period: Immediate joiner`;

const TWO_LINE = `Curriculum Vitae
Name: Arjun Mehta
Mobile: 091-98200 11223  Alt: 8800112233
E-mail: arjun.mehta.test@example.net
Date of Birth: 22-11-1990
Permanent Address: 12 MG Road, Pune, Maharashtra 411001

EMPLOYMENT HISTORY
Wipro Technologies, Pune
Project Manager    04/2018 - till date
HCL Technologies
Technical Lead    2012 - 2018

ACADEMIC QUALIFICATIONS
Master of Computer Applications
University of Pune
2012    First Class
Diploma in Mechanical Engineering
Government Polytechnic Mumbai    2008

Aadhaar No: XXXX XXXX 4321
Total Experience: 12 years`;

const INTL = `Jane Doe
Product Designer
jane.doe.test@example.com · +1 (415) 555-0134 · San Francisco, United States

Experience
Product Designer, Figma Inc, 2020 - Present
UX Designer, Acme Corp, 2017 - 2020

Education
Bachelor of Fine Arts, Rhode Island School of Design, 2017`;

describe("extractResume", () => {
  it("reads a classic sectioned resume with pipes", () => {
    const r = extractResume(CLASSIC, TODAY);
    expect(r).toMatchObject({
      fullName: "Rahul Kumar Sharma", firstName: "Rahul", middleName: "Kumar", lastName: "Sharma",
      email: "rahul.sharma.test@example.com", mobileIn: "9876543210", phone: "+91 9876543210",
      dateOfBirth: "1995-05-14", gender: "male", maritalStatus: "married", fatherName: "Suresh Kumar Sharma", nationality: "Indian",
      pan: "ABCDE1234F", totalExperienceYears: "7", currentCompany: "Infosys Limited", currentDesignation: "Senior Software Engineer",
      noticePeriod: "60 days", currentCtc: "18 LPA", expectedCtc: "24 LPA",
    });
    expect(r.linkedin).toContain("linkedin.com/in/rahul-sharma-test");
    expect(r.github).toContain("github.com/rahulsharma-test");
    expect(r.address).toMatchObject({ city: "Bengaluru", state: "Karnataka", pincode: "560034", country: "India" });
    expect(r.address.line1).toContain("Koramangala");
    expect(r.experience).toEqual([
      { company: "Infosys Limited", title: "Senior Software Engineer", from: "2021-01-01", to: "", current: true },
      { company: "Tata Consultancy Services", title: "Software Engineer", from: "2017-06-01", to: "2020-12-01", current: false },
    ]);
    expect(r.education[0]).toMatchObject({ degree: "B.Tech in Computer Science", level: "graduate", year: "2017", score: "CGPA 8.4/10" });
    expect(r.education[0]!.institute).toContain("National Institute of Technology");
    expect(r.education[1]).toMatchObject({ degree: "12th", level: "12th_puc", year: "2013", score: "92%" });
    expect(r.skills).toEqual(["Java", "Spring Boot", "PostgreSQL", "Kafka", "AWS"]);
    expect(r.languages).toEqual(["English", "Hindi", "Kannada"]);
  });

  it("reads the plain pasted style: 'Title at Company (dates)', inline skills, ordinal DOB", () => {
    const r = extractResume(SAMPLE_STYLE, TODAY);
    expect(r).toMatchObject({ firstName: "Priya", lastName: "Nair", email: "priya.nair.test@example.org", mobileIn: "9123456780", dateOfBirth: "1993-03-03", gender: "female" });
    expect(r.address).toMatchObject({ city: "Chennai", state: "Tamil Nadu", pincode: "600042", country: "India" });
    expect(r.experience[0]).toMatchObject({ company: "Deloitte", title: "Senior Analyst", from: "2019-03-01", current: true });
    expect(r.experience[1]).toMatchObject({ company: "Accenture Solutions Pvt Ltd", title: "Analyst", from: "2016-07-01", to: "2019-02-01" });
    expect(r.education.map((e) => [e.degree, e.year, e.level])).toEqual([["MBA", "2016", "post_graduate"], ["B.Com", "2014", "graduate"]]);
    expect(r.education[0]!.institute).toBe("Indian Institute of Management Kozhikode");
    expect(r.education[1]!.score).toBe("78%");
    expect(r.skills).toEqual(["Excel", "SQL", "Power BI", "Financial modelling"]);
    expect(r.languages).toEqual(["English", "Tamil", "Malayalam"]);
    expect(r.noticePeriod).toBe("Immediate joiner");
    expect(r.totalExperienceYears).not.toBe("");
  });

  it("reads labelled two-line blocks, 0-prefixed phones and masked Aadhaar", () => {
    const r = extractResume(TWO_LINE, TODAY);
    expect(r).toMatchObject({ fullName: "Arjun Mehta", mobileIn: "9820011223", altMobileIn: "8800112233", dateOfBirth: "1990-11-22", totalExperienceYears: "12", aadhaar: "" });
    expect(r.aadhaarMasked).toContain("4321");
    expect(r.address).toMatchObject({ city: "Pune", state: "Maharashtra", pincode: "411001" });
    expect(r.experience[0]).toMatchObject({ company: "Wipro Technologies", title: "Project Manager", from: "2018-04-01", current: true });
    expect(r.experience[1]).toMatchObject({ company: "HCL Technologies", title: "Technical Lead", from: "2012-01-01", to: "2018-01-01" });
    expect(r.education[0]).toMatchObject({ level: "post_graduate", institute: "University of Pune", year: "2012", score: "First Class" });
    expect(r.education[1]).toMatchObject({ level: "diploma", year: "2008" });
    expect(r.education[1]!.institute).toContain("Government Polytechnic");
  });

  it("keeps international phones without forcing them into an Indian mobile", () => {
    const r = extractResume(INTL, TODAY);
    expect(r).toMatchObject({ fullName: "Jane Doe", mobileIn: "", currentCompany: "Figma Inc", currentDesignation: "Product Designer" });
    expect(r.phone).toBe("+1 4155550134");
    expect(r.address.country).toBe("United States");
    expect(r.experience[1]).toMatchObject({ company: "Acme Corp", title: "UX Designer" });
    expect(r.education[0]).toMatchObject({ level: "graduate", year: "2017" });
  });

  it("keeps a professional summary out of the jobs when company, title and dates sit on separate lines", () => {
    const stacked = [
      "MEERA IYER", "Senior HR Business Partner", "Email: meera.iyer.test@example.com", "",
      "PROFESSIONAL SUMMARY", "HR professional with 9 years of experience in talent management, payroll operations and labour law compliance.", "",
      "WORK EXPERIENCE", "Mahindra Logistics Limited", "Senior HR Business Partner", "Apr 2020 - Present", "• Partnered with business leaders for 2,000 employees.",
      "Infosys Limited", "HR Executive", "Jul 2015 - Mar 2020", "• Ran campus hiring.",
    ].join("\n");
    const r = extractResume(stacked, TODAY);
    expect(r.experience).toEqual([
      { company: "Mahindra Logistics Limited", title: "Senior HR Business Partner", from: "2020-04-01", to: "", current: true },
      { company: "Infosys Limited", title: "HR Executive", from: "2015-07-01", to: "2020-03-01", current: false },
    ]);
    expect(r.currentDesignation).toBe("Senior HR Business Partner");
  });

  it("returns empty findings for unrelated text", () => {
    const r = extractResume("hello world", TODAY);
    expect(r.email).toBe("");
    expect(r.experience).toEqual([]);
    expect(r.education).toEqual([]);
  });
});

describe("date parsing", () => {
  it.each([["Jan 2020", "2020-01-01"], ["Sept 2019", "2019-09-01"], ["03/2018", "2018-03-01"], ["2015", "2015-01-01"], ["junk", ""]])("parseMonthYear(%s)", (raw, want) => {
    expect(parseMonthYear(raw)).toBe(want);
  });
  it.each([["14/05/1995", "1995-05-14"], ["1995-05-14", "1995-05-14"], ["12 May 1995", "1995-05-12"], ["May 12, 1995", "1995-05-12"], ["31/02/1995", ""]])("parseFullDate(%s)", (raw, want) => {
    expect(parseFullDate(raw)).toBe(want);
  });
});
