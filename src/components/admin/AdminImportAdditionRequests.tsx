import React, { useCallback, useEffect, useState } from 'react';
import { Check, ClipboardList, RefreshCw, X } from 'lucide-react';
import {
  decideImportAddition,
  loadAdminImportAdditionRequests,
  type AdminImportAdditionRequest,
  type ImportListEvent,
} from '@/lib/operatorInvites';

/**
 * Admin side of the import list exception path (Carlos, Jan 2, 2027).
 *
 * Operators request additions to their locked lists; only an admin
 * decision here adds anyone, and every decision is stamped with who
 * decided and when, in the request row and in the event log below. The
 * server refuses an approval when the person has already joined through
 * any channel, so nothing here can reclassify an existing member.
 */
const formatDateTime = (value: string | null) =>
  value
    ? new Date(value).toLocaleString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      })
    : '';

export function AdminImportAdditionRequests() {
  const [requests, setRequests] = useState<AdminImportAdditionRequest[] | null>(null);
  const [log, setLog] = useState<ImportListEvent[]>([]);
  const [unavailable, setUnavailable] = useState(false);
  const [busyId, setBusyId] = useState('');
  const [message, setMessage] = useState('');

  const load = useCallback(async () => {
    const data = await loadAdminImportAdditionRequests();
    if (!data) {
      setUnavailable(true);
      setRequests([]);
      return;
    }
    setUnavailable(false);
    setRequests(data.requests || []);
    setLog(data.log || []);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const decide = async (request: AdminImportAdditionRequest, approve: boolean) => {
    setBusyId(request.id);
    setMessage('');
    try {
      const result = await decideImportAddition(request.id, approve, '');
      if (result.status === 'approved') {
        setMessage(`${request.client_name} was added to the filed list for ${request.operator_name}.`);
      } else if (result.status === 'denied' && result.blocker) {
        setMessage(
          `${request.client_name} could not be added. That person has already joined, so their sourcing is settled.`,
        );
      } else if (result.status === 'denied') {
        setMessage(`${request.client_name} was not added.`);
      } else {
        setMessage(`That request is ${String(result.status || 'closed')}.`);
      }
      await load();
    } catch (err: any) {
      setMessage(err?.message || 'That decision could not be saved.');
    } finally {
      setBusyId('');
    }
  };

  return (
    <div className="rounded-xl border border-white/10 bg-gray-950/70 p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 font-semibold text-white">
          <ClipboardList className="h-5 w-5 text-emerald-300" /> Import list addition requests
        </h3>
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-emerald-500/30 px-3 py-2 text-sm text-emerald-300 hover:bg-emerald-500/10"
        >
          <RefreshCw className="h-4 w-4" /> Refresh
        </button>
      </div>
      <p className="mt-1 text-sm text-gray-400">
        Operators file their client list once and it locks. These requests are the only way a
        name gets added after that, and only for a person who has not joined GreenScape Lux yet.
        Approving writes the entry and logs your name and the time. Anyone who has already
        joined stays settled and cannot be approved in.
      </p>
      {unavailable && (
        <p className="mt-4 text-sm text-gray-500">
          Import list requests are not live yet. They turn on with the import list update.
        </p>
      )}
      {message && <p className="mt-3 text-sm text-emerald-300">{message}</p>}
      {requests && !unavailable && (
        <div className="mt-4 space-y-3">
          {requests.length === 0 && (
            <p className="text-sm text-gray-400">No addition requests yet.</p>
          )}
          {requests.map((request) => (
            <div
              key={request.id}
              className="flex flex-wrap items-start justify-between gap-3 border-b border-white/5 pb-3 text-sm"
            >
              <div className="min-w-0">
                <p className="font-medium text-white">{request.client_name}</p>
                <p className="mt-1 text-xs text-gray-500">
                  Requested by {request.operator_name} · {formatDateTime(request.requested_at)}
                </p>
                <p className="mt-0.5 text-xs text-gray-500">
                  {request.client_phone} · {request.service_address}
                </p>
                {request.reason && (
                  <p className="mt-0.5 text-xs text-gray-500">Reason given: {request.reason}</p>
                )}
                {request.status !== 'pending' && (
                  <p className="mt-0.5 text-xs text-gray-500">
                    {request.status === 'approved' ? 'Approved' : 'Not approved'}
                    {request.decided_by_name ? ` by ${request.decided_by_name}` : ''} ·{' '}
                    {formatDateTime(request.decided_at)}
                    {request.decision_note ? ` · ${request.decision_note}` : ''}
                  </p>
                )}
              </div>
              {request.status === 'pending' ? (
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={busyId === request.id}
                    onClick={() => void decide(request, true)}
                    className="inline-flex min-h-[44px] items-center gap-1 rounded-lg bg-emerald-600 px-3 py-2 text-sm font-medium text-white hover:bg-emerald-500 disabled:opacity-60"
                  >
                    <Check className="h-4 w-4" /> Approve
                  </button>
                  <button
                    type="button"
                    disabled={busyId === request.id}
                    onClick={() => void decide(request, false)}
                    className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-white/20 px-3 py-2 text-sm text-gray-200 hover:bg-white/5 disabled:opacity-60"
                  >
                    <X className="h-4 w-4" /> Deny
                  </button>
                </div>
              ) : (
                <span
                  className={`flex-shrink-0 rounded-full px-2.5 py-1 text-xs font-medium ${
                    request.status === 'approved'
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : 'bg-white/10 text-gray-300'
                  }`}
                >
                  {request.status === 'approved' ? 'Approved' : 'Not approved'}
                </span>
              )}
            </div>
          ))}
        </div>
      )}
      {log.length > 0 && (
        <div className="mt-5">
          <h4 className="text-sm font-semibold text-white">Import list log</h4>
          <div className="mt-2 space-y-2">
            {log.slice(0, 20).map((event) => (
              <p key={event.id} className="text-xs text-gray-500">
                {formatDateTime(event.created_at)} ·{' '}
                {event.event_type.replace(/_/g, ' ')}
              </p>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export default AdminImportAdditionRequests;
