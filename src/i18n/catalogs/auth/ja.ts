/** "auth" catalog, ja. Machine translation from en.ts; pending native-speaker review before release. */
import type { AuthMessages } from './en';

const messages: AuthMessages = {
  meta: {
    title: "ログイン | Nucleus HRMS",
  },
  heading: "ログイン",
  subheading: "おかえりなさい。仕事用のアカウントを使用してください。",
  email: {
    label: "仕事用メールアドレス",
  },
  password: {
    label: "パスワード",
    show: "パスワードを表示",
    hide: "パスワードを隠す",
  },
  forgot: "パスワードをお忘れですか？",
  submit: "ログイン",
  submitting: "ログインしています…",
  status: {
    signedIn: "ログインしました。ワークスペースを開いています…",
  },
  errors: {
    emailRequired: "仕事用メールアドレスを入力してください。",
    emailInvalid: "有効なメールアドレスを入力してください（例: name@company.com）。",
    passwordRequired: "パスワードを入力してください。",
    network: "サーバーに接続できませんでした。接続を確認してもう一度お試しください。",
    unexpected: "サインイン中に問題が発生しました。しばらくしてからもう一度お試しください。解決しない場合は管理者にお問い合わせください。",
    invalidCredentials: "メールアドレスまたはパスワードが正しくありません。",
    tooManyAttempts: "サインインの試行回数が多すぎます。1分待ってから再試行してください。",
    unknownEmail: "このメールアドレスのアカウントはありません。確認するか、管理者にお問い合わせください。",
    wrongPassword: "パスワードが正しくありません。再試行するか、「パスワードをお忘れですか」を使用してください。",
    accountInactive: "アカウントが有効ではありません。HR管理者に再有効化を依頼してください。",
    noOrganisation: "アカウントはまだ有効な会社に関連付けられていません。HR管理者に追加を依頼してください。",
    signInDisabled: "現在サインインは無効になっています。後でもう一度お試しいただくか、管理者にお問い合わせください。",
    serviceUnavailable: "サービスが混雑しているかメンテナンス中のため、現在サインインできません。数分後にもう一度お試しください。",
  },
};

export default messages;
