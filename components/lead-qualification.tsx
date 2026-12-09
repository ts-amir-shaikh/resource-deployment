'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Check, ClipboardCheck, Send } from 'lucide-react';
import { api, errorMessage, isApiError } from '@/lib/client';
import { qualificationGaps } from '@/lib/leadgen-rules';
import { Field, Modal } from '@/components/ui';

/**
 * M74: what a lead must carry before it goes to the pipeline board. The list
 * of what is missing comes from the same rule the server enforces
 * (qualificationGaps), so the button and the refusal cannot disagree.
 */

type LeadLike = {
  id: number;
  currency: string | null;
  budgetMin: number | null;
  budgetMax: number | null;
  experienceMin: number | null;
  experienceMax: number | null;
  location: string | null;
  jdContent: string | null;
  requiredCount: number | null;
  workingHours: string | null;
  workingDays: string | null;
  workMode: string | null;
  durationMonths: number | null;
};

const str = (v: number | string | null) => (v === null ? '' : String(v));

export default function LeadQualification({ lead, canEdit, canMove }: { lead: LeadLike; canEdit: boolean; canMove: boolean }) {
  const router = useRouter();
  const [f, setF] = useState({
    currency: lead.currency ?? 'INR',
    budgetMin: str(lead.budgetMin),
    budgetMax: str(lead.budgetMax),
    experienceMin: str(lead.experienceMin),
    experienceMax: str(lead.experienceMax),
    location: str(lead.location),
    jdContent: str(lead.jdContent),
    requiredCount: str(lead.requiredCount),
    workingHours: str(lead.workingHours),
    workingDays: str(lead.workingDays),
    workMode: str(lead.workMode),
    durationMonths: str(lead.durationMonths),
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const gaps = qualificationGaps({
    budgetMin: lead.budgetMin,
    budgetMax: lead.budgetMax,
    experienceMin: lead.experienceMin,
    experienceMax: lead.experienceMax,
    location: lead.location,
    jdContent: lead.jdContent,
    requiredCount: lead.requiredCount,
    workingHours: lead.workingHours,
    workingDays: lead.workingDays,
    workMode: lead.workMode,
    durationMonths: lead.durationMonths,
  });

  async function save() {
    setBusy(true);
    setErrors({});
    setMessage(null);
    try {
      await api(`/api/leadgen/leads/${lead.id}/qualification`, { method: 'PUT', json: f });
      setMessage({ tone: 'ok', text: 'Saved.' });
      router.refresh();
    } catch (e) {
      if (isApiError(e) && e.fields) setErrors(e.fields);
      setMessage({ tone: 'error', text: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  }

  async function move() {
    setBusy(true);
    setMessage(null);
    try {
      const opp = await api<{ id: number }>(`/api/leadgen/leads/${lead.id}/move-to-board`, { method: 'POST' });
      router.push(`/pipeline/${opp.id}`);
    } catch (e) {
      setConfirming(false);
      setMessage({ tone: 'error', text: errorMessage(e) });
      setBusy(false);
    }
  }

  const input = (k: keyof typeof f, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <Field label={label} error={errors[k]}>
      <input className="input" value={f[k]} onChange={set(k)} disabled={!canEdit} {...props} />
    </Field>
  );

  return (
    <div className="card">
      <div className="flex items-center justify-between border-b border-line px-4 py-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-ink">
          <ClipboardCheck className="h-4 w-4" aria-hidden /> Requirement details
        </div>
        <span className={`text-xs ${gaps.length ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
          {gaps.length ? `${gaps.length} missing` : 'Ready for the board'}
        </span>
      </div>
      <div className="space-y-3 p-4">
        {gaps.length > 0 && <p className="text-xs text-ink3">Still needed: {gaps.join(', ')}.</p>}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Currency">
            <select className="input" value={f.currency} onChange={set('currency')} disabled={!canEdit}>
              {['INR', 'AED', 'USD'].map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </Field>
          {input('requiredCount', 'Quantity', { type: 'number', min: 1 })}
          {input('budgetMin', 'Tentative budget, min (monthly)', { type: 'number', min: 0 })}
          {input('budgetMax', 'Tentative budget, max (monthly)', { type: 'number', min: 0 })}
          {input('experienceMin', 'Experience, min (years)', { type: 'number', min: 0 })}
          {input('experienceMax', 'Experience, max (years)', { type: 'number', min: 0 })}
          {input('location', 'Location')}
          <Field label="Onsite / hybrid / remote">
            <select className="input" value={f.workMode} onChange={set('workMode')} disabled={!canEdit}>
              <option value="">—</option>
              <option value="onsite">Onsite</option>
              <option value="hybrid">Hybrid</option>
              <option value="remote">Remote</option>
            </select>
          </Field>
          {input('workingHours', 'Working hours')}
          {input('workingDays', 'Working days')}
          {input('durationMonths', 'Duration (months)', { type: 'number', min: 1 })}
        </div>
        <Field label="Job description" error={errors.jdContent}>
          <textarea className="input min-h-[96px]" value={f.jdContent} onChange={set('jdContent')} disabled={!canEdit} />
        </Field>
        {message && (
          <p className={`text-sm ${message.tone === 'error' ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
            {message.text}
          </p>
        )}
        {(canEdit || canMove) && (
          <div className="flex flex-wrap justify-end gap-2 border-t border-line pt-3">
            {canEdit && (
              <button className="btn-ghost" disabled={busy} onClick={() => void save()}>
                <Check className="h-4 w-4" /> Save details
              </button>
            )}
            {canMove && (
              <button className="btn-primary" disabled={busy || gaps.length > 0} onClick={() => setConfirming(true)} title={gaps.length ? 'Save the missing details first' : undefined}>
                <Send className="h-4 w-4" /> Move to opportunity board
              </button>
            )}
          </div>
        )}
      </div>
      <Modal open={confirming} onClose={() => setConfirming(false)} title="Move to the opportunity board?">
        <p className="text-sm text-ink2">
          This creates a requirement on the Staffing Pipeline with everything on this lead. Admin will assign the TA; you will not be
          able to edit the details here afterwards.
        </p>
        <div className="mt-4 flex justify-end gap-2 border-t border-line pt-3">
          <button className="btn-ghost" onClick={() => setConfirming(false)}>
            Cancel
          </button>
          <button className="btn-primary" disabled={busy} onClick={() => void move()}>
            <Send className="h-4 w-4" /> {busy ? 'Moving…' : 'Move to board'}
          </button>
        </div>
      </Modal>
    </div>
  );
}
