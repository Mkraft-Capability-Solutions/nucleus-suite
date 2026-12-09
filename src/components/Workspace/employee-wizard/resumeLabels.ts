import type { ResumeFailureReason } from "@/lib/resume/fileText";
import type { ResumeExtra } from "./resumeMap";

/** A locale key under the wizard namespace and its English fallback. */
export type LabelKey = readonly [key: string, fallback: string];

/** Why a resume file could not be read, as shown under the drop zone. */
export const RESUME_FAILURE_LABEL: Readonly<Record<ResumeFailureReason, LabelKey>> = {
  unsupported: ["resume_unsupported_type", "This file type cannot be read. Use PDF, Word (.docx or .doc), text or an image (PNG, JPG)."],
  empty: ["resume_empty", "No text could be found in this file. If it is a scan, try a clearer image or paste the text."],
  too_large: ["resume_too_large", "This file is larger than 15 MB. Choose a smaller file or paste the text."],
  failed: ["resume_read_failed", "This file could not be read. Paste the resume text instead."],
};

/** Shown after a legacy Word (.doc) file was read. */
export const RESUME_DOC_NOTE: LabelKey = ["resume_doc_note", "Older Word (.doc) files are read on a best-effort basis. Check every value, or save the file as .docx or PDF for a cleaner read."];

/** Shown after a file was read with text recognition (images, scanned PDFs). */
export const RESUME_OCR_NOTE: LabelKey = ["resume_ocr_note", "This file was read with text recognition. Check names and numbers carefully."];

/** Labels of resume details that have no field in the form. */
export const RESUME_EXTRA_LABEL: Readonly<Record<ResumeExtra["id"], LabelKey>> = {
  linkedin: ["x_linkedin", "LinkedIn"],
  github: ["x_github", "GitHub"],
  experience: ["x_experience", "Total experience (years)"],
  skills: ["x_skills", "Skills"],
  languages: ["x_languages", "Languages"],
  notice: ["x_notice", "Notice period"],
  currentCtc: ["x_current_ctc", "Current CTC"],
  expectedCtc: ["x_expected_ctc", "Expected CTC"],
  aadhaarMasked: ["x_aadhaar_masked", "Aadhaar (masked on the resume)"],
  phoneIntl: ["x_phone_intl", "Phone (outside India)"],
};
