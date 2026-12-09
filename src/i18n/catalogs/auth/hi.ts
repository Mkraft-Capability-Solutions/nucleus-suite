/** "auth" catalog, hi. Machine translation from en.ts; pending native-speaker review before release. */
import type { AuthMessages } from './en';

const messages: AuthMessages = {
  meta: {
    title: "लॉग इन | Nucleus HRMS",
  },
  heading: "लॉग इन करें",
  subheading: "फिर से स्वागत है। अपने कार्य खाते का उपयोग करें।",
  email: {
    label: "कार्य ईमेल",
  },
  password: {
    label: "पासवर्ड",
    show: "पासवर्ड दिखाएँ",
    hide: "पासवर्ड छिपाएँ",
  },
  forgot: "पासवर्ड भूल गए?",
  submit: "लॉग इन करें",
  submitting: "लॉग इन हो रहा है…",
  status: {
    signedIn: "साइन इन हो गया। आपका वर्कस्पेस खुल रहा है…",
  },
  errors: {
    emailRequired: "अपना कार्य ईमेल दर्ज करें।",
    emailInvalid: "मान्य ईमेल पता दर्ज करें, जैसे name@company.com।",
    passwordRequired: "अपना पासवर्ड दर्ज करें।",
    network: "सर्वर से संपर्क नहीं हो सका। अपना कनेक्शन जाँचें और फिर से प्रयास करें।",
    unexpected: "साइन इन करते समय कुछ गड़बड़ हो गई। थोड़ी देर बाद फिर प्रयास करें; यदि समस्या बनी रहे तो अपने व्यवस्थापक से संपर्क करें।",
    invalidCredentials: "ईमेल या पासवर्ड गलत है।",
    tooManyAttempts: "साइन-इन के बहुत अधिक प्रयास हुए। एक मिनट रुककर फिर प्रयास करें।",
    unknownEmail: "इस ईमेल से कोई खाता नहीं है। इसे जाँचें या अपने व्यवस्थापक से पूछें।",
    wrongPassword: "पासवर्ड गलत है। फिर से प्रयास करें या पासवर्ड भूल गए का उपयोग करें।",
    accountInactive: "आपका खाता सक्रिय नहीं है। अपने HR व्यवस्थापक से इसे फिर से सक्रिय करने के लिए कहें।",
    noOrganisation: "आपका खाता अभी किसी सक्रिय कंपनी से जुड़ा नहीं है। अपने HR व्यवस्थापक से आपको जोड़ने के लिए कहें।",
    signInDisabled: "साइन इन फिलहाल बंद है। बाद में फिर प्रयास करें या अपने व्यवस्थापक से संपर्क करें।",
    serviceUnavailable: "सेवा व्यस्त होने या रखरखाव में होने के कारण हम अभी आपको साइन इन नहीं कर सकते। कुछ मिनट बाद फिर प्रयास करें।",
  },
};

export default messages;
