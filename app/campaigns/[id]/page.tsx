import { notFound } from 'next/navigation';
import { desc, eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { campaignImports, users } from '@/lib/schema';
import { getViewer } from '@/lib/session';
import { canDeactivate, canHardDelete } from '@/lib/leadgen-rules';
import { parseId } from '@/lib/api';
import { getCampaignDetail, teamOptions } from '@/lib/leadgen';
import { funnelByCampaign, listTargets } from '@/lib/leadgen-targets';
import { today } from '@/lib/utils';
import CampaignDetailClient from './client';

export const dynamic = 'force-dynamic';

export const metadata = { title: 'Campaign · Resource Deployment' };

/** One campaign: its results (G-LED-07) and the prospects in it that this viewer may open. */
export default async function CampaignPage({
  params,
  searchParams,
}: {
  params: { id: string };
  searchParams: { deactivated?: string };
}) {
  const viewer = await getViewer();
  const id = parseId(params.id);
  const detail = id ? await getCampaignDetail(viewer, id) : null;
  if (!detail) notFound();
  const owners = await teamOptions('leadgen');
  const [targets, funnels] = await Promise.all([listTargets(viewer, id!, { includeDeactivated: searchParams.deactivated === '1' }), funnelByCampaign([id!])]);
  // M69 (D24): where this campaign's prospects came from.
  const imports = await db
    .select({
      id: campaignImports.id,
      fileName: campaignImports.fileName,
      rowCount: campaignImports.rowCount,
      targetsCreated: campaignImports.targetsCreated,
      prospectsCreated: campaignImports.prospectsCreated,
      contactsCreated: campaignImports.contactsCreated,
      rowsSkipped: campaignImports.rowsSkipped,
      rowsFailed: campaignImports.rowsFailed,
      byName: users.name,
      createdAt: campaignImports.createdAt,
    })
    .from(campaignImports)
    .leftJoin(users, eq(campaignImports.byUserId, users.id))
    .where(eq(campaignImports.campaignId, id!))
    .orderBy(desc(campaignImports.id))
    .all();

  return (
    <CampaignDetailClient
      detail={detail}
      owners={owners.map((o) => ({ id: o.id, name: o.name }))}
      canSetOwner={viewer.role === 'admin' || (viewer.role === 'leadgen' && viewer.isTeamLead)}
      imports={imports}
      targets={targets}
      funnel={funnels.get(id!)!}
      canAssign={viewer.role === 'admin' || (viewer.role === 'leadgen' && viewer.isTeamLead)}
      today={today()}
      canDeactivate={canDeactivate(viewer)}
      canDelete={canHardDelete(viewer)}
      showDeactivated={searchParams.deactivated === '1'}
    />
  );
}
