/**
 * ============================================================================
 * CAPACITY GATE — 80 PERCENT BENCH CAPACITY ENFORCEMENT (Jan 2, 2027)
 * ============================================================================
 *
 * Migration: supabase/migrations/20270102_capacity_gate.sql
 * Design: build-step1/CAPACITY_GATE_DESIGN.md
 *
 * This module is the TypeScript mirror of the pure capacity math in
 * the migration, in the same way jobOffers.ts mirrors the offer clock
 * TTL. The database functions are the enforcement; this mirror exists
 * so the app can show the same numbers the gate will act on, and so
 * the math is unit testable without a database.
 *
 * Rules mirrored, one to one with the SQL:
 *   - Market comes from the property ZIP prefix table the ops plugin
 *     uses (gsl_capacity_market_for_zip).
 *   - Trade comes from an explicit trade when present, then from
 *     service name keywords, then the lawn_care default
 *     (gsl_capacity_job_trade).
 *   - Bench capacity sums weekly capacity over bench operators. An
 *     operator is on the bench when the dispatch blocker list is
 *     empty once the weekly capacity full entry is set aside, so a
 *     fully loaded market never reads as a bench of zero
 *     (gsl_capacity_bench).
 *   - The sellable line is 80 percent of bench capacity, rounded
 *     down, in integer arithmetic (gsl_capacity_sellable_line).
 *   - A job counts as committed when it holds an outstanding offer,
 *     is accepted or in flight, or sits in the available pool.
 *     Waitlisted, cancelled, and completed jobs never count
 *     (gsl_capacity_committed).
 *   - Arrival rank orders counted jobs by created_at, then id, and
 *     the waitlist promotes in that same order
 *     (gsl_capacity_job_rank, gsl_capacity_promote_waitlisted).
 */

export const CAPACITY_SELLABLE_PERCENT = 80;

export function capacityMarketForZip(zip: string | null | undefined): string {
  const value = (zip ?? "").trim();
  if (value.startsWith("282")) return "Charlotte NC";
  if (value.startsWith("292")) return "Columbia SC";
  if (["330", "331", "332", "333", "334"].includes(value.slice(0, 3))) {
    return "South Florida";
  }
  return "Unattributed";
}

export function capacityJobTrade(
  trade: string | null | undefined,
  serviceName: string | null | undefined,
): string {
  const explicit = (trade ?? "").trim().toLowerCase();
  if (explicit) return explicit;
  const name = (serviceName ?? "").toLowerCase();
  if (name.includes("trash")) return "trash_out";
  if (name.includes("tree")) return "tree_care";
  return "lawn_care";
}

export function sellableLine(benchCapacity: number): number {
  const bench = Math.max(Math.trunc(benchCapacity) || 0, 0);
  return Math.floor((bench * CAPACITY_SELLABLE_PERCENT) / 100);
}

export interface CapacityOperator {
  trades: string[];
  serviceZipCodes: string;
  weeklyCapacity: number | null | undefined;
  dispatchBlockers: string[];
}

/** Bench membership for one operator, mirroring gsl_capacity_bench. */
export function isBenchOperator(op: CapacityOperator): boolean {
  return op.dispatchBlockers.every(
    (blocker) => blocker === "weekly capacity full",
  );
}

export function benchCapacityFor(
  operators: CapacityOperator[],
  market: string,
  trade: string,
): { operatorCount: number; benchCapacity: number } {
  let operatorCount = 0;
  let benchCapacity = 0;
  for (const op of operators) {
    if (!op.trades.some((t) => t.toLowerCase() === trade.toLowerCase())) {
      continue;
    }
    const zips = op.serviceZipCodes.match(/\d{5}/g) ?? [];
    if (!zips.some((zip) => capacityMarketForZip(zip) === market)) continue;
    if (!isBenchOperator(op)) continue;
    operatorCount += 1;
    benchCapacity += op.weeklyCapacity ?? 0;
  }
  return { operatorCount, benchCapacity };
}

export interface CapacityJob {
  id: string;
  status: string;
  propertyZip: string | null | undefined;
  serviceName: string | null | undefined;
  trade?: string | null | undefined;
  createdAt: string;
  hasOpenOffer: boolean;
  capacityOverrideAt?: string | null | undefined;
}

const COMMITTED_JOB_STATUSES = new Set([
  "available",
  "assigned",
  "scheduled",
  "active",
  "in_progress",
  "blocked",
]);

export function jobCountsAsCommitted(job: CapacityJob): boolean {
  if (job.status === "waitlisted") return false;
  return COMMITTED_JOB_STATUSES.has(job.status) || job.hasOpenOffer;
}

export interface CapacityBucket {
  market: string;
  trade: string;
  benchOperators: number;
  benchCapacity: number;
  sellableLine: number;
  committedCount: number;
  waitlistDepth: number;
  overLine: boolean;
}

function compareArrival(a: CapacityJob, b: CapacityJob): number {
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export function summarizeCapacityBucket(
  operators: CapacityOperator[],
  jobs: CapacityJob[],
  market: string,
  trade: string,
): CapacityBucket {
  const bench = benchCapacityFor(operators, market, trade);
  const line = sellableLine(bench.benchCapacity);
  const inBucket = jobs.filter(
    (job) =>
      capacityMarketForZip(job.propertyZip) === market &&
      capacityJobTrade(job.trade, job.serviceName) === trade,
  );
  const committedCount = inBucket.filter(jobCountsAsCommitted).length;
  const waitlistDepth = inBucket.filter(
    (job) => job.status === "waitlisted",
  ).length;
  return {
    market,
    trade,
    benchOperators: bench.operatorCount,
    benchCapacity: bench.benchCapacity,
    sellableLine: line,
    committedCount,
    waitlistDepth,
    overLine: committedCount > line,
  };
}

/**
 * Intake split for a fresh arrival ordered list, mirroring the intake
 * trigger: arrivals at or under the line stay available, the rest
 * waitlist in arrival order.
 */
export function splitIntakeByLine<T extends CapacityJob>(
  arrivals: T[],
  line: number,
  alreadyCommitted: number,
): { offerable: T[]; waitlisted: T[] } {
  const ordered = [...arrivals].sort(compareArrival);
  const offerable: T[] = [];
  const waitlisted: T[] = [];
  ordered.forEach((job, index) => {
    if (alreadyCommitted + index + 1 <= line) offerable.push(job);
    else waitlisted.push(job);
  });
  return { offerable, waitlisted };
}

/**
 * Promotion plan, mirroring gsl_capacity_promote_waitlisted: oldest
 * waitlisted jobs move first, one slot each, never past the line.
 */
export function planPromotions<T extends CapacityJob>(
  waitlisted: T[],
  committedCount: number,
  line: number,
): T[] {
  const room = Math.max(line - committedCount, 0);
  return [...waitlisted].sort(compareArrival).slice(0, room);
}

/**
 * Offer gate for one job, mirroring the gate block in gsl_offer_job.
 * A waitlisted job is never offerable. Any other job is offerable
 * when its arrival rank is at or under the line, or when it carries
 * a recorded admin override. Jobs already counted keep standing when
 * the bench shrinks; the rank rule only holds new offers.
 */
export function isOfferable(
  job: CapacityJob,
  countedJobsInBucket: CapacityJob[],
  line: number,
): boolean {
  if (job.status === "waitlisted") return false;
  if (job.capacityOverrideAt) return true;
  const counted = countedJobsInBucket
    .filter(jobCountsAsCommitted)
    .sort(compareArrival);
  const rank = counted.findIndex((entry) => entry.id === job.id) + 1;
  if (rank === 0) return true;
  return rank <= line;
}

/** Client visible label for the waitlisted state. */
export function capacityStatusLabel(status: string): string {
  if (status === "waitlisted") return "Waitlisted";
  return status;
}
