/**
 * Ready-made HR letter examples. Each uses only `{{field}}` placeholders from the
 * merge-field catalogue (`src/server/letters/merge-fields.ts`), so every one saves
 * and issues without edits. Record fields (name, designation, doj, location,
 * reporting_to, confirmation_date) fill from the employee; the rest are asked for
 * when the letter is issued. `sample` values let a letter be viewed before issue.
 */
export type LetterExample = {
  code: string;
  name: string;
  letterType: string;
  summary: string;
  subject: string;
  body: string;
  sample: Record<string, string>;
};

export const LETTER_EXAMPLES: readonly LetterExample[] = [
  {
    code: "EX-OFFER",
    name: "Offer letter",
    letterType: "offer",
    summary: "Job offer with role, start date, pay, probation and notice terms.",
    subject: "Offer of employment - {{designation}}",
    body: `Dear {{name}},

We are delighted to offer you the position of {{designation}} at our {{location}} office. This letter sets out the principal terms of the offer.

Start date: {{effective_date}}
Reporting to: {{reporting_to}}
Grade / band: {{band}}
Annual cost to company: {{ctc}}

Salary breakdown:
{{components_table}}

You will be on probation for {{probation_months}} months from your start date. After confirmation, either party may end the employment by giving {{notice_days}} days' written notice.

This offer is subject to satisfactory reference and background checks and to your providing the documents requested by Human Resources before your start date.

Please sign and return a copy of this letter to confirm your acceptance. We look forward to welcoming you to the team.

Yours sincerely,

Human Resources`,
    sample: { effective_date: "1 November 2026", band: "M1", ctc: "USD 48,000", components_table: "Basic salary: USD 30,000\nHousing allowance: USD 12,000\nTransport allowance: USD 6,000", probation_months: "6", notice_days: "30" },
  },
  {
    code: "EX-APPOINT",
    name: "Appointment letter",
    letterType: "appointment",
    summary: "Formal appointment on joining, confirming role, location and terms.",
    subject: "Letter of appointment - {{name}}",
    body: `Dear {{name}},

Further to your acceptance of our offer, we are pleased to confirm your appointment as {{designation}} with effect from {{doj}}.

Your place of work will be {{location}} and you will report to {{reporting_to}}. Your annual cost to company is {{ctc}}.

You will serve a probation period of {{probation_months}} months, during which your performance and conduct will be reviewed. On confirmation, the notice period for either party will be {{notice_days}} days.

You are required to comply with the company's policies, code of conduct and safety rules as amended from time to time.

We wish you a long and successful career with us.

Yours sincerely,

Human Resources`,
    sample: { ctc: "USD 48,000", probation_months: "6", notice_days: "30" },
  },
  {
    code: "EX-CONFIRM",
    name: "Confirmation letter",
    letterType: "confirmation",
    summary: "Confirms the employee after successful probation.",
    subject: "Confirmation of employment",
    body: `Dear {{name}},

We are pleased to inform you that, following a review of your performance during probation, your employment as {{designation}} is confirmed with effect from {{effective_date}}.

All other terms and conditions of your appointment remain unchanged. From this date the notice period applicable to you is {{notice_days}} days.

Thank you for your contribution so far. We look forward to your continued success with us.

Yours sincerely,

Human Resources`,
    sample: { effective_date: "1 October 2026", notice_days: "60" },
  },
  {
    code: "EX-TRANSFER",
    name: "Letter of transfer",
    letterType: "transfer",
    summary: "Transfer between sites or group companies with effective date.",
    subject: "Letter of transfer - {{name}}",
    body: `Dear {{name}},

In the interest of the business, you are transferred from {{from_location}} to {{to_location}} with effect from {{effective_date}}.

You will continue in your role as {{designation}} and will report to {{reporting_to}} at your new place of work. Your salary, benefits and continuity of service remain unchanged.

Please complete the handover of your current responsibilities before the effective date and report to the site manager at {{to_location}} on arrival. Reasonable relocation expenses will be reimbursed in line with the travel and relocation policy.

We wish you every success in your new assignment.

Yours sincerely,

Human Resources`,
    sample: { from_location: "Kolwezi Concentrator", to_location: "Matadi Port Terminal", effective_date: "1 December 2026" },
  },
  {
    code: "EX-INCREMENT",
    name: "Salary increment letter",
    letterType: "salary_revision",
    summary: "Annual increment showing the old and new cost to company.",
    subject: "Revision of your salary",
    body: `Dear {{name}},

In recognition of your performance and contribution during the year, we are pleased to inform you that your salary has been revised with effect from {{effective_date}}.

Previous annual cost to company: {{old_ctc}}
Revised annual cost to company: {{new_ctc}}

Revised salary breakdown:
{{components_table}}

All other terms and conditions of your employment remain unchanged. Please treat this letter as strictly confidential.

Thank you for your hard work. We look forward to your continued contribution.

Yours sincerely,

Human Resources`,
    sample: { effective_date: "1 January 2027", old_ctc: "USD 48,000", new_ctc: "USD 52,800", components_table: "Basic salary: USD 33,000\nHousing allowance: USD 13,200\nTransport allowance: USD 6,600" },
  },
  {
    code: "EX-PROMOTION",
    name: "Promotion letter",
    letterType: "promotion",
    summary: "Promotion to a new role and band with revised pay.",
    subject: "Congratulations on your promotion",
    body: `Dear {{name}},

We are delighted to inform you that you have been promoted to the position of {{designation}}, band {{band}}, with effect from {{effective_date}}.

Your revised annual cost to company will be {{revised_ctc}}. You will report to {{reporting_to}}.

This promotion reflects the commitment, skill and leadership you have shown. We are confident you will excel in your new responsibilities.

Congratulations once again.

Yours sincerely,

Human Resources`,
    sample: { band: "M2", effective_date: "1 January 2027", revised_ctc: "USD 60,000" },
  },
  {
    code: "EX-EXPERIENCE",
    name: "Experience letter",
    letterType: "experience",
    summary: "Certifies the period of service and role held.",
    subject: "Experience certificate",
    body: `TO WHOM IT MAY CONCERN

This is to certify that {{name}} was employed with us from {{doj}} to {{lwd}}. At the time of leaving, they held the position of {{designation}} at our {{location}} site.

During their tenure, their conduct was {{conduct}}.

We wish them every success in their future career.

For and on behalf of the company,

Human Resources`,
    sample: { lwd: "31 October 2026", conduct: "excellent, and they were a valued member of the team" },
  },
  {
    code: "EX-RELIEVING",
    name: "Relieving letter",
    letterType: "relieving",
    summary: "Confirms release from duties after resignation.",
    subject: "Relieving letter",
    body: `Dear {{name}},

This is with reference to your resignation. We confirm that you are relieved from your duties as {{designation}} at the close of business on {{lwd}}.

Your full and final settlement has been processed and {{dues_cleared}}.

We thank you for your service and wish you the very best in your future endeavours.

Yours sincerely,

Human Resources`,
    sample: { lwd: "31 October 2026", dues_cleared: "all dues have been cleared" },
  },
  {
    code: "EX-SALARY-CERT",
    name: "Salary certificate",
    letterType: "bank_introduction",
    summary: "States gross and net pay for a period, e.g. for a bank or visa.",
    subject: "Salary certificate - {{name}}",
    body: `TO WHOM IT MAY CONCERN

This is to certify that {{name}} has been employed with us as {{designation}} since {{doj}} and is based at {{location}}.

Their salary for {{period}} was as follows:
Gross monthly salary: {{gross}}
Net monthly salary: {{net}}

This certificate is issued at the employee's request and without any liability on the part of the company.

For and on behalf of the company,

Human Resources`,
    sample: { period: "September 2026", gross: "USD 4,000", net: "USD 3,420" },
  },
  {
    code: "EX-WARNING",
    name: "Warning letter",
    letterType: "warning",
    summary: "Formal written warning after a conduct incident.",
    subject: "Written warning",
    body: `Dear {{name}},

This letter is a formal written warning regarding the incident on {{incident_date}}: {{incident}}.

This conduct falls below the standard expected of a {{designation}} and breaches company policy. Prior warnings on record: {{prior_warnings}}.

You are expected to improve your conduct with immediate effect. Any further breach may lead to further disciplinary action, up to and including termination of employment.

You may respond in writing to Human Resources within seven days of receiving this letter.

Yours sincerely,

Human Resources`,
    sample: { incident_date: "14 September 2026", incident: "entering the pit area without the required protective equipment", prior_warnings: "none" },
  },
];

export function letterExample(code: string): LetterExample | null {
  return LETTER_EXAMPLES.find((entry) => entry.code === code) ?? null;
}
