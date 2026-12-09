import { PAGE_HEIGHT, PAGE_WIDTH, PDF_MUTED, PDF_RULE, PdfComposer, mixWithWhite } from "./branded-pdf";
import { CONTENT_WIDTH, PDF_MARGIN, drawFooterRule, type CompanyIdentity } from "./company-header";
import { documentLabels, fill } from "./labels";

export type ResumeRole = { from: string | null; to: string | null; employer: string; designation: string | null; detail: string | null };
export type ResumeEducation = { degree: string; institute: string | null; year: string | null; highest: boolean };

export type ResumePdfInput = {
  identity: CompanyIdentity;
  name: string;
  headline: string | null;
  summary: string | null;
  contact: string[];
  personal: Array<{ label: string; value: string }>;
  experience: ResumeRole[];
  education: ResumeEducation[];
  generatedOn: string;
  locale?: string;
};

const SIDE_WIDTH = 168;
const FOOTER_TOP = PAGE_HEIGHT - PDF_MARGIN - 30;

/**
 * A curriculum vitae from the employee record: name band in the company accent, a side column (contact, personal
 * details, education) and the professional experience in date order. Only values on record are printed.
 */
/** A resume is one page, or two when the career history needs the room. */
const MAX_PAGES = 2;

export function renderResumePdf(input: ResumePdfInput): Uint8Array {
  const labels = documentLabels(input.locale ?? "en-IN");
  const t = labels.resume;
  const { identity } = input;
  const accent = identity.accent;
  const mainX = PDF_MARGIN + SIDE_WIDTH + 22;
  const mainWidth = CONTENT_WIDTH - SIDE_WIDTH - 22;
  const page = new PdfComposer((composer) => {
    composer.rect(0, 0, PAGE_WIDTH, 8, accent);
    composer.rect(PDF_MARGIN, PDF_MARGIN + 92, SIDE_WIDTH, PAGE_HEIGHT - PDF_MARGIN * 2 - 130, mixWithWhite(accent, 0.07));
    return PDF_MARGIN + 92;
  });
  page.addPage();

  // Name band
  page.text(PDF_MARGIN, PDF_MARGIN + 6, t.cvOf.toUpperCase(), { size: 8.5, font: "bold", fill: accent });
  page.paragraph(PDF_MARGIN, PDF_MARGIN + 18, input.name, CONTENT_WIDTH, { size: 24, font: "bold", leading: 28 });
  if (input.headline) page.paragraph(PDF_MARGIN, PDF_MARGIN + 52, input.headline, CONTENT_WIDTH, { size: 11.5, fill: PDF_MUTED, leading: 15 });
  page.line(PDF_MARGIN, PDF_MARGIN + 82, PDF_MARGIN + CONTENT_WIDTH, PDF_MARGIN + 82, accent, 1.6);

  // Side column
  const sideX = PDF_MARGIN + 12;
  const sideWidth = SIDE_WIDTH - 24;
  let side = PDF_MARGIN + 108;
  const sideHeading = (text: string) => {
    page.text(sideX, side, text.toUpperCase(), { size: 8.5, font: "bold", fill: accent });
    side += 14;
  };
  if (input.contact.length) {
    sideHeading(t.contact);
    for (const line of input.contact) side = page.paragraph(sideX, side, line, sideWidth, { size: 9, leading: 12 }) + 8;
    side += 16;
  }
  if (input.personal.length) {
    sideHeading(t.personal);
    for (const item of input.personal) {
      page.text(sideX, side, item.label, { size: 8, fill: PDF_MUTED });
      side = page.paragraph(sideX, side + 11, item.value, sideWidth, { size: 9.5, font: "bold", leading: 12 }) + 14;
    }
    side += 16;
  }
  if (input.education.length) {
    sideHeading(t.education);
    for (const item of input.education) {
      side = page.paragraph(sideX, side, item.degree, sideWidth, { size: 9.5, font: "bold", leading: 12 });
      const detail = [item.institute, item.year].filter(Boolean).join(" · ");
      if (detail) side = page.paragraph(sideX, side + 1, detail, sideWidth, { size: 8.5, fill: PDF_MUTED, leading: 11 });
      if (item.highest) side = page.paragraph(sideX, side + 1, t.highest, sideWidth, { size: 8, fill: accent, leading: 10 });
      side += 14;
    }
  }

  // Main column
  let y = PDF_MARGIN + 108;
  const heading = (text: string) => {
    page.text(mainX, y, text.toUpperCase(), { size: 9, font: "bold", fill: accent });
    page.line(mainX, y + 12, mainX + mainWidth, y + 12, PDF_RULE);
    y += 24;
  };
  if (input.summary) {
    heading(t.profile);
    y = page.paragraph(mainX, y, input.summary, mainWidth, { size: 10, leading: 14.5 }) + 26;
  }
  if (input.experience.length) {
    heading(t.experience);
    for (const role of input.experience) {
      if (y > FOOTER_TOP - 60) {
        // A resume runs to at most two pages: the experience continues at the top of page two, then stops.
        if (page.pageCount >= MAX_PAGES) break;
        y = page.addPage() + 16;
      }
      const period = [role.from, role.to ?? t.current].filter(Boolean).join(" – ");
      page.text(mainX, y, role.designation ?? role.employer, { size: 10.5, font: "bold" });
      page.text(mainX + mainWidth, y, period, { size: 8.5, fill: PDF_MUTED, align: "right" });
      y = page.paragraph(mainX, y + 15, role.employer, mainWidth, { size: 9.5, fill: accent, leading: 12 });
      if (role.detail) y = page.paragraph(mainX, y + 3, role.detail, mainWidth, { size: 9, fill: PDF_MUTED, leading: 12 });
      y += 22;
    }
  }

  const total = page.pageCount;
  for (let index = 0; index < total; index += 1) {
    page.onPage(index, () => {
      drawFooterRule(page, FOOTER_TOP);
      page.paragraph(PDF_MARGIN, FOOTER_TOP + 4, [identity.legalName, fill(labels.letter.generatedOn, { date: input.generatedOn }), total > 1 ? fill(labels.letter.page, { page: index + 1, total }) : null].filter(Boolean).join("   |   "),
        CONTENT_WIDTH, { size: 8, fill: PDF_MUTED, leading: 10.5 });
    });
  }
  return page.render();
}
