import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Gift, X } from 'lucide-react';
import { REFERRAL_TERMS, formatCents } from '@/lib/referralRewards';
import {
  hasSeenCompletionReferralPrompt,
  markCompletionReferralPromptSeen,
  shouldShowCompletionReferralPrompt,
} from '@/lib/referralSurfaces';

/**
 * One referral prompt at job completion, shown with the completion proof
 * photos inside the job details view (Carlos, Jan 1, 2027 spec; confirmed
 * Jan 2, 2027).
 *
 * Once only: the seen flag is one flag per member in local storage, the
 * pattern ReviewReferralPrompt already uses for its per job flags, made
 * stricter here on purpose. Dismissing the prompt sets the flag, opening
 * the referral card sets the flag, and no later job ever shows it again.
 * No popups and no repeats.
 */
export function CompletionReferralPrompt({
  jobStatus,
  hasPhotos,
}: {
  jobStatus: string | null | undefined;
  hasPhotos: boolean;
}) {
  const navigate = useNavigate();
  const [seen, setSeen] = useState(() => hasSeenCompletionReferralPrompt());

  if (!shouldShowCompletionReferralPrompt({ jobStatus, hasPhotos, seen })) {
    return null;
  }

  const dismiss = () => {
    markCompletionReferralPromptSeen();
    setSeen(true);
  };

  const openReferralCard = () => {
    markCompletionReferralPromptSeen();
    setSeen(true);
    navigate('/client-dashboard/rewards');
  };

  return (
    <div
      className="mt-4 rounded-xl border border-emerald-500/30 bg-emerald-950/30 p-4"
      aria-label="Refer a neighbor"
    >
      <div className="flex items-start justify-between gap-3">
        <h3 className="flex items-center gap-2 font-semibold text-emerald-100">
          <Gift className="h-5 w-5 text-emerald-300" /> Like how this turned out?
        </h3>
        <button
          type="button"
          onClick={dismiss}
          aria-label="Dismiss referral prompt"
          className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-emerald-100/70 hover:bg-emerald-500/10"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <p className="mt-1 text-sm text-emerald-100/80">
        Refer a neighbor and earn {REFERRAL_TERMS.referrerPoints} points, worth{' '}
        {formatCents(REFERRAL_TERMS.referrerCreditCents)} in service credit, after they reach{' '}
        {formatCents(REFERRAL_TERMS.qualifyingSpendCents)} in completed and paid service charges.
        They get {formatCents(REFERRAL_TERMS.newClientSecondServiceCents)} toward their second
        service.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={openReferralCard}
          className="inline-flex min-h-[44px] items-center rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-500"
        >
          Get my referral link
        </button>
        <button
          type="button"
          onClick={dismiss}
          className="inline-flex min-h-[44px] items-center rounded-lg px-4 py-2 text-sm text-emerald-100/70"
        >
          Not now
        </button>
      </div>
    </div>
  );
}

export default CompletionReferralPrompt;
