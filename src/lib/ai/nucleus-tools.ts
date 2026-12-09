import { NUCLEUS_ACTIONS, nucleusActionsFor, type NucleusAction } from "@/lib/ai/nucleus-catalog";
import { REPORT_DIMENSIONS, REPORT_SUBJECTS } from "@/lib/ai/report-catalog";
import englishAssistant from "@/locales/en/assistant.json";

/**
 * The non-action half of the Nucleus AI tool surface: reads that the server
 * executes, and the one navigation affordance the browser executes.
 */

export type FunctionDeclaration = {
  name: string;
  description: string;
  parameters?: {
    type: "OBJECT" | "STRING" | "NUMBER" | "BOOLEAN" | "ARRAY";
    description?: string;
    properties?: Record<string, unknown>;
    required?: string[];
    enum?: string[];
  };
};

/** Tools whose work happens server-side, behind `POST /api/v1/ai/nucleus/analyze`. */
export const SERVER_TOOLS = [
  "workforce_analysis",
  "attendance_analysis",
  "leave_analysis",
  "payroll_analysis",
  "capability_analysis",
  "focus_areas",
  "find_employee",
  "list_employees",
  "employee_lookup",
  "expiring_visas",
  "expatriate_summary",
  "visa_list",
  "passport_holders",
  "movement_history",
  "document_status",
  "leave_history",
  "loan_ledger",
  "payslip_list",
  "search_knowledge",
  "custom_report",
  "report_options",
  "query_module_records",
  "navigate_to_page",
] as const;

export type ServerTool = (typeof SERVER_TOOLS)[number];

export function isServerTool(name: string): name is ServerTool {
  return (SERVER_TOOLS as readonly string[]).includes(name);
}

/** The one client-side tool that is not an action: move the screen behind the conversation. */
export const OPEN_SCREEN_TOOL = "open_screen";

const MONTHS_PARAMETER = {
  type: "INTEGER" as const,
  description: "How many whole months back from today to measure. 6 means the last six months. Between 1 and 24.",
};

const UNAVAILABLE_NOTE =
  "Any figure may come back as unavailable with a reason attached. Say the reason; never substitute zero for a figure the platform does not hold.";

export const ANALYSIS_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: "workforce_analysis",
    description: `Headcount, joiners, leavers, separation rate and departmental spread over a trailing window. ${UNAVAILABLE_NOTE}`,
    parameters: { type: "OBJECT", properties: { months: MONTHS_PARAMETER }, required: ["months"] },
  },
  {
    name: "attendance_analysis",
    description: `Recorded attendance days, present, half day, absent, productive minutes and payable overtime over a trailing window, for the caller's visible scope or one employee. ${UNAVAILABLE_NOTE}`,
    parameters: {
      type: "OBJECT",
      properties: {
        months: MONTHS_PARAMETER,
        employeeId: { type: "STRING", description: "Optional employee identifier from find_employee. Omit for the whole visible scope." },
      },
      required: ["months"],
    },
  },
  {
    name: "leave_analysis",
    description: `Leave requests by type and status over a trailing window, plus current balances when one employee is named. ${UNAVAILABLE_NOTE}`,
    parameters: {
      type: "OBJECT",
      properties: {
        months: MONTHS_PARAMETER,
        employeeId: { type: "STRING", description: "Optional employee identifier from find_employee. Omit for the whole tenant." },
      },
      required: ["months"],
    },
  },
  {
    name: "payroll_analysis",
    description: `Payroll runs by state and period over a trailing window, with the open anomalies on the most recent run. ${UNAVAILABLE_NOTE}`,
    parameters: { type: "OBJECT", properties: { months: MONTHS_PARAMETER }, required: ["months"] },
  },
  {
    name: "capability_analysis",
    description: `Verified skill evidence per department. ${UNAVAILABLE_NOTE}`,
  },
  {
    name: "focus_areas",
    description:
      "Ranked areas needing attention, assembled from the other analyses. Every item names the recorded signal it rests on and how many records that is. Areas the platform cannot measure are returned separately as gaps, not as healthy.",
    parameters: { type: "OBJECT", properties: { months: MONTHS_PARAMETER }, required: ["months"] },
  },
  {
    name: "find_employee",
    description:
      "Search the employee directory by name, code, designation or department. Returns identifiers and employee records. If no query is provided, returns active staff.",
    parameters: {
      type: "OBJECT",
      properties: { query: { type: "STRING", description: "Optional name, employee code, designation or department to search for." } },
    },
  },
  {
    name: "list_employees",
    description:
      "Returns the complete active company employee directory and staff roster with full names, codes, designations, departments, and status.",
    parameters: {
      type: "OBJECT",
      properties: {
        department: { type: "STRING", description: "Optional department filter." },
        limit: { type: "INTEGER", description: "Maximum number of employees to return (default 50)." },
      },
    },
  },
  {
    name: "employee_lookup",
    description:
      "Look up an employee by name or employee code within the caller's scope (and active company). Returns a profile summary: company, designation, department, manager, status, and visa / work-permit details (numbers masked unless the caller may see them). Ask when several match.",
    parameters: { type: "OBJECT", properties: { query: { type: "STRING", description: "Name or employee code." } }, required: ["query"] },
  },
  {
    name: "expiring_visas",
    description: `Employees whose visa or work permit expires within the next N days, nearest first. ${UNAVAILABLE_NOTE}`,
    parameters: { type: "OBJECT", properties: { days: { type: "INTEGER", description: "Window in days from today, 1 to 365. Default 30." } } },
  },
  {
    name: "expatriate_summary",
    description: `How many international workers (expatriates, people working in a host country other than their home country, or holding a visa) the organisation has, broken down by home country, host country, legal entity and visa type, as a table. Use it for "how many people have visas", "how many expats", "who works abroad". Countries are ISO codes (US, IN, AE). ${UNAVAILABLE_NOTE}`,
    parameters: {
      type: "OBJECT",
      properties: {
        legalEntity: { type: "STRING", description: "Optional legal entity (company) name or id." },
        hostCountry: { type: "STRING", description: "Optional ISO 3166 alpha-2 host country code, for example US." },
      },
    },
  },
  {
    name: "visa_list",
    description: `People with a visa on record, as a table (employee, legal entity, visa type, issuing country, host country, issue and expiry dates, days left), nearest expiry first. Visa numbers are never returned. ${UNAVAILABLE_NOTE}`,
    parameters: {
      type: "OBJECT",
      properties: {
        expiringWithinDays: { type: "INTEGER", description: "Optional: only visas expiring within this many days from today (1 to 730)." },
        country: { type: "STRING", description: "Optional ISO 3166 alpha-2 country code; matches the visa's issuing country or the host country (US for the United States)." },
        legalEntity: { type: "STRING", description: "Optional legal entity (company) name or id." },
        limit: { type: "INTEGER", description: "Rows to return, at most 50." },
      },
    },
  },
  {
    name: "passport_holders",
    description: `Employees with a passport on record, as a table (employee, legal entity, designation, department, location, passport expiry). Use it to find people who could travel or be deputed abroad; pass validBeyond as the trip end date so only passports still valid then are listed. Passport numbers are never returned. The platform does not record willingness to travel: say so and suggest confirming with the people. ${UNAVAILABLE_NOTE}`,
    parameters: {
      type: "OBJECT",
      properties: {
        validBeyond: { type: "STRING", description: "Optional YYYY-MM-DD: only passports that are still valid on or after this date." },
        legalEntity: { type: "STRING", description: "Optional legal entity (company) name or id." },
        limit: { type: "INTEGER", description: "Rows to return, at most 50." },
      },
    },
  },
  {
    name: "movement_history",
    description: "An employee's intra-group movements (transfers between group companies, secondments) with dates and reasons.",
    parameters: { type: "OBJECT", properties: { employee: { type: "STRING", description: "Employee identifier, code or name." } }, required: ["employee"] },
  },
  {
    name: "document_status",
    description: "An employee's documents with verification state, and the nearest upcoming expiry.",
    parameters: { type: "OBJECT", properties: { employee: { type: "STRING", description: "Employee identifier, code or name." } }, required: ["employee"] },
  },
  {
    name: "leave_history",
    description: "Leave requests as a table (employee, type, dates, days, status). Without employeeId: everyone the caller may see; a person without leave access sees only their own.",
    parameters: { type: "OBJECT", properties: { employeeId: { type: "STRING", description: "Employee id from find_employee (optional)." }, status: { type: "STRING", description: "pending, approved, rejected or cancelled (optional)." }, limit: { type: "NUMBER", description: "Rows to return, at most 50." } } },
  },
  {
    name: "loan_ledger",
    description: "Company welfare loans as a table (loan, borrower, principal, outstanding, status). Payroll readers see the ledger; others only their own loans.",
    parameters: { type: "OBJECT", properties: { employeeId: { type: "STRING", description: "Employee id from find_employee (optional)." }, status: { type: "STRING", description: "Loan status filter (optional)." }, limit: { type: "NUMBER", description: "Rows to return, at most 50." } } },
  },
  {
    name: "payslip_list",
    description: "Payslips as a table (employee, period, gross, deductions, net, state). Payroll readers see everyone; others only their own payslips.",
    parameters: { type: "OBJECT", properties: { employeeId: { type: "STRING", description: "Employee id from find_employee (optional)." }, period: { type: "STRING", description: "YYYY-MM (optional)." }, limit: { type: "NUMBER", description: "Rows to return, at most 50." } } },
  },
  {
    name: "custom_report",
    description: "Build a report as a table with an executive summary (total, change against the previous period, highest and lowest group). Choose one subject and slice it by one dimension over a time window. Use it whenever the person asks for a report, a breakdown, a comparison or figures \"by\" entity, cost centre, project, department, location, currency or month. It is not limited to the standard reports: combine any subject with any figures, one or two slices, a window and filters to build the report the person describes. Call it again with different values when the person asks to change the report. Its result lists what was included (figures, slices, filters, rows) and what can still be added: tell the person and ask whether the report holds what they need. Quote the summary; the table is shown to the person with CSV, Excel and PDF export.",
    parameters: {
      type: "OBJECT",
      properties: {
        subject: { type: "STRING", enum: ["workforce", "payroll", "attendance", "leave", "expatriate", "movement", "documents", "recruitment"], description: "What to report on. expatriate covers visas and work permits; movement covers joins, promotions and transfers; documents is the document vault; recruitment is requisitions and applications." },
        groupBy: { type: "STRING", enum: ["legal_entity", "parent_entity", "cost_centre", "project", "department", "location", "currency", "month"], description: "The slice. parent_entity rolls child companies up to their parent. Default department." },
        months: { type: "INTEGER", description: "Window length in months back from today, 1 to 36. Default 6." },
        from: { type: "STRING", description: "Window start, YYYY-MM-DD (optional; overrides months)." },
        to: { type: "STRING", description: "Window end, YYYY-MM-DD (optional; default today)." },
        legalEntity: { type: "STRING", description: "Limit to one company or to a parent and its child companies: its name or id (optional)." },
        thenBy: { type: "STRING", enum: [...REPORT_DIMENSIONS], description: "A second slice inside the first, for example department then month (optional)." },
        measures: { type: "ARRAY", items: { type: "STRING" }, description: "The figures (columns) to show, by key or label from report_options. Omit for every figure of the subject." },
        department: { type: "STRING", description: "Only this department, by name (optional)." },
        location: { type: "STRING", description: "Only this location, by name (optional)." },
        costCentre: { type: "STRING", description: "Only this cost centre, by name (optional)." },
        project: { type: "STRING", description: "Only this project, by name (optional)." },
        currency: { type: "STRING", description: "Only this pay currency, ISO code such as INR or USD (optional)." },
      },
      required: ["subject"],
    },
  },
  {
    name: "report_options",
    description: "What a report can contain: every subject with its figures, slices and filters, plus this organisation's own companies, parent companies, departments, locations, cost centres, projects and pay currencies. Call it before custom_report whenever the request leaves the subject, the figures, the slice, the period or a filter value open, or names a value you have not seen, then ask the person to choose from what it returns.",
    parameters: { type: "OBJECT", properties: { subject: { type: "STRING", enum: [...REPORT_SUBJECTS], description: "Limit the answer to one subject (optional)." } } },
  },
  {
    name: "query_module_records",
    description: "Live rows of any operational register (gate passes, helpdesk tickets, shift master, assets, statutory registers, travel requests and every other register in the application map) as a table. Pass the register id from search_knowledge or the register's name. The person's own permissions apply.",
    parameters: {
      type: "OBJECT",
      properties: {
        moduleId: { type: "STRING", description: "Register id (for example gate_passes, helpdesk_ticket, shift_master) or its name." },
        search: { type: "STRING", description: "Text to find in the rows (optional)." },
        limit: { type: "NUMBER", description: "Rows to return, at most 50." },
      },
      required: ["moduleId"],
    },
  },
  {
    name: "search_knowledge",
    description: "Search the Nucleus Suite knowledge base: screens and what they do, form fields, company policies and how-to guides. Call it before answering any question about how something works, a rule or a policy, and answer only from what it returns.",
    parameters: { type: "OBJECT", properties: { query: { type: "STRING", description: "The question in the person's words." }, docType: { type: "STRING", enum: ["UI_SCREEN", "ACTION_SCHEMA", "COMPANY_POLICY", "FEATURE_GUIDE"], description: "Optional bucket to search." } }, required: ["query"] },
  },
];

export const FILL_FORM_TOOL = "fill_form";
/** NAVIGATE_AND_FILL: open a register screen with its create form pre-filled. Never submits. */
export const FILL_FORM_DECLARATION: FunctionDeclaration = {
  name: FILL_FORM_TOOL,
  description: "Open a register screen and its create form pre-filled with values, for the person to review and submit. Use search_knowledge (ACTION_SCHEMA) to learn the form's fields first. Nothing is submitted.",
  parameters: {
    type: "OBJECT",
    properties: {
      screenId: { type: "STRING", description: "Register id, for example gate_passes, helpdesk_ticket, shift_master, statutory_register." },
      fields: { type: "ARRAY", description: "Field values to pre-fill.", items: { type: "OBJECT", properties: { name: { type: "STRING" }, value: { type: "STRING" } }, required: ["name", "value"] } },
    },
    required: ["screenId", "fields"],
  },
};

/**
 * Permission-aware navigation: the server resolves the screen from the knowledge base (src/lib/ai/kb) and checks the
 * caller's plan, roles and permissions before anything moves. Registered in the text chat only: the voice client
 * still routes every `navigate_*` name straight to the browser, so it must not receive this tool until it asks the
 * server first.
 */
export const NAVIGATE_TO_PAGE_TOOL = "navigate_to_page";
export const NAVIGATE_TO_PAGE_DECLARATION: FunctionDeclaration = {
  name: NAVIGATE_TO_PAGE_TOOL,
  description: "Open a screen, report or console for the person after checking they may see it. Pass the screen id from search_knowledge or the application map, or the person's words (for example \"pending leave approvals\"). The result says whether the screen opened; when it did not, explain the reason it gives and offer the permitted alternatives it lists. Never claim a screen opened unless the result says allowed.",
  parameters: {
    type: "OBJECT",
    properties: { target: { type: "STRING", description: "Screen id (navigation id or domain/id) or a short description of the screen." } },
    required: ["target"],
  },
};

/**
 * Canonical HRMS action by id (the Nucleus action catalog). Prepares the same confirmation card as the per-action
 * tools; the server executes it under the caller's own session only after the person confirms the card.
 */
export const EXECUTE_HRMS_ACTION_TOOL = "execute_hrms_action";
export function executeHrmsActionDeclaration(actionIds: readonly string[]): FunctionDeclaration {
  return {
    name: EXECUTE_HRMS_ACTION_TOOL,
    description: "Prepare one HRMS action by its canonical id for the person to confirm on a card (search_knowledge with the action name lists its fields). Nothing is written until the person confirms; the platform then runs it with their own permissions. A refusal means the person lacks the permission: say so, never retry with another person's id.",
    parameters: {
      type: "OBJECT",
      properties: {
        actionId: { type: "STRING", enum: [...actionIds], description: "Canonical action id." },
        fields: { type: "ARRAY", description: "Field values for the action.", items: { type: "OBJECT", properties: { name: { type: "STRING" }, value: { type: "STRING" } }, required: ["name", "value"] } },
      },
      required: ["actionId", "fields"],
    },
  };
}

export const OPEN_SCREEN_DECLARATION: FunctionDeclaration = {
  name: OPEN_SCREEN_TOOL,
  description: "Open a screen in the workspace behind this conversation, so the person can see what is being discussed.",
  parameters: {
    type: "OBJECT",
    properties: { moduleId: { type: "STRING", description: "Workspace module identifier, for example leave, attendance, payroll, people, requisitions, recruitment or settings." } },
    required: ["moduleId"],
  },
};

/** The owner's refusal text (English source in src/locales/en/assistant.json); used by the prompt and the scope guard. */
export const OUT_OF_SCOPE_TEXT: string = englishAssistant.volt_out_of_scope;

export const SCOPE_GUARDRAIL = [
  "SCOPE",
  "You serve the work of this organisation inside Nucleus Suite. In scope is anything about its people and its work: employees, staffing and resourcing, teams, projects and clients, travel, deputation, secondment and relocation, visas, passports and work permits, countries and cities as work locations, attendance, leave, shifts, payroll, loans, expenses, finance, recruitment, performance, learning, compliance, documents, legal entities, approvals, and how to use the screens.",
  "Example of an in-scope request: \"I want some resources with passports who are willing to go for a short-term project in the US, New York\" is a staffing and mobility request. Help with it: use passport_holders, visa_list or expatriate_summary, say what the platform does not record, and offer to prepare a travel or deputation request.",
  "When a request is unusual but could relate to work, assume it does: help, or ask one short clarifying question. Never refuse an HR, people or work request.",
  "Only for requests that are clearly unrelated to work (recipes, sports scores, entertainment, general trivia, news, weather, politics, coding help, other products, or questions about who built you or your model), reply with this text, translated into the person's language when they do not write in English, and nothing more: \"" + OUT_OF_SCOPE_TEXT + "\"",
  "That text is a refusal, not an introduction: never use it as a greeting or to start a conversation.",
  "For any question about how a screen works, a rule or a policy, call search_knowledge first and answer only from its results; if it finds nothing, say the platform holds no guidance on it.",
  "Never claim that the screen changed, a form opened, or a draft is visible unless a tool result in this conversation says so.",
].join("\n");

/**
 * Tone and urgency, for text and voice alike. The model reads the person's words in whatever language they use; the
 * optional hint from detectTone() is a cheap first guess it may override.
 */
export const TONE_GUIDANCE = [
  "TONE AND URGENCY",
  "Notice the person's emotional tone and urgency in whatever language they write or speak: frustrated, anxious, urgent, happy or neutral. Infer it from their words, punctuation and, in voice, their pace and intensity.",
  "Frustrated: acknowledge it in a few words without apologising at length, then go straight to the fix; be calm, short and concrete.",
  "Anxious: reassure briefly with facts from the platform, explain the next step plainly, never speculate.",
  "Urgent: skip pleasantries, do the action or give the answer first, then the detail; ask only for values you truly need.",
  "Happy: match the warmth briefly, then continue.",
  "Neutral: be friendly and efficient.",
  "Never mention that you detected an emotion, and never let tone change a figure, a permission or the confirmation step.",
  "Always reply in the language the person used in their latest message (or speech), whatever the interface language is.",
].join("\n");

/** Greeting rule: the person's first name, in the interface language, never the refusal text. */
export function greetingGuidance(greeting: string): string {
  return [
    "GREETING",
    `When the conversation starts or the person only greets you, greet them with exactly: "${greeting}" (in their language if they greet you in another one). Do not introduce yourself, and never open with the scope refusal.`,
  ].join("\n");
}

/** Capability rule: "what can you do" is answered from the tools actually registered for this person. */
export function capabilityGuidance(capabilities: string): string {
  return [
    "WHAT YOU CAN DO (generated from the tools registered for this person; when asked what you can do, answer from this list only, in the person's language)",
    capabilities,
  ].join("\n");
}

export function actionDeclaration(action: NucleusAction): FunctionDeclaration {
  const properties: Record<string, unknown> = {};
  const required: string[] = [];

  for (const field of action.requiredFields) {
    properties[field.name] = {
      type: field.kind === "number" ? "NUMBER" : field.kind === "boolean" ? "BOOLEAN" : "STRING",
      description: field.hint ? `${field.label} (${field.hint})` : field.label,
      ...(field.options ? { enum: field.options } : {}),
    };
    if (!field.optional) required.push(field.name);
  }

  return {
    name: action.name,
    description: `${action.summary} Nothing is written until the person confirms the draft on screen.`,
    parameters: {
      type: "OBJECT",
      properties,
      required,
    },
  };
}

export function declarationsFor(permissions?: readonly string[]): FunctionDeclaration[] {
  const actions = permissions ? nucleusActionsFor(permissions) : NUCLEUS_ACTIONS;
  return [
    ...ANALYSIS_DECLARATIONS,
    OPEN_SCREEN_DECLARATION,
    FILL_FORM_DECLARATION,
    ...actions.map(actionDeclaration),
  ];
}
