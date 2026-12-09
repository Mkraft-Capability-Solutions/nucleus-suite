import BreakGlassLogin from "@/components/Platform/BreakGlassLogin";

export const metadata = { robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

/** Break-glass sign-in for the platform administrator (email, password, authenticator code). */
export default function PlatformLoginPage() {
  return <BreakGlassLogin />;
}
