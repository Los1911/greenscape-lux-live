import React from 'react';
import { RewardsPanel } from '@/components/client/RewardsPanel';

/**
 * Legacy Business Automation entry point. The old random-code/$50 UI was
 * replaced by GreenScape Rewards V1. Program-wide totals live in the admin
 * dashboard Referral Overview; this screen shows the signed-in user's own
 * stable code, progress, offers, and ledger.
 */
export const ReferralProgram: React.FC = () => <RewardsPanel />;

export default ReferralProgram;
