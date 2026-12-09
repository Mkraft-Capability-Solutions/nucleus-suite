import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import NotPlatformOperator from "@/components/Platform/NotPlatformOperator";
import MasterDataConsole from "@/components/Platform/MasterData/MasterDataConsole";
import { auth } from "@/lib/auth";
import { databaseConfigured } from "@/lib/db";
import { platformPrincipalFrom } from "@/server/platform-admin/access";

export const metadata = { robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

/** Master-data creator (platform admin or super admin): preview, then generate. The API enforces access again. */
export default async function MasterDataPage() {
  if (!databaseConfigured) notFound();
  const requestHeaders = await headers();
  const principal = await platformPrincipalFrom(requestHeaders);
  if (principal) return principal.kind === "platform_admin" ? <MasterDataConsole /> : null;
  const session = await auth.api.getSession({ headers: requestHeaders }).catch(() => null);
  if (!session?.user) redirect("/login?callbackUrl=/platform/master-data");
  return <NotPlatformOperator email={session.user.email} />;
}
