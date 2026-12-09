'use client';

import { useEffect, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { AlertTriangle, Archive, RotateCcw, Trash2 } from 'lucide-react';
import { api, errorMessage } from '@/lib/client';
import type { LeadgenEntity } from '@/lib/leadgen-rules';
import { BulkBar, Field, Modal } from '@/components/ui';

/**
 * M75: deactivate, reactivate and permanently delete, on any leadgen list.
 *
 * The same dialog serves one row and many. It first asks the server what would
 * happen (a dry run) and shows it, so the person sees "3 will be deactivated,
 * 2 cannot, and why" before anything changes; confirming runs the real thing.
 * The server decides everything: this only presents it.
 */

export type Subject = { id: number; label: string };
type Action = 'deactivate' | 'reactivate' | 'delete';
type Result = {
  dryRun: boolean;
  done: number[];
  skipped: { id: number; reason: string }[];
  missing: number[];
};

const NOUN: Record<LeadgenEntity, [string, string]> = {
  campaign: ['campaign', 'campaigns'],
  prospect: ['prospect', 'prospects'],
  lead: ['lead', 'leads'],
  target: ['target', 'targets'],
};

/** "Show deactivated" is a page-level choice (the server filters), kept in the URL. */
export function ShowDeactivatedToggle({ checked }: { checked: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  return (
    <label className="flex cursor-pointer items-center gap-2 text-sm text-ink2">
      <input
        type="checkbox"
        className="h-4 w-4 rounded border-line accent-[rgb(var(--accent))]"
        checked={checked}
        onChange={(e) => {
          const next = new URLSearchParams(params.toString());
          if (e.target.checked) next.set('deactivated', '1');
          else next.delete('deactivated');
          const qs = next.toString();
          router.push(qs ? `${pathname}?${qs}` : pathname);
        }}
      />
      Show deactivated
    </label>
  );
}

export function LifecycleBar({
  entity,
  selected,
  onClear,
  canDeactivate,
  canDelete,
  showDeactivated,
  children,
}: {
  entity: LeadgenEntity;
  selected: Subject[];
  onClear: () => void;
  canDeactivate: boolean;
  canDelete: boolean;
  /** The list is showing deactivated rows, so the actions on offer are the reverse ones. */
  showDeactivated: boolean;
  /** Other actions for the same selection, shown ahead of these. */
  children?: React.ReactNode;
}) {
  const [action, setAction] = useState<Action | null>(null);
  if (!canDeactivate && !canDelete) return null;
  return (
    <>
      <BulkBar count={selected.length} onClear={onClear}>
        {children}
        {canDeactivate && !showDeactivated && (
          <button className="btn-ghost h-8" onClick={() => setAction('deactivate')}>
            <Archive className="h-3.5 w-3.5" /> Deactivate
          </button>
        )}
        {canDeactivate && showDeactivated && (
          <button className="btn-ghost h-8" onClick={() => setAction('reactivate')}>
            <RotateCcw className="h-3.5 w-3.5" /> Reactivate
          </button>
        )}
        {canDelete && showDeactivated && (
          <button className="btn-ghost h-8 text-rose-600 dark:text-rose-400" onClick={() => setAction('delete')}>
            <Trash2 className="h-3.5 w-3.5" /> Delete permanently
          </button>
        )}
      </BulkBar>
      <ConfirmDialog
        entity={entity}
        action={action}
        selected={selected}
        onClose={() => setAction(null)}
        onDone={() => {
          setAction(null);
          onClear();
        }}
      />
    </>
  );
}

/**
 * One-row version for a detail page: shows Deactivate while the row is live,
 * and Reactivate (plus Delete permanently, for Admin) once it is not.
 */
export function LifecycleButton({
  entity,
  subject,
  deactivated,
  canDeactivate,
  canDelete,
  afterDelete,
}: {
  entity: LeadgenEntity;
  subject: Subject;
  deactivated: boolean;
  canDeactivate: boolean;
  canDelete: boolean;
  /** Where to go once the row no longer exists. */
  afterDelete: string;
}) {
  const router = useRouter();
  const [action, setAction] = useState<Action | null>(null);
  if (!canDeactivate && !(canDelete && deactivated)) return null;
  return (
    <>
      {canDeactivate && !deactivated && (
        <button className="btn-ghost" onClick={() => setAction('deactivate')}>
          <Archive className="h-4 w-4" /> Deactivate
        </button>
      )}
      {canDeactivate && deactivated && (
        <button className="btn-ghost" onClick={() => setAction('reactivate')}>
          <RotateCcw className="h-4 w-4" /> Reactivate
        </button>
      )}
      {canDelete && deactivated && (
        <button className="btn-ghost text-rose-600 dark:text-rose-400" onClick={() => setAction('delete')}>
          <Trash2 className="h-4 w-4" /> Delete permanently
        </button>
      )}
      <ConfirmDialog
        entity={entity}
        action={action}
        selected={[subject]}
        onClose={() => setAction(null)}
        onDone={() => {
          const was = action;
          setAction(null);
          if (was === 'delete') router.push(afterDelete);
        }}
      />
    </>
  );
}

const TITLE: Record<Action, string> = { deactivate: 'Deactivate', reactivate: 'Reactivate', delete: 'Delete permanently' };

function ConfirmDialog({
  entity,
  action,
  selected,
  onClose,
  onDone,
}: {
  entity: LeadgenEntity;
  action: Action | null;
  selected: Subject[];
  onClose: () => void;
  onDone: () => void;
}) {
  const router = useRouter();
  const [preview, setPreview] = useState<Result | null>(null);
  const [reason, setReason] = useState('');
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<Result | null>(null);

  // The selection as it was when the dialog opened. The list refreshes behind
  // the dialog once the action runs, and a deactivated row drops out of it,
  // so reading `selected` afterwards would show "0 targets".
  const [frozen, setFrozen] = useState<Subject[]>([]);
  const subjects = frozen.length ? frozen : selected;
  const ids = subjects.map((s) => s.id);
  const label = new Map(subjects.map((s) => [s.id, s.label]));
  const url = action ? `/api/leadgen/bulk/${entity}/${action === 'delete' ? 'delete' : 'status'}` : '';
  const body = (dryRun: boolean) =>
    action === 'delete'
      ? { ids, reason, confirm: !dryRun, dryRun }
      : { ids, action, reason, dryRun };

  // Ask what would happen as soon as the dialog opens.
  useEffect(() => {
    setPreview(null);
    setOutcome(null);
    setError(null);
    setReason('');
    setSure(false);
    setFrozen(action ? selected : []);
    if (!action || !selected.length) return;
    let cancelled = false;
    api<Result>(url, { method: 'POST', json: { ...body(true), ids: selected.map((x) => x.id) } })
      .then((r) => !cancelled && setPreview(r))
      .catch((e) => !cancelled && setError(errorMessage(e)));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [action]);

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      const r = await api<Result>(url, { method: 'POST', json: body(false) });
      setOutcome(r);
      router.refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const [one, many] = NOUN[entity];
  const noun = (n: number) => (n === 1 ? one : many);
  const shown = outcome ?? preview;
  const willDo = shown?.done.length ?? 0;
  const permanent = action === 'delete';

  return (
    <Modal
      open={action !== null}
      onClose={outcome ? onDone : onClose}
      title={action ? `${TITLE[action]} ${subjects.length} ${noun(subjects.length)}` : ''}
    >
      {error && <p className="mb-3 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}
      {!shown && !error && <p className="text-sm text-ink3">Checking…</p>}
      {shown && (
        <div className="space-y-3 text-sm">
          <p className="text-ink">
            {outcome ? 'Done: ' : 'This will '}
            <strong>
              {outcome ? '' : action === 'delete' ? 'delete ' : action === 'reactivate' ? 'reactivate ' : 'deactivate '}
              {willDo} {noun(willDo)}
            </strong>
            {outcome ? ` ${action === 'delete' ? 'deleted' : action === 'reactivate' ? 'reactivated' : 'deactivated'}.` : '.'}
          </p>
          {shown.skipped.length > 0 && (
            <div>
              <div className="text-2xs font-medium uppercase tracking-wider text-ink3">
                {outcome ? 'Not done' : 'Cannot be done'} ({shown.skipped.length})
              </div>
              <ul className="mt-1 max-h-40 space-y-1 overflow-y-auto rounded-md border border-line p-2 text-xs">
                {shown.skipped.map((s) => (
                  <li key={s.id}>
                    <span className="font-medium text-ink">{label.get(s.id) ?? `#${s.id}`}</span>{' '}
                    <span className="text-ink2">— {s.reason}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {shown.missing.length > 0 && (
            <p className="text-xs text-ink3">
              {shown.missing.length} {noun(shown.missing.length)} could not be found or are outside your reach.
            </p>
          )}
          {!outcome && permanent && willDo > 0 && (
            <label className="flex items-start gap-2 rounded-md border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-200">
              <input type="checkbox" className="mt-0.5" checked={sure} onChange={(e) => setSure(e.target.checked)} />
              <span className="flex items-start gap-1">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                This cannot be undone. The {willDo === 1 ? one : many} and what belongs to {willDo === 1 ? 'it' : 'them'} will be erased.
              </span>
            </label>
          )}
          {!outcome && action !== 'reactivate' && willDo > 0 && (
            <Field label="Reason (kept in the audit trail)">
              <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} />
            </Field>
          )}
          <div className="flex justify-end gap-2 border-t border-line pt-3">
            {outcome ? (
              <button className="btn-primary" onClick={onDone}>
                Close
              </button>
            ) : (
              <>
                <button className="btn-ghost" onClick={onClose}>
                  Cancel
                </button>
                <button
                  className={permanent ? 'btn-primary bg-rose-600 hover:bg-rose-700' : 'btn-primary'}
                  disabled={busy || willDo === 0 || (permanent && !sure)}
                  onClick={() => void confirm()}
                >
                  {busy ? 'Working…' : `${TITLE[action!]} ${willDo}`}
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}
