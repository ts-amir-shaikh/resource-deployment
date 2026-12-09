'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowUpRight, Check, MessageCircle, Pause, Phone, RotateCcw, Send } from 'lucide-react';
import { api, errorMessage, isApiError } from '@/lib/client';
import { formatDate } from '@/lib/utils';
import {
  ACTIVITY_OUTCOMES,
  ACTIVITY_OUTCOME_LABELS,
  ACTIVITY_TYPE_LABELS,
  INTRO_KINDS,
  INTRO_KIND_LABELS,
  TARGET_STATUSES,
  TARGET_STATUS_LABELS,
  TARGET_TOUCH_TYPES,
  isPositiveOutcome,
  type TargetStatus,
} from '@/lib/leadgen-rules';
import type { TargetRow } from '@/lib/leadgen-targets';
import { Badge, CHECKBOX_CLASS, Field, Modal, TableShell, type Tone } from '@/components/ui';
import { DuplicateWarning } from '@/components/leadgen-ui';
import { LifecycleBar, ShowDeactivatedToggle } from '@/components/lifecycle';
import type { DuplicateHit } from '@/lib/leadgen';

/**
 * M72: the cold targets in a campaign. A person here has not replied yet; the
 * team works them by call, email, LinkedIn and WhatsApp, and a positive
 * response is what lets one be promoted into a prospect (M73).
 */

const STATUS_TONE: Record<TargetStatus, Tone> = {
  new: 'neutral',
  in_outreach: 'blue',
  promoted: 'green',
  parked: 'amber',
};

const today = () => new Date().toISOString().slice(0, 10);

type Owner = { id: number; name: string };

export default function CampaignTargets({
  targets,
  owners,
  canAssign,
  canWork,
  today: todayIso,
  canDeactivate,
  canDelete,
  showDeactivated,
}: {
  targets: TargetRow[];
  owners: Owner[];
  /** Admin or the leadgen head: may hand targets to a person. */
  canAssign: boolean;
  /** The campaign is live and the viewer may work targets. */
  canWork: boolean;
  today: string;
  canDeactivate: boolean;
  canDelete: boolean;
  /** The list includes deactivated targets (the page asked for them). */
  showDeactivated: boolean;
}) {
  const router = useRouter();
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [touchFor, setTouchFor] = useState<TargetRow | null>(null);
  const [promoteFor, setPromoteFor] = useState<TargetRow | null>(null);
  const [parkFor, setParkFor] = useState<TargetRow | null>(null);
  const [parkReason, setParkReason] = useState('');
  const [assignTo, setAssignTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return targets.filter(
      (t) =>
        (!status || t.status === status) &&
        (!needle ||
          t.companyName.toLowerCase().includes(needle) ||
          t.contactName.toLowerCase().includes(needle) ||
          (t.email ?? '').toLowerCase().includes(needle)),
    );
  }, [targets, status, q]);

  const canSelect = canAssign || canDeactivate || canDelete;
  const allTicked = shown.length > 0 && shown.every((t) => selected.has(t.id));
  const toggle = (id: number) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  async function assign() {
    setBusy(true);
    setMessage(null);
    try {
      const r = await api<{ done: number[]; skipped: { id: number; reason: string }[]; missing: number[] }>(
        '/api/leadgen/targets/assign',
        { method: 'POST', json: { ids: [...selected], ownerUserId: assignTo } },
      );
      setMessage(
        `${r.done.length} assigned${r.skipped.length ? `, ${r.skipped.length} skipped (${r.skipped[0].reason})` : ''}.`,
      );
      setSelected(new Set());
      router.refresh();
    } catch (e) {
      setMessage(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  /** Reopening is one click; parking asks why first, in a dialog. */
  async function setParked(t: TargetRow, reason?: string) {
    try {
      await api(`/api/leadgen/targets/${t.id}`, {
        method: 'PUT',
        json: reason === undefined ? { status: 'in_outreach' } : { status: 'parked', parkedReason: reason },
      });
      setParkFor(null);
      setParkReason('');
      router.refresh();
    } catch (e) {
      setMessage(errorMessage(e));
    }
  }

  return (
    <div className="card overflow-hidden">
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
        <div className="text-sm font-semibold text-ink">Cold targets</div>
        <span className="text-xs text-ink3">{targets.length} in this campaign</span>
        <div className="ml-auto flex flex-wrap gap-2">
          <input
            className="input h-8 w-48"
            placeholder="Search company, name or email"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          {(canDeactivate || canDelete) && <ShowDeactivatedToggle checked={showDeactivated} />}
          <select className="input h-8 w-36" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All statuses</option>
            {TARGET_STATUSES.map((s) => (
              <option key={s} value={s}>
                {TARGET_STATUS_LABELS[s]}
              </option>
            ))}
          </select>
        </div>
      </div>

      {canSelect && (
        <div className="px-4 pt-3">
          <LifecycleBar
            entity="target"
            selected={shown.filter((t) => selected.has(t.id)).map((t) => ({ id: t.id, label: `${t.contactName} · ${t.companyName}` }))}
            onClear={() => setSelected(new Set())}
            canDeactivate={canDeactivate}
            canDelete={canDelete}
            showDeactivated={showDeactivated}
          >
            {canAssign && !showDeactivated && (
              <>
                <select className="input h-8 w-44" value={assignTo} onChange={(e) => setAssignTo(e.target.value)}>
                  <option value="">Unassigned</option>
                  {owners.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                </select>
                <button className="btn-primary h-8" disabled={busy} onClick={() => void assign()}>
                  {assignTo ? 'Assign owner' : 'Clear owner'}
                </button>
              </>
            )}
          </LifecycleBar>
        </div>
      )}
      {message && <p className="px-4 pt-3 text-xs text-ink2">{message}</p>}

      {shown.length === 0 ? (
        <p className="px-4 py-6 text-sm text-ink3">
          {targets.length === 0 ? 'No targets yet. Import a contact list to load some.' : 'No targets match.'}
        </p>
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
                    onChange={() => setSelected(allTicked ? new Set() : new Set(shown.map((t) => t.id)))}
                  />
                </th>
              )}
              <th className="th">Contact</th>
              <th className="th">Company</th>
              <th className="th">Status</th>
              <th className="th">Owner</th>
              <th className="th">Touches</th>
              <th className="th">Next touch</th>
              <th className="th" />
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {shown.map((t) => {
              const overdue = t.nextTouchDate !== null && t.nextTouchDate <= todayIso && t.status !== 'promoted';
              return (
                <tr key={t.id} className="hover:bg-surface2/50">
                  {canSelect && (
                    <td className="td">
                      <input
                        type="checkbox"
                        aria-label={`Select ${t.contactName}`}
                        className={CHECKBOX_CLASS}
                        checked={selected.has(t.id)}
                        onChange={() => toggle(t.id)}
                      />
                    </td>
                  )}
                  <td className="td">
                    <div className="font-medium text-ink">{t.contactName}</div>
                    <div className="text-2xs text-ink3">{[t.designation, t.email].filter(Boolean).join(' · ')}</div>
                  </td>
                  <td className="td">{t.companyName}</td>
                  <td className="td">
                    <div className="flex flex-wrap items-center gap-1">
                      <Badge tone={STATUS_TONE[t.status as TargetStatus]}>{TARGET_STATUS_LABELS[t.status as TargetStatus]}</Badge>
                      {t.hasPositive && t.status !== 'promoted' && <Badge tone="green">Positive response</Badge>}
                      {t.deactivatedAt && <Badge tone="amber">Deactivated</Badge>}
                    </div>
                    {t.status === 'parked' && t.parkedReason && <div className="text-2xs text-ink3">{t.parkedReason}</div>}
                  </td>
                  <td className="td">{t.ownerName ?? '—'}</td>
                  <td className="td tnum">{t.touchCount}</td>
                  <td className={`td tnum ${overdue ? 'text-rose-600 dark:text-rose-400' : ''}`}>{formatDate(t.nextTouchDate)}</td>
                  <td className="td">
                    {canWork && t.status !== 'promoted' && !t.deactivatedAt && (
                      <div className="flex justify-end gap-1">
                        {t.hasPositive && (
                          <button className="btn-primary h-7 px-2 text-xs" onClick={() => setPromoteFor(t)}>
                            <ArrowUpRight className="h-3.5 w-3.5" /> Promote
                          </button>
                        )}
                        <button className="btn-ghost h-7 px-2 text-xs" onClick={() => setTouchFor(t)}>
                          <Send className="h-3.5 w-3.5" /> Log touch
                        </button>
                        <button
                          className="btn-ghost h-7 px-2 text-xs"
                          onClick={() => (t.status === 'parked' ? void setParked(t) : setParkFor(t))}
                          title={t.status === 'parked' ? 'Reopen' : 'Park'}
                        >
                          {t.status === 'parked' ? <RotateCcw className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
                        </button>
                      </div>
                    )}
                    {t.status === 'promoted' && t.promotedProspectId && (
                      <a className="text-xs text-ink2 underline" href={`/prospects/${t.promotedProspectId}`}>
                        Prospect
                      </a>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </TableShell>
      )}

      <TouchModal target={touchFor} onClose={() => setTouchFor(null)} />
      <PromoteModal target={promoteFor} onClose={() => setPromoteFor(null)} />
      <Modal
        open={parkFor !== null}
        onClose={() => setParkFor(null)}
        title="Park this target"
        description={parkFor ? `${parkFor.contactName} · ${parkFor.companyName}` : undefined}
      >
        <Field label="Why is it being parked?" hint="A touch logged later reopens it.">
          <input className="input" value={parkReason} onChange={(e) => setParkReason(e.target.value)} autoFocus />
        </Field>
        <div className="mt-4 flex justify-end gap-2 border-t border-line pt-3">
          <button className="btn-ghost" onClick={() => setParkFor(null)}>
            Cancel
          </button>
          <button className="btn-primary" disabled={!parkReason.trim()} onClick={() => parkFor && void setParked(parkFor, parkReason.trim())}>
            <Pause className="h-4 w-4" /> Park
          </button>
        </div>
      </Modal>
    </div>
  );
}

function TouchModal({ target, onClose }: { target: TargetRow | null; onClose: () => void }) {
  const router = useRouter();
  const [type, setType] = useState<string>('call');
  const [date, setDate] = useState(today());
  const [outcome, setOutcome] = useState('');
  const [notes, setNotes] = useState('');
  const [next, setNext] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    if (!target) return;
    setSaving(true);
    setError(null);
    try {
      await api(`/api/leadgen/targets/${target.id}/touch`, {
        method: 'POST',
        json: { type, activityDate: date, outcome, notes, nextTouchDate: next },
      });
      setOutcome('');
      setNotes('');
      setNext('');
      onClose();
      router.refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  }

  const ICON: Record<string, typeof Phone> = { call: Phone, whatsapp: MessageCircle };

  return (
    <Modal open={target !== null} onClose={onClose} title="Log a touch" description={target ? `${target.contactName} · ${target.companyName}` : undefined}>
      {error && <p className="mb-3 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}
      <div className="space-y-3">
        <div className="flex flex-wrap gap-2">
          {TARGET_TOUCH_TYPES.map((t) => {
            const Icon = ICON[t];
            return (
              <button
                key={t}
                type="button"
                className={type === t ? 'btn-primary h-8' : 'btn-ghost h-8'}
                onClick={() => setType(t)}
              >
                {Icon && <Icon className="h-3.5 w-3.5" />} {ACTIVITY_TYPE_LABELS[t]}
              </button>
            );
          })}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Date">
            <input type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
          <Field label="Next touch">
            <input type="date" className="input" value={next} min={date} onChange={(e) => setNext(e.target.value)} />
          </Field>
        </div>
        <Field label="Outcome" hint="Interested or Meeting booked counts as a positive response and lets you promote.">
          <select className="input" value={outcome} onChange={(e) => setOutcome(e.target.value)}>
            <option value="">—</option>
            {ACTIVITY_OUTCOMES.map((o) => (
              <option key={o} value={o}>
                {ACTIVITY_OUTCOME_LABELS[o]}
                {isPositiveOutcome(o) ? ' ✓' : ''}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Notes">
          <textarea className="input min-h-[72px]" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        <div className="flex justify-end gap-2 border-t border-line pt-3">
          <button className="btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn-primary" disabled={saving} onClick={() => void save()}>
            <Check className="h-4 w-4" /> {saving ? 'Saving…' : 'Save touch'}
          </button>
        </div>
      </div>
    </Modal>
  );
}

/**
 * M73: promote a target after a positive response. The intro is what that
 * response led to. If the company already exists the server answers 409 with
 * the matches and the user picks: join one, or create a new prospect anyway.
 */
function PromoteModal({ target, onClose }: { target: TargetRow | null; onClose: () => void }) {
  const router = useRouter();
  const [kind, setKind] = useState<string>('virtual_call');
  const [date, setDate] = useState(today());
  const [notes, setNotes] = useState('');
  const [hits, setHits] = useState<DuplicateHit[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function promote(extra: { attachProspectId?: number; confirmNew?: boolean } = {}) {
    if (!target) return;
    setSaving(true);
    setError(null);
    try {
      const r = await api<{ prospectId: number }>(`/api/leadgen/targets/${target.id}/promote`, {
        method: 'POST',
        json: { introKind: kind, introDate: date, notes, ...extra },
      });
      setHits([]);
      onClose();
      router.push(`/prospects/${r.prospectId}`);
    } catch (e) {
      if (isApiError(e) && e.status === 409 && e.duplicates?.length) setHits(e.duplicates as DuplicateHit[]);
      else setError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  }

  const prospects = hits.filter((h) => h.kind === 'prospect');

  return (
    <Modal
      open={target !== null}
      onClose={() => {
        setHits([]);
        onClose();
      }}
      title="Promote to prospect"
      description={target ? `${target.contactName} · ${target.companyName}` : undefined}
    >
      {error && <p className="mb-3 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}
      <div className="space-y-3">
        <Field label="What did the positive response lead to?">
          <select className="input" value={kind} onChange={(e) => setKind(e.target.value)}>
            {INTRO_KINDS.map((k) => (
              <option key={k} value={k}>
                {INTRO_KIND_LABELS[k]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Introduction date" hint="It appears in your follow-ups on that day.">
          <input type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <Field label="Notes">
          <textarea className="input min-h-[64px]" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>

        {hits.length > 0 && (
          <div className="space-y-2">
            <DuplicateWarning hits={hits} />
            <div className="flex flex-wrap gap-2">
              {prospects.map((h) => (
                <button key={h.id} className="btn-primary h-8" disabled={saving} onClick={() => void promote({ attachProspectId: h.id })}>
                  Add to {h.name}
                </button>
              ))}
              <button className="btn-ghost h-8" disabled={saving} onClick={() => void promote({ confirmNew: true })}>
                Create a new prospect anyway
              </button>
            </div>
          </div>
        )}

        <div className="flex justify-end gap-2 border-t border-line pt-3">
          <button className="btn-ghost" onClick={onClose}>
            Cancel
          </button>
          {hits.length === 0 && (
            <button className="btn-primary" disabled={saving} onClick={() => void promote()}>
              <ArrowUpRight className="h-4 w-4" /> {saving ? 'Promoting…' : 'Promote'}
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}
