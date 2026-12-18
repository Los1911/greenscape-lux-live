import React, { useCallback, useEffect, useState } from 'react';
import { Copy, Gift, RefreshCw, Share2, Sparkles } from 'lucide-react';
import {
  ClientRewardsSummary,
  REFERRAL_TERMS,
  formatCents,
  loadClientRewards,
} from '@/lib/referralRewards';

const formatDate = (value: string | null) =>
  value
    ? new Date(value).toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      })
    : 'No expiration yet';

const statusLabel = (status: string) =>
  status.replace(/_/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());

export function RewardsPanel() {
  const [summary, setSummary] = useState<ClientRewardsSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copyMessage, setCopyMessage] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setSummary(await loadClientRewards());
    } catch (err: any) {
      setError(
        err?.message ||
          'Rewards are not available yet. Your referral link will appear here once tracking is deployed.',
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const referralLink = summary
    ? `${window.location.origin}${summary.referral_link_path}`
    : '';

  const copyLink = async () => {
    if (!referralLink) return;
    try {
      await navigator.clipboard.writeText(referralLink);
      setCopyMessage('Referral link copied');
    } catch {
      setCopyMessage('Referral link could not be copied. Please try again.');
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center p-10 text-emerald-300">
        <RefreshCw className="h-6 w-6 animate-spin" />
      </div>
    );
  }

  return (
    <section className="space-y-5 p-4 sm:p-6">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-emerald-400">
            GreenScape Rewards
          </p>
          <h2 className="mt-1 text-2xl font-bold text-white">Refer a neighbor, earn credit</h2>
          <p className="mt-1 max-w-2xl text-sm text-gray-400">
            Earn {REFERRAL_TERMS.referrerPoints} points, worth{' '}
            {formatCents(REFERRAL_TERMS.referrerCreditCents)} in service credit, after a referred
            client reaches {formatCents(REFERRAL_TERMS.qualifyingSpendCents)} in completed, paid
            net service charges. They unlock {REFERRAL_TERMS.newClientPoints} points, worth{' '}
            {formatCents(REFERRAL_TERMS.newClientSecondServiceCents)} in service credit toward
            their second completed service after the first is paid.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex items-center justify-center gap-2 rounded-lg border border-emerald-500/30 px-3 py-2 text-sm text-emerald-300 hover:bg-emerald-500/10"
        >
          <RefreshCw className="h-4 w-4" /> Refresh
        </button>
      </header>

      {error && (
        <div role="alert" className="rounded-lg border border-amber-500/30 bg-amber-950/30 p-4 text-sm text-amber-100">
          {error}
        </div>
      )}

      {summary && (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl border border-emerald-500/25 bg-emerald-950/30 p-4">
              <Gift className="h-6 w-6 text-emerald-300" />
              <p className="mt-3 text-3xl font-bold text-white">{summary.points_balance}</p>
              <p className="text-sm text-gray-400">Points available</p>
            </div>
            <div className="rounded-xl border border-white/10 bg-gray-950/70 p-4">
              <Sparkles className="h-6 w-6 text-emerald-300" />
              <p className="mt-3 text-3xl font-bold text-white">
                {formatCents(summary.credit_balance_cents)}
              </p>
              <p className="text-sm text-gray-400">Service credit available</p>
            </div>
            <div className="rounded-xl border border-white/10 bg-gray-950/70 p-4">
              <p className="text-sm text-gray-400">Next expiration</p>
              <p className="mt-3 text-xl font-bold text-white">
                {formatDate(summary.next_expiration_at)}
              </p>
              <p className="mt-1 text-xs text-gray-500">
                Credit expires {REFERRAL_TERMS.creditExpiryMonths} months after issue. Redemption
                is capped at {REFERRAL_TERMS.redemptionCapPercent}% of a service charge and cannot
                stack with other promotions.
              </p>
            </div>
          </div>

          <div className="rounded-xl border border-white/10 bg-gray-950/70 p-4 sm:p-5">
            <h3 className="flex items-center gap-2 font-semibold text-white">
              <Share2 className="h-5 w-5 text-emerald-300" /> Your referral link
            </h3>
            <p className="mt-1 text-sm text-gray-400">
              Your stable code is <span className="font-semibold text-emerald-300">{summary.referral_code}</span>.
              Share the link so signup attribution is saved automatically.
            </p>
            <div className="mt-4 flex flex-col gap-2 sm:flex-row">
              <input
                readOnly
                value={referralLink}
                className="min-w-0 flex-1 rounded-lg border border-white/10 bg-black/50 px-3 py-2 text-sm text-gray-200"
              />
              <button
                type="button"
                onClick={() => void copyLink()}
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-500"
              >
                <Copy className="h-4 w-4" /> Copy link
              </button>
            </div>
            {copyMessage && <p className="mt-2 text-sm text-emerald-300">{copyMessage}</p>}
          </div>

          <div className="grid gap-5 lg:grid-cols-2">
            <div className="rounded-xl border border-white/10 bg-gray-950/70 p-4 sm:p-5">
              <h3 className="font-semibold text-white">Friend progress</h3>
              <div className="mt-4 space-y-4">
                {summary.friends.length === 0 && (
                  <p className="text-sm text-gray-400">
                    No referred friends yet. Share your link to start tracking progress.
                  </p>
                )}
                {summary.friends.map((friend, index) => (
                  <div key={`${friend.created_at}-${index}`}>
                    <div className="flex items-center justify-between gap-3 text-sm">
                      <span className="font-medium text-white">{friend.first_name}</span>
                      <span className="text-gray-400">{statusLabel(friend.status)}</span>
                    </div>
                    <div className="mt-2 h-2 overflow-hidden rounded-full bg-white/10">
                      <div
                        className="h-full rounded-full bg-emerald-500"
                        style={{ width: `${friend.progress_percent}%` }}
                      />
                    </div>
                    <p className="mt-1 text-xs text-gray-500">
                      {formatCents(friend.qualifying_spend_cents)} of{' '}
                      {formatCents(REFERRAL_TERMS.qualifyingSpendCents)} qualifying paid service
                      charges
                      {friend.remaining_cents > 0
                        ? ` · ${formatCents(friend.remaining_cents)} to go`
                        : ' · threshold reached'}
                    </p>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-xl border border-white/10 bg-gray-950/70 p-4 sm:p-5">
              <h3 className="font-semibold text-white">Your offers and ledger</h3>
              <div className="mt-4 space-y-3">
                {summary.offers.map((offer) => (
                  <div key={offer.id} className="rounded-lg border border-emerald-500/20 bg-emerald-950/20 p-3">
                    <p className="text-sm font-medium text-emerald-100">
                      {offer.amount_cents} points, worth {formatCents(offer.amount_cents)} in service credit toward your second completed service
                    </p>
                    <p className="mt-1 text-xs text-gray-400">
                      Status: {statusLabel(offer.status)}
                      {offer.unlocked_at ? ` · unlocked ${formatDate(offer.unlocked_at)}` : ''}
                      {offer.expires_at ? ` · expires ${formatDate(offer.expires_at)}` : ''}
                    </p>
                  </div>
                ))}
                {summary.ledger.length === 0 && summary.offers.length === 0 && (
                  <p className="text-sm text-gray-400">No rewards activity yet.</p>
                )}
                {summary.ledger.map((entry) => (
                  <div key={entry.id} className="flex items-start justify-between gap-3 border-b border-white/5 pb-3 text-sm">
                    <div>
                      <p className="font-medium text-white">{statusLabel(entry.entry_type)}</p>
                      <p className="text-xs text-gray-500">
                        {formatDate(entry.created_at)}
                        {entry.expires_at ? ` · expires ${formatDate(entry.expires_at)}` : ''}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className={entry.credit_cents_delta >= 0 ? 'text-emerald-300' : 'text-red-300'}>
                        {entry.credit_cents_delta >= 0 ? '+' : ''}
                        {formatCents(entry.credit_cents_delta)}
                      </p>
                      <p className="text-xs text-gray-500">
                        {entry.points_delta >= 0 ? '+' : ''}
                        {entry.points_delta} pts
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <p className="text-xs leading-5 text-gray-500">
            Qualifying spend counts completed, paid, cleared net service charges only. Tax, tips,
            materials, pass-through costs, vendor payout amounts, canceled work, and refunded
            amounts do not count. Service credit has no cash value, cannot be transferred, and
            cannot be refunded to a card.
          </p>
        </>
      )}
    </section>
  );
}

export default RewardsPanel;
