/** "auth" catalog, id. Machine translation from en.ts; pending native-speaker review before release. */
import type { AuthMessages } from './en';

const messages: AuthMessages = {
  meta: {
    title: "Masuk | Nucleus HRMS",
  },
  heading: "Masuk",
  subheading: "Selamat datang kembali. Gunakan akun kerja Anda.",
  email: {
    label: "Email kerja",
  },
  password: {
    label: "Kata sandi",
    show: "Tampilkan kata sandi",
    hide: "Sembunyikan kata sandi",
  },
  forgot: "Lupa kata sandi?",
  submit: "Masuk",
  submitting: "Sedang masuk…",
  status: {
    signedIn: "Berhasil masuk. Membuka ruang kerja Anda…",
  },
  errors: {
    emailRequired: "Masukkan email kerja Anda.",
    emailInvalid: "Masukkan alamat email yang valid, misalnya name@company.com.",
    passwordRequired: "Masukkan kata sandi Anda.",
    network: "Server tidak dapat dijangkau. Periksa koneksi Anda lalu coba lagi.",
    unexpected: "Terjadi kesalahan saat Anda masuk. Coba lagi sebentar lagi; jika masih terjadi, hubungi administrator Anda.",
    invalidCredentials: "Email atau kata sandi salah.",
    tooManyAttempts: "Terlalu banyak percobaan masuk. Tunggu satu menit lalu coba lagi.",
    unknownEmail: "Tidak ada akun dengan email ini. Periksa atau tanyakan administrator Anda.",
    wrongPassword: "Kata sandi salah. Coba lagi atau gunakan Lupa kata sandi.",
    accountInactive: "Akun Anda tidak aktif. Minta administrator HR Anda untuk mengaktifkannya kembali.",
    noOrganisation: "Akun Anda belum terhubung dengan perusahaan aktif mana pun. Minta administrator HR Anda untuk menambahkan Anda.",
    signInDisabled: "Fitur masuk sedang dinonaktifkan. Coba lagi nanti atau hubungi administrator Anda.",
    serviceUnavailable: "Kami tidak dapat memasukkan Anda saat ini karena layanan sedang sibuk atau dalam pemeliharaan. Coba lagi dalam beberapa menit.",
  },
};

export default messages;
