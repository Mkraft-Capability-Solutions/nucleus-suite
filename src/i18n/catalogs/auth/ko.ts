/** "auth" catalog, ko. Machine translation from en.ts; pending native-speaker review before release. */
import type { AuthMessages } from './en';

const messages: AuthMessages = {
  meta: {
    title: "로그인 | Nucleus HRMS",
  },
  heading: "로그인",
  subheading: "다시 오신 것을 환영합니다. 업무용 계정을 사용하세요.",
  email: {
    label: "업무용 이메일",
  },
  password: {
    label: "비밀번호",
    show: "비밀번호 표시",
    hide: "비밀번호 숨기기",
  },
  forgot: "비밀번호를 잊으셨나요?",
  submit: "로그인",
  submitting: "로그인 중…",
  status: {
    signedIn: "로그인되었습니다. 워크스페이스를 여는 중…",
  },
  errors: {
    emailRequired: "업무용 이메일을 입력하세요.",
    emailInvalid: "올바른 이메일 주소를 입력하세요(예: name@company.com).",
    passwordRequired: "비밀번호를 입력하세요.",
    network: "서버에 연결할 수 없습니다. 연결을 확인한 후 다시 시도하세요.",
    unexpected: "로그인하는 중 문제가 발생했습니다. 잠시 후 다시 시도하세요. 계속되면 관리자에게 문의하세요.",
    invalidCredentials: "이메일 또는 비밀번호가 올바르지 않습니다.",
    tooManyAttempts: "로그인 시도가 너무 많습니다. 1분 후에 다시 시도하세요.",
    unknownEmail: "이 이메일을 사용하는 계정이 없습니다. 확인하거나 관리자에게 문의하세요.",
    wrongPassword: "비밀번호가 올바르지 않습니다. 다시 시도하거나 비밀번호 찾기를 사용하세요.",
    accountInactive: "계정이 활성 상태가 아닙니다. HR 관리자에게 다시 활성화해 달라고 요청하세요.",
    noOrganisation: "계정이 아직 활성 회사와 연결되어 있지 않습니다. HR 관리자에게 추가를 요청하세요.",
    signInDisabled: "현재 로그인이 꺼져 있습니다. 나중에 다시 시도하거나 관리자에게 문의하세요.",
    serviceUnavailable: "서비스가 혼잡하거나 점검 중이라 지금은 로그인할 수 없습니다. 몇 분 후에 다시 시도하세요.",
  },
};

export default messages;
