/** "auth" catalog, ar. Machine translation from en.ts; pending native-speaker review before release. */
import type { AuthMessages } from './en';

const messages: AuthMessages = {
  meta: {
    title: "تسجيل الدخول | Nucleus HRMS",
  },
  heading: "تسجيل الدخول",
  subheading: "مرحبًا بعودتك. استخدم حساب العمل الخاص بك.",
  email: {
    label: "البريد الإلكتروني للعمل",
  },
  password: {
    label: "كلمة المرور",
    show: "إظهار كلمة المرور",
    hide: "إخفاء كلمة المرور",
  },
  forgot: "هل نسيت كلمة المرور؟",
  submit: "تسجيل الدخول",
  submitting: "جارٍ تسجيل الدخول…",
  status: {
    signedIn: "تم تسجيل الدخول. جارٍ فتح مساحة عملك…",
  },
  errors: {
    emailRequired: "أدخل البريد الإلكتروني للعمل.",
    emailInvalid: "أدخل عنوان بريد إلكتروني صالحًا، مثل name@company.com.",
    passwordRequired: "أدخل كلمة المرور.",
    network: "تعذّر الوصول إلى الخادم. تحقّق من اتصالك وحاول مرة أخرى.",
    unexpected: "حدث خطأ أثناء تسجيل دخولك. حاول مرة أخرى بعد قليل، وإذا استمرت المشكلة فتواصل مع المسؤول.",
    invalidCredentials: "البريد الإلكتروني أو كلمة المرور غير صحيحة.",
    tooManyAttempts: "محاولات تسجيل دخول كثيرة جدًا. انتظر دقيقة ثم حاول مرة أخرى.",
    unknownEmail: "لا يوجد حساب بهذا البريد الإلكتروني. تحقق منه أو اسأل المسؤول.",
    wrongPassword: "كلمة المرور غير صحيحة. حاول مرة أخرى أو استخدم نسيت كلمة المرور.",
    accountInactive: "حسابك غير نشط. اطلب من مسؤول الموارد البشرية إعادة تفعيله.",
    noOrganisation: "حسابك غير مرتبط بأي شركة نشطة حتى الآن. اطلب من مسؤول الموارد البشرية إضافتك.",
    signInDisabled: "تسجيل الدخول متوقف حاليًا. حاول لاحقًا أو تواصل مع المسؤول.",
    serviceUnavailable: "لا يمكننا تسجيل دخولك الآن لأن الخدمة مشغولة أو قيد الصيانة. حاول مرة أخرى بعد بضع دقائق.",
  },
};

export default messages;
