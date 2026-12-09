import { headers } from "next/headers";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import PlatformChrome from "@/components/Platform/PlatformChrome";
import WorkspaceEntry from "@/components/WorkspaceEntry";
import { NucleusSessionProvider } from "@/context/NucleusSessionProvider";
import { PublicSiteProvider } from "@/context/PublicSiteContext";
import { auth } from "@/lib/auth";
import { platformPrincipalFrom } from "@/server/platform-admin/access";
import { workspaceDataVersion } from "@/server/workspace/chunks";
import { getPublicContent } from "@/services/public-content";

export const dynamic = "force-dynamic";

/**
 * Console pages. A signed-in super admin gets the application shell (menu, header, breadcrumb, theme) with the
 * matching view selected from the URL; the break-glass administrator, who has no application session, gets the
 * platform layout. Access is decided here on the server and again by every /api/v1/platform/** route; anyone else
 * falls through to the page, which redirects to sign-in or shows the not-an-operator screen.
 */
export default async function PlatformConsoleLayout({ children }: { children: ReactNode }) {
  const requestHeaders = await headers();
  const principal = await platformPrincipalFrom(requestHeaders);
  if (principal?.kind === "platform_admin") return <PlatformChrome>{children}</PlatformChrome>;
  // D6: platform owners and super admins verify a second factor before the console opens.
  if (principal && principal.mfa !== "verified") redirect("/platform/mfa");
  if (principal) {
    const session = await auth.api.getSession({ headers: requestHeaders }).catch(() => null);
    if (session?.user) {
      const [{ brand, login, nav }, dataVersion] = await Promise.all([getPublicContent(), workspaceDataVersion()]);
      return (
        <PublicSiteProvider content={{ brand, login, nav }}>
          <NucleusSessionProvider>
            <WorkspaceEntry dataVersion={dataVersion} />
          </NucleusSessionProvider>
        </PublicSiteProvider>
      );
    }
  }
  return children;
}
