/**
 * Adds the document-storage error messages to src/locales/<lang>/errors.json for all 11 locales.
 * Each locale file is re-read immediately before it is written, existing keys are never changed.
 * Placeholders: {used}, {limit} (formatted by the client with Intl).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const localesDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../src/locales");

const MESSAGES = {
  en: ["This file is {used}, but files can be at most {limit}.", "This employee's document storage is full: {used} of {limit} used.", "Your organisation's document storage is full: {used} of {limit} used."],
  hi: ["यह फ़ाइल {used} की है, लेकिन फ़ाइलें अधिकतम {limit} तक की हो सकती हैं।", "इस कर्मचारी का दस्तावेज़ संग्रहण भर गया है: {limit} में से {used} उपयोग हुआ।", "आपके संगठन का दस्तावेज़ संग्रहण भर गया है: {limit} में से {used} उपयोग हुआ।"],
  mr: ["ही फाइल {used} आहे, पण फाइल जास्तीत जास्त {limit} असू शकते.", "या कर्मचाऱ्याचे दस्तऐवज संग्रह भरले आहे: {limit} पैकी {used} वापरले.", "तुमच्या संस्थेचे दस्तऐवज संग्रह भरले आहे: {limit} पैकी {used} वापरले."],
  ta: ["இந்தக் கோப்பு {used} அளவுடையது, ஆனால் கோப்புகள் அதிகபட்சம் {limit} வரை இருக்கலாம்.", "இந்த ஊழியரின் ஆவணச் சேமிப்பு நிரம்பிவிட்டது: {limit}-இல் {used} பயன்படுத்தப்பட்டது.", "உங்கள் நிறுவனத்தின் ஆவணச் சேமிப்பு நிரம்பிவிட்டது: {limit}-இல் {used} பயன்படுத்தப்பட்டது."],
  te: ["ఈ ఫైల్ {used} ఉంది, కానీ ఫైళ్లు గరిష్టంగా {limit} వరకు మాత్రమే ఉండవచ్చు.", "ఈ ఉద్యోగి పత్రాల నిల్వ నిండిపోయింది: {limit}లో {used} వాడబడింది.", "మీ సంస్థ పత్రాల నిల్వ నిండిపోయింది: {limit}లో {used} వాడబడింది."],
  bn: ["এই ফাইলটি {used}, কিন্তু ফাইল সর্বোচ্চ {limit} হতে পারে।", "এই কর্মীর নথি সংরক্ষণ পূর্ণ: {limit}-এর মধ্যে {used} ব্যবহৃত।", "আপনার প্রতিষ্ঠানের নথি সংরক্ষণ পূর্ণ: {limit}-এর মধ্যে {used} ব্যবহৃত।"],
  es: ["Este archivo ocupa {used}, pero el máximo permitido es {limit}.", "El almacenamiento de documentos de este empleado está lleno: {used} de {limit} usados.", "El almacenamiento de documentos de su organización está lleno: {used} de {limit} usados."],
  fr: ["Ce fichier fait {used}, mais la taille maximale autorisée est de {limit}.", "Le stockage de documents de cet employé est plein : {used} utilisés sur {limit}.", "Le stockage de documents de votre organisation est plein : {used} utilisés sur {limit}."],
  de: ["Diese Datei ist {used} groß, erlaubt sind höchstens {limit}.", "Der Dokumentenspeicher dieses Mitarbeiters ist voll: {used} von {limit} belegt.", "Der Dokumentenspeicher Ihrer Organisation ist voll: {used} von {limit} belegt."],
  ja: ["このファイルは {used} ですが、ファイルの上限は {limit} です。", "この従業員の書類ストレージが満杯です：{limit} 中 {used} を使用中。", "組織の書類ストレージが満杯です：{limit} 中 {used} を使用中。"],
  ar: ["حجم هذا الملف {used}، لكن الحد الأقصى المسموح به هو {limit}.", "مساحة تخزين مستندات هذا الموظف ممتلئة: تم استخدام {used} من {limit}.", "مساحة تخزين مستندات مؤسستك ممتلئة: تم استخدام {used} من {limit}."],
};
const KEYS = ["documents_file_too_large", "documents_employee_quota", "documents_tenant_quota"];

for (const [locale, texts] of Object.entries(MESSAGES)) {
  const file = path.join(localesDir, locale, "errors.json");
  const current = JSON.parse(fs.readFileSync(file, "utf-8"));
  let added = 0;
  KEYS.forEach((key, index) => { if (!(key in current)) { current[key] = texts[index]; added += 1; } });
  if (added) fs.writeFileSync(file, `${JSON.stringify(current, null, 2)}\n`, "utf-8");
  console.info(`${locale}: ${added} added`);
}
