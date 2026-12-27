import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, Circle, ArrowRight, ClipboardCheck } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import {
  computeOnboardingChecklist,
  CURRENT_VENDOR_AGREEMENT_VERSION,
  type OnboardingChecklist,
} from '@/lib/onboardingChecklist';

/**
 * Real onboarding checklist card (Dec 26, 2026). Renders the shared
 * computeOnboardingChecklist result for the signed-in operator's LIVE
 * record — the landscaper row arrives via the dashboard profile prop,
 * the agreement acceptance and work-area ZIPs are fetched fresh here.
 * The same computation drives the drip email, so what the operator sees
 * here is exactly what an email would say. When every item is done the
 * card converts to a paperwork-complete state; admin approval stays a
 * separate step and the copy says so.
 */
export function OnboardingChecklistCard({ profile }: { profile: any }) {
  const [hasAgreementAcceptance, setHasAgreementAcceptance] = useState<boolean | null>(null);
  const [workAreaZips, setWorkAreaZips] = useState<string[]>([]);

  const landscaperId = profile?.id as string | undefined;
  const userId = profile?.user_id as string | undefined;

  useEffect(() => {
    if (!landscaperId || !userId) return;
    let cancelled = false;
    (async () => {
      const [terms, areas] = await Promise.all([
        supabase
          .from('vendor_terms_acceptances')
          .select('id')
          .eq('user_id', userId)
          .eq('agreement_version', CURRENT_VENDOR_AGREEMENT_VERSION)
          .limit(1),
        supabase.from('landscaper_work_areas').select('zip_code').eq('landscaper_id', landscaperId),
      ]);
      if (cancelled) return;
      setHasAgreementAcceptance(!!(terms.data && terms.data.length > 0));
      setWorkAreaZips((areas.data || []).map((r: any) => r.zip_code).filter(Boolean));
    })();
    return () => {
      cancelled = true;
    };
  }, [landscaperId, userId]);

  const checklist: OnboardingChecklist | null = useMemo(() => {
    if (!profile?.id) return null;
    return computeOnboardingChecklist({
      termsAcceptedAt: profile.terms_accepted_at ?? null,
      hasAgreementAcceptance,
      stripePayoutsEnabled: profile.stripe_payouts_enabled ?? null,
      connectPayoutsEnabled: profile.connect_payouts_enabled ?? null,
      stripeConnectId: profile.stripe_connect_id ?? null,
      stripeDetailsSubmitted: profile.stripe_details_submitted ?? null,
      connectDetailsSubmitted: profile.connect_details_submitted ?? null,
      insuranceFile: profile.insurance_file ?? null,
      insuranceVerified: profile.insurance_verified ?? null,
      insuranceExpiration: profile.insurance_expiration ?? profile.insurance_expiry_date ?? null,
      serviceZipCodes: profile.service_zip_codes ?? null,
      workAreaZips,
      specialties: profile.specialties ?? null,
      weeklyCapacity: profile.weekly_capacity ?? null,
      recordEmail: profile.email ?? null,
      payoutOverride: profile.payout_override ?? null,
      payoutOverrideExpiresAt: profile.payout_override_expires_at ?? null,
    });
  }, [profile, hasAgreementAcceptance, workAreaZips]);

  if (!checklist) return null;

  if (checklist.complete) {
    return (
      <div className="bg-black/60 backdrop-blur border border-emerald-500/40 rounded-2xl p-5 sm:p-6 shadow-[0_0_25px_-10px_rgba(52,211,153,0.35)]">
        <div className="flex items-start gap-3">
          <ClipboardCheck className="w-6 h-6 text-emerald-400 shrink-0 mt-0.5" />
          <div className="min-w-0">
            <h3 className="text-lg font-bold text-emerald-300">Setup complete — {checklist.doneCount} of {checklist.totalCount}</h3>
            <p className="text-sm text-emerald-200/70 mt-1 leading-relaxed">
              Your paperwork is complete.
              {profile?.approved
                ? ' Your account is approved.'
                : ' Approval by our team is the final step before job assignments begin — we review completed setups in the order they finish.'}
            </p>
          </div>
        </div>
      </div>
    );
  }

  const pct = Math.round((checklist.doneCount / checklist.totalCount) * 100);
  return (
    <div className="bg-black/60 backdrop-blur border border-emerald-500/25 rounded-2xl p-5 sm:p-6">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <h3 className="text-lg font-bold text-emerald-300 flex items-center gap-2">
          <ClipboardCheck className="w-5 h-5 text-emerald-400" />
          Finish your setup
        </h3>
        <span className="text-sm font-medium text-emerald-200/80">
          {checklist.doneCount} of {checklist.totalCount} complete
        </span>
      </div>
      <div className="mt-3 h-2 rounded-full bg-emerald-950 overflow-hidden" role="progressbar" aria-valuenow={checklist.doneCount} aria-valuemin={0} aria-valuemax={checklist.totalCount} aria-label="Setup progress">
        <div className="h-full bg-emerald-400 rounded-full transition-all" style={{ width: `${pct}%` }} />
      </div>
      <ul className="mt-4 space-y-2">
        {checklist.items.map((item) => (
          <li
            key={item.key}
            className={`flex items-center gap-3 rounded-xl border px-3 py-2.5 ${
              item.done ? 'border-emerald-500/15 bg-black/30' : 'border-emerald-500/25 bg-black/40'
            }`}
          >
            {item.done ? (
              <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
            ) : (
              <Circle className="w-5 h-5 text-emerald-500/50 shrink-0" />
            )}
            <div className="flex-1 min-w-0">
              <p className={`text-sm font-medium ${item.done ? 'text-emerald-200/60' : 'text-emerald-100'}`}>
                {item.label}
                {item.viaOverride ? (
                  <span className="ml-2 align-middle text-[10px] font-bold tracking-wide uppercase px-1.5 py-0.5 rounded bg-amber-500/20 border border-amber-400/50 text-amber-300">
                    Override
                  </span>
                ) : null}
                {item.done && item.detail ? <span className="text-emerald-300/50 font-normal"> — {item.detail}</span> : null}
              </p>
              {!item.done && item.reason ? (
                <p className="text-xs text-emerald-200/60 mt-0.5 leading-relaxed">{item.reason}</p>
              ) : null}
            </div>
            {!item.done && (
              <Link
                to={item.href}
                className="shrink-0 inline-flex items-center gap-1 min-h-[44px] px-3 rounded-lg bg-emerald-500/20 border border-emerald-500/50 text-emerald-200 text-sm font-medium hover:bg-emerald-500/30"
              >
                Complete
                <ArrowRight className="w-4 h-4" />
              </Link>
            )}
            {item.done && item.viaOverride && (
              <Link
                to={item.href}
                className="shrink-0 inline-flex items-center gap-1 min-h-[44px] px-3 rounded-lg bg-amber-500/15 border border-amber-400/50 text-amber-200 text-sm font-medium hover:bg-amber-500/25"
              >
                Finish Stripe setup
                <ArrowRight className="w-4 h-4" />
              </Link>
            )}
          </li>
        ))}
      </ul>
      <p className="text-xs text-emerald-200/50 mt-4 leading-relaxed">
        Completing every step finishes your paperwork. Account approval by our team is a separate final step.
      </p>
    </div>
  );
}

export default OnboardingChecklistCard;
