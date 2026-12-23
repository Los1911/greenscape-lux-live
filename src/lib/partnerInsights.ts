export interface PartnerRequestLike {
  id: string;
  property?: string | null;
  service?: string | null;
  status?: string | null;
  created_at?: string | null;
  quoted_amount?: number | string | null;
  approved_at?: string | null;
  scheduled_at?: string | null;
  completed_at?: string | null;
  proof_before_url?: string | null;
  proof_after_url?: string | null;
  is_recurring?: boolean | null;
  next_service_at?: string | null;
}

export interface PartnerInsights {
  propertiesCount: number;
  openRequests: number;
  completedRequests: number;
  spend: number;
  spendBasisCount: number;
  averageTurnaroundDays: number | null;
  proofPhotoCount: number;
  proofCompleteCount: number;
  repeatPropertyCount: number;
  recurringCount: number;
  trashOutRequests: number;
  trashOutCompleted: number;
  zipDensity: Array<{ zip: string; properties: number; requests: number }>;
  nextServiceAt: string | null;
  seasonalNextService: string;
}

const OPEN = new Set(['new', 'reviewing', 'quoted', 'approved', 'scheduled']);
const normProperty = (v?: string | null) => (v || '').trim().toLowerCase().replace(/\s+/g, ' ');
export const extractZip = (v?: string | null) => (v || '').match(/\b(2[0-9]{4})\b/)?.[1] || null;

function seasonalSuggestion(requests: PartnerRequestLike[], now: Date): string {
  const future = requests
    .map((r) => r.next_service_at)
    .filter(Boolean)
    .map((v) => new Date(v as string))
    .filter((d) => !Number.isNaN(d.getTime()) && d >= now)
    .sort((a, b) => a.getTime() - b.getTime())[0];
  if (future) return `Next service scheduled for ${future.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}.`;
  const completed = requests.filter((r) => r.status === 'completed');
  if (!completed.length) return 'No next service yet. Seasonal guidance appears after a completed service or a scheduled next visit.';
  const month = now.getMonth();
  if (month >= 2 && month <= 4) return 'Seasonal next step: mulch, hedge shaping, and listing-photo curb appeal before peak spring showings.';
  if (month >= 5 && month <= 7) return 'Seasonal next step: recurring lawn care and hedge touch-ups to keep listings and rentals photo-ready.';
  if (month >= 8 && month <= 10) return 'Seasonal next step: leaf cleanup, mulch refresh, and turnover curb appeal before holiday photos.';
  return 'Seasonal next step: leaf and branch cleanup, then a spring mulch and hedge plan for upcoming listings.';
}

export function buildPartnerInsights(allRequests: PartnerRequestLike[] = [], now = new Date()): PartnerInsights {
  // Closed/removed requests are history, not book of business: they must not
  // inflate property counts, ZIP density, spend, proof, or recurring metrics.
  const requests = allRequests.filter((r) => !['closed', 'removed'].includes((r.status || '').toLowerCase()));
  const properties = new Map<string, PartnerRequestLike[]>();
  for (const r of requests) {
    const key = normProperty(r.property);
    if (!key) continue;
    properties.set(key, [...(properties.get(key) || []), r]);
  }
  const completed = requests.filter((r) => r.status === 'completed');
  const spendRows = completed.filter((r) => Number(r.quoted_amount) > 0);
  const turnaround = completed
    .map((r) => {
      if (!r.created_at || !r.completed_at) return null;
      const days = (new Date(r.completed_at).getTime() - new Date(r.created_at).getTime()) / 86400000;
      return Number.isFinite(days) && days >= 0 ? days : null;
    })
    .filter((v): v is number => v !== null);
  const zipMap = new Map<string, { properties: Set<string>; requests: number }>();
  for (const r of requests) {
    const zip = extractZip(r.property);
    if (!zip) continue;
    const row = zipMap.get(zip) || { properties: new Set<string>(), requests: 0 };
    row.properties.add(normProperty(r.property));
    row.requests += 1;
    zipMap.set(zip, row);
  }
  const next = requests
    .map((r) => r.next_service_at)
    .filter(Boolean)
    .map((v) => new Date(v as string))
    .filter((d) => !Number.isNaN(d.getTime()) && d >= now)
    .sort((a, b) => a.getTime() - b.getTime())[0];

  return {
    propertiesCount: properties.size,
    openRequests: requests.filter((r) => OPEN.has(r.status || 'new')).length,
    completedRequests: completed.length,
    spend: spendRows.reduce((sum, r) => sum + Number(r.quoted_amount), 0),
    spendBasisCount: spendRows.length,
    averageTurnaroundDays: turnaround.length ? turnaround.reduce((a, b) => a + b, 0) / turnaround.length : null,
    proofPhotoCount: requests.reduce((n, r) => n + (r.proof_before_url ? 1 : 0) + (r.proof_after_url ? 1 : 0), 0),
    proofCompleteCount: requests.filter((r) => r.proof_before_url && r.proof_after_url).length,
    repeatPropertyCount: [...properties.values()].filter((rows) => rows.filter((r) => r.status === 'completed').length > 1).length,
    recurringCount: requests.filter((r) => r.is_recurring).length,
    trashOutRequests: requests.filter((r) => /trash|cleanout|curb appeal reset|vacant/i.test(r.service || '')).length,
    trashOutCompleted: completed.filter((r) => /trash|cleanout|curb appeal reset|vacant/i.test(r.service || '')).length,
    zipDensity: [...zipMap.entries()]
      .map(([zip, v]) => ({ zip, properties: v.properties.size, requests: v.requests }))
      .sort((a, b) => b.properties - a.properties || b.requests - a.requests),
    nextServiceAt: next ? next.toISOString() : null,
    seasonalNextService: seasonalSuggestion(requests, now),
  };
}
