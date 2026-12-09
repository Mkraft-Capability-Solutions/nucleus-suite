import { formatMoney, toMinorUnits } from "@/lib/currencies";

/**
 * Body text of a system-generated HR letter (hr_letters.content). Pure and unit-tested: every merge
 * field is resolved from the employee record or the reviewed attributes, a value that is not on
 * record is named as such (never "null", "undefined" or "NaN"), dates are formatted with Intl and
 * money is integer minor units in the employee's currency.
 */

export const HR_LETTER_TYPES = ["appointment", "confirmation", "increment", "experience", "no_dues", "offer", "relieving", "form_f", "transfer"] as const;
export type HrLetterType = (typeof HR_LETTER_TYPES)[number];

export type HrLetterEmployee = {
  first_name: string | null;
  last_name: string | null;
  employee_code: string | null;
  designation: string | null;
  department: string | null;
  location: string | null;
  joining_date: string | null;
  basic_salary_minor: number | string | null;
  currency: string | null;
  probation_end_date: string | null;
};

export type HrLetterContext = {
  employee: HrLetterEmployee;
  letterType: HrLetterType;
  attributes: Record<string, unknown>;
  /** Legal name of the issuing employer. */
  employerName: string | null;
  /** Date of issue, YYYY-MM-DD. */
  issuedOn: string;
  locale?: string;
  /** Overrides money formatting (the PDF path prints amounts the same way as the payslip). */
  formatMoney?: (minor: number, currency: string, locale: string) => string;
  /** Stable seed (record id) for the offer lead time when no offer date is recorded. */
  seed?: string;
};

/** Probation length when none is recorded, in months. */
export const PROBATION_MONTHS_DEFAULT = 6;
/** An offer predates joining by this many days when no offer date is recorded (chosen per record between the two). */
export const OFFER_LEAD_DAYS = { min: 21, max: 30 } as const;

const isoOf = (date: Date) => date.toISOString().slice(0, 10);
const parseIso = (iso: string | null): Date | null => {
  const match = iso ? /^(\d{4})-(\d{2})-(\d{2})/.exec(iso) : null;
  return match ? new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))) : null;
};

/** Probation end: the recorded date, else joining plus the default probation. */
export function probationEnd(employee: { joining_date: string | null; probation_end_date: string | null }): string | null {
  const recorded = parseIso(employee.probation_end_date);
  if (recorded) return isoOf(recorded);
  const joined = parseIso(employee.joining_date);
  if (!joined) return null;
  joined.setUTCMonth(joined.getUTCMonth() + PROBATION_MONTHS_DEFAULT);
  return isoOf(joined);
}

/**
 * The date a letter carries: the date of the event it records, never the day it was printed.
 * Offer = offer (or application) date, else joining minus 21-30 days; appointment = joining; confirmation = probation end;
 * relieving, experience and no-dues = last working day; increment and transfer = effective date.
 */
export function letterEventDate(letterType: HrLetterType, employee: { joining_date: string | null; probation_end_date: string | null }, attributes: Record<string, unknown>, issuedOn: string, seed = ""): string {
  const attr = (...keys: string[]) => { for (const key of keys) { const date = parseIso(clean(attributes[key])); if (date) return isoOf(date); } return null; };
  switch (letterType) {
    case "offer": {
      const recorded = attr("offer_date", "application_date");
      if (recorded) return recorded;
      const joined = parseIso(employee.joining_date);
      if (!joined) return issuedOn;
      let hash = 0;
      for (const char of seed || employee.joining_date || "") hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
      joined.setUTCDate(joined.getUTCDate() - (OFFER_LEAD_DAYS.min + (hash % (OFFER_LEAD_DAYS.max - OFFER_LEAD_DAYS.min + 1))));
      return isoOf(joined);
    }
    case "appointment": return parseIso(employee.joining_date) ? isoOf(parseIso(employee.joining_date) as Date) : issuedOn;
    case "confirmation": return attr("confirmation_date") ?? probationEnd(employee) ?? issuedOn;
    case "relieving":
    case "experience":
    case "no_dues": return attr("relieving_date", "last_working_date") ?? issuedOn;
    case "increment":
    case "transfer": return attr("effective_date") ?? issuedOn;
    case "form_f": return issuedOn;
    default: { const unreachable: never = letterType; throw new Error(`Unsupported letter type ${String(unreachable)}`); }
  }
}

const TITLES: Record<HrLetterType, string> = {
  appointment: "Letter of appointment",
  confirmation: "Confirmation of employment",
  increment: "Salary revision letter",
  experience: "Experience certificate",
  no_dues: "No dues certificate",
  offer: "Offer of employment",
  relieving: "Relieving letter",
  form_f: "Form F - Gratuity nomination acknowledgement",
  transfer: "Transfer letter",
};

const NOT_RECORDED = "[not recorded]";

function clean(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const text = String(value).replace(/\s+/g, " ").trim();
  return text && !/^(null|undefined|nan)$/i.test(text) ? text : null;
}

/** "2026-11-23" → "23 November 2026" (en-IN), without a timezone shift. */
export function letterDate(iso: unknown, locale = "en-IN"): string | null {
  const text = clean(iso);
  const match = text ? /^(\d{4})-(\d{2})-(\d{2})/.exec(text) : null;
  if (!match) return null;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  if (Number.isNaN(date.getTime()) || date.getUTCDate() !== Number(match[3])) return null;
  return new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(date);
}

function minorOf(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

export type HrLetterParts = { employer: string; issued: string; name: string; code: string | null; designation: string; department: string; subject: string; body: string[]; signatory: string; eventDate: string };

export function hrLetterParts(context: HrLetterContext): HrLetterParts {
  const { employee, attributes } = context;
  const locale = context.locale ?? "en-IN";
  const currency = clean(employee.currency)?.toUpperCase() ?? "INR";
  const name = [clean(employee.first_name), clean(employee.last_name)].filter(Boolean).join(" ") || NOT_RECORDED;
  const code = clean(employee.employee_code);
  const designation = clean(employee.designation) ?? NOT_RECORDED;
  const department = clean(employee.department) ?? NOT_RECORDED;
  const location = clean(employee.location) ?? NOT_RECORDED;
  const employer = clean(context.employerName) ?? "the Company";
  const joined = letterDate(employee.joining_date, locale) ?? NOT_RECORDED;
  const issued = letterDate(context.issuedOn, locale) ?? context.issuedOn;
  const signatory = clean(attributes.signatory) ?? "Authorised signatory";
  const basic = minorOf(employee.basic_salary_minor);
  const money = (minor: number) => (context.formatMoney ?? formatMoney)(minor, currency, locale);

  const body: string[] = [];
  switch (context.letterType) {
    case "offer":
    case "appointment": {
      const verb = context.letterType === "offer" ? "pleased to offer you" : "pleased to appoint you to";
      body.push(`We are ${verb} the position of ${designation} in the ${department} department at ${location}, with effect from ${joined}.`);
      if (basic !== null) body.push(`Your monthly basic salary will be ${money(basic)}. The full compensation structure is set out in the annexure issued with this letter.`);
      const probation = letterDate(probationEnd(employee), locale);
      if (probation) body.push(`You will be on probation until ${probation}.`);
      body.push("Your employment is governed by the Company's policies and the terms of your employment contract.");
      break;
    }
    case "confirmation": {
      const effective = letterDate(attributes.confirmation_date, locale) ?? letterDate(probationEnd(employee), locale) ?? issued;
      body.push(`Further to your appointment as ${designation} on ${joined}, we are pleased to confirm your employment with effect from ${effective}.`);
      body.push("All other terms and conditions of your employment remain unchanged.");
      break;
    }
    case "increment": {
      const hike = clean(attributes.hike_percentage);
      const band = clean(attributes.performance_band);
      const revised = toMinorUnits(clean(attributes.revised_ctc), currency);
      const effective = letterDate(attributes.effective_date, locale) ?? issued;
      body.push(`In recognition of your contribution as ${designation}, your compensation has been revised with effect from ${effective}.`);
      if (hike !== null && Number.isFinite(Number(hike))) body.push(`Increment: ${new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(Number(hike))}%.`);
      if (band) body.push(`Performance band: ${band}.`);
      if (revised !== null) body.push(`Revised annual CTC: ${money(revised)}.`);
      break;
    }
    case "relieving": {
      const relieved = letterDate(attributes.relieving_date, locale) ?? NOT_RECORDED;
      body.push(`This is to confirm that you have been relieved of your duties as ${designation} in the ${department} department with effect from the close of business on ${relieved}.`);
      body.push("We thank you for your contribution and wish you success in the future.");
      break;
    }
    case "experience": {
      const until = letterDate(attributes.relieving_date ?? attributes.last_working_date, locale);
      body.push(`This is to certify that ${name}${code ? ` (${code})` : ""} has been employed with ${employer} from ${joined}${until ? ` to ${until}` : " to date"}, most recently as ${designation} in the ${department} department.`);
      body.push("This certificate is issued on request.");
      break;
    }
    case "no_dues":
      body.push(`This is to certify that ${name}${code ? ` (${code})` : ""} has no outstanding dues payable to ${employer} as on ${issued}.`);
      break;
    case "transfer": {
      const to = clean(attributes.new_location) ?? clean(attributes.transfer_to) ?? NOT_RECORDED;
      const effective = letterDate(attributes.effective_date, locale) ?? issued;
      body.push(`You are transferred from ${location} to ${to} in your present capacity as ${designation}, with effect from ${effective}.`);
      body.push("All other terms and conditions of your employment remain unchanged.");
      break;
    }
    case "form_f":
      body.push(`We acknowledge receipt of your nomination under the Payment of Gratuity Act, 1972 (Form F), recorded on ${issued}.`);
      break;
    default: {
      const unreachable: never = context.letterType;
      throw new Error(`Unsupported letter type ${String(unreachable)}`);
    }
  }

  return { employer, issued, name, code, designation, department, subject: TITLES[context.letterType], body, signatory, eventDate: letterEventDate(context.letterType, employee, attributes, context.issuedOn, context.seed) };
}

export function renderHrLetter(context: HrLetterContext): string {
  const { employer, issued, name, code, designation, department, subject, body, signatory } = hrLetterParts(context);
  return [
    employer,
    `Date: ${issued}`,
    "",
    `To: ${name}${code ? ` (${code})` : ""}`,
    `${designation}, ${department}`,
    "",
    `Subject: ${subject}`,
    "",
    `Dear ${name},`,
    "",
    ...body.flatMap((paragraph) => [paragraph, ""]),
    "Yours sincerely,",
    `For ${employer}`,
    "",
    signatory,
  ].join("\n");
}
