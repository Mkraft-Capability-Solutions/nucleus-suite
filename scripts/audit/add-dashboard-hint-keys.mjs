/** Adds the dashboard "why is this value missing" hints to interface.json for all 11 locales (existing keys untouched). */
import fs from "node:fs";
import path from "node:path";
const dir = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../../src/locales");
const NS = "modules.dashboards.DashboardWorkspace";
const KEYS = ["hint_no_offers_answered", "hint_no_progress", "hint_needs_headcount_history", "hint_no_workdays", "hint_approvals_unavailable"];
const T = {
  en: ["No offers answered in the {period}", "No progress recorded", "Needs headcount history", "No workdays recorded yet", "Approval inbox unavailable"],
  hi: ["{period} में किसी प्रस्ताव का उत्तर नहीं मिला", "कोई प्रगति दर्ज नहीं", "हेडकाउंट इतिहास आवश्यक है", "अभी तक कोई कार्यदिवस दर्ज नहीं", "अनुमोदन इनबॉक्स उपलब्ध नहीं"],
  mr: ["{period} मध्ये कोणत्याही ऑफरला उत्तर नाही", "कोणतीही प्रगती नोंदलेली नाही", "मनुष्यबळ इतिहास आवश्यक आहे", "अद्याप कामाचे दिवस नोंदलेले नाहीत", "मंजुरी इनबॉक्स उपलब्ध नाही"],
  ta: ["{period} காலத்தில் பதிலளிக்கப்பட்ட சலுகைகள் இல்லை", "முன்னேற்றம் பதிவாகவில்லை", "ஊழியர் எண்ணிக்கை வரலாறு தேவை", "இன்னும் பணிநாட்கள் பதிவாகவில்லை", "அனுமதி இன்பாக்ஸ் கிடைக்கவில்லை"],
  te: ["{period}లో సమాధానం ఇచ్చిన ఆఫర్లు లేవు", "పురోగతి నమోదు కాలేదు", "ఉద్యోగుల సంఖ్య చరిత్ర అవసరం", "ఇంకా పనిదినాలు నమోదు కాలేదు", "ఆమోదాల ఇన్‌బాక్స్ అందుబాటులో లేదు"],
  bn: ["{period} সময়ে কোনো অফারের উত্তর আসেনি", "কোনো অগ্রগতি নথিভুক্ত নেই", "কর্মীসংখ্যার ইতিহাস প্রয়োজন", "এখনও কোনো কার্যদিবস নথিভুক্ত হয়নি", "অনুমোদন ইনবক্স উপলব্ধ নয়"],
  es: ["Ninguna oferta respondida en {period}", "Sin progreso registrado", "Requiere historial de plantilla", "Aún no hay días laborables registrados", "Bandeja de aprobaciones no disponible"],
  fr: ["Aucune offre traitée sur {period}", "Aucune progression enregistrée", "Historique des effectifs requis", "Aucun jour travaillé enregistré pour l'instant", "Boîte d'approbation indisponible"],
  de: ["Keine beantworteten Angebote im Zeitraum {period}", "Kein Fortschritt erfasst", "Benötigt Personalbestandsverlauf", "Noch keine Arbeitstage erfasst", "Genehmigungseingang nicht verfügbar"],
  ja: ["{period}に回答された内定はありません", "進捗は記録されていません", "人員数の履歴が必要です", "稼働日がまだ記録されていません", "承認の受信トレイを利用できません"],
  ar: ["لا توجد عروض تم الرد عليها في {period}", "لا يوجد تقدم مسجل", "يتطلب سجل أعداد الموظفين", "لم يتم تسجيل أيام عمل بعد", "صندوق الموافقات غير متاح"],
};
for (const [locale, texts] of Object.entries(T)) {
  const file = path.join(dir, locale, "interface.json");
  const data = JSON.parse(fs.readFileSync(file, "utf-8"));
  const node = (data[NS] ??= {});
  let added = 0;
  KEYS.forEach((key, i) => { if (!(key in node)) { node[key] = texts[i]; added += 1; } });
  if (added) fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`, "utf-8");
  console.info(`${locale}: ${added} added`);
}
