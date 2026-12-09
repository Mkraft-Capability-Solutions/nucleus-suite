import { PDF_DEFAULT_ACCENT, PDF_MUTED, PDF_RULE, PAGE_WIDTH, textWidth, wrapText, type PdfComposer, type PdfImage, type Rgb } from "./branded-pdf";

/** Everything a generated document needs to carry its own company's identity. */
export type CompanyIdentity = {
  legalName: string;
  /** Name shown next to the logo when it differs from the legal name (tenant branding). */
  displayName: string | null;
  /** Address as printed lines; empty when none is on record. */
  addressLines: string[];
  /** Phone, email and website joined for the letterhead's contact line. */
  contactLine: string | null;
  website: string | null;
  email: string | null;
  /** Labelled statutory registrations: CIN, PAN, PF, ESI, GSTIN - only those on record. */
  registrations: Array<{ label: string; value: string }>;
  /** Printed in the footer of every letter: where the company is registered. */
  registeredOffice: string | null;
  cin: string | null;
  logo: PdfImage | null;
  accent: Rgb;
  /** HR admin-editable letterhead fields (tenant_settings.settings.letterhead). */
  letterhead: { footerNote: string | null; signatoryName: string | null; signatoryDesignation: string | null };
};

export const PDF_MARGIN = 40;
export const CONTENT_WIDTH = PAGE_WIDTH - PDF_MARGIN * 2;
const LOGO_MAX_WIDTH = 150;
const LOGO_MAX_HEIGHT = 46;

export function emptyIdentity(legalName: string): CompanyIdentity {
  return { legalName, displayName: null, addressLines: [], contactLine: null, website: null, email: null, registrations: [], registeredOffice: null, cin: null, logo: null, accent: PDF_DEFAULT_ACCENT, letterhead: { footerNote: null, signatoryName: null, signatoryDesignation: null } };
}

/**
 * Logo (or the name set large when there is none) at the left, legal name, address and registration codes at the
 * right, closed by a thin accent rule. Returns the y where the page body starts.
 */
export function drawCompanyHeader(page: PdfComposer, identity: CompanyIdentity, top = PDF_MARGIN, opts: { registrations?: boolean } = {}): number {
  let textX = PDF_MARGIN;
  let logoBottom = top;
  if (identity.logo) {
    const drawn = page.image(identity.logo, PDF_MARGIN, top, LOGO_MAX_WIDTH, LOGO_MAX_HEIGHT);
    textX = PDF_MARGIN + drawn.width + 16;
    logoBottom = top + drawn.height;
  }
  const available = PAGE_WIDTH - PDF_MARGIN - textX;
  let y = top;
  const nameSize = 14;
  for (const line of wrapText(identity.legalName, nameSize, "bold", available)) {
    page.text(textX, y + nameSize, line, { size: nameSize, font: "bold" });
    y += nameSize + 3;
  }
  const detail = [...identity.addressLines, identity.contactLine].filter((part): part is string => Boolean(part));
  for (const part of detail) y = page.paragraph(textX, y + 1, part, available, { size: 8.5, fill: PDF_MUTED, leading: 11 });
  y = Math.max(y, logoBottom);
  if (opts.registrations && identity.registrations.length) {
    // Identifiers as label: value pairs in a two-column grid under the address.
    y += 8;
    const columnWidth = (PAGE_WIDTH - PDF_MARGIN * 2) / 2;
    const labelWidth = 62;
    identity.registrations.forEach((entry, index) => {
      const x = PDF_MARGIN + (index % 2) * columnWidth;
      const rowY = y + Math.floor(index / 2) * 12;
      page.text(x, rowY + 8, `${entry.label}:`, { size: 8, fill: PDF_MUTED });
      page.text(x + labelWidth, rowY + 8, entry.value, { size: 8, font: "bold" });
    });
    y += Math.ceil(identity.registrations.length / 2) * 12;
  }
  const rule = y + 8;
  page.line(PDF_MARGIN, rule, PAGE_WIDTH - PDF_MARGIN, rule, identity.accent, 1.6);
  return rule + 14;
}

/** Text the footers use, so a payslip and a letter agree on the company's line. */
export function footerContact(identity: CompanyIdentity): string | null {
  const parts = [identity.website, identity.email].filter((part): part is string => Boolean(part));
  return parts.length ? parts.join("  |  ") : null;
}

export function drawFooterRule(page: PdfComposer, y: number): void {
  page.line(PDF_MARGIN, y, PAGE_WIDTH - PDF_MARGIN, y, PDF_RULE, 0.6);
}

export { textWidth };
