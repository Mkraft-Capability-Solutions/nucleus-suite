/** "auth" catalog, pt. Machine translation from en.ts; pending native-speaker review before release. */
import type { AuthMessages } from './en';

const messages: AuthMessages = {
  meta: {
    title: "Entrar | Nucleus HRMS",
  },
  heading: "Entrar",
  subheading: "Boas-vindas de volta. Use sua conta de trabalho.",
  email: {
    label: "E-mail de trabalho",
  },
  password: {
    label: "Senha",
    show: "Mostrar senha",
    hide: "Ocultar senha",
  },
  forgot: "Esqueceu a senha?",
  submit: "Entrar",
  submitting: "Entrando…",
  status: {
    signedIn: "Sessão iniciada. Abrindo seu espaço de trabalho…",
  },
  errors: {
    emailRequired: "Informe seu e-mail de trabalho.",
    emailInvalid: "Informe um e-mail válido, como name@company.com.",
    passwordRequired: "Informe sua senha.",
    network: "Não foi possível acessar o servidor. Verifique sua conexão e tente novamente.",
    unexpected: "Algo deu errado ao entrar. Tente novamente em instantes; se continuar acontecendo, fale com seu administrador.",
    invalidCredentials: "O e-mail ou a senha estão incorretos.",
    tooManyAttempts: "Muitas tentativas de login. Aguarde um minuto e tente novamente.",
    unknownEmail: "Nenhuma conta usa este e-mail. Verifique-o ou fale com o administrador.",
    wrongPassword: "A senha está incorreta. Tente novamente ou use Esqueci a senha.",
    accountInactive: "Sua conta não está ativa. Peça ao administrador de RH para reativá-la.",
    noOrganisation: "Sua conta ainda não está vinculada a nenhuma empresa ativa. Peça ao administrador de RH para adicioná-lo.",
    signInDisabled: "O login está desativado por enquanto. Tente novamente mais tarde ou fale com seu administrador.",
    serviceUnavailable: "Não podemos fazer seu login agora porque o serviço está ocupado ou em manutenção. Tente novamente em alguns minutos.",
  },
};

export default messages;
