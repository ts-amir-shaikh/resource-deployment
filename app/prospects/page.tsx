import { getViewer } from '@/lib/session';
import { canDeactivate, canHardDelete } from '@/lib/leadgen-rules';
import { campaignOptions, followUpsDue, listProspects, teamOptions } from '@/lib/leadgen';
import ProspectsClient from './client';

export const dynamic = 'force-dynamic';

export const metadata = { title: 'Prospects · Resource Deployment' };

/**
 * M66 (G-LED-01): the companies Leadgen is working, as a list or a stage
 * board. Scoped per row by lib/leadgen-ownership.ts — a member sees their
 * own, a head the team's, Sales and Management everything read-only.
 */
export default async function ProspectsPage({ searchParams }: { searchParams: { deactivated?: string } }) {
  const viewer = await getViewer();
  const showDeactivated = searchParams.deactivated === '1';
  const [rows, campaigns, owners, followUps] = await Promise.all([
    listProspects(viewer, { includeDeactivated: showDeactivated }),
    campaignOptions(),
    teamOptions('leadgen'),
    followUpsDue(viewer),
  ]);
  const canCreate = viewer.role === 'admin' || viewer.role === 'leadgen';
  return (
    <ProspectsClient
      initial={rows}
      campaigns={campaigns.map((c) => ({ id: c.id, name: c.name }))}
      owners={owners.map((o) => ({ id: o.id, name: o.name }))}
      followUps={canCreate ? followUps : null}
      canCreate={canCreate}
      canSetOwner={viewer.role === 'admin' || (viewer.role === 'leadgen' && viewer.isTeamLead)}
      canDeactivate={canDeactivate(viewer)}
      canDelete={canHardDelete(viewer)}
      showDeactivated={showDeactivated}
    />
  );
}
