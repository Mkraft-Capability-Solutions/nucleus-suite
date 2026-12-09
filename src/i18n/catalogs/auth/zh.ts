/** "auth" catalog, zh. Machine translation from en.ts; pending native-speaker review before release. */
import type { AuthMessages } from './en';

const messages: AuthMessages = {
  meta: {
    title: "登录 | Nucleus HRMS",
  },
  heading: "登录",
  subheading: "欢迎回来。请使用您的工作账号。",
  email: {
    label: "工作邮箱",
  },
  password: {
    label: "密码",
    show: "显示密码",
    hide: "隐藏密码",
  },
  forgot: "忘记密码？",
  submit: "登录",
  submitting: "正在登录…",
  status: {
    signedIn: "已登录。正在打开你的工作区…",
  },
  errors: {
    emailRequired: "请输入您的工作邮箱。",
    emailInvalid: "请输入有效的邮箱地址，例如 name@company.com。",
    passwordRequired: "请输入您的密码。",
    network: "无法连接服务器。请检查网络连接后重试。",
    unexpected: "登录时出了点问题。请稍后重试；如果问题持续出现，请联系管理员。",
    invalidCredentials: "电子邮件或密码不正确。",
    tooManyAttempts: "登录尝试次数过多。请稍等一分钟后重试。",
    unknownEmail: "没有使用此电子邮件的账户。请检查或联系管理员。",
    wrongPassword: "密码不正确。请重试，或使用“忘记密码”。",
    accountInactive: "您的账户未激活。请联系人事管理员重新激活。",
    noOrganisation: "您的账户尚未关联任何有效公司。请联系人事管理员将您添加进去。",
    signInDisabled: "登录功能暂时关闭。请稍后重试或联系管理员。",
    serviceUnavailable: "由于服务繁忙或正在维护，我们暂时无法让您登录。请几分钟后重试。",
  },
};

export default messages;
