'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Pencil } from 'lucide-react';
import { formatDate } from '@/lib/utils';
import { CAMPAIGN_CHANNEL_LABELS, CAMPAIGN_STATUS_LABELS, type CampaignChannel, type CampaignStatus } from '@/lib/leadgen-rules';
import type { getCampaignDetail } from '@/lib/leadgen';
import { Badge, KpiCard, PageHeader, TableShell } from '@/components/ui';
import { StageBadge, TemperatureBadge } from '@/components/leadgen-ui';
import CampaignModal, { type CampaignValues } from '@/components/campaign-form';
import CampaignImport from './import';
import CampaignTargets from '@/components/campaign-targets';
import { LifecycleButton } from '@/components/lifecycle';
import type { CampaignFunnel, TargetRow } from '@/lib/leadgen-targets';
import { STATUS_TONE, pct } from '../client';

export type ImportRow = {
  id: number;
  fileName: string;
  rowCount: number;
  targetsCreated: number;
  prospectsCreated: number;
  contactsCreated: number;
  rowsSkipped: number;
  rowsFailed: number;
  byName: string | null;
  createdAt: string;
};

type Detail = NonNullable<Awaited<ReturnType<typeof getCampaignDetail>>>;

export default function CampaignDetailClient({
  detail,
  owners,
  canSetOwner,
  imports,
  targets,
  funnel,
  canAssign,
  today,
  canDeactivate,
  canDelete,
  showDeactivated,
}: {
  detail: Detail;
  owners: { id: number; name: string }[];
  canSetOwner: boolean;
  imports: ImportRow[];
  targets: TargetRow[];
  funnel: CampaignFunnel;
  canAssign: boolean;
  today: string;
  canDeactivate: boolean;
  canDelete: boolean;
  showDeactivated: boolean;
}) {
  const { campaign: c, results: r, prospects, access } = detail;
  const [open, setOpen] = useState(false);
  const initial = useMemo<CampaignValues>(
    () => ({
      id: c.id,
      name: c.name,
      segment: c.segment ?? '',
      channel: c.channel,
      startDate: c.startDate ?? '',
      endDate: c.endDate ?? '',
      status: c.status,
      ownerUserId: c.ownerUserId ? String(c.ownerUserId) : '',
      notes: c.notes ?? '',
    }),
    [c],
  );

  return (
    <div className="pb-12">
      <PageHeader
        title={c.name}
        subtitle={[c.segment, CAMPAIGN_CHANNEL_LABELS[c.channel as CampaignChannel], c.ownerName].filter(Boolean).join(' · ')}
        action={
          <div className="flex gap-2">
            <Link href="/campaigns" className="btn-ghost">
              <ArrowLeft className="h-4 w-4" /> Campaigns
            </Link>
            {access.edit && !c.deactivatedAt && <CampaignImport campaignId={c.id} owners={owners} />}
            <LifecycleButton
              entity="campaign"
              subject={{ id: c.id, label: c.name }}
              deactivated={Boolean(c.deactivatedAt)}
              canDeactivate={canDeactivate && access.edit}
              canDelete={canDelete}
              afterDelete="/campaigns"
            />
            {access.edit && !c.deactivatedAt && (
              <button className="btn-ghost" onClick={() => setOpen(true)}>
                <Pencil className="h-4 w-4" /> Edit
              </button>
            )}
          </div>
        }
      />
      <div className="flex flex-wrap items-center gap-2 px-6 pt-4 text-sm text-ink2">
        <Badge tone={STATUS_TONE[c.status as CampaignStatus]}>{CAMPAIGN_STATUS_LABELS[c.status as CampaignStatus]}</Badge>
        {c.deactivatedAt && <Badge tone="amber">Deactivated</Badge>}
        <span className="tnum">
          {formatDate(c.startDate)} – {formatDate(c.endDate)}
        </span>
      </div>
      {/* M72: the cold-to-board funnel, computed on read (KTD3). */}
      <div className="grid grid-cols-2 gap-3 px-6 pt-4 lg:grid-cols-6">
        <KpiCard label="Targets" value={String(funnel.targets)} info="People loaded into this campaign that are still live." />
        <KpiCard label="Reached" value={String(funnel.reached)} info="Targets with at least one logged touch." />
        <KpiCard label="Positive" value={String(funnel.positive)} info="Targets with a positive response on file: interested, or a meeting booked." />
        <KpiCard label="Promoted" value={String(funnel.promoted)} info="Targets that became a prospect." />
        <KpiCard label="Leads" value={String(funnel.leads)} info="Leads raised on this campaign's prospects." />
        <KpiCard label="On board" value={String(funnel.onBoard)} info="Of those leads, how many were moved to the opportunity board." />
      </div>
      {c.notes && <p className="whitespace-pre-wrap px-6 pt-4 text-sm text-ink2">{c.notes}</p>}
      <div className="px-6 pt-4">
        <CampaignTargets
          targets={targets}
          owners={owners}
          canAssign={canAssign}
          canWork={access.read && c.status !== 'closed' && !c.deactivatedAt}
          today={today}
          canDeactivate={canDeactivate && access.edit}
          canDelete={canDelete}
          showDeactivated={showDeactivated}
        />
      </div>
      <div className="px-6 py-4">
        <div className="card overflow-hidden">
          <div className="border-b border-line px-4 py-3 text-sm font-semibold text-ink">Prospects</div>
          {prospects.length === 0 ? (
            <p className="px-4 py-6 text-sm text-ink3">No prospects you can open are linked to this campaign.</p>
          ) : (
            <TableShell>
              <thead className="border-b border-line bg-surface2">
                <tr>
                  <th className="th">Company</th>
                  <th className="th">Stage</th>
                  <th className="th">Temperature</th>
                  <th className="th">Owner</th>
                  <th className="th">Last activity</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {prospects.map((p) => (
                  <tr key={p.id} className="hover:bg-surface2/50">
                    <td className="td">
                      <Link href={`/prospects/${p.id}`} className="font-medium text-ink hover:underline">
                        {p.companyName}
                      </Link>
                    </td>
                    <td className="td">
                      <StageBadge value={p.stage} />
                    </td>
                    <td className="td">
                      <TemperatureBadge value={p.temperature} />
                    </td>
                    <td className="td">{p.ownerName ?? '—'}</td>
                    <td className="td tnum">{formatDate(p.lastActivity)}</td>
                  </tr>
                ))}
              </tbody>
            </TableShell>
          )}
        </div>
      </div>
      {/* M69 (D24): answers "where did this list come from" later on. */}
      {imports.length > 0 && (
        <div className="px-6 pb-4">
          <div className="card overflow-hidden">
            <div className="border-b border-line px-4 py-3 text-sm font-semibold text-ink">Imports</div>
            <ul className="divide-y divide-line">
              {imports.map((im) => (
                <li key={im.id} className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-3 text-sm">
                  <div>
                    <span className="font-medium text-ink">{im.fileName}</span>
                    <div className="text-2xs text-ink3">
                      {im.byName ?? 'Unknown'} · {formatDate(im.createdAt.slice(0, 10))}
                    </div>
                  </div>
                  <div className="tnum text-xs text-ink2">
                    {im.rowCount} rows → {im.targetsCreated > 0 || im.prospectsCreated === 0 ? `${im.targetsCreated} targets` : `${im.prospectsCreated} prospects, ${im.contactsCreated} contacts`}
                    {im.rowsSkipped > 0 && ` · ${im.rowsSkipped} skipped`}
                    {im.rowsFailed > 0 && ` · ${im.rowsFailed} failed`}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      <CampaignModal open={open} onClose={() => setOpen(false)} initial={initial} owners={owners} canSetOwner={canSetOwner} />
    </div>
  );
}
