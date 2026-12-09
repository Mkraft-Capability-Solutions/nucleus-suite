/** "auth" catalog, pa. Machine translation from en.ts; pending native-speaker review before release. */
import type { AuthMessages } from './en';

const messages: AuthMessages = {
  meta: {
    title: "ਲੌਗ ਇਨ | Nucleus HRMS",
  },
  heading: "ਲੌਗ ਇਨ ਕਰੋ",
  subheading: "ਜੀ ਆਇਆਂ ਨੂੰ। ਆਪਣਾ ਕੰਮ ਵਾਲਾ ਖਾਤਾ ਵਰਤੋ।",
  email: {
    label: "ਕੰਮ ਵਾਲੀ ਈਮੇਲ",
  },
  password: {
    label: "ਪਾਸਵਰਡ",
    show: "ਪਾਸਵਰਡ ਦਿਖਾਓ",
    hide: "ਪਾਸਵਰਡ ਲੁਕਾਓ",
  },
  forgot: "ਪਾਸਵਰਡ ਭੁੱਲ ਗਏ?",
  submit: "ਲੌਗ ਇਨ ਕਰੋ",
  submitting: "ਲੌਗ ਇਨ ਹੋ ਰਿਹਾ ਹੈ…",
  status: {
    signedIn: "ਸਾਈਨ ਇਨ ਹੋ ਗਿਆ। ਤੁਹਾਡਾ ਵਰਕਸਪੇਸ ਖੁੱਲ੍ਹ ਰਿਹਾ ਹੈ…",
  },
  errors: {
    emailRequired: "ਆਪਣੀ ਕੰਮ ਵਾਲੀ ਈਮੇਲ ਦਰਜ ਕਰੋ।",
    emailInvalid: "ਇੱਕ ਵੈਧ ਈਮੇਲ ਪਤਾ ਦਰਜ ਕਰੋ, ਜਿਵੇਂ name@company.com।",
    passwordRequired: "ਆਪਣਾ ਪਾਸਵਰਡ ਦਰਜ ਕਰੋ।",
    network: "ਸਰਵਰ ਤੱਕ ਪਹੁੰਚ ਨਹੀਂ ਹੋ ਸਕੀ। ਆਪਣਾ ਕਨੈਕਸ਼ਨ ਜਾਂਚੋ ਅਤੇ ਦੁਬਾਰਾ ਕੋਸ਼ਿਸ਼ ਕਰੋ।",
    unexpected: "ਸਾਈਨ ਇਨ ਕਰਦੇ ਸਮੇਂ ਕੁਝ ਗਲਤ ਹੋ ਗਿਆ। ਕੁਝ ਦੇਰ ਬਾਅਦ ਦੁਬਾਰਾ ਕੋਸ਼ਿਸ਼ ਕਰੋ; ਜੇ ਸਮੱਸਿਆ ਬਣੀ ਰਹੇ ਤਾਂ ਆਪਣੇ ਪ੍ਰਬੰਧਕ ਨਾਲ ਸੰਪਰਕ ਕਰੋ।",
    invalidCredentials: "ਈਮੇਲ ਜਾਂ ਪਾਸਵਰਡ ਗਲਤ ਹੈ।",
    tooManyAttempts: "ਸਾਈਨ-ਇਨ ਦੀਆਂ ਬਹੁਤ ਕੋਸ਼ਿਸ਼ਾਂ ਹੋਈਆਂ। ਇੱਕ ਮਿੰਟ ਰੁਕ ਕੇ ਮੁੜ ਕੋਸ਼ਿਸ਼ ਕਰੋ।",
    unknownEmail: "ਇਸ ਈਮੇਲ ਨਾਲ ਕੋਈ ਖਾਤਾ ਨਹੀਂ ਹੈ। ਇਸ ਦੀ ਜਾਂਚ ਕਰੋ ਜਾਂ ਆਪਣੇ ਪ੍ਰਬੰਧਕ ਤੋਂ ਪੁੱਛੋ।",
    wrongPassword: "ਪਾਸਵਰਡ ਗਲਤ ਹੈ। ਮੁੜ ਕੋਸ਼ਿਸ਼ ਕਰੋ ਜਾਂ ਪਾਸਵਰਡ ਭੁੱਲ ਗਏ ਵਰਤੋ।",
    accountInactive: "ਤੁਹਾਡਾ ਖਾਤਾ ਸਰਗਰਮ ਨਹੀਂ ਹੈ। ਇਸ ਨੂੰ ਮੁੜ ਸਰਗਰਮ ਕਰਨ ਲਈ ਆਪਣੇ HR ਪ੍ਰਬੰਧਕ ਨੂੰ ਕਹੋ।",
    noOrganisation: "ਤੁਹਾਡਾ ਖਾਤਾ ਹਾਲੇ ਕਿਸੇ ਸਰਗਰਮ ਕੰਪਨੀ ਨਾਲ ਜੁੜਿਆ ਨਹੀਂ ਹੈ। ਤੁਹਾਨੂੰ ਜੋੜਨ ਲਈ ਆਪਣੇ HR ਪ੍ਰਬੰਧਕ ਨੂੰ ਕਹੋ।",
    signInDisabled: "ਸਾਈਨ ਇਨ ਫ਼ਿਲਹਾਲ ਬੰਦ ਹੈ। ਬਾਅਦ ਵਿੱਚ ਦੁਬਾਰਾ ਕੋਸ਼ਿਸ਼ ਕਰੋ ਜਾਂ ਆਪਣੇ ਪ੍ਰਬੰਧਕ ਨਾਲ ਸੰਪਰਕ ਕਰੋ।",
    serviceUnavailable: "ਸੇਵਾ ਰੁੱਝੀ ਹੋਣ ਜਾਂ ਸਾਂਭ-ਸੰਭਾਲ ਅਧੀਨ ਹੋਣ ਕਾਰਨ ਅਸੀਂ ਹੁਣ ਤੁਹਾਨੂੰ ਸਾਈਨ ਇਨ ਨਹੀਂ ਕਰਵਾ ਸਕਦੇ। ਕੁਝ ਮਿੰਟਾਂ ਬਾਅਦ ਦੁਬਾਰਾ ਕੋਸ਼ਿਸ਼ ਕਰੋ।",
  },
};

export default messages;
