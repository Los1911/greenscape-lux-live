import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronDown, ChevronUp, Copy, Gift, RefreshCw, Share2 } from 'lucide-react';
import { loadClientRewards } from '@/lib/referralRewards';
import {
  isReferralCardCollapsed,
  setReferralCardCollapsed,
  shapeReferralCardData,
  type ReferralCardData,
} from '@/lib/referralSurfaces';

/**
 * Compact referral card on the client dashboard home (Carlos, Jan 1, 2027
 * spec; confirmed Jan 2, 2027). The full Rewards tab stays the detailed
 * view; this card carries the code, the shareable link, what the member
 * earns and what the neighbor gets in plain words, and credits earned as
 * its own line. Data comes from gsl_my_referral_rewards through
 * loadClientRewards, shaped by shapeReferralCardData.
 */
export function ReferralCard() {
  const navigate = useNavigate();
  const [card, setCard] = useState<ReferralCardData | null>(null);
  const [failed, setFailed] = useState(false);
  const [copyMessage, setCopyMessage] = useState('');
  const [collapsed, setCollapsed] = useState(() => isReferralCardCollapsed());

  const toggleCollapsed = () => {
    const next = !collapsed;
    setCollapsed(next);
    setReferralCardCollapsed(next);
  };

  const load = useCallback(async () => {
    try {
      setCard(shapeReferralCardData(await loadClientRewards()));
      setFailed(false);
    } catch {
      // Rewards tracking may not be reachable yet; the card steps aside
      // instead of blocking the dashboard. The Rewards tab shows detail.
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (failed) return null;

  if (!card) {
    return (
      <div className="mx-4 mt-4 flex items-center justify-center rounded-2xl border border-emerald-500/20 bg-gray-950/70 p-6 text-emerald-300 sm:mx-6 lg:mx-8">
        <RefreshCw className="h-5 w-5 animate-spin" />
      </div>
    );
  }

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(card.shareLink);
      setCopyMessage('Referral link copied');
    } catch {
      setCopyMessage('Referral link could not be copied. Please try again.');
    }
  };

  return (
    <section
      className="mx-4 mt-4 rounded-2xl border border-emerald-500/25 bg-gray-950/70 p-4 sm:mx-6 sm:p-5 lg:mx-8"
      aria-label="Refer a neighbor"
    >
      <button
        type="button"
        onClick={toggleCollapsed}
        aria-expanded={!collapsed}
        aria-controls="referral-card-body"
        className="flex min-h-[44px] w-full items-center justify-between gap-3 text-left"
      >
        <h2 className="flex items-center gap-2 font-bold text-white">
          <Gift className="h-5 w-5 text-emerald-300" /> Refer a neighbor, earn credit
        </h2>
        <span className="inline-flex items-center gap-1 text-sm text-emerald-300">
          {collapsed ? (
            <>
              Show <ChevronDown className="h-5 w-5" />
            </>
          ) : (
            <>
              Hide <ChevronUp className="h-5 w-5" />
            </>
          )}
        </span>
      </button>

      {!collapsed && (
        <div id="referral-card-body">
          <div className="mt-3 flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="max-w-2xl text-sm text-gray-400">{card.earnLine}</p>
              <p className="mt-1 max-w-2xl text-sm text-gray-400">{card.neighborLine}</p>
            </div>
            <div className="rounded-xl border border-emerald-500/25 bg-emerald-950/30 px-4 py-3 text-right">
              <p className="text-lg font-bold leading-tight text-emerald-300">{card.creditEarnedLine}</p>
              <p className="text-xs text-gray-400">{card.pointsLine}</p>
            </div>
          </div>

          <div className="mt-4 flex flex-col gap-2 sm:flex-row">
            <div className="flex min-w-0 flex-1 items-center gap-2 rounded-lg border border-white/10 bg-black/50 px-3 py-2">
              <Share2 className="h-4 w-4 shrink-0 text-emerald-300" />
              <span className="shrink-0 text-sm font-semibold text-emerald-300">{card.code}</span>
              <input
                readOnly
                value={card.shareLink}
                aria-label="Your referral link"
                className="min-w-0 flex-1 bg-transparent text-sm text-gray-200 outline-none"
              />
            </div>
            <button
              type="button"
              onClick={() => void copyLink()}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-500"
            >
              <Copy className="h-4 w-4" /> Copy link
            </button>
            <button
              type="button"
              onClick={() => navigate('/client-dashboard/rewards')}
              className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-emerald-500/30 px-4 py-2 text-sm text-emerald-300 hover:bg-emerald-500/10"
            >
              View Rewards
            </button>
          </div>
          {copyMessage && <p className="mt-2 text-sm text-emerald-300">{copyMessage}</p>}
          <p className="mt-2 text-xs text-gray-500">
            {card.friendsStarted} neighbor{card.friendsStarted === 1 ? '' : 's'} started through your
            link · {card.friendsRewarded} rewarded · {card.expiryLine}
          </p>
        </div>
      )}
    </section>
  );
}

export default ReferralCard;
