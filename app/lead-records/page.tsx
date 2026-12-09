import { getViewer } from '@/lib/session';
import { canDeactivate, canHardDelete } from '@/lib/leadgen-rules';
import { clientOptions, listLeads } from '@/lib/leadgen';
import LeadRecordsClient from './client';

export const dynamic = 'force-dynamic';

export const metadata = { title: 'Leads · Resource Deployment' };

/**
 * M66 (D4): lead records. Not /leads, which stays "My Leads", the Leadgen
 * board of requirements (Q1). Leadgen sees its own; Sales those handed over.
 */
export default async function LeadRecordsPage({ searchParams }: { searchParams: { deactivated?: string } }) {
  const viewer = await getViewer();
  const showDeactivated = searchParams.deactivated === '1';
  const canCreate = viewer.role === 'admin' || viewer.role === 'leadgen';
  const [rows, clients] = await Promise.all([listLeads(viewer, { includeDeactivated: showDeactivated }), canCreate ? clientOptions() : Promise.resolve([])]);
  return (
    <LeadRecordsClient
      initial={rows}
      clients={clients}
      canCreate={canCreate}
      canDeactivate={canDeactivate(viewer)}
      canDelete={canHardDelete(viewer)}
      showDeactivated={showDeactivated}
    />
  );
}
