import { describe, it, expect } from 'vitest';
import {
  analyzeAndOptimizeRoute,
  optimizeRoute2Opt,
  hasValidCoordinates,
  pointsMissingCoordinates,
  RouteOptimizationError,
  RoutePoint,
} from '../utils/advancedRouteOptimization';

const pt = (id: string, latitude: any, longitude: any): RoutePoint => ({
  id,
  latitude,
  longitude,
  address: `${id} address`,
  name: `Job ${id}`,
  duration: 60,
});

const charlotteA = pt('a', 35.2271, -80.8431);
const charlotteB = pt('b', 35.2413, -80.761);
const charlotteC = pt('c', 35.1096, -80.6774);

describe('hasValidCoordinates', () => {
  it('accepts real Charlotte coordinates', () => {
    expect(hasValidCoordinates(charlotteA)).toBe(true);
  });
  it('rejects null / undefined / NaN', () => {
    expect(hasValidCoordinates({ latitude: null, longitude: -80.8 })).toBe(false);
    expect(hasValidCoordinates({ latitude: undefined, longitude: -80.8 })).toBe(false);
    expect(hasValidCoordinates({ latitude: NaN, longitude: -80.8 })).toBe(false);
    expect(hasValidCoordinates({ latitude: 35.2, longitude: null })).toBe(false);
  });
  it('rejects the 0,0 sentinel (ocean off West Africa)', () => {
    expect(hasValidCoordinates({ latitude: 0, longitude: 0 })).toBe(false);
  });
  it('rejects out-of-range values and non-numbers', () => {
    expect(hasValidCoordinates({ latitude: 91, longitude: 0.5 })).toBe(false);
    expect(hasValidCoordinates({ latitude: 35, longitude: -181 })).toBe(false);
    expect(hasValidCoordinates({ latitude: '35.2' as any, longitude: -80.8 })).toBe(false);
  });
});

describe('route optimizer guard (Dec 26, 2026)', () => {
  it('pointsMissingCoordinates lists only the invalid points', () => {
    const missing = pointsMissingCoordinates([charlotteA, pt('x', null, null), charlotteB, pt('y', 0, 0)]);
    expect(missing.map((p) => p.id)).toEqual(['x', 'y']);
  });

  it('analyzeAndOptimizeRoute refuses when any job lacks coordinates', () => {
    expect(() => analyzeAndOptimizeRoute([charlotteA, pt('x', null, null), charlotteB])).toThrow(
      RouteOptimizationError
    );
    expect(() => analyzeAndOptimizeRoute([charlotteA, pt('x', null, null), charlotteB])).toThrow(
      /missing coordinates/
    );
  });

  it('analyzeAndOptimizeRoute refuses the old 0,0 fallback case', () => {
    // This is the exact pre-guard behavior: a job with no stored coords
    // was mapped to 0,0 and "optimized". It must now throw instead.
    expect(() => analyzeAndOptimizeRoute([charlotteA, pt('z', 0, 0)])).toThrow(RouteOptimizationError);
  });

  it('optimizeRoute2Opt refuses invalid points too', () => {
    expect(() => optimizeRoute2Opt([charlotteA, charlotteB, pt('x', undefined, undefined)])).toThrow(
      RouteOptimizationError
    );
  });

  it('optimizes normally when every job has valid coordinates', () => {
    const result = analyzeAndOptimizeRoute([charlotteA, charlotteC, charlotteB]);
    expect(result.optimizedRoute).toHaveLength(3);
    expect(result.optimizedDistance).toBeGreaterThan(0);
    expect(result.optimizedDistance).toBeLessThanOrEqual(result.originalDistance + 1e-9);
    expect(result.distanceSaved).toBeGreaterThanOrEqual(0);
  });

  it('refuses an invalid explicit start location', () => {
    expect(() =>
      analyzeAndOptimizeRoute([charlotteA, charlotteB], { latitude: 0, longitude: 0 })
    ).toThrow(/start location/);
  });
});
