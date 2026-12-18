import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import {
  capturePendingReferralCode,
  claimFirstTimerOffer,
  claimPendingReferralAttribution,
  readPendingReferralCode,
} from '@/lib/referralRewards';

/**
 * Captures ?ref= as soon as it appears and claims it once a client session
 * exists. This covers email/password signup, email confirmation followed by
 * login, and OAuth returning to the app with the code still in local storage.
 * Also saves the 300 point first-timer offer for every new client session,
 * referred or not, before their first qualifying service.
 */
export function ReferralAttributionClaimer() {
  const location = useLocation();
  const { user, role, roleResolved } = useAuth();
  const attemptedForRef = useRef<string | null>(null);
  const attemptedFirstTimerForRef = useRef<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    capturePendingReferralCode(params.get('ref'));
  }, [location.search]);

  useEffect(() => {
    if (!user || !roleResolved || role !== 'client') return;
    if (attemptedFirstTimerForRef.current !== user.id) {
      attemptedFirstTimerForRef.current = user.id;
      void claimFirstTimerOffer().then((result) => {
        if (!result) {
          // Migration may not be deployed yet; allow a later navigation retry.
          attemptedFirstTimerForRef.current = null;
        }
      });
    }
    const code =
      readPendingReferralCode() ||
      (typeof user.user_metadata?.referral_code === 'string'
        ? user.user_metadata.referral_code
        : null);
    if (!code) return;

    const attemptKey = `${user.id}:${code}`;
    if (attemptedForRef.current === attemptKey) return;
    attemptedForRef.current = attemptKey;

    void claimPendingReferralAttribution(code).then((result) => {
      if (!result) {
        // Migration may not be deployed yet; allow a later navigation retry.
        attemptedForRef.current = null;
      }
    });
  }, [user, role, roleResolved]);

  return null;
}

export default ReferralAttributionClaimer;
