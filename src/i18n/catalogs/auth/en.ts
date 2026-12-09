/**
 * "auth" catalog, English source of truth. Log in screen.
 * Every other locale file must match this shape (type AuthMessages); keys are camelCase segments.
 */
import type { MessageTree } from '../../catalog';

const messages = {
  meta: {
    title: "Log in | Nucleus HRMS",
  },
  heading: "Log in",
  subheading: "Welcome back. Use your work account.",
  email: {
    label: "Work email",
  },
  password: {
    label: "Password",
    show: "Show password",
    hide: "Hide password",
  },
  forgot: "Forgot password?",
  submit: "Log in",
  submitting: "Logging in…",
  status: {
    signedIn: "Signed in. Opening your workspace…",
  },
  errors: {
    emailRequired: "Enter your work email.",
    emailInvalid: "Enter a valid email address, like name@company.com.",
    passwordRequired: "Enter your password.",
    network: "The server could not be reached. Check your connection and try again.",
    unexpected: "Something went wrong while signing you in. Try again in a moment; if it keeps happening, contact your administrator.",
    invalidCredentials: "Email or password is incorrect.",
    tooManyAttempts: "Too many sign-in attempts. Wait a minute and try again.",
    unknownEmail: "No account uses this email. Check it, or ask your administrator.",
    wrongPassword: "The password is incorrect. Try again, or use Forgot password.",
    accountInactive: "Your account is not active. Ask your HR administrator to reactivate it.",
    noOrganisation: "Your account is not linked to any active company yet. Ask your HR administrator to add you.",
    signInDisabled: "Sign-in is turned off for now. Try again later or contact your administrator.",
    serviceUnavailable: "We can't sign you in right now because the service is busy or under maintenance. Try again in a few minutes.",
  },
} as const;

export type AuthMessages = MessageTree<typeof messages>;
export default messages;
