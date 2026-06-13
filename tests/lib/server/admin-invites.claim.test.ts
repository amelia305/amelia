import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readClaimableInvite, claimAdminInvite, type AuthLike } from '$lib/server/admin-invites';

vi.mock('$lib/server/firebase');

// Helper to create complete mock invite document
function createMockInvite(overrides: any = {}) {
  return {
    status: 'pending',
    companyId: 'comp1',
    companyName: 'Test Co',
    email: 'admin@example.com',
    createdAt: { toDate: () => new Date() },
    expiresAt: { toDate: () => new Date(Date.now() + 86400000) },
    createdBy: 'uid1',
    claimedAt: null,
    claimedByUid: null,
    lastSentAt: null,
    lastSendStatus: null,
    sendCount: 0,
    ...overrides,
  };
}

describe('readClaimableInvite', () => {
  let mockDb: any;
  let mockInviteRef: any;
  let mockCompanyRef: any;

  beforeEach(() => {
    mockInviteRef = {
      get: vi.fn(),
      update: vi.fn(),
    };

    mockCompanyRef = {
      get: vi.fn(),
    };

    mockDb = {
      collection: vi.fn((collectionName: string) => {
        if (collectionName === 'adminInvites') {
          return { doc: vi.fn(() => mockInviteRef) };
        }
        if (collectionName === 'companies') {
          return { doc: vi.fn(() => mockCompanyRef) };
        }
      }),
    };
  });

  it('returns not_found when document does not exist', async () => {
    mockInviteRef.get.mockResolvedValue({ exists: false });

    const result = await readClaimableInvite(mockDb, 'token123');

    expect(result).toEqual({ state: 'not_found' });
  });

  it('returns claimed when status is claimed', async () => {
    mockInviteRef.get.mockResolvedValue({
      exists: true,
      data: () => createMockInvite({ status: 'claimed' }),
    });

    const result = await readClaimableInvite(mockDb, 'token123');

    expect(result).toEqual({ state: 'claimed' });
  });

  it('returns claimable with live company name when pending and not expired', async () => {
    const futureDate = new Date(Date.now() + 86400000);
    mockInviteRef.get.mockResolvedValue({
      exists: true,
      data: () => createMockInvite({
        status: 'pending',
        companyName: 'Old Name',
        expiresAt: { toDate: () => futureDate },
      }),
    });

    mockCompanyRef.get.mockResolvedValue({
      data: () => ({ name: 'Updated Name' }),
    });

    const result = await readClaimableInvite(mockDb, 'token123');

    expect(result).toEqual({
      state: 'claimable',
      companyName: 'Updated Name',
      email: 'admin@example.com',
    });
  });

  it('returns expired and flips status when expiresAt is in past', async () => {
    const pastDate = new Date(Date.now() - 86400000);
    mockInviteRef.get.mockResolvedValue({
      exists: true,
      data: () => createMockInvite({
        status: 'pending',
        expiresAt: { toDate: () => pastDate },
      }),
    });

    const result = await readClaimableInvite(mockDb, 'token123');

    expect(result).toEqual({ state: 'expired' });
    expect(mockInviteRef.update).toHaveBeenCalledWith({ status: 'expired' });
  });

  it('returns expired when status is revoked', async () => {
    mockInviteRef.get.mockResolvedValue({
      exists: true,
      data: () => createMockInvite({ status: 'revoked' }),
    });

    const result = await readClaimableInvite(mockDb, 'token123');

    expect(result).toEqual({ state: 'expired' });
  });

  it('treats malformed expiresAt as expired', async () => {
    mockInviteRef.get.mockResolvedValue({
      exists: true,
      data: () => createMockInvite({ expiresAt: null }),
    });

    const result = await readClaimableInvite(mockDb, 'token123');

    expect(result).toEqual({ state: 'expired' });
  });
});

describe('claimAdminInvite', () => {
  let mockDb: any;
  let mockAuth: AuthLike;
  let mockInviteRef: any;
  let mockCompanyRef: any;
  let mockAuditRef: any;
  let mockTransaction: any;
  let verifyIdToken: any;
  let setCustomUserClaims: any;

  beforeEach(() => {
    vi.clearAllMocks();
    mockInviteRef = {
      get: vi.fn(),
    };

    mockCompanyRef = {};
    mockAuditRef = {};

    mockTransaction = {
      get: vi.fn(),
      update: vi.fn(),
      set: vi.fn(),
    };

    mockDb = {
      collection: vi.fn((collectionName: string) => {
        if (collectionName === 'adminInvites') {
          return { doc: vi.fn(() => mockInviteRef) };
        }
        if (collectionName === 'companies') {
          return {
            doc: vi.fn(() => ({
              ...mockCompanyRef,
              collection: vi.fn(() => ({
                doc: vi.fn(() => mockAuditRef),
              })),
            })),
          };
        }
      }),
      runTransaction: vi.fn(),
    };

    verifyIdToken = vi.fn();
    setCustomUserClaims = vi.fn();
    mockAuth = {
      verifyIdToken,
      setCustomUserClaims,
    };
  });

  it('happy path: claims invite and sets custom user claims', async () => {
    const futureDate = new Date(Date.now() + 86400000);
    mockInviteRef.get.mockResolvedValue({
      exists: true,
      data: () => createMockInvite({ status: 'pending', expiresAt: { toDate: () => futureDate } }),
    });

    mockTransaction.get.mockResolvedValue({
      exists: true,
      data: () => createMockInvite({ status: 'pending', expiresAt: { toDate: () => futureDate } }),
    });

    mockDb.runTransaction.mockImplementation(async (cb: any) => {
      return cb(mockTransaction);
    });

    verifyIdToken.mockResolvedValue({
      uid: 'user123',
      email: 'admin@example.com',
      email_verified: true,
      firebase: { sign_in_provider: 'google.com' },
    });

    const result = await claimAdminInvite(
      { db: mockDb, auth: mockAuth },
      { inviteToken: 'token123', idToken: 'idtoken123' }
    );

    expect(result).toEqual({ ok: true });
    expect(mockTransaction.update).toHaveBeenCalled();
    const updateCall = vi.mocked(mockTransaction.update).mock.calls[0];
    expect(updateCall[1]).toHaveProperty('companyAdminUid', 'user123');
    expect(setCustomUserClaims).toHaveBeenCalledWith('user123', {
      role: 'adminEmpresa',
      companyIds: ['comp1'],
    });
  });

  it('returns invalid_token when verifyIdToken throws', async () => {
    verifyIdToken.mockRejectedValue(new Error('Invalid token'));

    const result = await claimAdminInvite(
      { db: mockDb, auth: mockAuth },
      { inviteToken: 'token123', idToken: 'badtoken' }
    );

    expect(result).toEqual({ ok: false, reason: 'invalid_token' });
  });

  it('returns email_unverified when email_verified is false and not Microsoft', async () => {
    verifyIdToken.mockResolvedValue({
      uid: 'user123',
      email: 'admin@example.com',
      email_verified: false,
      firebase: { sign_in_provider: 'google.com' },
    });

    const result = await claimAdminInvite(
      { db: mockDb, auth: mockAuth },
      { inviteToken: 'token123', idToken: 'idtoken123' }
    );

    expect(result).toEqual({ ok: false, reason: 'email_unverified' });
  });

  it('allows email_unverified when sign_in_provider is microsoft.com', async () => {
    const futureDate = new Date(Date.now() + 86400000);
    mockInviteRef.get.mockResolvedValue({
      exists: true,
      data: () => createMockInvite({ status: 'pending', expiresAt: { toDate: () => futureDate } }),
    });

    mockTransaction.get.mockResolvedValue({
      exists: true,
      data: () => createMockInvite({ status: 'pending', expiresAt: { toDate: () => futureDate } }),
    });

    mockDb.runTransaction.mockImplementation(async (cb: any) => {
      return cb(mockTransaction);
    });

    verifyIdToken.mockResolvedValue({
      uid: 'user123',
      email: 'admin@example.com',
      email_verified: false,
      firebase: { sign_in_provider: 'microsoft.com' },
    });

    const result = await claimAdminInvite(
      { db: mockDb, auth: mockAuth },
      { inviteToken: 'token123', idToken: 'idtoken123' }
    );

    expect(result).toEqual({ ok: true });
  });

  it('returns email_mismatch when email does not match (case-insensitive)', async () => {
    mockInviteRef.get.mockResolvedValue({
      exists: true,
      data: () => createMockInvite({ status: 'pending' }),
    });

    verifyIdToken.mockResolvedValue({
      uid: 'user123',
      email: 'different@example.com',
      email_verified: true,
    });

    const result = await claimAdminInvite(
      { db: mockDb, auth: mockAuth },
      { inviteToken: 'token123', idToken: 'idtoken123' }
    );

    expect(result).toEqual({ ok: false, reason: 'email_mismatch' });
  });

  it('handles case-insensitive email matching', async () => {
    const futureDate = new Date(Date.now() + 86400000);
    mockInviteRef.get.mockResolvedValue({
      exists: true,
      data: () => createMockInvite({ status: 'pending', expiresAt: { toDate: () => futureDate } }),
    });

    mockTransaction.get.mockResolvedValue({
      exists: true,
      data: () => createMockInvite({ status: 'pending', expiresAt: { toDate: () => futureDate } }),
    });

    mockDb.runTransaction.mockImplementation(async (cb: any) => {
      return cb(mockTransaction);
    });

    verifyIdToken.mockResolvedValue({
      uid: 'user123',
      email: 'ADMIN@EXAMPLE.COM',
      email_verified: true,
    });

    const result = await claimAdminInvite(
      { db: mockDb, auth: mockAuth },
      { inviteToken: 'token123', idToken: 'idtoken123' }
    );

    expect(result).toEqual({ ok: true });
  });

  it('returns not_found when invite document does not exist', async () => {
    mockInviteRef.get.mockResolvedValue({ exists: false });

    verifyIdToken.mockResolvedValue({
      uid: 'user123',
      email: 'admin@example.com',
      email_verified: true,
    });

    const result = await claimAdminInvite(
      { db: mockDb, auth: mockAuth },
      { inviteToken: 'token123', idToken: 'idtoken123' }
    );

    expect(result).toEqual({ ok: false, reason: 'not_found' });
  });

  it('returns expired when pre-txn read status is expired', async () => {
    mockInviteRef.get.mockResolvedValue({
      exists: true,
      data: () => createMockInvite({ status: 'expired' }),
    });

    verifyIdToken.mockResolvedValue({
      uid: 'user123',
      email: 'admin@example.com',
      email_verified: true,
    });

    const result = await claimAdminInvite(
      { db: mockDb, auth: mockAuth },
      { inviteToken: 'token123', idToken: 'idtoken123' }
    );

    expect(result).toEqual({ ok: false, reason: 'expired' });
  });

  it('returns expired when expiresAt is in past', async () => {
    const pastDate = new Date(Date.now() - 86400000);
    mockInviteRef.get.mockResolvedValue({
      exists: true,
      data: () => createMockInvite({ status: 'pending', expiresAt: { toDate: () => pastDate } }),
    });

    verifyIdToken.mockResolvedValue({
      uid: 'user123',
      email: 'admin@example.com',
      email_verified: true,
    });

    const result = await claimAdminInvite(
      { db: mockDb, auth: mockAuth },
      { inviteToken: 'token123', idToken: 'idtoken123' }
    );

    expect(result).toEqual({ ok: false, reason: 'expired' });
  });

  it('returns already_claimed when claimed by different uid', async () => {
    mockInviteRef.get.mockResolvedValue({
      exists: true,
      data: () => createMockInvite({ status: 'claimed', claimedByUid: 'otheruser' }),
    });

    verifyIdToken.mockResolvedValue({
      uid: 'user123',
      email: 'admin@example.com',
      email_verified: true,
    });

    const result = await claimAdminInvite(
      { db: mockDb, auth: mockAuth },
      { inviteToken: 'token123', idToken: 'idtoken123' }
    );

    expect(result).toEqual({ ok: false, reason: 'already_claimed' });
  });

  it('idempotent re-claim by same uid returns ok and applies claims', async () => {
    mockInviteRef.get.mockResolvedValue({
      exists: true,
      data: () => createMockInvite({ status: 'claimed', claimedByUid: 'user123' }),
    });

    verifyIdToken.mockResolvedValue({
      uid: 'user123',
      email: 'admin@example.com',
      email_verified: true,
    });

    const result = await claimAdminInvite(
      { db: mockDb, auth: mockAuth },
      { inviteToken: 'token123', idToken: 'idtoken123' }
    );

    expect(result).toEqual({ ok: true });
    expect(setCustomUserClaims).toHaveBeenCalledWith('user123', {
      role: 'adminEmpresa',
      companyIds: ['comp1'],
    });
    expect(mockDb.runTransaction).not.toHaveBeenCalled();
  });

  it('double-claim race in transaction returns already_claimed', async () => {
    const futureDate = new Date(Date.now() + 86400000);
    mockInviteRef.get.mockResolvedValue({
      exists: true,
      data: () => createMockInvite({ status: 'pending', expiresAt: { toDate: () => futureDate } }),
    });

    // Simulate another user claiming in the transaction
    mockTransaction.get.mockResolvedValue({
      exists: true,
      data: () => createMockInvite({ status: 'claimed', claimedByUid: 'otheruser', expiresAt: { toDate: () => futureDate } }),
    });

    mockDb.runTransaction.mockImplementation(async (cb: any) => {
      try {
        return cb(mockTransaction);
      } catch (err) {
        if (err instanceof Error && err.message === 'already_claimed') {
          return undefined;
        }
        throw err;
      }
    });

    verifyIdToken.mockResolvedValue({
      uid: 'user123',
      email: 'admin@example.com',
      email_verified: true,
    });

    const result = await claimAdminInvite(
      { db: mockDb, auth: mockAuth },
      { inviteToken: 'token123', idToken: 'idtoken123' }
    );

    expect(result).toEqual({ ok: false, reason: 'already_claimed' });
  });

  it('sets exact claims payload { role: adminEmpresa, companyIds: [companyId] }', async () => {
    const futureDate = new Date(Date.now() + 86400000);
    mockInviteRef.get.mockResolvedValue({
      exists: true,
      data: () => createMockInvite({ companyId: 'comp-abc-123', expiresAt: { toDate: () => futureDate } }),
    });

    mockTransaction.get.mockResolvedValue({
      exists: true,
      data: () => createMockInvite({ companyId: 'comp-abc-123', expiresAt: { toDate: () => futureDate } }),
    });

    mockDb.runTransaction.mockImplementation(async (cb: any) => {
      return cb(mockTransaction);
    });

    verifyIdToken.mockResolvedValue({
      uid: 'uid-xyz-789',
      email: 'admin@example.com',
      email_verified: true,
    });

    await claimAdminInvite(
      { db: mockDb, auth: mockAuth },
      { inviteToken: 'token123', idToken: 'idtoken123' }
    );

    expect(setCustomUserClaims).toHaveBeenCalledWith('uid-xyz-789', {
      role: 'adminEmpresa',
      companyIds: ['comp-abc-123'],
    });
  });
});
