/** "auth" catalog, es. Machine translation from en.ts; pending native-speaker review before release. */
import type { AuthMessages } from './en';

const messages: AuthMessages = {
  meta: {
    title: "Iniciar sesión | Nucleus HRMS",
  },
  heading: "Iniciar sesión",
  subheading: "Te damos la bienvenida. Usa tu cuenta de trabajo.",
  email: {
    label: "Correo de trabajo",
  },
  password: {
    label: "Contraseña",
    show: "Mostrar contraseña",
    hide: "Ocultar contraseña",
  },
  forgot: "¿Olvidaste tu contraseña?",
  submit: "Iniciar sesión",
  submitting: "Iniciando sesión…",
  status: {
    signedIn: "Sesión iniciada. Abriendo tu espacio de trabajo…",
  },
  errors: {
    emailRequired: "Introduce tu correo de trabajo.",
    emailInvalid: "Introduce un correo válido, como name@company.com.",
    passwordRequired: "Introduce tu contraseña.",
    network: "No se pudo conectar con el servidor. Revisa tu conexión e inténtalo de nuevo.",
    unexpected: "Algo salió mal al iniciar sesión. Inténtalo de nuevo en un momento; si el problema continúa, contacta con tu administrador.",
    invalidCredentials: "El correo o la contraseña no son correctos.",
    tooManyAttempts: "Demasiados intentos de inicio de sesión. Espera un minuto e inténtalo de nuevo.",
    unknownEmail: "Ninguna cuenta usa este correo. Revísalo o consulta a tu administrador.",
    wrongPassword: "La contraseña no es correcta. Inténtalo de nuevo o usa ¿Olvidaste tu contraseña?",
    accountInactive: "Tu cuenta no está activa. Pide a tu administrador de RR. HH. que la reactive.",
    noOrganisation: "Tu cuenta aún no está vinculada a ninguna empresa activa. Pide a tu administrador de RR. HH. que te añada.",
    signInDisabled: "El inicio de sesión está desactivado por ahora. Inténtalo más tarde o contacta con tu administrador.",
    serviceUnavailable: "No podemos iniciar tu sesión ahora porque el servicio está saturado o en mantenimiento. Inténtalo de nuevo en unos minutos.",
  },
};

export default messages;
