/** "auth" catalog, kok. Machine translation from en.ts; pending native-speaker review before release. */
import type { AuthMessages } from './en';

const messages: AuthMessages = {
  meta: {
    title: "लॉग इन | Nucleus HRMS",
  },
  heading: "लॉग इन करात",
  subheading: "परत येवकार. तुमचें कामाचें खातें वापरात.",
  email: {
    label: "कामाचो ईमेल",
  },
  password: {
    label: "पासवर्ड",
    show: "पासवर्ड दाखयात",
    hide: "पासवर्ड लिपयात",
  },
  forgot: "पासवर्ड विसरलो?",
  submit: "लॉग इन करात",
  submitting: "लॉग इन जाता…",
  status: {
    signedIn: "साइन इन जालें. तुमचें वर्कस्पेस उगडटा…",
  },
  errors: {
    emailRequired: "तुमचो कामाचो ईमेल घालात.",
    emailInvalid: "मान्य ईमेल पत्तो घालात, देखीक name@company.com.",
    passwordRequired: "तुमचो पासवर्ड घालात.",
    network: "सर्वराक पावपाक जालें ना. तुमचें कनेक्शन तपासात आनी परत यत्न करात.",
    unexpected: "साइन इन करताना कितें तरी चुकलें. थोड्या वेळान परत यत्न करात; समस्या उरल्यार तुमच्या प्रशासकाक संपर्क करात.",
    invalidCredentials: "ईमेल वा पासवर्ड चुकीचो आसा.",
    tooManyAttempts: "साइन-इनाचे खूब यत्न जाले. एक मिनीट राकून परत यत्न करात.",
    unknownEmail: "ह्या ईमेलान खातें ना. तपासात वा तुमच्या प्रशासकाक विचारात.",
    wrongPassword: "पासवर्ड चुकीचो आसा. परत यत्न करात वा पासवर्ड विसरलो वापरात.",
    accountInactive: "तुमचें खातें सक्रिय ना. तें परत सक्रिय करपाक तुमच्या HR प्रशासकाक सांगात.",
    noOrganisation: "तुमचें खातें अजून कोणत्याच सक्रिय कंपनीक जोडिल्लें ना. तुमकां जोडपाक तुमच्या HR प्रशासकाक सांगात.",
    signInDisabled: "साइन इन सध्या बंद आसा. फुडें परत यत्न करात वा तुमच्या प्रशासकाक संपर्क करात.",
    serviceUnavailable: "सेवा व्यस्त आसल्यान वा देखभालेंत आसल्यान आमी सध्या तुमकां साइन इन करूंक शकना. कांय मिनटांनी परत यत्न करात.",
  },
};

export default messages;
