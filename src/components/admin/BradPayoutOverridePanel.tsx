import React, { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { AlertTriangle, Banknote, RefreshCw } from 'lucide-react';
import {
  PAYOUT_OVERRIDE_LANDSCAPER_ID,
  PAYOUT_OVERRIDE_DURATION_DAYS,
  isPayoutOverrideActive,
  isPayoutOverrideExpired,
  payoutOverrideExpiryFromActivation,
} from '@/lib/payoutOverride';
import { formatOverrideDate } from '@/lib/onboardingChecklist';

/**
 * Brad-only payout override — admin control + manual-settlement ledger
 * (Dec 26, 2026, approved by Carlos).
 *
 * This panel is hard-scoped to Brad Green's landscaper record: it loads that
 * one record by id, and the database additionally refuses (CHECK constraint)
 * to set payout_override on any other record. Activation sets the expiry to
 * activation + 30 days; readiness reverts automatically at expiry. Jobs Brad
 * completes under the override land in payout_override_ledger and are settled
 * here by hand — they must never be released through Stripe Connect (the
 * payout queue blocks them).
 */

interface BradRecord {
  id: string;
  email: string;
  payout_override: boolean;
  payout_override_expires_at: string | null;
  payout_override_note: string | null;
  weekly_capacity: number | null;
  stripe_payouts_enabled: boolean | null;
  connect_payouts_enabled: boolean | null;
}

interface LedgerRow {
  id: string;
  job_id: string;
  job_display_id: string | null;
  gross_amount: number;
  operator_share: number;
  platform_commission: number;
  completed_at: string | null;
  recorded_at: string;
  settled: boolean;
  settled_at: string | null;
  settled_amount: number | null;
  settled_method: string | null;
  settled_note: string | null;
}

const SETTLE_METHODS = ['Zelle', 'Cash App', 'Check', 'ACH / bank transfer', 'Cash', 'Other'];

export function BradPayoutOverridePanel() {
  const { user } = useAuth();
  const [brad, setBrad] = useState<BradRecord | null>(null);
  const [rows, setRows] = useState<LedgerRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [noteInput, setNoteInput] = useState('');
  const [settleForms, setSettleForms] = useState<Record<string, { amount: string; method: string; date: string; note: string }>>({});

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [rec, ledger] = await Promise.all([
        supabase
          .from('landscapers')
          .select('id, email, payout_override, payout_override_expires_at, payout_override_note, weekly_capacity, stripe_payouts_enabled, connect_payouts_enabled')
          .eq('id', PAYOUT_OVERRIDE_LANDSCAPER_ID)
          .maybeSingle(),
        supabase
          .from('payout_override_ledger')
          .select('id, job_id, job_display_id, gross_amount, operator_share, platform_commission, completed_at, recorded_at, settled, settled_at, settled_amount, settled_method, settled_note')
          .order('recorded_at', { ascending: false }),
      ]);
      if (rec.error) throw rec.error;
      if (ledger.error) throw ledger.error;
      setBrad((rec.data as BradRecord) || null);
      setRows((ledger.data as LedgerRow[]) || []);
    } catch (e: any) {
      setError(e?.message || 'Failed to load payout override data');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const active = isPayoutOverrideActive(brad);
  const expired = isPayoutOverrideExpired(brad);
  const outstanding = rows.filter((r) => !r.settled).reduce((sum, r) => sum + Number(r.operator_share || 0), 0);

  const activate = async () => {
    const expiry = payoutOverrideExpiryFromActivation();
    if (!window.confirm(
      `Activate the payout override for Brad Green until ${formatOverrideDate(expiry)} (${PAYOUT_OVERRIDE_DURATION_DAYS} days)?\n\n` +
      'His Stripe-payouts readiness item will count as satisfied (manual settlement). Weekly capacity and every other requirement still apply. ' +
      'Jobs he completes in the window are recorded in the manual-settlement ledger instead of being paid through Stripe.',
    )) return;
    setBusy(true);
    setError(null);
    try {
      const { error: updError } = await supabase
        .from('landscapers')
        .update({
          payout_override: true,
          payout_override_expires_at: expiry,
          payout_override_note: noteInput.trim() || null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', PAYOUT_OVERRIDE_LANDSCAPER_ID);
      if (updError) throw updError;
      setNoteInput('');
      await load();
    } catch (e: any) {
      setError(e?.message || 'Activation failed');
    } finally {
      setBusy(false);
    }
  };

  const deactivate = async () => {
    if (!window.confirm('Turn the payout override OFF for Brad Green now? His Stripe-payouts item will immediately count as not done again (unless his real Stripe payouts are enabled).')) return;
    setBusy(true);
    setError(null);
    try {
      const { error: updError } = await supabase
        .from('landscapers')
        .update({
          payout_override: false,
          payout_override_expires_at: null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', PAYOUT_OVERRIDE_LANDSCAPER_ID);
      if (updError) throw updError;
      await load();
    } catch (e: any) {
      setError(e?.message || 'Deactivation failed');
    } finally {
      setBusy(false);
    }
  };

  const openSettleForm = (row: LedgerRow) => {
    setSettleForms((prev) => ({
      ...prev,
      [row.id]: {
        amount: String(Number(row.operator_share || 0).toFixed(2)),
        method: SETTLE_METHODS[0],
        date: new Date().toISOString().slice(0, 10),
        note: '',
      },
    }));
  };

  const markSettled = async (row: LedgerRow) => {
    const form = settleForms[row.id];
    if (!form) return;
    const amount = Number(form.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      setError('Settlement amount must be a positive number.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const { error: updError } = await supabase
        .from('payout_override_ledger')
        .update({
          settled: true,
          settled_at: new Date(`${form.date}T12:00:00Z`).toISOString(),
          settled_amount: amount,
          settled_method: form.method,
          settled_by: user?.id ?? null,
          settled_note: form.note.trim() || null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', row.id);
      if (updError) throw updError;
      await load();
    } catch (e: any) {
      setError(e?.message || 'Settlement update failed');
    } finally {
      setBusy(false);
    }
  };

  const money = (n: number | null | undefined) => `$${Number(n || 0).toFixed(2)}`;

  return (
    <Card className="bg-black/40 border-amber-500/30">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base sm:text-lg text-white">
          <Banknote className="h-5 w-5 text-amber-300" />
          Brad Green — Payout Override
          {active ? (
            <Badge className="bg-amber-500/20 border border-amber-400/50 text-amber-300 uppercase text-[10px]">
              Override active — manual settlement until {brad?.payout_override_expires_at ? formatOverrideDate(brad.payout_override_expires_at) : ''}
            </Badge>
          ) : expired ? (
            <Badge className="bg-red-500/15 border border-red-400/50 text-red-300 uppercase text-[10px]">
              Override expired {brad?.payout_override_expires_at ? formatOverrideDate(brad.payout_override_expires_at) : ''}
            </Badge>
          ) : (
            <Badge className="bg-zinc-500/20 border border-zinc-400/40 text-zinc-300 uppercase text-[10px]">Override off</Badge>
          )}
          <Button variant="ghost" size="sm" onClick={load} disabled={loading} className="ml-auto text-emerald-300">
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          </Button>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 text-sm text-gray-300">
        {error ? (
          <div className="border border-red-500/30 bg-red-500/10 rounded-lg p-3 text-red-300 flex gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" /> {error}
          </div>
        ) : null}

        {loading ? (
          <p className="text-gray-400">Loading…</p>
        ) : !brad ? (
          <p className="text-gray-400">Brad&apos;s landscaper record was not found.</p>
        ) : (
          <>
            <p className="leading-relaxed">
              Manual-settlement bridge for Brad only (record {brad.email}). While active, his Stripe-payouts
              readiness item counts as satisfied and jobs he completes are owed through the ledger below —
              never released through Stripe Connect. Weekly capacity is <strong className="text-white">not</strong> waived:
              his capacity is currently{' '}
              <strong className="text-white">
                {brad.weekly_capacity && brad.weekly_capacity > 0 ? `${brad.weekly_capacity} jobs/week` : 'not set — he is still not dispatch-ready'}
              </strong>.
              {brad.payout_override_note ? <> Note on file: “{brad.payout_override_note}”</> : null}
            </p>

            {!active ? (
              <div className="flex flex-col sm:flex-row gap-2 sm:items-center">
                <input
                  value={noteInput}
                  onChange={(e) => setNoteInput(e.target.value)}
                  placeholder="Optional note for this activation"
                  className="flex-1 min-h-[44px] rounded-lg bg-black/50 border border-emerald-500/25 px-3 text-sm text-white placeholder:text-gray-500"
                />
                <Button onClick={activate} disabled={busy} className="min-h-[44px] bg-amber-500/80 hover:bg-amber-500 text-black font-semibold">
                  Activate override — {PAYOUT_OVERRIDE_DURATION_DAYS} days
                </Button>
              </div>
            ) : (
              <div>
                <Button onClick={deactivate} disabled={busy} variant="outline" className="min-h-[44px] border-red-400/50 text-red-300 hover:bg-red-500/10">
                  Turn override off now
                </Button>
              </div>
            )}

            <div className="border-t border-emerald-500/15 pt-3">
              <div className="flex flex-wrap items-center gap-3">
                <h3 className="font-semibold text-white">Manual-settlement ledger</h3>
                <span className="text-xs text-amber-300">
                  Outstanding owed to Brad: <strong>{money(outstanding)}</strong> across {rows.filter((r) => !r.settled).length} job(s)
                </span>
              </div>
              {rows.length === 0 ? (
                <p className="text-gray-400 mt-2">
                  No override jobs yet. When Brad completes a job while the override is active, what he is owed appears here.
                </p>
              ) : (
                <div className="mt-2 space-y-2">
                  {rows.map((row) => {
                    const form = settleForms[row.id];
                    return (
                      <div key={row.id} className="rounded-lg border border-emerald-500/20 bg-black/30 p-3">
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                          <span className="font-medium text-white">{row.job_display_id || row.job_id}</span>
                          <span className="text-gray-400">
                            Gross {money(row.gross_amount)} · Owed to Brad {money(row.operator_share)} · Platform {money(row.platform_commission)}
                          </span>
                          {row.settled ? (
                            <Badge className="bg-emerald-500/20 border border-emerald-400/50 text-emerald-300 text-[10px] uppercase">
                              Settled {row.settled_at ? formatOverrideDate(row.settled_at) : ''} — {money(row.settled_amount)} via {row.settled_method || '—'}
                            </Badge>
                          ) : (
                            <Badge className="bg-amber-500/20 border border-amber-400/50 text-amber-300 text-[10px] uppercase">Unsettled</Badge>
                          )}
                        </div>
                        {row.settled && row.settled_note ? <p className="text-xs text-gray-400 mt-1">Note: {row.settled_note}</p> : null}
                        {!row.settled && !form ? (
                          <Button size="sm" variant="outline" onClick={() => openSettleForm(row)} className="mt-2 min-h-[44px] border-emerald-500/40 text-emerald-200">
                            Mark settled
                          </Button>
                        ) : null}
                        {!row.settled && form ? (
                          <div className="mt-2 grid gap-2 sm:grid-cols-2">
                            <label className="text-xs text-gray-400">
                              Amount paid
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                value={form.amount}
                                onChange={(e) => setSettleForms((p) => ({ ...p, [row.id]: { ...form, amount: e.target.value } }))}
                                className="mt-1 w-full min-h-[44px] rounded-lg bg-black/50 border border-emerald-500/25 px-3 text-sm text-white"
                              />
                            </label>
                            <label className="text-xs text-gray-400">
                              Method
                              <select
                                value={form.method}
                                onChange={(e) => setSettleForms((p) => ({ ...p, [row.id]: { ...form, method: e.target.value } }))}
                                className="mt-1 w-full min-h-[44px] rounded-lg bg-black/50 border border-emerald-500/25 px-3 text-sm text-white"
                              >
                                {SETTLE_METHODS.map((m) => (
                                  <option key={m} value={m}>{m}</option>
                                ))}
                              </select>
                            </label>
                            <label className="text-xs text-gray-400">
                              Date settled
                              <input
                                type="date"
                                value={form.date}
                                onChange={(e) => setSettleForms((p) => ({ ...p, [row.id]: { ...form, date: e.target.value } }))}
                                className="mt-1 w-full min-h-[44px] rounded-lg bg-black/50 border border-emerald-500/25 px-3 text-sm text-white"
                              />
                            </label>
                            <label className="text-xs text-gray-400">
                              Note (optional)
                              <input
                                value={form.note}
                                onChange={(e) => setSettleForms((p) => ({ ...p, [row.id]: { ...form, note: e.target.value } }))}
                                className="mt-1 w-full min-h-[44px] rounded-lg bg-black/50 border border-emerald-500/25 px-3 text-sm text-white"
                              />
                            </label>
                            <div className="flex gap-2 sm:col-span-2">
                              <Button size="sm" onClick={() => markSettled(row)} disabled={busy} className="min-h-[44px] bg-emerald-600 hover:bg-emerald-500 text-white">
                                Save settlement
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => setSettleForms((p) => { const n = { ...p }; delete n[row.id]; return n; })}
                                className="min-h-[44px] text-gray-300"
                              >
                                Cancel
                              </Button>
                            </div>
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

export default BradPayoutOverridePanel;
