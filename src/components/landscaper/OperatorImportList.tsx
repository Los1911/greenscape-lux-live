import React, { useCallback, useEffect, useState } from 'react';
import { Lock, Loader2, Plus, RefreshCw, Send } from 'lucide-react';
import {
  fileMyImportList,
  loadMyImportAdditionRequests,
  loadMyImportList,
  requestMyImportAddition,
  validateImportListEntry,
  type ImportAdditionRequest,
  type ImportListEntryInput,
  type MyImportList,
} from '@/lib/operatorInvites';
import { importExceptionStatusMessage } from '@/lib/clientSource';

/**
 * The frozen import list (Carlos, Jan 2, 2027).
 *
 * A founding operator files the book of business once, at seating, before
 * first dispatch: name, phone, and service address per client. Filing
 * locks the list. Only people on the filed list can ever carry the import
 * rate for this operator. This panel is built around one filing and one
 * locked view, not around adding imports one by one without end.
 *
 * Exception path (Carlos, Jan 2, 2027): after filing, the operator may
 * REQUEST an addition for a genuine client from before the platform whom
 * they forgot to list. A request is not an add. It takes effect only
 * with admin approval, every approval is logged with who and when, and
 * it can only reach a person who has not joined GreenScape Lux yet. A
 * person who has already joined through any channel stays settled
 * forever; the request form says so in plain words.
 */
const emptyRow = (): ImportListEntryInput => ({
  client_name: '',
  client_phone: '',
  service_address: '',
});

const requestStatusLabel = (status: string) =>
  status === 'approved' ? 'Approved' : status === 'denied' ? 'Not approved' : 'Waiting for a decision';

function LockedListView({ list, onRefresh }: { list: MyImportList; onRefresh: () => void }) {
  const [requests, setRequests] = useState<ImportAdditionRequest[]>([]);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const loadRequests = useCallback(async () => {
    setRequests(await loadMyImportAdditionRequests());
  }, []);

  useEffect(() => {
    void loadRequests();
  }, [loadRequests]);

  const submitRequest = async (event: React.FormEvent) => {
    event.preventDefault();
    const problem = validateImportListEntry({
      client_name: name,
      client_phone: phone,
      service_address: address,
    });
    if (problem) {
      setFormError(problem);
      return;
    }
    setBusy(true);
    setFormError(null);
    setMessage('');
    try {
      const result = await requestMyImportAddition({
        client_name: name,
        client_phone: phone,
        service_address: address,
        reason,
      });
      setMessage(importExceptionStatusMessage(String(result.status || '')));
      if (result.status === 'requested') {
        setName('');
        setPhone('');
        setAddress('');
        setReason('');
        await loadRequests();
        onRefresh();
      }
    } catch (err: any) {
      setFormError(err?.message || 'That request could not be sent. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/10 px-3 py-1 text-xs font-semibold text-emerald-200">
          <Lock className="h-3 w-3" /> List locked
        </span>
        <span className="text-sm text-emerald-200/70">
          Filed {list.filed_at ? new Date(list.filed_at).toLocaleString('en-US') : ''}
        </span>
        <button
          type="button"
          onClick={onRefresh}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-emerald-500/30 px-3 py-2 text-sm text-emerald-300 hover:bg-emerald-500/10"
        >
          <RefreshCw className="h-4 w-4" /> Refresh
        </button>
      </div>
      <p className="mt-2 text-sm text-emerald-200/70">
        {list.total} client{list.total === 1 ? '' : 's'} on your filed list · {list.matched}{' '}
        matched to an account. This list cannot be edited.
      </p>
      <div className="mt-3 space-y-2">
        {list.entries.map((entry) => (
          <div
            key={entry.id}
            className="flex flex-wrap items-center justify-between gap-2 border-b border-white/5 pb-2 text-sm"
          >
            <div>
              <p className="font-medium text-emerald-50">{entry.client_name}</p>
              <p className="text-xs text-emerald-200/60">
                {entry.client_phone} · {entry.service_address}
                {entry.addition_kind === 'admin' ? ' · Added after team approval' : ''}
              </p>
            </div>
            <span className="text-emerald-200/60">
              {entry.matched_user_id ? 'Account matched' : 'Waiting for signup'}
            </span>
          </div>
        ))}
      </div>

      <div className="mt-5 border-t border-emerald-500/15 pt-4">
        <h4 className="font-semibold text-emerald-100">Forgot someone? Request an addition</h4>
        <p className="mt-1 text-sm text-emerald-200/70">
          For a genuine client you served before GreenScape Lux and left off your list by
          mistake. A request is not an add: the GreenScape Lux team decides, and every approval
          is logged. It only works for someone who has not joined GreenScape Lux yet. Once a
          person has joined through any path, their sourcing is settled and cannot change.
        </p>
        <form onSubmit={(event) => void submitRequest(event)} className="mt-3 grid gap-2 sm:grid-cols-3">
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Client name"
            aria-label="Requested client name"
            className="min-h-[44px] rounded-lg border border-white/10 bg-black/50 px-3 py-2 text-sm text-gray-200"
          />
          <input
            value={phone}
            onChange={(event) => setPhone(event.target.value)}
            placeholder="Phone number"
            aria-label="Requested client phone"
            className="min-h-[44px] rounded-lg border border-white/10 bg-black/50 px-3 py-2 text-sm text-gray-200"
          />
          <input
            value={address}
            onChange={(event) => setAddress(event.target.value)}
            placeholder="Service address"
            aria-label="Requested client service address"
            className="min-h-[44px] rounded-lg border border-white/10 bg-black/50 px-3 py-2 text-sm text-gray-200"
          />
          <input
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder="How long have you served this client?"
            aria-label="Why this client belongs on the list"
            className="min-h-[44px] rounded-lg border border-white/10 bg-black/50 px-3 py-2 text-sm text-gray-200 sm:col-span-3"
          />
          <div className="sm:col-span-3">
            <button
              type="submit"
              disabled={busy}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-500 disabled:opacity-60"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              Send request
            </button>
            {formError && <p className="mt-2 text-sm text-red-300">{formError}</p>}
            {message && <p className="mt-2 text-sm text-emerald-300">{message}</p>}
          </div>
        </form>
        {requests.length > 0 && (
          <div className="mt-4 space-y-2">
            {requests.map((request) => (
              <div
                key={request.id}
                className="flex flex-wrap items-center justify-between gap-2 border-b border-white/5 pb-2 text-sm"
              >
                <div>
                  <p className="font-medium text-emerald-50">{request.client_name}</p>
                  <p className="text-xs text-emerald-200/60">
                    Requested {new Date(request.requested_at).toLocaleDateString('en-US')}
                    {request.decision_note ? ` · ${request.decision_note}` : ''}
                  </p>
                </div>
                <span className="text-emerald-200/60">{requestStatusLabel(request.status)}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function OperatorImportList() {
  const [list, setList] = useState<MyImportList | null>(null);
  const [loading, setLoading] = useState(true);
  const [rows, setRows] = useState<ImportListEntryInput[]>([emptyRow()]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setList(await loadMyImportList());
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) {
    return (
      <div className="flex items-center justify-center p-8 text-emerald-300">
        <Loader2 className="h-5 w-5 animate-spin" />
      </div>
    );
  }

  if (!list) return null;

  if (list.trackingPending) {
    return (
      <div role="alert" className="rounded-lg border border-amber-500/30 bg-amber-950/30 p-4 text-sm text-amber-100">
        Your import list opens once the import list update ships. Your book of business gets
        filed once and locked at that point, before your first dispatch.
      </div>
    );
  }

  if (list.status === 'locked') {
    return (
      <div>
        {notice && <p className="mb-3 text-sm text-emerald-300">{notice}</p>}
        <LockedListView list={list} onRefresh={() => void load()} />
      </div>
    );
  }

  const updateRow = (index: number, field: keyof ImportListEntryInput, value: string) => {
    setRows((current) => current.map((row, i) => (i === index ? { ...row, [field]: value } : row)));
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const filled = rows.filter(
      (row) => row.client_name.trim() || row.client_phone.trim() || row.service_address.trim(),
    );
    if (filled.length === 0) {
      setError('Add at least one client to file your list.');
      return;
    }
    for (const row of filled) {
      const problem = validateImportListEntry(row);
      if (problem) {
        setError(problem);
        return;
      }
    }
    setBusy(true);
    setError(null);
    try {
      const result = await fileMyImportList(filled);
      if (result.status === 'already_filed') {
        setNotice('Your list was already filed and locked. Nothing changed.');
      } else if (result.status === 'filed') {
        const stored = typeof result.entries_stored === 'number' ? result.entries_stored : filled.length;
        const submitted =
          typeof result.entries_submitted === 'number' ? result.entries_submitted : filled.length;
        setNotice(
          stored === submitted
            ? `Your list is filed and locked. ${stored} of ${submitted} entries stored.`
            : `Your list is filed and locked. ${stored} of ${submitted} entries stored. Rows with the same phone and the same service address count once, so the rest were already covered by an entry above them.`,
        );
      }
      await load();
    } catch (err: any) {
      setError(err?.message || 'Your list could not be filed. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(event) => void submit(event)}>
      <p className="text-sm text-emerald-200/70">
        File your book of business once, before your first dispatch. Add every client you already
        serve: name, phone, and service address. Filing locks the list. Only clients on this
        filed list can ever count as your imports, and clients who join GreenScape Lux before
        this list is filed count as platform clients, even if you add their names later through
        the team.
      </p>
      {notice && <p className="mt-2 text-sm text-emerald-300">{notice}</p>}
      <div className="mt-3 space-y-3">
        {rows.map((row, index) => (
          <div key={index} className="grid gap-2 sm:grid-cols-3">
            <input
              value={row.client_name}
              onChange={(event) => updateRow(index, 'client_name', event.target.value)}
              placeholder="Client name"
              aria-label={`Client ${index + 1} name`}
              className="min-h-[44px] rounded-lg border border-white/10 bg-black/50 px-3 py-2 text-sm text-gray-200"
            />
            <input
              value={row.client_phone}
              onChange={(event) => updateRow(index, 'client_phone', event.target.value)}
              placeholder="Phone number"
              aria-label={`Client ${index + 1} phone`}
              className="min-h-[44px] rounded-lg border border-white/10 bg-black/50 px-3 py-2 text-sm text-gray-200"
            />
            <input
              value={row.service_address}
              onChange={(event) => updateRow(index, 'service_address', event.target.value)}
              placeholder="Service address"
              aria-label={`Client ${index + 1} service address`}
              className="min-h-[44px] rounded-lg border border-white/10 bg-black/50 px-3 py-2 text-sm text-gray-200"
            />
          </div>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setRows((current) => [...current, emptyRow()])}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-emerald-500/30 px-4 py-2 text-sm text-emerald-200 hover:bg-emerald-500/10"
        >
          <Plus className="h-4 w-4" /> Add a row
        </button>
        <button
          type="submit"
          disabled={busy}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-500 disabled:opacity-60"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Lock className="h-4 w-4" />}
          File and lock my list
        </button>
      </div>
      {error && <p className="mt-2 text-sm text-red-300">{error}</p>}
    </form>
  );
}

export default OperatorImportList;
