'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Megaphone, Plus } from 'lucide-react';
import { formatDate } from '@/lib/utils';
import { CAMPAIGN_CHANNEL_LABELS, CAMPAIGN_STATUS_LABELS, type CampaignChannel, type CampaignStatus } from '@/lib/leadgen-rules';
import type { CampaignListRow } from '@/lib/leadgen';
import type { CampaignFunnel } from '@/lib/leadgen-targets';
import { Badge, CHECKBOX_CLASS, EmptyState, PageHeader, TableShell, type Tone } from '@/components/ui';
import { LifecycleBar, ShowDeactivatedToggle } from '@/components/lifecycle';
import CampaignModal, { BLANK_CAMPAIGN } from '@/components/campaign-form';

export const STATUS_TONE: Record<CampaignStatus, Tone> = { planned: 'neutral', active: 'green', closed: 'violet' };

/** Null conversion — nobody reached yet — reads as a dash, not 0%. */
export const pct = (v: number | null) => (v === null ? '—' : `${v}%`);

export default function CampaignsClient({
  initial,
  owners,
  canCreate,
  canSetOwner,
  canDeactivate,
  canDelete,
  showDeactivated,
}: {
  initial: (CampaignListRow & { funnel: CampaignFunnel })[];
  owners: { id: number; name: string }[];
  canCreate: boolean;
  canSetOwner: boolean;
  canDeactivate: boolean;
  canDelete: boolean;
  showDeactivated: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const canSelect = canDeactivate || canDelete;
  const allTicked = initial.length > 0 && initial.every((c) => selected.has(c.id));
  const toggle = (id: number) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  return (
    <div className="pb-12">
      <PageHeader
        title="Campaigns"
        subtitle="Outreach pushes and what they produced"
        action={
          canCreate && (
            <button className="btn-primary" onClick={() => setOpen(true)}>
              <Plus className="h-4 w-4" /> New Campaign
            </button>
          )
        }
      />
      {canSelect && (
        <div className="space-y-2 px-6 pt-4">
          <ShowDeactivatedToggle checked={showDeactivated} />
          <LifecycleBar
            entity="campaign"
            selected={initial.filter((c) => selected.has(c.id)).map((c) => ({ id: c.id, label: c.name }))}
            onClear={() => setSelected(new Set())}
            canDeactivate={canDeactivate}
            canDelete={canDelete}
            showDeactivated={showDeactivated}
          />
        </div>
      )}
      <div className="px-6 py-4">
        <div className="card overflow-hidden">
          {initial.length === 0 ? (
            <EmptyState icon={Megaphone} title="No campaigns yet" description="Group outreach under a campaign to see what it produced." />
          ) : (
            <TableShell>
              <thead className="border-b border-line bg-surface2">
                <tr>
                  {canSelect && (
                    <th className="th w-8">
                      <input
                        type="checkbox"
                        aria-label="Select all"
                        className={CHECKBOX_CLASS}
                        checked={allTicked}
                        onChange={() => setSelected(allTicked ? new Set() : new Set(initial.map((c) => c.id)))}
                      />
                    </th>
                  )}
                  <th className="th">Campaign</th>
                  <th className="th">Channel</th>
                  <th className="th">Dates</th>
                  <th className="th">Status</th>
                  <th className="th text-right">Targets</th>
                  <th className="th text-right">Reached</th>
                  <th className="th text-right">Positive</th>
                  <th className="th text-right">Promoted</th>
                  <th className="th text-right">Leads</th>
                  <th className="th text-right">On board</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {initial.map((c) => (
                  <tr key={c.id} className={`hover:bg-surface2/50 ${c.deactivatedAt ? 'opacity-60' : ''}`}>
                    {canSelect && (
                      <td className="td">
                        <input
                          type="checkbox"
                          aria-label={`Select ${c.name}`}
                          className={CHECKBOX_CLASS}
                          checked={selected.has(c.id)}
                          onChange={() => toggle(c.id)}
                        />
                      </td>
                    )}
                    <td className="td">
                      <Link href={`/campaigns/${c.id}`} className="font-medium text-ink hover:underline">
                        {c.name}
                      </Link>
                      {c.deactivatedAt && <Badge tone="amber">Deactivated</Badge>}
                      <div className="text-xs text-ink3">
                        {[c.segment, c.ownerName].filter(Boolean).join(' · ')}
                      </div>
                    </td>
                    <td className="td">{CAMPAIGN_CHANNEL_LABELS[c.channel as CampaignChannel]}</td>
                    <td className="td tnum text-xs">
                      {formatDate(c.startDate)} – {formatDate(c.endDate)}
                    </td>
                    <td className="td">
                      <Badge tone={STATUS_TONE[c.status as CampaignStatus]}>{CAMPAIGN_STATUS_LABELS[c.status as CampaignStatus]}</Badge>
                    </td>
                    <td className="td tnum text-right">{c.funnel.targets}</td>
                    <td className="td tnum text-right">{c.funnel.reached}</td>
                    <td className="td tnum text-right">{c.funnel.positive}</td>
                    <td className="td tnum text-right">{c.funnel.promoted}</td>
                    <td className="td tnum text-right">{c.funnel.leads}</td>
                    <td className="td tnum text-right">{c.funnel.onBoard}</td>
                  </tr>
                ))}
              </tbody>
            </TableShell>
          )}
        </div>
      </div>
      <CampaignModal open={open} onClose={() => setOpen(false)} initial={BLANK_CAMPAIGN} owners={owners} canSetOwner={canSetOwner} />
    </div>
  );
}
