import WorkspaceEntry from '@/components/WorkspaceEntry';
import { getPublicContent } from '@/services/public-content';
import { PublicSiteProvider } from '@/context/PublicSiteContext';
import { NucleusSessionProvider } from '@/context/NucleusSessionProvider';
import { workspaceDataVersion } from '@/server/workspace/chunks';

export default async function WorkspaceLayout() {
    // The configuration version names the shell's configuration downloads, which start with this page's HTML.
    const [{brand, login, nav}, dataVersion] = await Promise.all([getPublicContent(), workspaceDataVersion()]);
    return (
        <PublicSiteProvider content={{brand, login, nav}}>
            {/* NucleusSessionProvider is above the router: voice sessions survive navigation */}
            <NucleusSessionProvider>
                <WorkspaceEntry dataVersion={dataVersion} />
            </NucleusSessionProvider>
        </PublicSiteProvider>
    );
}
