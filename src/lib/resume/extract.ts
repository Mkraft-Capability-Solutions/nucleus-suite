/**
 * Resume text extractor. Pure and deterministic: it runs on the device over text that was pasted or
 * read from a file (see `fileText.ts`) and returns structured findings. Nothing here is uploaded and
 * every finding is a suggestion the person confirms in the employee form.
 *
 * Strategy: normalise the text, split it into sections by common headings, read "Label: value"
 * pairs anywhere, then parse education and employment blocks line by line around dates.
 */

export type ResumeEducation = {
  degree: string;
  /** PL_EDUCATION_LEVEL value inferred from the degree ("graduate", "post_graduate", ...), or "". */
  level: string;
  institute: string;
  year: string;
  score: string;
};

export type ResumeJob = {
  company: string;
  title: string;
  /** ISO date (first of the month) or "". */
  from: string;
  /** ISO date or "" when the role is current. */
  to: string;
  current: boolean;
};

export type ResumeAddress = { line1: string; city: string; state: string; pincode: string; country: string };

export type ResumeExtraction = {
  fullName: string;
  firstName: string;
  middleName: string;
  lastName: string;
  email: string;
  /** Phone as written, normalised to "+<cc> <national>" when a country code is present. */
  phone: string;
  /** National significant number of an Indian mobile (10 digits) or "". */
  mobileIn: string;
  altMobileIn: string;
  dateOfBirth: string;
  gender: "" | "male" | "female" | "other";
  maritalStatus: string;
  fatherName: string;
  nationality: string;
  motherTongue: string;
  address: ResumeAddress;
  linkedin: string;
  github: string;
  pan: string;
  /** Full Aadhaar (12 digits) only when written in full; masked numbers go to `aadhaarMasked`. */
  aadhaar: string;
  aadhaarMasked: string;
  passport: string;
  totalExperienceYears: string;
  currentCompany: string;
  currentDesignation: string;
  education: ResumeEducation[];
  experience: ResumeJob[];
  skills: string[];
  languages: string[];
  noticePeriod: string;
  currentCtc: string;
  expectedCtc: string;
};

type SectionKey = "summary" | "education" | "experience" | "skills" | "languages" | "personal" | "projects" | "other";

// First match wins. Summary goes first: "Professional summary" also fits the experience pattern, and filing the
// summary under experience puts its sentence next to the first job, where it is mistaken for the job title.
const HEADINGS: ReadonlyArray<[SectionKey, RegExp]> = [
  ["summary", /^(summary|profile|professional\s+summary|career\s+objective|objective|about\s+me|profile\s+summary)$/i],
  ["education", /^(education(al)?(\s+(qualifications?|details|background))?|academic(s|\s+(qualifications?|details|background|profile))?|qualifications?)$/i],
  ["experience", /^((professional|work|employment|career)\s+(experience|history|summary)|experience|work\s+history|employment|employment\s+details|career\s+history|professional\s+background)$/i],
  ["skills", /^((technical|key|core|professional|it)\s+)?(skills?|competenc(y|ies)|expertise|skill\s*set)(\s+summary)?$/i],
  ["languages", /^(languages?(\s+known)?|linguistic\s+proficiency)$/i],
  ["personal", /^(personal\s+(details|information|profile|data)|contact(\s+(details|information))?)$/i],
  ["projects", /^(projects?|key\s+projects|academic\s+projects|certifications?|achievements|awards|hobbies|interests|declaration|references?|trainings?)$/i],
];

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};
const MONTH_RE = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const POINT = `(?:${MONTH_RE}\\.?[\\s,'-]*\\d{2,4}|\\d{1,2}[/.-]\\d{4}|\\d{4}[/.-]\\d{1,2}|(?:19|20)\\d{2})`;
const PRESENT = "(?:present|current(?:ly)?|now|till\\s+date|to\\s+date|ongoing|date)";
const RANGE = new RegExp(`(${POINT})\\s*(?:-|–|—|to|till|until|~)\\s*(${POINT}|${PRESENT})`, "i");
const TITLE_WORDS = /\b(engineer|manager|analyst|designer|developer|lead|consultant|specialist|executive|officer|technician|operator|supervisor|associate|architect|intern|trainee|director|head|administrator|accountant|scientist|programmer|tester|coordinator|assistant|representative|advisor|clerk|vice president|vp|president|founder|cto|ceo|cfo|principal|staff|teacher|lecturer|professor|nurse|doctor|electrician|fitter|welder|driver|helper|storekeeper|foreman|chemist|pharmacist|sales|marketing|hr|recruiter)\b/i;
const COMPANY_WORDS = /\b(ltd|limited|pvt|private|inc|llc|llp|corp(oration)?|co\.|company|technologies|technology|solutions|systems|services|software|labs|industries|enterprises|group|consulting|bank|motors|steel|pharma|infotech|global|international|logistics|foods|hospital)\b/i;
const INSTITUTE_WORDS = /\b(university|college|institute|institution|school|academy|iit|nit|iiit|iim|bits|vidyalaya|polytechnic|board|cbse|icse|state board|faculty|campus)\b/i;

const DEGREES: ReadonlyArray<[RegExp, string, string]> = [
  [/\bph\.?\s?d\b|\bdoctor(ate)?\s+of\b/i, "PhD", "doctorate"],
  [/\bm\.?\s?tech\b/i, "M.Tech", "post_graduate"],
  [/\bm\.?\s?e\.?(?=\s|,|$|\()/i, "M.E.", "post_graduate"],
  [/\bmba\b|\bpgdm\b|\bpgdba\b/i, "MBA", "post_graduate"],
  [/\bmca\b/i, "MCA", "post_graduate"],
  [/\bm\.?\s?sc\b/i, "M.Sc", "post_graduate"],
  [/\bm\.?\s?com\b/i, "M.Com", "post_graduate"],
  [/\bm\.?\s?a\.?(?=\s|,|$)/, "M.A.", "post_graduate"],
  [/\bmaster(?:'s)?\s+of\s+[\p{L} ]+|\bmasters?\b/iu, "Master's", "post_graduate"],
  [/\bb\.?\s?tech\b/i, "B.Tech", "graduate"],
  [/\bb\.?\s?e\.?(?=\s|,|$|\()/i, "B.E.", "graduate"],
  [/\bbca\b/i, "BCA", "graduate"],
  [/\bbba\b|\bbbm\b/i, "BBA", "graduate"],
  [/\bb\.?\s?sc\b/i, "B.Sc", "graduate"],
  [/\bb\.?\s?com\b/i, "B.Com", "graduate"],
  [/\bb\.?\s?a\.?(?=\s|,|$)/, "B.A.", "graduate"],
  [/\bbachelor(?:'s)?\s+of\s+[\p{L} ]+|\bbachelors?\b/iu, "Bachelor's", "graduate"],
  [/\bdiploma\b/i, "Diploma", "diploma"],
  [/\biti\b/i, "ITI", "iti"],
  [/\b(12th|xii|hsc|class\s+12|class\s+xii|higher\s+secondary|intermediate|puc|senior\s+secondary)\b/i, "12th", "12th_puc"],
  [/\b(10th|ssc|sslc|class\s+10|class\s+x|matriculation|secondary\s+school)\b/i, "10th", "10th_sslc"],
];

const INDIAN_STATES = [
  "Andhra Pradesh", "Arunachal Pradesh", "Assam", "Bihar", "Chhattisgarh", "Goa", "Gujarat", "Haryana", "Himachal Pradesh",
  "Jharkhand", "Karnataka", "Kerala", "Madhya Pradesh", "Maharashtra", "Manipur", "Meghalaya", "Mizoram", "Nagaland", "Odisha",
  "Punjab", "Rajasthan", "Sikkim", "Tamil Nadu", "Telangana", "Tripura", "Uttar Pradesh", "Uttarakhand", "West Bengal",
  "Andaman and Nicobar Islands", "Chandigarh", "Dadra and Nagar Haveli and Daman and Diu", "Delhi", "Jammu and Kashmir", "Ladakh",
  "Lakshadweep", "Puducherry",
];
const STATE_ALIASES: Record<string, string> = { "new delhi": "Delhi", "nct of delhi": "Delhi", orissa: "Odisha", pondicherry: "Puducherry", "j&k": "Jammu and Kashmir" };
const COUNTRIES = ["India", "United States", "USA", "United Kingdom", "UK", "Canada", "Australia", "Singapore", "Germany", "UAE", "United Arab Emirates", "Japan", "France", "Netherlands"];
const NOT_NAME = /\b(resume|curriculum|vitae|cv|biodata|bio-data|profile|summary|objective|contact|address|email|phone|mobile)\b/i;

const clean = (value: string) => value.replace(/\s+/g, " ").replace(/^[\s:|•·\-–—*,]+|[\s:|•·\-–—*,]+$/g, "").trim();
const titleCase = (value: string) => value.toLowerCase().replace(/(^|[\s.'-])(\p{L})/gu, (_m, sep: string, ch: string) => sep + ch.toUpperCase());
const pad = (n: number) => String(n).padStart(2, "0");

function normaliseText(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/[   ]/g, " ")
    .replace(/[‐-‒]/g, "-")
    .replace(/\t/g, "  ")
    .replace(/[ ]{3,}(?=\S)/g, "  ")
    .replace(/[●▪•➢‣◦]/g, "•");
}

/** "Jan 2020", "01/2020", "2020-03", "2019" → ISO first-of-month; "" when unreadable. */
export function parseMonthYear(raw: string): string {
  const value = raw.trim().toLowerCase();
  const named = new RegExp(`^(${MONTH_RE})\\.?[\\s,'-]*(\\d{2,4})$`, "i").exec(value);
  if (named) {
    const month = MONTHS[named[1]!.slice(0, named[1]!.startsWith("sept") ? 4 : 3)] ?? 1;
    let year = Number(named[2]);
    if (year < 100) year += year > 50 ? 1900 : 2000;
    return `${year}-${pad(month)}-01`;
  }
  const mY = /^(\d{1,2})[/.-](\d{4})$/.exec(value);
  if (mY && Number(mY[1]) >= 1 && Number(mY[1]) <= 12) return `${mY[2]}-${pad(Number(mY[1]))}-01`;
  const yM = /^(\d{4})[/.-](\d{1,2})$/.exec(value);
  if (yM && Number(yM[2]) >= 1 && Number(yM[2]) <= 12) return `${yM[1]}-${pad(Number(yM[2]))}-01`;
  const y = /^((?:19|20)\d{2})$/.exec(value);
  if (y) return `${y[1]}-01-01`;
  return "";
}

/** Full dates as written on Indian resumes: dd/mm/yyyy, dd-mm-yyyy, 12 May 1995, May 12, 1995, 1995-05-12. */
export function parseFullDate(raw: string): string {
  const value = raw.trim().replace(/(\d)(st|nd|rd|th)\b/gi, "$1");
  const valid = (y: number, m: number, d: number) => {
    const date = new Date(Date.UTC(y, m - 1, d));
    return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d ? `${y}-${pad(m)}-${pad(d)}` : "";
  };
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(value);
  if (m) return valid(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/.exec(value);
  if (m) {
    let year = Number(m[3]);
    if (year < 100) year += year > 30 ? 1900 : 2000;
    return valid(year, Number(m[2]), Number(m[1])) || valid(year, Number(m[1]), Number(m[2]));
  }
  m = new RegExp(`^(\\d{1,2})[\\s-]+(${MONTH_RE})\\.?[\\s,-]+(\\d{4})$`, "i").exec(value);
  if (m) return valid(Number(m[3]), MONTHS[m[2]!.toLowerCase().slice(0, 3)] ?? 0, Number(m[1]));
  m = new RegExp(`^(${MONTH_RE})\\.?\\s+(\\d{1,2}),?\\s+(\\d{4})$`, "i").exec(value);
  if (m) return valid(Number(m[3]), MONTHS[m[1]!.toLowerCase().slice(0, 3)] ?? 0, Number(m[2]));
  return "";
}

function headingOf(line: string): SectionKey | null {
  const bare = line.replace(/[:\-–—_=#*•|]+$/g, "").replace(/^[#*•\s]+/, "").trim();
  if (!bare || bare.length > 48) return null;
  for (const [key, re] of HEADINGS) if (re.test(bare)) return key;
  return null;
}

function splitSections(lines: readonly string[]): Map<SectionKey | "head", string[]> {
  const sections = new Map<SectionKey | "head", string[]>([["head", []]]);
  let current: SectionKey | "head" = "head";
  for (const line of lines) {
    const heading = headingOf(line);
    if (heading) { current = heading; if (!sections.has(current)) sections.set(current, []); continue; }
    // "Skills: Java, SQL" is a heading with inline content.
    const inline = /^([\p{L} ]{3,32}):\s*(.+)$/u.exec(line);
    const inlineKey = inline ? headingOf(inline[1]!) : null;
    if (inline && inlineKey && (inlineKey === "skills" || inlineKey === "languages")) {
      sections.set(inlineKey, [...(sections.get(inlineKey) ?? []), inline[2]!]);
      continue;
    }
    sections.get(current)!.push(line); // set above whenever current changes
  }
  return sections;
}

/** First value of a "Label: value" pair whose label matches. */
function labelled(lines: readonly string[], label: RegExp): string {
  for (const line of lines) {
    const pair = new RegExp(`(?:^|\\s|\\|)(?:${label.source})\\s*(?::|-|–|=|\\s{2,})\\s*(.+?)(?:\\s{2,}|\\s\\|\\s|$)`, "i").exec(line);
    if (pair && clean(pair[1]!)) return clean(pair[1]!);
  }
  return "";
}

function splitName(full: string): Pick<ResumeExtraction, "firstName" | "middleName" | "lastName"> {
  const words = full.split(/\s+/).filter((word) => !/^(mr|mrs|ms|miss|dr|shri|smt)\.?$/i.test(word));
  if (words.length === 0) return { firstName: "", middleName: "", lastName: "" };
  if (words.length === 1) return { firstName: words[0]!, middleName: "", lastName: "" };
  return { firstName: words[0]!, middleName: words.slice(1, -1).join(" "), lastName: words[words.length - 1]! };
}

function findName(lines: readonly string[], email: string): string {
  const explicitLine = lines.slice(0, 40).map((line) => /^(?:full\s+name|name|candidate\s+name)\s*[:\-–]\s*(.+)$/i.exec(line)).find(Boolean);
  const explicit = explicitLine ? clean(explicitLine[1]!.split(/\s{2,}|\s\|\s/)[0]!) : "";
  if (explicit && /^[\p{L} .'-]{2,80}$/u.test(explicit)) return explicit;
  for (const line of lines.slice(0, 8)) {
    const candidate = clean(line.split(/\s{2,}|\s\|\s|,/)[0] ?? "");
    const words = candidate.split(/\s+/);
    if (NOT_NAME.test(candidate) || /[@\d/]/.test(candidate) || headingOf(candidate)) continue;
    if (words.length < 2 || words.length > 5) continue;
    if (!words.every((word) => /^[\p{L}.'-]+$/u.test(word))) continue;
    if (TITLE_WORDS.test(candidate) && words.length > 2) continue;
    return candidate === candidate.toUpperCase() ? titleCase(candidate) : candidate;
  }
  // Fall back to the email local part ("priya.sharma@" → "Priya Sharma").
  const local = email.split("@")[0] ?? "";
  const parts = local.split(/[._-]/).filter((part) => /^[a-z]{2,}$/i.test(part));
  return parts.length >= 2 ? titleCase(parts.slice(0, 3).join(" ")) : "";
}

type Phone = { display: string; mobileIn: string };

function findPhones(text: string): Phone[] {
  const out: Phone[] = [];
  const re = /(?<![\w/.-])(\+\s?\d{1,3}[\s.-]?)?\(?\d{2,5}\)?(?:[\s.-]?\d{2,5}){1,4}(?![\w/.-])/g;
  for (const match of text.matchAll(re)) {
    const raw = match[0].trim();
    const digits = raw.replace(/\D/g, "");
    if (digits.length < 10 || digits.length > 14) continue;
    if (/^(19|20)\d{2}\s*[-–]\s*(19|20)\d{2}$/.test(raw)) continue;
    const plus = raw.startsWith("+");
    let mobileIn = "";
    if ((plus && digits.startsWith("91") && digits.length === 12) || (!plus && digits.length === 12 && digits.startsWith("91"))) mobileIn = digits.slice(2);
    else if (!plus && digits.length === 11 && digits.startsWith("0")) mobileIn = digits.slice(1);
    else if (!plus && digits.length === 13 && digits.startsWith("091")) mobileIn = digits.slice(3);
    else if (!plus && digits.length === 10) mobileIn = digits;
    if (mobileIn && !/^[6-9]/.test(mobileIn)) mobileIn = "";
    if (!plus && !mobileIn) continue;
    const display = plus ? `+${digits.slice(0, digits.length - 10)} ${digits.slice(-10)}` : mobileIn;
    if (!out.some((phone) => phone.display === display)) out.push({ display, mobileIn });
  }
  return out;
}

function findAddress(lines: readonly string[], text: string): ResumeAddress {
  const address: ResumeAddress = { line1: "", city: "", state: "", pincode: "", country: "" };
  let source = labelled(lines, /(?:present|current|permanent|residential|postal|mailing)?\s*address|location|residence/);
  if (!source) source = lines.find((line) => /\b[1-9]\d{2}\s?\d{3}\b/.test(line) && /,/.test(line) && !RANGE.test(line)) ?? "";
  const hay = source || text;
  const pin = /(?:pin(?:\s*code)?|zip)?[\s:-]*\b([1-9]\d{2})\s?(\d{3})\b/i.exec(source || "") ?? /(?:pin(?:\s*code)?|pincode)[\s:-]*([1-9]\d{2})\s?(\d{3})\b/i.exec(text);
  if (pin) address.pincode = `${pin[1]}${pin[2]}`;
  const lower = hay.toLowerCase();
  const state = INDIAN_STATES.find((name) => lower.includes(name.toLowerCase()))
    ?? Object.entries(STATE_ALIASES).find(([alias]) => new RegExp(`\\b${alias.replace(/[&]/g, "\\&")}\\b`).test(lower))?.[1];
  if (state) address.state = state;
  const country = COUNTRIES.find((name) => new RegExp(`\\b${name}\\b`, "i").test(hay));
  if (country) address.country = /^(usa|united states)$/i.test(country) ? "United States" : /^uk$/i.test(country) ? "United Kingdom" : country;
  else if (address.state || address.pincode) address.country = "India";
  if (source) {
    const parts = source.split(/,|\s-\s/).map(clean).filter(Boolean);
    const stripped = parts
      .map((part) => part.replace(/\b[1-9]\d{2}\s?\d{3}\b/, "").replace(/\bpin(\s*code)?\b[:\s-]*/i, "").trim())
      .filter((part) => part && !(address.country && part.toLowerCase() === address.country.toLowerCase()) && !(address.state && part.toLowerCase() === address.state.toLowerCase()));
    const cityPart = [...stripped].reverse().find((part) => /^[\p{L} .'-]{2,40}$/u.test(part) && part.split(/\s+/).length <= 3);
    if (cityPart) address.city = cityPart.replace(/\s*\(.*$/, "");
    const lineParts = stripped.filter((part) => part !== cityPart);
    address.line1 = lineParts.join(", ").slice(0, 200);
    if (!address.line1 && stripped.length === 1 && parts.length > 2) address.line1 = stripped[0]!;
  }
  return address;
}

function detectDegree(line: string): { degree: string; level: string } | null {
  for (const [re, label, level] of DEGREES) {
    const match = re.exec(line);
    if (!match) continue;
    // Keep the specialisation: "B.Tech in Computer Science", "Bachelor of Engineering (ECE)".
    const after = line.slice(match.index + match[0].length);
    const spec = /^\s*(?:in|\(|-|,)?\s*((?:computer|information|electronics|electrical|mechanical|civil|chemical|commerce|science|arts|business|finance|marketing|human|data|software|production|instrumentation|biotech|physics|chemistry|mathematics|economics|english|accountancy|management)[\p{L} &.]*)/iu.exec(after);
    const base = /^(bachelor|master|doctor)/i.test(match[0]) ? titleCase(clean(match[0])) : label;
    const degree = spec ? `${base} ${/^\(/.test(after.trim()) ? `(${clean(spec[1]!).replace(/\)$/, "")})` : `in ${titleCase(clean(spec[1]!).replace(/\)$/, ""))}`}` : base;
    return { degree: degree.replace(/\s+/g, " ").trim().slice(0, 100), level };
  }
  return null;
}

const SCORE = /(\d{1,3}(?:\.\d{1,2})?\s?%|(?:c?gpa|cpi|sgpa)\s*[:\-]?\s*\d{1,2}(?:\.\d{1,2})?(?:\s*\/\s*\d{1,2}(?:\.\d+)?)?|\d(?:\.\d{1,2})?\s*\/\s*10\b|(?:first|second|third)\s+class(?:\s+with\s+distinction)?|distinction)/i;
const YEAR = /\b(19[5-9]\d|20\d{2})\b/g;

function parseEducation(lines: readonly string[], allLines: readonly string[], currentYear: number): ResumeEducation[] {
  const source = lines.length > 0 ? lines : allLines;
  const rows: ResumeEducation[] = [];
  for (let i = 0; i < source.length; i += 1) {
    const line = source[i]!;
    const found = detectDegree(line);
    if (!found) continue;
    if (lines.length === 0 && TITLE_WORDS.test(line) && !INSTITUTE_WORDS.test(line)) continue;
    // A row's details sit on this line and up to two lines after it, before the next degree.
    const block = [line];
    for (let j = i + 1; j < Math.min(source.length, i + 3); j += 1) {
      if (detectDegree(source[j]!) || headingOf(source[j]!)) break;
      block.push(source[j]!);
    }
    const joined = block.join("  ");
    const years = (joined.match(YEAR) ?? []).map(Number).filter((year) => year <= currentYear + 6);
    const instituteFrom = (text: string) => text.split(/\s{2,}|\s\|\s|,|\s[-–]\s|\s@\s|\sfrom\s/i).map(clean).find((part) => INSTITUTE_WORDS.test(part) && !detectDegree(part));
    let institute = instituteFrom(joined) ?? "";
    if (!institute) {
      const other = block.slice(1).map(clean).find((part) => part && !SCORE.test(part) && !/^\d{4}/.test(part) && part.length > 3);
      if (other) institute = other.replace(YEAR, "").replace(/[-–|()]+\s*$/, "").trim();
    }
    const score = SCORE.exec(joined)?.[0] ?? "";
    const row: ResumeEducation = {
      degree: found.degree,
      level: found.level,
      institute: institute.replace(/\(\s*\d{4}.*$/, "").replace(YEAR, "").replace(/\s*[-–|]\s*$/, "").trim().slice(0, 150),
      year: years.length ? String(Math.max(...years)) : "",
      score: clean(score).slice(0, 50),
    };
    if (!rows.some((existing) => existing.degree === row.degree && existing.year === row.year)) rows.push(row);
  }
  return rows.slice(0, 20);
}

function classifyParts(parts: readonly string[]): { company: string; title: string } {
  let company = "";
  let title = "";
  for (const part of parts) {
    if (!part || part.length > 90) continue;
    if (!title && TITLE_WORDS.test(part) && !COMPANY_WORDS.test(part)) { title = part; continue; }
    if (!company && COMPANY_WORDS.test(part)) { company = part; continue; }
  }
  for (const part of parts) {
    if (!part || part.length > 90 || part === title || part === company) continue;
    if (/^(remote|hybrid|onsite|full[\s-]?time|part[\s-]?time|contract|internship)$/i.test(part)) continue;
    if (INDIAN_STATES.some((state) => state.toLowerCase() === part.toLowerCase())) continue;
    if (!title && TITLE_WORDS.test(part)) title = part;
    else if (!company && /^[\p{Lu}0-9&]/u.test(part)) company = part;
  }
  return { company, title };
}

function splitParts(text: string): string[] {
  const at = /^(.+?)\s+(?:at|@)\s+(.+)$/i.exec(text);
  if (at) return [clean(at[1]!), ...splitParts(at[2]!)];
  return text.split(/\s{2,}|\s\|\s|\|| — | – | - |,\s|\t|\(|\)/).map(clean).filter((part) => part && !/^(location|duration|period)$/i.test(part));
}

function parseExperience(lines: readonly string[], allLines: readonly string[]): ResumeJob[] {
  const scoped = lines.length > 0;
  const source = scoped ? lines : allLines;
  const jobs: ResumeJob[] = [];
  let lastRangeIndex = -1;
  // Key-value blocks: "Company: X", "Designation: Y", "Duration: Jan 2020 - Present".
  for (let i = 0; i < source.length; i += 1) {
    const line = source[i]!;
    const range = RANGE.exec(line);
    if (!range) continue;
    if (!scoped && !(TITLE_WORDS.test(line) || COMPANY_WORDS.test(line) || TITLE_WORDS.test(source[i - 1] ?? ""))) { lastRangeIndex = i; continue; }
    if (detectDegree(line) && !TITLE_WORDS.test(line)) { lastRangeIndex = i; continue; }
    const rest = clean(line.replace(range[0], " ").replace(/\b(duration|period|from|dates?)\s*:/i, ""));
    const context: string[] = [];
    for (let j = i - 1; j > lastRangeIndex && j >= i - 3; j -= 1) {
      const previous = source[j]!;
      if (/^[•*▪-]\s/.test(previous) || previous.length > 120) break;
      context.unshift(previous);
    }
    const labelledCompany = labelled([...context, line], /company|organi[sz]ation|employer/);
    const labelledTitle = labelled([...context, line], /designation|role|position|title/);
    const parts = [...splitParts(rest), ...context.flatMap(splitParts)];
    const guess = classifyParts(parts);
    const company = clean(labelledCompany || guess.company).replace(/\s*\(.*$/, "");
    const title = clean(labelledTitle || guess.title);
    const current = new RegExp(`^${PRESENT}$`, "i").test(range[2]!.trim());
    lastRangeIndex = i;
    if (!company && !title) continue;
    jobs.push({ company: company.slice(0, 150), title: title.slice(0, 100), from: parseMonthYear(range[1]!), to: current ? "" : parseMonthYear(range[2]!), current });
  }
  if (jobs.length === 0) {
    // "Senior Engineer at Infosys" without dates.
    for (const line of source) {
      const at = /^([\p{L} ,./&-]{3,80}?)\s+(?:at|@)\s+(\p{Lu}[\p{L}0-9 .&-]{1,80})/u.exec(clean(line));
      if (at && TITLE_WORDS.test(at[1]!)) jobs.push({ company: clean(at[2]!), title: clean(at[1]!), from: "", to: "", current: false });
    }
  }
  return jobs.slice(0, 20);
}

function listItems(lines: readonly string[]): string[] {
  const items = lines
    .flatMap((line) => line.replace(/^[^:]{2,30}:\s*/, (prefix) => (/[,|•]/.test(line.slice(prefix.length)) ? "" : prefix)).split(/[,|•;·]|\s{2,}|\s-\s/))
    .map((item) => clean(item.replace(/\(.*?\)/g, "")))
    .filter((item) => item.length >= 2 && item.length <= 40 && !/^(and|etc)$/i.test(item));
  return [...new Set(items)].slice(0, 40);
}

function totalExperience(text: string, jobs: readonly ResumeJob[], today: string): string {
  const stated = /(\d{1,2}(?:\.\d{1,2})?)\s*\+?\s*(?:years?|yrs?)(?:\s*(?:and\s*)?(\d{1,2})\s*months?)?(?:\s+of)?(?:\s+(?:total|overall|professional|industry|work|relevant|it))*\s+(?:experience|exp)/i.exec(text)
    ?? /(?:total|overall)\s+(?:work\s+)?experience\s*[:\-]?\s*(\d{1,2}(?:\.\d{1,2})?)\s*\+?\s*(?:years?|yrs?)(?:\s*(\d{1,2})\s*months?)?/i.exec(text);
  if (stated) {
    const years = Number(stated[1]) + (stated[2] ? Number(stated[2]) / 12 : 0);
    return String(Math.round(years * 10) / 10);
  }
  let months = 0;
  for (const job of jobs) {
    if (!job.from) continue;
    const end = job.current || !job.to ? today : job.to;
    const [fy, fm] = job.from.split("-").map(Number);
    const [ty, tm] = end.split("-").map(Number);
    const span = ((ty ?? 0) - (fy ?? 0)) * 12 + ((tm ?? 0) - (fm ?? 0));
    if (span > 0) months += span;
  }
  return months > 0 ? String(Math.round((months / 12) * 10) / 10) : "";
}

function money(lines: readonly string[], label: RegExp): string {
  const value = labelled(lines, label);
  return value ? value.slice(0, 60) : "";
}

/** Extract every detail the employee form can use from resume text. `today` is an ISO date. */
export function extractResume(input: string, today: string): ResumeExtraction {
  const text = normaliseText(input);
  const lines = text.split("\n").map((line) => line.trim()).filter(Boolean);
  const sections = splitSections(lines);
  const currentYear = Number(today.slice(0, 4));

  const email = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/.exec(text)?.[0] ?? "";
  const fullName = findName(lines, email);
  const phones = findPhones(text);
  const indian = phones.filter((phone) => phone.mobileIn);

  const dobRaw = labelled(lines, /d\.?\s?o\.?\s?b\.?|date\s+of\s+birth|birth\s*date|born(?:\s+on)?/);
  const dateOfBirth = dobRaw ? parseFullDate(dobRaw.split(/\s{2,}|\(|\|/)[0]!.trim()) : "";

  const genderRaw = labelled(lines, /gender|sex/).toLowerCase();
  const gender: ResumeExtraction["gender"] = /^(m|male)\b/.test(genderRaw) ? "male" : /^(f|female)\b/.test(genderRaw) ? "female" : genderRaw ? "other" : "";

  const linkedin = /(?:https?:\/\/)?(?:[a-z]{2,3}\.)?linkedin\.com\/(?:in|pub)\/[\w%-]+\/?/i.exec(text)?.[0] ?? "";
  const github = /(?:https?:\/\/)?(?:www\.)?github\.com\/[\w-]+\/?/i.exec(text)?.[0] ?? "";

  const panLabel = labelled(lines, /pan(?:\s+(?:no|number|card))?\.?/).toUpperCase().replace(/\s/g, "");
  const pan = /^[A-Z]{5}\d{4}[A-Z]$/.test(panLabel) ? panLabel : (/\b[A-Z]{5}\d{4}[A-Z]\b/.exec(text)?.[0] ?? "");
  const aadhaarLine = labelled(lines, /aadha?ar(?:\s+(?:no|number|card))?\.?|uid/);
  const aadhaarDigits = aadhaarLine.replace(/[\s-]/g, "");
  const aadhaar = /^[2-9]\d{11}$/.test(aadhaarDigits) ? aadhaarDigits : "";
  const aadhaarMasked = !aadhaar && /^[x*]{4,8}\d{4}$/i.test(aadhaarDigits) ? aadhaarLine : "";
  const passportRaw = labelled(lines, /passport(?:\s+(?:no|number))?\.?/).toUpperCase();
  const passport = /^[A-Z]\d{7}\b/.exec(passportRaw)?.[0] ?? "";

  const experience = parseExperience(sections.get("experience") ?? [], lines);
  const education = parseEducation(sections.get("education") ?? [], lines, currentYear);
  const current = experience.find((job) => job.current) ?? experience[0];

  const languagesLine = labelled(lines, /languages?(?:\s+known)?/);
  const languages = listItems([...(sections.get("languages") ?? []), ...(languagesLine ? [languagesLine] : [])])
    .map((item) => item.replace(/\b(fluent|native|basic|intermediate|proficient|read|write|speak|professional|working|proficiency)\b/gi, "").replace(/[-:/]+$/, "").trim())
    .filter((item) => /^[\p{L} ]{2,20}$/u.test(item));
  const skillsLine = labelled(lines, /(?:technical\s+|key\s+)?skills?/);
  const skills = listItems([...(sections.get("skills") ?? []), ...(skillsLine && !(sections.get("skills") ?? []).length ? [skillsLine] : [])]);

  const notice = labelled(lines, /notice\s+period|availability|joining\s+time/)
    || (/\b(immediate(?:ly)?\s+(?:joiner|available)|serving\s+notice[^\n.]*)/i.exec(text)?.[0] ?? "");
  const headline = (sections.get("head") ?? []).slice(0, 6).find((line) => TITLE_WORDS.test(line) && line.length < 70 && !/[@\d]/.test(line) && clean(line) !== fullName) ?? "";

  return {
    fullName,
    ...splitName(fullName),
    email,
    phone: phones[0]?.display ?? "",
    mobileIn: indian[0]?.mobileIn ?? "",
    altMobileIn: indian[1]?.mobileIn ?? "",
    dateOfBirth,
    gender,
    maritalStatus: labelled(lines, /marital\s+status/).toLowerCase().replace(/[^a-z].*$/, ""),
    fatherName: labelled(lines, /father'?s?\s+name|father|s\/o/).replace(/^(mr|shri)\.?\s+/i, ""),
    nationality: labelled(lines, /nationality|citizenship/).replace(/\s.*$/, ""),
    motherTongue: labelled(lines, /mother\s+tongue/).replace(/[,\s].*$/, ""),
    address: findAddress(lines, text),
    linkedin,
    github,
    pan,
    aadhaar,
    aadhaarMasked,
    passport,
    totalExperienceYears: totalExperience(text, experience, today),
    currentCompany: current?.company ?? "",
    currentDesignation: labelled(lines, /current\s+designation|current\s+role/) || current?.title || clean(headline.split(/\s\|\s|\s[-–]\s|,/)[0] ?? ""),
    education,
    experience,
    skills,
    languages: [...new Set(languages.map(titleCase))],
    noticePeriod: clean(notice).slice(0, 60),
    currentCtc: money(lines, /current\s+(?:ctc|salary|package|compensation)|present\s+ctc/) || money(lines.filter((line) => !/expected/i.test(line)), /ctc/),
    expectedCtc: money(lines, /expected\s+(?:ctc|salary|package|compensation)/),
  };
}
