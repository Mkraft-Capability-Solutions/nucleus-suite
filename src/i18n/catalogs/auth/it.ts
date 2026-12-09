/** "auth" catalog, it. Machine translation from en.ts; pending native-speaker review before release. */
import type { AuthMessages } from './en';

const messages: AuthMessages = {
  meta: {
    title: "Accedi | Nucleus HRMS",
  },
  heading: "Accedi",
  subheading: "Bentornato. Usa il tuo account di lavoro.",
  email: {
    label: "Email di lavoro",
  },
  password: {
    label: "Password",
    show: "Mostra password",
    hide: "Nascondi password",
  },
  forgot: "Password dimenticata?",
  submit: "Accedi",
  submitting: "Accesso in corso…",
  status: {
    signedIn: "Accesso effettuato. Apertura del tuo spazio di lavoro…",
  },
  errors: {
    emailRequired: "Inserisci la tua email di lavoro.",
    emailInvalid: "Inserisci un indirizzo email valido, ad esempio name@company.com.",
    passwordRequired: "Inserisci la password.",
    network: "Impossibile raggiungere il server. Controlla la connessione e riprova.",
    unexpected: "Si è verificato un problema durante l'accesso. Riprova tra un momento; se il problema persiste, contatta il tuo amministratore.",
    invalidCredentials: "L’email o la password non sono corrette.",
    tooManyAttempts: "Troppi tentativi di accesso. Attendi un minuto e riprova.",
    unknownEmail: "Nessun account usa questa email. Controllala o chiedi all’amministratore.",
    wrongPassword: "La password non è corretta. Riprova o usa Password dimenticata.",
    accountInactive: "Il tuo account non è attivo. Chiedi all'amministratore HR di riattivarlo.",
    noOrganisation: "Il tuo account non è ancora collegato ad alcuna azienda attiva. Chiedi all'amministratore HR di aggiungerti.",
    signInDisabled: "L'accesso è disattivato per il momento. Riprova più tardi o contatta il tuo amministratore.",
    serviceUnavailable: "Al momento non possiamo farti accedere perché il servizio è occupato o in manutenzione. Riprova tra qualche minuto.",
  },
};

export default messages;
