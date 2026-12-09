/** "auth" catalog, as. Machine translation from en.ts; pending native-speaker review before release. */
import type { AuthMessages } from './en';

const messages: AuthMessages = {
  meta: {
    title: "লগ ইন | Nucleus HRMS",
  },
  heading: "লগ ইন কৰক",
  subheading: "পুনৰ স্বাগতম। আপোনাৰ কৰ্মস্থানৰ একাউণ্ট ব্যৱহাৰ কৰক।",
  email: {
    label: "কৰ্মস্থানৰ ইমেইল",
  },
  password: {
    label: "পাছৱৰ্ড",
    show: "পাছৱৰ্ড দেখুৱাওক",
    hide: "পাছৱৰ্ড লুকুৱাওক",
  },
  forgot: "পাছৱৰ্ড পাহৰিলে?",
  submit: "লগ ইন কৰক",
  submitting: "লগ ইন হৈ আছে…",
  status: {
    signedIn: "ছাইন ইন হ'ল। আপোনাৰ ৱৰ্কস্পেচ খোল খাইছে…",
  },
  errors: {
    emailRequired: "আপোনাৰ কৰ্মস্থানৰ ইমেইল দিয়ক।",
    emailInvalid: "এটা বৈধ ইমেইল ঠিকনা দিয়ক, যেনে name@company.com।",
    passwordRequired: "আপোনাৰ পাছৱৰ্ড দিয়ক।",
    network: "ছাৰ্ভাৰৰ সৈতে সংযোগ কৰিব পৰা নগ'ল। সংযোগ পৰীক্ষা কৰি পুনৰ চেষ্টা কৰক।",
    unexpected: "ছাইন ইন কৰোঁতে কিবা ভুল হ'ল। অলপ পিছত পুনৰ চেষ্টা কৰক; সমস্যা চলি থাকিলে আপোনাৰ প্ৰশাসকৰ সৈতে যোগাযোগ কৰক।",
    invalidCredentials: "ইমেইল বা পাছৱৰ্ড ভুল।",
    tooManyAttempts: "বহুবাৰ ছাইন-ইনৰ চেষ্টা কৰা হৈছে। এক মিনিট অপেক্ষা কৰি পুনৰ চেষ্টা কৰক।",
    unknownEmail: "এই ইমেইলত কোনো একাউণ্ট নাই। পৰীক্ষা কৰক বা আপোনাৰ প্ৰশাসকক সোধক।",
    wrongPassword: "পাছৱৰ্ড ভুল। পুনৰ চেষ্টা কৰক বা পাছৱৰ্ড পাহৰিলে ব্যৱহাৰ কৰক।",
    accountInactive: "আপোনাৰ একাউণ্ট সক্ৰিয় নহয়। ইয়াক পুনৰ সক্ৰিয় কৰিবলৈ আপোনাৰ HR প্ৰশাসকক কওক।",
    noOrganisation: "আপোনাৰ একাউণ্ট এতিয়াও কোনো সক্ৰিয় কোম্পানীৰ সৈতে সংযুক্ত হোৱা নাই। আপোনাক যোগ কৰিবলৈ আপোনাৰ HR প্ৰশাসকক কওক।",
    signInDisabled: "ছাইন ইন এতিয়া বন্ধ আছে। পিছত পুনৰ চেষ্টা কৰক বা আপোনাৰ প্ৰশাসকৰ সৈতে যোগাযোগ কৰক।",
    serviceUnavailable: "সেৱা ব্যস্ত বা ৰক্ষণাবেক্ষণত থকাৰ বাবে আমি এতিয়া আপোনাক ছাইন ইন কৰাব নোৱাৰোঁ। কেইমিনিটমান পিছত পুনৰ চেষ্টা কৰক।",
  },
};

export default messages;
