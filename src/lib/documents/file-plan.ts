import type { HrLetterType } from "@/server/letters/render";

/**
 * How a document's file is produced (pure; the one rule the library list, the employee vault list and the file
 * endpoints all follow, so a list never offers a file the server cannot produce and never hides one it can).
 *
 *   a person's upload                   served exactly as stored; nothing is drawn in its place
 *   a payslip                           drawn from its payroll run
 *   a letter, acknowledgement, resume   drawn from the employee record in its own template
 *   any other record the system holds   drawn as a document record sheet on the company letterhead
 */

/** What a system-held record is, read from its title: the template it is drawn in at view time. */
export type RuntimeKind = { kind: "letter"; letterType: HrLetterType } | { kind: "acknowledgement" } | { kind: "resume" };

const LETTER_TITLES: Array<[RegExp, HrLetterType]> = [
  [/\boffer\b/i, "offer"], [/\bappointment\b/i, "appointment"], [/\bconfirmation\b/i, "confirmation"], [/\bexperience\b/i, "experience"],
  [/\breliev/i, "relieving"], [/\btransfer\b/i, "transfer"], [/increment|salary revision|promotion/i, "increment"], [/no[\s-]?dues/i, "no_dues"],
];

export function runtimeKind(title: string): RuntimeKind | null {
  if (/resume|curriculum|\bcv\b/i.test(title)) return { kind: "resume" };
  if (/policy|acknowledg|code of conduct/i.test(title)) return { kind: "acknowledgement" };
  for (const [pattern, letterType] of LETTER_TITLES) if (pattern.test(title)) return { kind: "letter", letterType };
  return null;
}

/** Document sources that mean a person filed the file (documents.attributes.source). */
export const UPLOAD_SOURCES = ["hr", "self"] as const;
export type UploadSource = (typeof UPLOAD_SOURCES)[number];

export function isUploadSource(source: string | null | undefined): source is UploadSource {
  return UPLOAD_SOURCES.some((entry) => entry === source);
}

/** A record titled as a payslip: it is only ever drawn from a payroll run, never as a sheet without pay figures. */
export const isPayslipTitle = (title: string) => /^\s*payslip/i.test(title);

export type FilePlan =
  | { via: "stored" }
  | { via: "payslip" }
  | { via: "template"; kind: RuntimeKind }
  | { via: "record" }
  | { via: "none"; reason: "upload_missing" | "payslip_without_run" };

export type FilePlanFacts = {
  /** documents.attributes.source as stored ("hr", "self", or any value the system wrote); null when none is recorded. */
  source: string | null;
  title: string;
  /** A payroll run's payslip stands behind this record. */
  isPayslip: boolean;
  /** A version holds stored bytes that are not a copy the system generated. */
  hasStoredUpload: boolean;
  /** The system generated a copy of this record (the generator's mark stays on the version after its bytes are dropped). */
  hasGeneratedCopy: boolean;
  /** The letters module issued it: its stored text is the letter as sent, written by the system. */
  isIssuedLetter: boolean;
};

/**
 * A person's upload that carries no source. The secure upload (POST /api/v1/documents) and expense receipts file a
 * person's document without one, so a document with no source is a person's upload when it holds a stored file the
 * system neither generated a copy for nor issued itself. A source other than "hr" / "self" is a value the system
 * wrote for a record it holds: that record is drawn.
 */
export function isUnmarkedUpload(facts: Pick<FilePlanFacts, "source" | "hasStoredUpload" | "hasGeneratedCopy" | "isIssuedLetter">): boolean {
  return !facts.source && facts.hasStoredUpload && !facts.hasGeneratedCopy && !facts.isIssuedLetter;
}

export function planDocumentFile(facts: FilePlanFacts): FilePlan {
  if (isUploadSource(facts.source)) {
    if (facts.hasStoredUpload) return { via: "stored" };
    return facts.isPayslip ? { via: "payslip" } : { via: "none", reason: "upload_missing" };
  }
  // The file a person filed is served as stored, whatever its title would otherwise be drawn as.
  if (isUnmarkedUpload(facts)) return { via: "stored" };
  if (facts.isPayslip) return { via: "payslip" };
  const kind = runtimeKind(facts.title);
  if (kind) return { via: "template", kind };
  if (isPayslipTitle(facts.title)) return { via: "none", reason: "payslip_without_run" };
  return { via: "record" };
}

/** Can the file be opened and downloaded? */
export const canProduceFile = (plan: FilePlan): boolean => plan.via !== "none";

/** Is the file drawn when asked for (so no stored size or file name describes it)? */
export const isDrawnFile = (plan: FilePlan): boolean => plan.via === "payslip" || plan.via === "template" || plan.via === "record";
