import React, { useCallback, useEffect, useState } from 'react';
import { Gift, RefreshCw, Trophy, UserPlus, Users } from 'lucide-react';
import {
  AdminReferralOverview,
  formatCents,
  loadAdminReferralOverview,
} from '@/lib/referralRewards';
import {
  inviteChannelLabel,
  inviteStatusLabel,
  loadAdminLandscaperInvites,
  type AdminLandscaperInvites,
} from '@/lib/landscaperInvites';
import { AdminImportAdditionRequests } from '@/components/admin/AdminImportAdditionRequests';

const formatDate = (value: string | null) =>
  value
    ? new Date(value).toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      })
    : '—';

const statusLabel = (status: string) =>
  status.replace(/_/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());

export function AdminReferralOverviewPanel() {
  const [overview, setOverview] = useState<AdminReferralOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [invites, setInvites] = useState<AdminLandscaperInvites | null>(null);
  const [invitesError, setInvitesError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setOverview(await loadAdminReferralOverview());
    } catch (err: any) {
      setError(
        err?.message ||
          'Referral overview is not available yet. Deploy the referral V1 migration first.',
      );
    } finally {
      setLoading(false);
    }
    try {
      setInvites(await loadAdminLandscaperInvites());
      setInvitesError(null);
    } catch (err: any) {
      // The invite section reports its own gap and never takes the whole
      // overview down with it.
      setInvites(null);
      setInvitesError(err?.message || 'Landscaper invite tracking is not live yet.');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const cards = overview
    ? [
        ['Total referrals', String(overview.total_referrals)],
        ['First-timer 300pt offers', String(overview.first_timer_offers ?? 0)],
        ['First-timer eligible', String(overview.first_timer_eligible ?? 0)],
        ['Pending threshold', String(overview.pending_referrals)],
        ['Qualified', String(overview.qualified_referrals)],
        ['Rewarded', String(overview.rewarded_referrals)],
        ['Conversion', `${overview.conversion_rate_percent}%`],
        ['Credit issued', formatCents(overview.credits_issued_cents)],
        ['Credit redeemed', formatCents(overview.credits_redeemed_cents)],
        ['Outstanding liability', formatCents(overview.outstanding_liability_cents)],
      ]
    : [];

  return (
    <section className="space-y-5 p-4 sm:p-6">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-emerald-400">
            Growth & quality
          </p>
          <h2 className="mt-1 flex items-center gap-2 text-2xl font-bold text-white">
            <Gift className="h-6 w-6 text-emerald-300" /> Referral Overview
          </h2>
          <p className="mt-1 max-w-2xl text-sm text-gray-400">
            Program-wide GreenScape Rewards V1 tracking: 500 points worth $5 after $100 in
            completed, paid net service charges, plus 300 points worth $3 in service credit toward the new client’s second completed
            service.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex items-center justify-center gap-2 rounded-lg border border-emerald-500/30 px-3 py-2 text-sm text-emerald-300 hover:bg-emerald-500/10 disabled:opacity-50"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </header>

      {error && (
        <div role="alert" className="rounded-lg border border-amber-500/30 bg-amber-950/30 p-4 text-sm text-amber-100">
          {error}
        </div>
      )}

      {overview && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {cards.map(([label, value]) => (
              <div key={label} className="rounded-xl border border-white/10 bg-gray-950/70 p-4">
                <p className="text-sm text-gray-400">{label}</p>
                <p className="mt-1 text-2xl font-bold text-white">{value}</p>
              </div>
            ))}
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl border border-white/10 bg-gray-950/70 p-4">
              <p className="text-sm text-gray-400">Expired credit</p>
              <p className="mt-1 text-xl font-bold text-white">
                {formatCents(overview.credits_expired_cents)}
              </p>
            </div>
            <div className="rounded-xl border border-white/10 bg-gray-950/70 p-4">
              <p className="text-sm text-gray-400">Reversed credit</p>
              <p className="mt-1 text-xl font-bold text-white">
                {formatCents(overview.credits_reversed_cents)}
              </p>
            </div>
            <div className="rounded-xl border border-white/10 bg-gray-950/70 p-4">
              <p className="text-sm text-gray-400">Points outstanding</p>
              <p className="mt-1 text-xl font-bold text-white">{overview.points_outstanding}</p>
            </div>
          </div>

          <div className="grid gap-5 lg:grid-cols-2">
            <div className="rounded-xl border border-white/10 bg-gray-950/70 p-4 sm:p-5">
              <h3 className="flex items-center gap-2 font-semibold text-white">
                <Users className="h-5 w-5 text-emerald-300" /> Pending $100 threshold
              </h3>
              <div className="mt-4 space-y-3">
                {overview.pending_threshold.length === 0 && (
                  <p className="text-sm text-gray-400">No referrals are pending the threshold.</p>
                )}
                {overview.pending_threshold.map((row, index) => (
                  <div key={`${row.created_at}-${index}`} className="border-b border-white/5 pb-3 text-sm">
                    <p className="font-medium text-white">
                      {row.referred_name} referred by {row.referrer_name}
                    </p>
                    <p className="mt-1 text-xs text-gray-500">
                      {formatCents(row.qualifying_spend_cents)} qualifying ·{' '}
                      {formatCents(row.remaining_cents)} remaining · since {formatDate(row.created_at)}
                    </p>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-xl border border-white/10 bg-gray-950/70 p-4 sm:p-5">
              <h3 className="flex items-center gap-2 font-semibold text-white">
                <Trophy className="h-5 w-5 text-emerald-300" /> Top referrers
              </h3>
              <div className="mt-4 space-y-3">
                {overview.top_referrers.length === 0 && (
                  <p className="text-sm text-gray-400">No referrers yet.</p>
                )}
                {overview.top_referrers.map((row, index) => (
                  <div key={`${row.referrer_name}-${index}`} className="flex items-start justify-between gap-3 border-b border-white/5 pb-3 text-sm">
                    <div>
                      <p className="font-medium text-white">{row.referrer_name}</p>
                      <p className="text-xs text-gray-500">
                        {row.referrals} referrals · {row.rewarded} rewarded
                      </p>
                    </div>
                    <p className="font-semibold text-emerald-300">
                      {formatCents(row.credit_issued_cents)}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-white/10 bg-gray-950/70 p-4 sm:p-5">
            <h3 className="font-semibold text-white">Recent ledger</h3>
            <div className="mt-4 space-y-3">
              {overview.recent_ledger.length === 0 && (
                <p className="text-sm text-gray-400">No ledger entries yet.</p>
              )}
              {overview.recent_ledger.map((entry) => (
                <div key={entry.id} className="flex items-start justify-between gap-3 border-b border-white/5 pb-3 text-sm">
                  <div>
                    <p className="font-medium text-white">
                      {statusLabel(entry.entry_type)} · {entry.user_name}
                    </p>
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
        </>
      )}

      <div className="rounded-xl border border-white/10 bg-gray-950/70 p-4 sm:p-5">
        <h3 className="flex items-center gap-2 font-semibold text-white">
          <UserPlus className="h-5 w-5 text-emerald-300" /> Landscaper invites
        </h3>
        <p className="mt-1 text-sm text-gray-400">
          Invites sent from the Send Invite tool at the top of this console. A status moves to
          Signed up when the invited landscaper creates an account, and to Onboarded once their
          landscaper record is approved.
        </p>
        {invitesError && (
          <p className="mt-4 text-sm text-gray-500">
            Landscaper invite tracking is not live yet. {invitesError}
          </p>
        )}
        {invites && (
          <>
            <p className="mt-3 text-sm text-gray-400">
              {invites.total} sent · {invites.signed_up} signed up · {invites.onboarded} onboarded
            </p>
            <div className="mt-4 space-y-3">
              {invites.invites.length === 0 && (
                <p className="text-sm text-gray-400">No landscaper invites have been sent yet.</p>
              )}
              {invites.invites.map((invite) => (
                <div
                  key={invite.id}
                  className="flex items-start justify-between gap-3 border-b border-white/5 pb-3 text-sm"
                >
                  <div className="min-w-0">
                    <p className="font-medium text-white">{invite.invitee_name}</p>
                    <p className="mt-1 text-xs text-gray-500">
                      Invited by {invite.sender_name} · {inviteChannelLabel(invite)} ·{' '}
                      {formatDate(invite.created_at)}
                    </p>
                    <p className="mt-0.5 break-all text-xs text-gray-500">
                      {invite.invitee_email || invite.invitee_phone || ''}
                    </p>
                  </div>
                  <span
                    className={`flex-shrink-0 rounded-full px-2.5 py-1 text-xs font-medium ${
                      invite.status === 'onboarded'
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : invite.status === 'signed_up'
                          ? 'bg-amber-500/15 text-amber-300'
                          : 'bg-white/10 text-gray-300'
                    }`}
                  >
                    {inviteStatusLabel(invite.status)}
                  </span>
                </div>
              ))}
            </div>
          </>
        )}
      </div>

      <AdminImportAdditionRequests />
    </section>
  );
}

export default AdminReferralOverviewPanel;
