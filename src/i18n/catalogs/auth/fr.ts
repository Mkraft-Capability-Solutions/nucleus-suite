/** "auth" catalog, fr. Machine translation from en.ts; pending native-speaker review before release. */
import type { AuthMessages } from './en';

const messages: AuthMessages = {
  meta: {
    title: "Connexion | Nucleus HRMS",
  },
  heading: "Connexion",
  subheading: "Bon retour parmi nous. Utilisez votre compte professionnel.",
  email: {
    label: "E-mail professionnel",
  },
  password: {
    label: "Mot de passe",
    show: "Afficher le mot de passe",
    hide: "Masquer le mot de passe",
  },
  forgot: "Mot de passe oublié ?",
  submit: "Se connecter",
  submitting: "Connexion en cours…",
  status: {
    signedIn: "Connexion réussie. Ouverture de votre espace de travail…",
  },
  errors: {
    emailRequired: "Saisissez votre e-mail professionnel.",
    emailInvalid: "Saisissez une adresse e-mail valide, par exemple name@company.com.",
    passwordRequired: "Saisissez votre mot de passe.",
    network: "Impossible de joindre le serveur. Vérifiez votre connexion et réessayez.",
    unexpected: "Un problème est survenu lors de la connexion. Réessayez dans un instant ; si le problème persiste, contactez votre administrateur.",
    invalidCredentials: "L’e-mail ou le mot de passe est incorrect.",
    tooManyAttempts: "Trop de tentatives de connexion. Patientez une minute puis réessayez.",
    unknownEmail: "Aucun compte n’utilise cet e-mail. Vérifiez-le ou contactez votre administrateur.",
    wrongPassword: "Le mot de passe est incorrect. Réessayez ou utilisez Mot de passe oublié.",
    accountInactive: "Votre compte n'est pas actif. Demandez à votre administrateur RH de le réactiver.",
    noOrganisation: "Votre compte n'est encore lié à aucune entreprise active. Demandez à votre administrateur RH de vous ajouter.",
    signInDisabled: "La connexion est désactivée pour le moment. Réessayez plus tard ou contactez votre administrateur.",
    serviceUnavailable: "Impossible de vous connecter pour le moment : le service est surchargé ou en maintenance. Réessayez dans quelques minutes.",
  },
};

export default messages;
