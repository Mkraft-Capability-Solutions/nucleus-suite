/**
 * Pure, dependency-free intent helpers for the Nucleus Volt Assistant, shared by the server (pre-model scope guard,
 * capability answer, tone hint) and the browser (spoken "sleep" / "bye"). Nothing here calls a model or the network.
 *
 * Scope rule: the assistant serves work. Anything that touches people, staffing, projects, travel, mobility
 * (deputation, visas, passports, work permits, countries and cities as work locations), pay, compliance, documents
 * or legal entities is in scope. Only clearly unrelated topics (recipes, sports scores, trivia, coding help,
 * entertainment, questions about the model itself) are refused before a model call. Anything unclear goes to the
 * model, which applies the same rule with full context; it never refuses an HR request because it is unusual.
 */

export type ScopeVerdict = "in" | "out" | "unsure";

/** Work nouns and verbs in English. Strong: any one of them makes the message a work request. */
const DOMAIN_EN = new RegExp(
  "\\b(" +
    [
      "nucleus", "hr", "hrms", "employees?", "employee's", "staff", "staffing", "people", "persons?", "resources?", "workforce", "headcount", "team", "teams", "manager", "colleagues?", "workers?",
      "leaves?", "holidays?", "vacation", "time off", "attendance", "punch(?:es)?", "shifts?", "roster", "overtime", "timesheets?",
      "payroll", "payslips?", "salary", "salaries", "ctc", "wages?", "bonus", "loans?", "advance", "ewa", "guarantor", "f&f", "fnf", "settlement", "gratuity",
      "exit", "resignation", "offboarding", "onboarding", "joining", "joiners?", "leavers?", "recruit(?:ment|ing)?", "candidates?", "offers?", "interviews?", "requisitions?", "hiring", "hire",
      "performance", "appraisal", "okrs?", "goals?", "kras?", "9-?box", "promotions?", "transfers?", "movements?", "training", "learning", "courses?", "skills?",
      "compliance", "statutory", "pf", "esi", "tds", "forms?", "registers?", "polic(?:y|ies)", "documents?", "letters?",
      "visas?", "passports?", "work permits?", "permits?", "immigration", "expiry", "expiring", "expat(?:riate)?s?", "international", "deputation", "deputed?", "secondment", "seconded",
      "onsite", "on-site", "offshore", "overseas", "abroad", "relocat(?:e|ion|ing)", "mobility", "assignments?", "deploy(?:ment)?", "bench", "allocations?", "utili[sz]ation",
      "travel", "trips?", "business trip", "per diem", "expenses?", "reimbursements?", "claims?", "benefits?", "insurance", "tax", "bank", "disbursement",
      "projects?", "clients?", "short-term", "long-term", "contractors?", "vendors?", "agenc(?:y|ies)",
      "assets?", "helpdesk", "tickets?", "approvals?", "approve", "workflows?", "reports?", "dashboard", "attrition", "departments?", "designations?", "grades?",
      "company", "companies", "entity", "entities", "legal entity", "subsidiar(?:y|ies)", "tenant", "locations?", "sites?", "offices?", "branch(?:es)?",
      "gl", "ledger", "audit", "roles?", "permissions?", "access", "screens?", "module", "menu",
    ].join("|") +
    ")\\b",
  "i",
);

/** Work vocabulary in the other ten interface languages (scripts without word boundaries are matched as substrings). */
const DOMAIN_INTL = new RegExp(
  [
    // Hindi / Marathi
    "कर्मचारी", "स्टाफ", "छुट्टी", "अवकाश", "रजा", "उपस्थिति", "हजेरी", "वेतन", "पगार", "तनख्वाह", "पासपोर्ट", "वीज़ा", "वीजा", "व्हिसा", "यात्रा", "प्रवास", "परियोजना", "प्रोजेक्ट", "प्रकल्प", "नीति", "धोरण", "दस्तावेज़", "कंपनी", "विभाग", "भर्ती", "लोग", "लोगों", "संसाधन",
    // Tamil / Telugu / Bengali
    "ஊழியர்", "விடுப்பு", "சம்பளம்", "பாஸ்போர்ட்", "விசா", "பயணம்", "திட்ட", "ఉద్యోగి", "సెలవు", "జీతం", "పాస్‌పోర్ట్", "వీసా", "ప్రయాణ", "ప్రాజెక్ట్", "কর্মচারী", "ছুটি", "বেতন", "পাসপোর্ট", "ভিসা", "ভ্রমণ", "প্রকল্প",
    // Japanese
    "従業員", "社員", "休暇", "有給", "勤怠", "給与", "給料", "パスポート", "旅券", "ビザ", "査証", "出張", "派遣", "駐在", "プロジェクト", "人事", "部署",
    // Arabic
    "موظف", "الموظفين", "إجازة", "اجازة", "الحضور", "راتب", "الرواتب", "جواز", "تأشيرة", "سفر", "مشروع", "انتداب",
    // Spanish / French / German (word stems)
    "\\bemplead", "\\bvacacion", "\\bn[oó]mina", "\\bsalari", "\\bpasaporte", "\\bvisado", "\\bviaje", "\\bproyecto", "\\bpermiso",
    "\\bemploy[ée]", "\\bsalari[ée]", "\\bcong[ée]", "\\bpaie\\b", "\\bpasseport", "\\bvoyage", "\\bd[ée]placement", "\\bprojet",
    "\\bmitarbeit", "\\burlaub", "\\bgehalt", "\\blohn", "\\breisepass", "\\bvisum", "\\bdienstreise", "\\breise", "\\bprojekt", "\\bentsendung",
  ].join("|"),
  "i",
);

/** Weak signals: personal or imperative words that usually mean "do something in the workspace". */
const WORKSPACE_VERBS = /\b(my|me|mine|i|we|our|us|show|open|apply|create|record|raise|submit|list|find|send|assign|move|book|schedule|plan|who|how many|which|balance|page)\b/i;

const GREETING = /^(hi|hii+|hello|hey|hey nucleus|hi nucleus|hello nucleus|nucleus|good (morning|afternoon|evening)|thanks?|thank you|ok(ay)?|yes|no|namaste|namaskar|नमस्ते|नमस्कार|hola|bonjour|salut|hallo|guten tag|こんにちは|مرحبا|السلام عليكم|வணக்கம்|నమస్తే|নমস্কার)[\s!.?,]*$/i;

/** Questions about the assistant itself or its maker: always refused, even when a work word appears. */
const META = /\b(who (created|made|built|trained) you|your (father|mother|creator|maker)|which (model|llm)|what model are you|are you (chatgpt|gemini|gpt|claude|an? llm))\b/i;

/** Clearly unrelated topics. Only consulted when no work word is present. */
const OFF_TOPIC = /\b(weather|forecast|news|politic\w*|election|prime minister|president|cricket|football|soccer|ipl|nba|match score|scores?|movies?|films?|songs?|lyrics|music|recipes?|cook(ing)?|bake|joke|poem|riddle|horoscope|stock price|share price|bitcoin|crypto|lottery|trivia|capital of|tallest|largest|celebrity|write (code|a program|python|javascript|java|sql)|debug (my|this) code|python|javascript|typescript|translate this)\b|मौसम|क्रिकेट|फ़िल्म|रेसिपी|चुटकुला|天気|レシピ|サッカー|الطقس|وصفة|receta|f[uú]tbol|recette|m[ée]t[ée]o|rezept|wetter/i;

/** Classifies a message before any model call. Only "out" is refused without the model. */
export function classifyScope(message: string): ScopeVerdict {
  const text = message.trim();
  if (!text || GREETING.test(text)) return "in";
  if (META.test(text)) return "out";
  if (DOMAIN_EN.test(text) || DOMAIN_INTL.test(text)) return "in";
  if (OFF_TOPIC.test(text)) return "out";
  if (WORKSPACE_VERBS.test(text)) return "in";
  return "unsure";
}

const CAPABILITY = /\b(what (all )?(can|could) (you|u) do|what do you do|what are you able to do|how can you help|what can i ask|your (capabilities|features|skills)|capabilities|help me with what)\b|आप क्या कर सकते|तुम क्या कर सकते|क्या क्या कर सकते|तू काय करू शकतो|तुम्ही काय करू शकता|qu[eé] puedes hacer|que peux-tu faire|que pouvez-vous faire|was kannst du|was k[oö]nnen sie|何ができ|ماذا يمكنك|என்ன செய்ய முடியும்|ఏమి చేయగలవు|কী করতে পারো|কি করতে পারেন/i;

/** "What can you do?" in any interface language: answered from the registered tool list, not by the model. */
export function isCapabilityQuestion(message: string): boolean {
  const text = message.trim();
  return text.length > 0 && text.length <= 120 && CAPABILITY.test(text);
}

/* -------------------------------------------------------------------------- */
/* Tone                                                                        */
/* -------------------------------------------------------------------------- */

export type Tone = "frustrated" | "anxious" | "urgent" | "happy" | "neutral";

const FRUSTRATED = /\b(not working|doesn'?t work|broken|useless|again\?|still (not|no)|ridiculous|annoy\w*|frustrat\w*|fed up|waste of time|what the|wtf|why (is|does|won'?t|can'?t)|third time|keeps? failing)\b|परेशान|बकवास|फिर से|ठीक नहीं|イライラ|最悪|محبط|سيء|harto|molesto|énervé|marre|nervig|ärgerlich/i;
const ANXIOUS = /\b(worried|worry|anxious|nervous|scared|afraid|concerned|panic\w*|stress\w*|will i (lose|be)|is it (ok|safe))\b|चिंता|डर|घबरा|心配|不安|قلق|preocupad|inquiet|besorgt|sorge/i;
const URGENT = /\b(urgent\w*|asap|immediately|right now|right away|emergency|today itself|deadline|quick(ly)?|hurry|critical)\b|तुरंत|जल्दी|अभी|आज ही|至急|すぐ|急ぎ|عاجل|فورا|urgente|inmediato|imm[ée]diatement|dringend|sofort/i;
const HAPPY = /\b(thanks?( a lot| so much)?|thank you|great|awesome|perfect|excellent|love (it|this)|wonderful|amazing|brilliant)\b|धन्यवाद|शुक्रिया|बढ़िया|ありがとう|素晴らしい|شكرا|رائع|gracias|genial|merci|super|danke|toll/i;

/**
 * A lightweight, language-tolerant tone hint. It never decides anything on its own: it is passed to the model as a
 * hint, and the model reads the person's actual words (in any language) to confirm or override it.
 * Order matters: frustration and anxiety outrank urgency, which outranks politeness ("thanks, but it is urgent").
 */
export function detectTone(message: string): Tone {
  const text = message.trim();
  if (!text) return "neutral";
  const exclamations = (text.match(/!/g) ?? []).length;
  const letters = text.replace(/[^A-Za-z]/g, "");
  const shouting = letters.length >= 8 && letters === letters.toUpperCase();
  if (FRUSTRATED.test(text) || (shouting && exclamations > 0)) return "frustrated";
  if (ANXIOUS.test(text)) return "anxious";
  if (URGENT.test(text) || exclamations >= 3 || shouting) return "urgent";
  if (HAPPY.test(text)) return "happy";
  return "neutral";
}

/* -------------------------------------------------------------------------- */
/* Spoken session commands                                                     */
/* -------------------------------------------------------------------------- */

const SLEEP = /^(?:ok(?:ay)?[,\s]+|thanks?[,\s]+|thank you[,\s]+)?(?:(?:hey|ok)\s+)?(?:nucleus[,\s]+)?(?:go\s+to\s+sleep|sleep|bye(?:\s*bye)?|good\s*bye|goodbye|that'?s all|stop listening|end (?:the )?session|अलविदा|बाय|सो जाओ|बंद करो|adi[oó]s|au revoir|tsch[uü]ss|auf wiedersehen|さようなら|おやすみ|وداعا|مع السلامة)(?:\s+nucleus)?(?:\s+(?:for now|now))?$/i;

/** Whole-utterance "sleep" / "bye": ends the voice session. A sentence that merely contains "bye" does not. */
export function spokenSleepIntent(utterance: string): boolean {
  const cleaned = utterance.trim().replace(/[.!?。！？،]+$/gu, "").trim();
  if (!cleaned || cleaned.length > 40) return false;
  return SLEEP.test(cleaned);
}

/* -------------------------------------------------------------------------- */
/* Greeting                                                                    */
/* -------------------------------------------------------------------------- */

/** The name to greet: first name, then full name, then none (a neutral greeting). */
export function greetingName(person: { firstName?: string | null; fullName?: string | null } | null | undefined): string | null {
  const first = person?.firstName?.trim();
  if (first) return first;
  const full = person?.fullName?.trim();
  return full ? full : null;
}

/** Two-letter interface language from a BCP 47 tag ("en-IN" → "en"). */
export function baseLanguage(tag: string | null | undefined): string {
  return (tag ?? "").trim().toLowerCase().split(/[-_]/)[0] || "en";
}
