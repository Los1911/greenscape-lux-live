import { describe, expect, it } from "vitest";
import {
  benchCapacityFor,
  capacityJobTrade,
  capacityMarketForZip,
  capacityStatusLabel,
  isBenchOperator,
  isOfferable,
  jobCountsAsCommitted,
  planPromotions,
  sellableLine,
  splitIntakeByLine,
  summarizeCapacityBucket,
  type CapacityJob,
  type CapacityOperator,
} from "./capacityGate";

const op = (
  overrides: Partial<CapacityOperator> = {},
): CapacityOperator => ({
  trades: ["lawn_care"],
  serviceZipCodes: "29201",
  weeklyCapacity: 10,
  dispatchBlockers: [],
  ...overrides,
});

const job = (overrides: Partial<CapacityJob> = {}): CapacityJob => ({
  id: "job-1",
  status: "available",
  propertyZip: "29201",
  serviceName: "TEST lawn cut",
  createdAt: "2027-01-02T10:00:00Z",
  hasOpenOffer: false,
  ...overrides,
});

describe("capacity gate cap math", () => {
  it("computes the Columbia proof line: bench 30, line 24", () => {
    expect(sellableLine(30)).toBe(24);
  });

  it("rounds the line down, never up", () => {
    expect(sellableLine(31)).toBe(24);
    expect(sellableLine(29)).toBe(23);
    expect(sellableLine(1)).toBe(0);
    expect(sellableLine(0)).toBe(0);
  });

  it("computes the Brad Green record line: bench 50, line 40", () => {
    expect(sellableLine(50)).toBe(40);
  });

  it("derives markets from ZIP prefixes exactly like the plugin", () => {
    expect(capacityMarketForZip("28215")).toBe("Charlotte NC");
    expect(capacityMarketForZip("29201")).toBe("Columbia SC");
    expect(capacityMarketForZip("33401")).toBe("South Florida");
    expect(capacityMarketForZip("90210")).toBe("Unattributed");
    expect(capacityMarketForZip(null)).toBe("Unattributed");
  });

  it("derives trade from the explicit field, then keywords, then the lawn default", () => {
    expect(capacityJobTrade("trash_out", "lawn cut")).toBe("trash_out");
    expect(capacityJobTrade(null, "Trash out cleanout")).toBe("trash_out");
    expect(capacityJobTrade(null, "Tree trimming")).toBe("tree_care");
    expect(capacityJobTrade(null, "Lawn cut")).toBe("lawn_care");
    expect(capacityJobTrade(null, null)).toBe("lawn_care");
  });
});

describe("capacity gate bench derivation", () => {
  it("sums weekly capacity over bench operators for the market and trade", () => {
    const bench = benchCapacityFor([op(), op(), op()], "Columbia SC", "lawn_care");
    expect(bench).toEqual({ operatorCount: 3, benchCapacity: 30 });
  });

  it("keeps a fully loaded operator on the bench", () => {
    const loaded = op({ dispatchBlockers: ["weekly capacity full"] });
    expect(isBenchOperator(loaded)).toBe(true);
    expect(benchCapacityFor([loaded], "Columbia SC", "lawn_care")).toEqual({
      operatorCount: 1,
      benchCapacity: 10,
    });
  });

  it("excludes operators with any other blocker, word for word", () => {
    const blocked = op({
      dispatchBlockers: ["weekly capacity full", "insurance not on file"],
    });
    expect(isBenchOperator(blocked)).toBe(false);
    expect(
      benchCapacityFor([blocked], "Columbia SC", "lawn_care").benchCapacity,
    ).toBe(0);
  });

  it("never leaks one market or trade into another", () => {
    const charlotte = op({ serviceZipCodes: "28215" });
    const trash = op({ trades: ["trash_out"] });
    expect(
      benchCapacityFor([charlotte, trash], "Columbia SC", "lawn_care"),
    ).toEqual({ operatorCount: 0, benchCapacity: 0 });
    expect(
      benchCapacityFor([charlotte], "Charlotte NC", "lawn_care").benchCapacity,
    ).toBe(10);
  });
});

describe("capacity gate counting rule", () => {
  it("counts available pool jobs, open offers, and accepted work", () => {
    expect(jobCountsAsCommitted(job({ status: "available" }))).toBe(true);
    expect(
      jobCountsAsCommitted(job({ status: "pending", hasOpenOffer: true })),
    ).toBe(true);
    expect(jobCountsAsCommitted(job({ status: "assigned" }))).toBe(true);
    expect(jobCountsAsCommitted(job({ status: "in_progress" }))).toBe(true);
  });

  it("never counts waitlisted, cancelled, or completed jobs", () => {
    expect(
      jobCountsAsCommitted(job({ status: "waitlisted", hasOpenOffer: true })),
    ).toBe(false);
    expect(jobCountsAsCommitted(job({ status: "cancelled" }))).toBe(false);
    expect(jobCountsAsCommitted(job({ status: "completed" }))).toBe(false);
  });

  it("summarizes the proof bucket at the line with overflow waiting", () => {
    const jobs: CapacityJob[] = [
      ...Array.from({ length: 24 }, (_, i) =>
        job({ id: `j-${i}`, status: "assigned" }),
      ),
      ...Array.from({ length: 6 }, (_, i) =>
        job({ id: `w-${i}`, status: "waitlisted" }),
      ),
    ];
    const bucket = summarizeCapacityBucket(
      [op(), op(), op()],
      jobs,
      "Columbia SC",
      "lawn_care",
    );
    expect(bucket.benchCapacity).toBe(30);
    expect(bucket.sellableLine).toBe(24);
    expect(bucket.committedCount).toBe(24);
    expect(bucket.waitlistDepth).toBe(6);
    expect(bucket.overLine).toBe(false);
  });
});

describe("capacity gate intake, promotion, shrink, and override rules", () => {
  const arrivals: CapacityJob[] = Array.from({ length: 30 }, (_, i) =>
    job({
      id: `job-${String(i + 1).padStart(2, "0")}`,
      createdAt: `2027-01-02T10:${String(i).padStart(2, "0")}:00Z`,
    }),
  );

  it("splits 30 intakes at the line of 24, waitlisting the last 6 in arrival order", () => {
    const { offerable, waitlisted } = splitIntakeByLine(arrivals, 24, 0);
    expect(offerable).toHaveLength(24);
    expect(waitlisted.map((entry) => entry.id)).toEqual([
      "job-25",
      "job-26",
      "job-27",
      "job-28",
      "job-29",
      "job-30",
    ]);
  });

  it("promotes the oldest waitlisted job first when one slot frees", () => {
    const waitlisted = arrivals
      .slice(24)
      .map((entry) => ({ ...entry, status: "waitlisted" }));
    const promoted = planPromotions(waitlisted, 23, 24);
    expect(promoted.map((entry) => entry.id)).toEqual(["job-25"]);
  });

  it("promotes nobody while committed work stands at or past the line", () => {
    const waitlisted = arrivals
      .slice(24)
      .map((entry) => ({ ...entry, status: "waitlisted" }));
    expect(planPromotions(waitlisted, 24, 24)).toEqual([]);
    expect(planPromotions(waitlisted, 30, 24)).toEqual([]);
  });

  it("never offers a waitlisted job, even with room claimed elsewhere", () => {
    const waiting = job({ id: "job-25", status: "waitlisted" });
    expect(isOfferable(waiting, arrivals, 24)).toBe(false);
  });

  it("holds new offers past a shrunken line while earlier jobs stand", () => {
    const counted = arrivals.slice(0, 24);
    const lastIn = counted[23];
    const firstHeld = arrivals[24];
    expect(isOfferable(lastIn, counted, 16)).toBe(false);
    expect(isOfferable(counted[15], counted, 16)).toBe(true);
    expect(isOfferable(firstHeld, arrivals, 16)).toBe(false);
  });

  it("lets a recorded admin override offer one job past the line", () => {
    const overridden = {
      ...arrivals[29],
      capacityOverrideAt: "2027-01-02T12:00:00Z",
    };
    expect(isOfferable(overridden, arrivals, 24)).toBe(true);
    expect(isOfferable(arrivals[29], arrivals, 24)).toBe(false);
  });

  it("labels the waitlisted state for the client view", () => {
    expect(capacityStatusLabel("waitlisted")).toBe("Waitlisted");
    expect(capacityStatusLabel("available")).toBe("available");
  });
});
