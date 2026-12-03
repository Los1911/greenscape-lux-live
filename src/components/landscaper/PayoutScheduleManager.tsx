import { AlertTriangle, Clock } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

/**
 * Automatic payout scheduling is intentionally unavailable until its worker
 * settings, server processor, and payout calculations are verified together.
 * Keep this page informational so it cannot save an unserviced schedule.
 */
export default function PayoutScheduleManager() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Payout settings</CardTitle>
        <CardDescription>
          Payouts are reviewed and released through the admin payout workflow.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="flex items-start gap-3 rounded-lg border p-4">
          <Clock className="mt-0.5 h-5 w-5 text-muted-foreground" />
          <div>
            <p className="font-medium">Automatic scheduling is not active</p>
            <p className="mt-1 text-sm text-muted-foreground">
              A payout date or frequency is not currently promised. Approved job
              amounts are released after review.
            </p>
          </div>
        </div>
        <div className="mt-4 flex items-start gap-3 rounded-lg border border-amber-500/30 bg-amber-500/5 p-4">
          <AlertTriangle className="mt-0.5 h-5 w-5 text-amber-600" />
          <p className="text-sm text-muted-foreground">
            Payout rate details are still being reconciled against the approved
            GreenScape Lux policy. The app will show the payout amount recorded
            for each job; it will not create a schedule or initiate a transfer here.
          </p>
        </div>
      </CardContent>
    </Card>
  );
}
