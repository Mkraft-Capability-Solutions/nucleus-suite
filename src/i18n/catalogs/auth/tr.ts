/** "auth" catalog, tr. Machine translation from en.ts; pending native-speaker review before release. */
import type { AuthMessages } from './en';

const messages: AuthMessages = {
  meta: {
    title: "Oturum aç | Nucleus HRMS",
  },
  heading: "Oturum aç",
  subheading: "Tekrar hoş geldiniz. İş hesabınızı kullanın.",
  email: {
    label: "İş e-postası",
  },
  password: {
    label: "Parola",
    show: "Parolayı göster",
    hide: "Parolayı gizle",
  },
  forgot: "Parolanızı mı unuttunuz?",
  submit: "Oturum aç",
  submitting: "Oturum açılıyor…",
  status: {
    signedIn: "Oturum açıldı. Çalışma alanınız açılıyor…",
  },
  errors: {
    emailRequired: "İş e-postanızı girin.",
    emailInvalid: "name@company.com gibi geçerli bir e-posta adresi girin.",
    passwordRequired: "Parolanızı girin.",
    network: "Sunucuya ulaşılamadı. Bağlantınızı kontrol edip yeniden deneyin.",
    unexpected: "Oturum açılırken bir sorun oluştu. Biraz sonra yeniden deneyin; sorun sürerse yöneticinizle iletişime geçin.",
    invalidCredentials: "E-posta veya parola yanlış.",
    tooManyAttempts: "Çok fazla oturum açma denemesi. Bir dakika bekleyip yeniden deneyin.",
    unknownEmail: "Bu e-postayı kullanan bir hesap yok. Kontrol edin veya yöneticinize sorun.",
    wrongPassword: "Parola yanlış. Yeniden deneyin veya Parolamı unuttum seçeneğini kullanın.",
    accountInactive: "Hesabınız etkin değil. İK yöneticinizden hesabı yeniden etkinleştirmesini isteyin.",
    noOrganisation: "Hesabınız henüz etkin bir şirkete bağlı değil. İK yöneticinizden sizi eklemesini isteyin.",
    signInDisabled: "Oturum açma şu anda kapalı. Daha sonra yeniden deneyin veya yöneticinizle iletişime geçin.",
    serviceUnavailable: "Hizmet yoğun olduğu veya bakımda olduğu için şu anda oturum açamıyoruz. Birkaç dakika sonra yeniden deneyin.",
  },
};

export default messages;
