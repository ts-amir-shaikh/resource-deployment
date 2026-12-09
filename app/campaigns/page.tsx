import { getViewer } from '@/lib/session';
import { canDeactivate, canHardDelete } from '@/lib/leadgen-rules';
import { listCampaigns, teamOptions } from '@/lib/leadgen';
import { funnelByCampaign } from '@/lib/leadgen-targets';
import CampaignsClient from './client';

export const dynamic = 'force-dynamic';

export const metadata = { title: 'Campaigns · Resource Deployment' };

/** M66 (G-LED-03, G-LED-07): every campaign, with its results computed on read. */
export default async function CampaignsPage({ searchParams }: { searchParams: { deactivated?: string } }) {
  const viewer = await getViewer();
  const showDeactivated = searchParams.deactivated === '1';
  const [campaignRows, owners] = await Promise.all([
    listCampaigns({ includeDeactivated: showDeactivated }),
    teamOptions('leadgen'),
  ]);
  const funnels = await funnelByCampaign(campaignRows.map((c) => c.id));
  const rows = campaignRows.map((c) => ({ ...c, funnel: funnels.get(c.id)! }));
  return (
    <CampaignsClient
      initial={rows}
      owners={owners.map((o) => ({ id: o.id, name: o.name }))}
      canCreate={viewer.role === 'admin' || viewer.role === 'leadgen'}
      canSetOwner={viewer.role === 'admin' || (viewer.role === 'leadgen' && viewer.isTeamLead)}
      canDeactivate={canDeactivate(viewer)}
      canDelete={canHardDelete(viewer)}
      showDeactivated={showDeactivated}
    />
  );
}
