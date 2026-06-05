/**
 * Unit tests for the antigüedad exclusion threshold helper (ADR-004).
 *
 * `isExcludedTenure` is the single source of truth for the `< 3 months`
 * rule, shared by the server action (which writes the excluded assessment
 * and redirects) and the client chat (which decides to submit via a
 * navigating form rather than a fire-and-forget fetch).
 */

import { describe, it, expect } from 'vitest';
import { TENURE_EXCLUSION_THRESHOLD_MONTHS, isExcludedTenure } from '$lib/types';

describe('isExcludedTenure (ADR-004 threshold)', () => {
  it('threshold constant is 3 months', () => {
    expect(TENURE_EXCLUSION_THRESHOLD_MONTHS).toBe(3);
  });

  it('excludes tenure of 0 months', () => {
    expect(isExcludedTenure(0)).toBe(true);
  });

  it('excludes tenure of 1 month', () => {
    expect(isExcludedTenure(1)).toBe(true);
  });

  it('excludes tenure of 2 months (the reported bug input)', () => {
    expect(isExcludedTenure(2)).toBe(true);
  });

  it('does NOT exclude tenure of exactly 3 months (strict <)', () => {
    expect(isExcludedTenure(3)).toBe(false);
  });

  it('does NOT exclude tenure of 4 months', () => {
    expect(isExcludedTenure(4)).toBe(false);
  });

  it('does NOT exclude long tenure', () => {
    expect(isExcludedTenure(120)).toBe(false);
  });
});
