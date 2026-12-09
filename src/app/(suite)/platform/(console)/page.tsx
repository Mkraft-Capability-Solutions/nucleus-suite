import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import NotPlatformOperator from "@/components/Platform/NotPlatformOperator";
import PlatformConsole from "@/components/Platform/PlatformConsole";
import { auth } from "@/lib/auth";
import { databaseConfigured } from "@/lib/db";
import { platformPrincipalFrom } from "@/server/platform-admin/access";
import { canDo } from "@/server/platform-control/policy";

export const metadata = { title: "Platform console | Nucleus", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

/** Platform console: organisations, their modules/sub-modules/features, and their users. Platform admin or super admin. */
export default async function PlatformPage({ searchParams }: { searchParams: Promise<{ view?: string | string[] }> }) {
  if (!databaseConfigured) notFound();
  const requestHeaders = await headers();
  const principal = await platformPrincipalFrom(requestHeaders);
  if (!principal) {
    const session = await auth.api.getSession({ headers: requestHeaders }).catch(() => null);
    if (!session?.user) redirect("/login?callbackUrl=/platform");
    return <NotPlatformOperator email={session.user.email} />;
  }
  const { view } = await searchParams;
  // A super admin sees this view inside the application shell (the layout mounts it); only the break-glass page renders here.
  if (principal.kind !== "platform_admin") return null;
  return (
    <PlatformConsole
      adminName={principal.name}
      breakGlass
      embedded
      canManageRoles={canDo(principal.kind, "super_admins.manage")}
      initialTab={view === "users" ? "users" : "modules"}
    />
  );
}
