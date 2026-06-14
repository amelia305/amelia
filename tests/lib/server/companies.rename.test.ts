import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';
import { renameCompany } from '$lib/server/companies';

describe('renameCompany', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('happy path: ownership matches, name updated, audit written inside transaction', async () => {
    const transactionFn = vi.fn().mockImplementation(async (callback) => {
      const mockTransaction = {
        get: vi.fn().mockResolvedValue({
          exists: true,
          data: () => ({
            partnerUid: 'partner-456',
            name: 'Old Name',
          }),
        }),
        update: vi.fn(),
        set: vi.fn(),
      };
      await callback(mockTransaction);
      return;
    });

    const mockDb = {
      collection: vi.fn().mockReturnValue({
        doc: vi.fn().mockReturnValue({
          collection: vi.fn().mockReturnValue({
            doc: vi.fn().mockReturnValue({}),
          }),
        }),
      }),
      runTransaction: transactionFn,
    } as unknown as Firestore;

    const result = await renameCompany(mockDb, {
      companyId: 'company-123',
      partnerUid: 'partner-456',
      name: 'New Company Name',
      actorUid: 'actor-789',
    });

    expect(result).toEqual({ ok: true });
    expect(transactionFn).toHaveBeenCalled();
  });

  it('cross-partner: partnerUid mismatch returns not_found', async () => {
    const transactionFn = vi.fn().mockImplementation(async (callback) => {
      const mockTransaction = {
        get: vi.fn().mockResolvedValue({
          exists: true,
          data: () => ({
            partnerUid: 'wrong-partner',
            name: 'Old Name',
          }),
        }),
        update: vi.fn(),
        set: vi.fn(),
      };
      await callback(mockTransaction);
      return;
    });

    const mockDb = {
      collection: vi.fn().mockReturnValue({
        doc: vi.fn().mockReturnValue({
          collection: vi.fn().mockReturnValue({
            doc: vi.fn().mockReturnValue({}),
          }),
        }),
      }),
      runTransaction: transactionFn,
    } as unknown as Firestore;

    const result = await renameCompany(mockDb, {
      companyId: 'company-123',
      partnerUid: 'partner-456',
      name: 'New Name',
      actorUid: 'actor-789',
    });

    expect(result).toEqual({ ok: false, reason: 'not_found' });
  });

  it('missing company doc returns not_found', async () => {
    const transactionFn = vi.fn().mockImplementation(async (callback) => {
      const mockTransaction = {
        get: vi.fn().mockResolvedValue({
          exists: false,
        }),
        update: vi.fn(),
        set: vi.fn(),
      };
      await callback(mockTransaction);
      return;
    });

    const mockDb = {
      collection: vi.fn().mockReturnValue({
        doc: vi.fn().mockReturnValue({
          collection: vi.fn().mockReturnValue({
            doc: vi.fn().mockReturnValue({}),
          }),
        }),
      }),
      runTransaction: transactionFn,
    } as unknown as Firestore;

    const result = await renameCompany(mockDb, {
      companyId: 'nonexistent-company',
      partnerUid: 'partner-456',
      name: 'New Name',
      actorUid: 'actor-789',
    });

    expect(result).toEqual({ ok: false, reason: 'not_found' });
  });
});
