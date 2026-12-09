/** "auth" catalog, vi. Machine translation from en.ts; pending native-speaker review before release. */
import type { AuthMessages } from './en';

const messages: AuthMessages = {
  meta: {
    title: "Đăng nhập | Nucleus HRMS",
  },
  heading: "Đăng nhập",
  subheading: "Chào mừng bạn quay lại. Hãy dùng tài khoản công việc của bạn.",
  email: {
    label: "Email công việc",
  },
  password: {
    label: "Mật khẩu",
    show: "Hiện mật khẩu",
    hide: "Ẩn mật khẩu",
  },
  forgot: "Quên mật khẩu?",
  submit: "Đăng nhập",
  submitting: "Đang đăng nhập…",
  status: {
    signedIn: "Đã đăng nhập. Đang mở không gian làm việc của bạn…",
  },
  errors: {
    emailRequired: "Nhập email công việc của bạn.",
    emailInvalid: "Nhập địa chỉ email hợp lệ, ví dụ name@company.com.",
    passwordRequired: "Nhập mật khẩu của bạn.",
    network: "Không thể kết nối tới máy chủ. Hãy kiểm tra kết nối và thử lại.",
    unexpected: "Đã xảy ra lỗi khi đăng nhập. Hãy thử lại sau giây lát; nếu vẫn xảy ra, hãy liên hệ quản trị viên của bạn.",
    invalidCredentials: "Email hoặc mật khẩu không đúng.",
    tooManyAttempts: "Quá nhiều lần đăng nhập. Hãy đợi một phút rồi thử lại.",
    unknownEmail: "Không có tài khoản nào dùng email này. Hãy kiểm tra hoặc hỏi quản trị viên.",
    wrongPassword: "Mật khẩu không đúng. Hãy thử lại hoặc dùng Quên mật khẩu.",
    accountInactive: "Tài khoản của bạn không hoạt động. Hãy nhờ quản trị viên nhân sự kích hoạt lại.",
    noOrganisation: "Tài khoản của bạn chưa được liên kết với công ty đang hoạt động nào. Hãy nhờ quản trị viên nhân sự thêm bạn vào.",
    signInDisabled: "Tính năng đăng nhập hiện đang tắt. Hãy thử lại sau hoặc liên hệ quản trị viên của bạn.",
    serviceUnavailable: "Hiện chúng tôi không thể đăng nhập cho bạn vì dịch vụ đang bận hoặc đang bảo trì. Hãy thử lại sau vài phút.",
  },
};

export default messages;
