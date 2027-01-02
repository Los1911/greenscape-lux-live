import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import {
  capturePendingReferralCode,
  claimFirstTimerOffer,
  claimPendingReferralAttribution,
  readPendingReferralCode,
} from '@/lib/referralRewards';
import {
  capturePendingImportCode,
  claimPendingImportAttribution,
  readPendingImportCode,
} from '@/lib/clientSource';

/**
 * Captures ?ref= as soon as it appears and claims it once a client session
 * exists. This covers email/password signup, email confirmation followed by
 * login, and OAuth returning to the app with the code still in local storage.
 * Also saves the 300 point first-timer offer for every new client session,
 * referred or not, before their first qualifying service.
 *
 * Import links (?import=) run first (Carlos, Jan 2, 2027): when the server
 * decides the signup is an import from an operator frozen list, no referral
 * attribution and no first timer offer are claimed at all. When the import
 * claim finds no matching entry, the ordinary referral and first timer
 * flow below continues untouched.
 */
export function ReferralAttributionClaimer() {
  const location = useLocation();
  const { user, role, roleResolved } = useAuth();
  const attemptedForRef = useRef<string | null>(null);
  const attemptedFirstTimerForRef = useRef<string | null>(null);
  const attemptedImportForRef = useRef<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    capturePendingReferralCode(params.get('ref'));
    capturePendingImportCode(params.get('import'));
  }, [location.search]);

  useEffect(() => {
    if (!user || !roleResolved || role !== 'client') return;

    const run = async () => {
      // Import claim first: an import decision must land before any
      // rewards claim can create rows for this signup.
      const importCode = readPendingImportCode();
      if (importCode && attemptedImportForRef.current !== user.id) {
        attemptedImportForRef.current = user.id;
        const importResult = await claimPendingImportAttribution(importCode);
        if (!importResult) {
          // Migration may not be deployed yet; allow a later retry and
          // fall through to the ordinary flow for this pass.
          attemptedImportForRef.current = null;
        } else if (
          importResult.status === 'imported' ||
          (importResult.status === 'already_decided' && importResult.source === 'import')
        ) {
          // Rule 3: import signups generate no referral rewards.
          return;
        }
      }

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
    };

    void run();
  }, [user, role, roleResolved]);

  return null;
}

export default ReferralAttributionClaimer;
