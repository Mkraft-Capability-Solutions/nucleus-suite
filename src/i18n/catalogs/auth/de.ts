/** "auth" catalog, de. Machine translation from en.ts; pending native-speaker review before release. */
import type { AuthMessages } from './en';

const messages: AuthMessages = {
  meta: {
    title: "Anmelden | Nucleus HRMS",
  },
  heading: "Anmelden",
  subheading: "Willkommen zurück. Verwenden Sie Ihr Arbeitskonto.",
  email: {
    label: "Geschäftliche E-Mail",
  },
  password: {
    label: "Passwort",
    show: "Passwort anzeigen",
    hide: "Passwort ausblenden",
  },
  forgot: "Passwort vergessen?",
  submit: "Anmelden",
  submitting: "Anmeldung läuft …",
  status: {
    signedIn: "Angemeldet. Ihr Arbeitsbereich wird geöffnet…",
  },
  errors: {
    emailRequired: "Geben Sie Ihre geschäftliche E-Mail-Adresse ein.",
    emailInvalid: "Geben Sie eine gültige E-Mail-Adresse ein, z. B. name@company.com.",
    passwordRequired: "Geben Sie Ihr Passwort ein.",
    network: "Der Server ist nicht erreichbar. Prüfen Sie Ihre Verbindung und versuchen Sie es erneut.",
    unexpected: "Bei der Anmeldung ist ein Fehler aufgetreten. Versuchen Sie es gleich noch einmal; wenn das Problem bestehen bleibt, wenden Sie sich an Ihren Administrator.",
    invalidCredentials: "E-Mail-Adresse oder Passwort ist falsch.",
    tooManyAttempts: "Zu viele Anmeldeversuche. Warten Sie eine Minute und versuchen Sie es erneut.",
    unknownEmail: "Zu dieser E-Mail-Adresse gibt es kein Konto. Prüfen Sie sie oder fragen Sie Ihren Administrator.",
    wrongPassword: "Das Passwort ist falsch. Versuchen Sie es erneut oder nutzen Sie Passwort vergessen.",
    accountInactive: "Ihr Konto ist nicht aktiv. Bitten Sie Ihren HR-Administrator, es wieder zu aktivieren.",
    noOrganisation: "Ihr Konto ist noch keinem aktiven Unternehmen zugeordnet. Bitten Sie Ihren HR-Administrator, Sie hinzuzufügen.",
    signInDisabled: "Die Anmeldung ist derzeit deaktiviert. Versuchen Sie es später erneut oder wenden Sie sich an Ihren Administrator.",
    serviceUnavailable: "Wir können Sie derzeit nicht anmelden, da der Dienst ausgelastet ist oder gewartet wird. Versuchen Sie es in einigen Minuten erneut.",
  },
};

export default messages;
