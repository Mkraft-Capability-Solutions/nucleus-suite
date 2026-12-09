/** "auth" catalog, mai. Machine translation from en.ts; pending native-speaker review before release. */
import type { AuthMessages } from './en';

const messages: AuthMessages = {
  meta: {
    title: "लॉग इन | Nucleus HRMS",
  },
  heading: "लॉग इन करू",
  subheading: "फेर सँ स्वागत अछि। अपन कार्यालयी खाता प्रयोग करू।",
  email: {
    label: "कार्यालयी ईमेल",
  },
  password: {
    label: "पासवर्ड",
    show: "पासवर्ड देखाउ",
    hide: "पासवर्ड नुकाउ",
  },
  forgot: "पासवर्ड बिसरि गेलहुँ?",
  submit: "लॉग इन करू",
  submitting: "लॉग इन भ' रहल अछि…",
  status: {
    signedIn: "साइन इन भ' गेल। अहाँक वर्कस्पेस खुजि रहल अछि…",
  },
  errors: {
    emailRequired: "अपन कार्यालयी ईमेल लिखू।",
    emailInvalid: "मान्य ईमेल पता लिखू, जेना name@company.com।",
    passwordRequired: "अपन पासवर्ड लिखू।",
    network: "सर्वर सँ सम्पर्क नहि भ' सकल। कनेक्शन जाँचू आ फेर प्रयास करू।",
    unexpected: "साइन इन करैत काल किछु गड़बड़ भऽ गेल। किछु काल बाद फेर प्रयास करू; समस्या बनल रहए तँ अपन प्रशासकसँ संपर्क करू।",
    invalidCredentials: "ईमेल वा पासवर्ड गलत अछि।",
    tooManyAttempts: "साइन-इनक बहुत प्रयास भेल। एक मिनट रुकि फेर प्रयास करू।",
    unknownEmail: "एहि ईमेल सँ कोनो खाता नहि अछि। जाँचू वा अपन प्रशासक सँ पूछू।",
    wrongPassword: "पासवर्ड गलत अछि। फेर प्रयास करू वा पासवर्ड बिसरि गेलहुँ प्रयोग करू।",
    accountInactive: "अहाँक खाता सक्रिय नहि अछि। एकरा फेर सक्रिय करबाक लेल अपन HR प्रशासकसँ कहू।",
    noOrganisation: "अहाँक खाता एखन धरि कोनो सक्रिय कंपनीसँ जुड़ल नहि अछि। अहाँकेँ जोड़बाक लेल अपन HR प्रशासकसँ कहू।",
    signInDisabled: "साइन इन एखन बंद अछि। बादमे फेर प्रयास करू वा अपन प्रशासकसँ संपर्क करू।",
    serviceUnavailable: "सेवा व्यस्त रहबाक वा रखरखावमे रहबाक कारणेँ हम एखन अहाँकेँ साइन इन नहि करा सकैत छी। किछु मिनटक बाद फेर प्रयास करू।",
  },
};

export default messages;
