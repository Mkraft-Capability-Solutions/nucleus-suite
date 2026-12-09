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
  /** Optional detail used by the full-length letters; each clause is printed only when its value is on record. */
  manager_name?: string | null;
  manager_designation?: string | null;
  worker_category?: string | null;
  cost_centre?: string | null;
  /** Monthly pay components from the employee's active salary assignment, in minor units. */
  pay_components?: Array<{ label: string; minor: number }> | null;
};

/** Lines that open a section are marked so the PDF layout can set them as headings. */
export const LETTER_HEADING = "## ";
/** Notice period when none is recorded, in days. */
export const NOTICE_DAYS_DEFAULT = { probation: 15, confirmed: 60 } as const;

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
      const offer = context.letterType === "offer";
      const verb = offer ? "pleased to offer you" : "pleased to appoint you to";
      const probation = letterDate(probationEnd(employee), locale);
      const manager = clean(employee.manager_name);
      const managerRole = clean(employee.manager_designation);
      const category = clean(employee.worker_category);
      const components = (employee.pay_components ?? []).filter((c) => Number.isSafeInteger(c.minor) && c.minor > 0);
      body.push(`We are ${verb} the position of ${designation} in the ${department} department at ${location}, with effect from ${joined}.`);
      body.push(offer
        ? `This letter sets out the principal terms on which ${employer} offers you employment. A detailed letter of appointment will be issued on the day you join.`
        : `Further to the offer of employment made to you and your acceptance of it, this letter records the terms and conditions of your appointment with ${employer}.`);
      body.push(`${LETTER_HEADING}1. Position and place of work`);
      body.push([
        `Designation: ${designation}`, `Department: ${department}`, `Location: ${location}`,
        manager ? `Reporting to: ${manager}${managerRole ? `, ${managerRole}` : ""}` : null,
        category ? `Employment category: ${category}` : null,
        clean(employee.cost_centre) ? `Cost centre: ${clean(employee.cost_centre)}` : null,
        `Date of joining: ${joined}`,
      ].filter(Boolean).join("\n"));
      body.push(`The Company may, in the interest of its business, assign you to another department, location or company of the group. Any such change will be confirmed to you in writing, and your service will be treated as continuous.`);
      body.push(`${LETTER_HEADING}2. Compensation`);
      if (basic !== null) body.push(`Your monthly basic salary will be ${money(basic)}. The full compensation structure is set out in the annexure issued with this letter.`);
      if (components.length) {
        const total = components.reduce((sum, c) => sum + c.minor, 0);
        body.push(["Monthly pay structure:", ...components.map((c) => `   ${c.label}: ${money(c.minor)}`), `   Gross monthly pay: ${money(total)}`, `   Annual gross pay: ${money(total * 12)}`].join("\n"));
      }
      body.push("Salary is paid monthly by bank transfer after statutory deductions (provident fund, employees' state insurance, professional tax and income tax, as applicable). Your compensation is personal and confidential and must not be discussed with others.");
      body.push(`${LETTER_HEADING}3. Probation and confirmation`);
      if (probation) body.push(`You will be on probation until ${probation}.`);
      body.push(`On satisfactory completion of probation your employment will be confirmed in writing. The Company may extend the probation period once, by up to ${PROBATION_MONTHS_DEFAULT} months, if your performance requires it.`);
      body.push(`${LETTER_HEADING}4. Working hours, attendance and leave`);
      body.push("Your working hours, weekly off and shift will follow the attendance policy that applies at your location. You are required to record your attendance through the Company's attendance system every working day.");
      body.push("You are entitled to leave and public holidays under the Company's leave policy, as applied to your location and employment category. Leave balances are shown in your self-service account.");
      body.push(`${LETTER_HEADING}5. Notice period and separation`);
      body.push(`During probation either party may end the employment with ${NOTICE_DAYS_DEFAULT.probation} days' written notice; after confirmation the notice period is ${NOTICE_DAYS_DEFAULT.confirmed} days, or salary in lieu of notice at the Company's discretion. On leaving, you will return all Company property and complete the clearance process before your full and final settlement.`);
      body.push(`${LETTER_HEADING}6. Conduct, confidentiality and intellectual property`);
      body.push("You will comply with the Company's code of conduct and all policies in force from time to time, including those on information security, anti-bribery, prevention of sexual harassment and acceptable use of IT systems.");
      body.push("You will keep confidential all information about the Company, its clients and its employees, during and after your employment. All work you produce in the course of your employment belongs to the Company.");
      body.push(`${LETTER_HEADING}7. Documents and verification`);
      body.push("This appointment is subject to satisfactory verification of your identity, educational qualifications, previous employment and references. Please submit the documents listed in your onboarding checklist through the employee portal.");
      body.push("Your employment is governed by the Company's policies and the terms of your employment contract.");
      body.push(offer
        ? `${LETTER_HEADING}Acceptance\nPlease sign and return a copy of this letter to confirm your acceptance. This offer lapses if it is not accepted before your date of joining.`
        : `${LETTER_HEADING}Acceptance\nPlease sign the duplicate copy of this letter as a token of your acceptance of these terms.\n\nI accept the terms and conditions set out above.\n\nSignature: ____________________     Date: ____________`);
      break;
    }
    case "confirmation": {
      const effective = letterDate(attributes.confirmation_date, locale) ?? letterDate(probationEnd(employee), locale) ?? issued;
      const manager = clean(employee.manager_name);
      body.push(`Further to your appointment as ${designation} on ${joined}, we are pleased to confirm your employment with effect from ${effective}.`);
      body.push(`This confirmation follows a review of your performance during probation${manager ? ` with your reporting manager, ${manager}` : ""}. We appreciate your contribution to the ${department} department.`);
      body.push(`From the date of confirmation your notice period is ${NOTICE_DAYS_DEFAULT.confirmed} days, and you are eligible for all benefits that apply to confirmed employees under the Company's policies.`);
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
      body.push(`Your tenure with ${employer} was from ${joined} to ${relieved}. Your full and final settlement, including salary up to your last working day, leave encashment where applicable and any other dues, will be processed under the Company's policy after your clearance is complete.`);
      body.push("You remain bound by the confidentiality obligations of your employment after you leave the Company.");
      body.push("We thank you for your contribution and wish you success in the future.");
      break;
    }
    case "experience": {
      const until = letterDate(attributes.relieving_date ?? attributes.last_working_date, locale);
      body.push(`This is to certify that ${name}${code ? ` (${code})` : ""} has been employed with ${employer} from ${joined}${until ? ` to ${until}` : " to date"}, most recently as ${designation} in the ${department} department.`);
      body.push(`During this period ${name} worked at our ${location} location. We found ${name} to be sincere and diligent in the discharge of the responsibilities entrusted.`);
      body.push("We wish them every success in their future endeavours.");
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
      body.push("Your service will be treated as continuous, and your seniority, leave balance and benefits carry over. Please complete the handover of your current responsibilities before you are relieved from your present location.");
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
    ...body.flatMap((paragraph) => [paragraph.split("\n").map((line) => (line.startsWith(LETTER_HEADING) ? line.slice(LETTER_HEADING.length) : line)).join("\n"), ""]),
    "Yours sincerely,",
    `For ${employer}`,
    "",
    signatory,
  ].join("\n");
}
