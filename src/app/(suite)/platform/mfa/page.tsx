import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import PlatformMfa from "@/components/Platform/PlatformMfa";
import { databaseConfigured } from "@/lib/db";
import { platformPrincipalFrom } from "@/server/platform-admin/access";

export const metadata = { robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

/** Second factor for platform owners and super admins (ADR NEW_0018 D6): set up once, then verify at each sign-in. */
export default async function PlatformMfaPage() {
  if (!databaseConfigured) notFound();
  const principal = await platformPrincipalFrom(await headers());
  if (!principal) redirect("/login?callbackUrl=/platform/mfa");
  if (principal.mfa === "verified") redirect("/platform");
  return <PlatformMfa needsSetup={principal.mfa === "setup_required"} />;
}
