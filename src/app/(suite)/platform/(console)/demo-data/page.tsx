import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import NotPlatformOperator from "@/components/Platform/NotPlatformOperator";
import DemoDataConsole from "@/components/Platform/DemoData/DemoDataConsole";
import { auth } from "@/lib/auth";
import { databaseConfigured } from "@/lib/db";
import { platformPrincipalFrom } from "@/server/platform-admin/access";

export const metadata = { robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

/** Demo-data generator and cleanup (platform admin or super admin); the API enforces access again. */
export default async function DemoDataPage() {
  if (!databaseConfigured) notFound();
  const requestHeaders = await headers();
  const principal = await platformPrincipalFrom(requestHeaders);
  if (principal) return principal.kind === "platform_admin" ? <DemoDataConsole /> : null;
  const session = await auth.api.getSession({ headers: requestHeaders }).catch(() => null);
  if (!session?.user) redirect("/login?callbackUrl=/platform/demo-data");
  return <NotPlatformOperator email={session.user.email} />;
}
