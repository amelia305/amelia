import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';
import {
  generateUniqueInviteToken,
  createCompanyWithAdminInvite,
  dispatchAdminInviteEmail,
  type CreateCompanyWithAdminInviteInput,
  type DispatchInviteEmailDeps,
  type DispatchInviteEmailPayload,
} from '$lib/server/admin-invites';
import { sendAdminInviteEmail, type ResendLike } from '$lib/server/email';

// ─── Mock sendAdminInviteEmail ────────────────────────────────────────────────

vi.mock('$lib/server/email', () => ({
  sendAdminInviteEmail: vi.fn(),
}));

// ─── generateUniqueInviteToken ────────────────────────────────────────────────

describe('generateUniqueInviteToken', () => {
  it('returns ok: true with a unique token value', async () => {
    const mockDb = {
      collection: vi.fn().mockReturnValue({
        doc: vi.fn().mockReturnValue({
          get: vi.fn().mockResolvedValue({ exists: false }),
        }),
      }),
    } as unknown as Firestore;

    const result = await generateUniqueInviteToken(mockDb);

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toHaveLength(21);
    }
  });

  it('retries and returns ok: false after max attempts when token always exists', async () => {
    const mockDb = {
      collection: vi.fn().mockReturnValue({
        doc: vi.fn().mockReturnValue({
          get: vi.fn().mockResolvedValue({ exists: true }),
        }),
      }),
    } as unknown as Firestore;

    const result = await generateUniqueInviteToken(mockDb, 3);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.status).toBe(500);
      expect(result.message).toContain('after 3 attempts');
    }
  });
});

// ─── createCompanyWithAdminInvite ─────────────────────────────────────────────

describe('createCompanyWithAdminInvite', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('creates company with pending admin and invite doc in transaction — happy path', async () => {
    const transactionFn = vi.fn().mockImplementation(async (callback) => {
      const mockTransaction = {
        set: vi.fn(),
      };
      await callback(mockTransaction);
      return;
    });

    const mockDb = {
      collection: vi.fn().mockReturnValue({
        doc: vi.fn().mockReturnValue({
          get: vi.fn().mockResolvedValue({ exists: false }),
          collection: vi.fn().mockReturnValue({
            doc: vi.fn().mockReturnValue({}),
          }),
        }),
      }),
      runTransaction: transactionFn,
    } as unknown as Firestore;

    const input: CreateCompanyWithAdminInviteInput = {
      name: 'Test Company',
      adminEmail: 'Admin@Example.Com',
      partnerUid: 'partner-123',
      actorUid: 'actor-456',
    };

    const result = await createCompanyWithAdminInvite(mockDb, input);

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.email).toBe('admin@example.com'); // lowercased
      expect(result.companyName).toBe('Test Company');
      expect(result.expiresAt).toBeInstanceOf(Date);
      expect(result.inviteToken).toHaveLength(21);
      expect(result.companyId).toHaveLength(21);
    }

    // Verify transaction was called
    expect(transactionFn).toHaveBeenCalled();
  });

  it('lowercases the admin email before persisting', async () => {
    const setFn = vi.fn();
    const transactionFn = vi.fn().mockImplementation(async (callback) => {
      const mockTransaction = { set: setFn };
      await callback(mockTransaction);
    });

    const mockDb = {
      collection: vi.fn().mockReturnValue({
        doc: vi.fn().mockReturnValue({
          get: vi.fn().mockResolvedValue({ exists: false }),
          collection: vi.fn().mockReturnValue({
            doc: vi.fn().mockReturnValue({}),
          }),
        }),
      }),
      runTransaction: transactionFn,
    } as unknown as Firestore;

    const input: CreateCompanyWithAdminInviteInput = {
      name: 'Case Test',
      adminEmail: 'UPPERCASE@EXAMPLE.COM',
      partnerUid: 'partner-123',
      actorUid: 'actor-456',
    };

    const result = await createCompanyWithAdminInvite(mockDb, input);

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.email).toBe('uppercase@example.com');
    }

    // Check that set was called with lowercased email
    const inviteCall = setFn.mock.calls.find((call) => {
      const data = call[1];
      return data?.email !== undefined;
    });
    expect(inviteCall).toBeDefined();
    if (inviteCall) {
      expect(inviteCall[1].email).toBe('uppercase@example.com');
    }
  });

  it('sets expiresAt relative to ADMIN_INVITE_EXPIRY_DAYS (default 7 days)', async () => {
    const setFn = vi.fn();
    const transactionFn = vi.fn().mockImplementation(async (callback) => {
      const mockTransaction = { set: setFn };
      await callback(mockTransaction);
    });

    const mockDb = {
      collection: vi.fn().mockReturnValue({
        doc: vi.fn().mockReturnValue({
          get: vi.fn().mockResolvedValue({ exists: false }),
          collection: vi.fn().mockReturnValue({
            doc: vi.fn().mockReturnValue({}),
          }),
        }),
      }),
      runTransaction: transactionFn,
    } as unknown as Firestore;

    const input: CreateCompanyWithAdminInviteInput = {
      name: 'Test',
      adminEmail: 'admin@test.com',
      partnerUid: 'partner-123',
      actorUid: 'actor-456',
    };

    const beforeCall = Date.now();
    const result = await createCompanyWithAdminInvite(mockDb, input);
    const afterCall = Date.now();

    expect(result.ok).toBe(true);
    if (result.ok) {
      const expectedMinTime = beforeCall + 7 * 24 * 60 * 60 * 1000;
      const expectedMaxTime = afterCall + 7 * 24 * 60 * 60 * 1000;
      const expiresAtMs = result.expiresAt.getTime();
      expect(expiresAtMs).toBeGreaterThanOrEqual(expectedMinTime);
      expect(expiresAtMs).toBeLessThanOrEqual(expectedMaxTime);
    }
  });

  it('returns ok: false when token generation fails', async () => {
    const mockDb = {
      collection: vi.fn().mockReturnValue({
        doc: vi.fn().mockReturnValue({
          get: vi.fn().mockResolvedValue({ exists: true }),
        }),
      }),
      runTransaction: vi.fn(),
    } as unknown as Firestore;

    const input: CreateCompanyWithAdminInviteInput = {
      name: 'Test',
      adminEmail: 'admin@test.com',
      partnerUid: 'partner-123',
      actorUid: 'actor-456',
    };

    const result = await createCompanyWithAdminInvite(mockDb, input);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.status).toBe(500);
      expect(result.message).toContain('Failed to generate unique invite token');
    }
  });

  it('writes company doc with null companyAdminUid and zeroed counters', async () => {
    const setFn = vi.fn();
    const transactionFn = vi.fn().mockImplementation(async (callback) => {
      const mockTransaction = { set: setFn };
      await callback(mockTransaction);
    });

    const mockDb = {
      collection: vi.fn().mockReturnValue({
        doc: vi.fn().mockReturnValue({
          get: vi.fn().mockResolvedValue({ exists: false }),
          collection: vi.fn().mockReturnValue({
            doc: vi.fn().mockReturnValue({}),
          }),
        }),
      }),
      runTransaction: transactionFn,
    } as unknown as Firestore;

    const input: CreateCompanyWithAdminInviteInput = {
      name: 'Test Company',
      adminEmail: 'admin@test.com',
      partnerUid: 'partner-123',
      actorUid: 'actor-456',
    };

    await createCompanyWithAdminInvite(mockDb, input);

    // Find the company set call (should be first)
    const companyCall = setFn.mock.calls[0];
    expect(companyCall).toBeDefined();
    const companyData = companyCall[1];
    expect(companyData.companyAdminUid).toBeNull();
    expect(companyData.counters.tokensCreated).toBe(0);
    expect(companyData.counters.employeesActive).toBe(0);
    expect(companyData.counters.employeesCompleted).toBe(0);
  });

  it('writes invite doc with pending status', async () => {
    const setFn = vi.fn();
    const transactionFn = vi.fn().mockImplementation(async (callback) => {
      const mockTransaction = { set: setFn };
      await callback(mockTransaction);
    });

    const mockDb = {
      collection: vi.fn().mockReturnValue({
        doc: vi.fn().mockReturnValue({
          get: vi.fn().mockResolvedValue({ exists: false }),
          collection: vi.fn().mockReturnValue({
            doc: vi.fn().mockReturnValue({}),
          }),
        }),
      }),
      runTransaction: transactionFn,
    } as unknown as Firestore;

    const input: CreateCompanyWithAdminInviteInput = {
      name: 'Test Company',
      adminEmail: 'admin@test.com',
      partnerUid: 'partner-123',
      actorUid: 'actor-456',
    };

    await createCompanyWithAdminInvite(mockDb, input);

    // Find the invite set call (should be second)
    const inviteCall = setFn.mock.calls[1];
    expect(inviteCall).toBeDefined();
    const inviteData = inviteCall[1];
    expect(inviteData.status).toBe('pending');
    expect(inviteData.claimedAt).toBeNull();
    expect(inviteData.claimedByUid).toBeNull();
  });

  it('writes two audit docs — one for company.created and one for adminInvite.created', async () => {
    const setFn = vi.fn();
    const transactionFn = vi.fn().mockImplementation(async (callback) => {
      const mockTransaction = { set: setFn };
      await callback(mockTransaction);
    });

    const mockDb = {
      collection: vi.fn().mockReturnValue({
        doc: vi.fn().mockReturnValue({
          get: vi.fn().mockResolvedValue({ exists: false }),
          collection: vi.fn().mockReturnValue({
            doc: vi.fn().mockReturnValue({}),
          }),
        }),
      }),
      runTransaction: transactionFn,
    } as unknown as Firestore;

    const input: CreateCompanyWithAdminInviteInput = {
      name: 'Test Company',
      adminEmail: 'admin@test.com',
      partnerUid: 'partner-123',
      actorUid: 'actor-456',
    };

    await createCompanyWithAdminInvite(mockDb, input);

    // Should have 4 set calls: company, invite, audit company, audit invite
    expect(setFn).toHaveBeenCalledTimes(4);

    const auditCompanyCall = setFn.mock.calls[2];
    const auditInviteCall = setFn.mock.calls[3];

    expect(auditCompanyCall[1].action).toBe('company.created');
    expect(auditInviteCall[1].action).toBe('adminInvite.created');
  });
});

// ─── dispatchAdminInviteEmail ─────────────────────────────────────────────────

describe('dispatchAdminInviteEmail', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('sends email, updates invite with lastSentAt/lastSendStatus/sendCount on success', async () => {
    const updateFn = vi.fn().mockResolvedValue(undefined);
    const mockDb = {
      collection: vi.fn().mockReturnValue({
        doc: vi.fn().mockReturnValue({
          update: updateFn,
        }),
      }),
    } as unknown as Firestore;

    const mockResend = {
      emails: {
        send: vi.fn().mockResolvedValue({
          data: { id: 'msg-123' },
          error: null,
        }),
      },
    } as unknown as ResendLike;

    vi.mocked(sendAdminInviteEmail).mockResolvedValue({ ok: true, messageId: 'msg-123' });

    const deps: DispatchInviteEmailDeps = {
      db: mockDb,
      client: mockResend,
      from: 'noreply@test.com',
      baseUrl: 'https://example.com',
    };

    const payload: DispatchInviteEmailPayload = {
      inviteToken: 'token-abc',
      email: 'admin@example.com',
      companyName: 'Test Company',
      expiresAt: new Date(),
    };

    const result = await dispatchAdminInviteEmail(deps, payload);

    expect(result.ok).toBe(true);
    expect(updateFn).toHaveBeenCalled();

    const updateCall = updateFn.mock.calls[0];
    const updateData = updateCall[0];
    expect(updateData.lastSendStatus).toBe('sent');
  });

  it('updates invite with lastSendStatus: failed on email failure', async () => {
    const updateFn = vi.fn().mockResolvedValue(undefined);
    const mockDb = {
      collection: vi.fn().mockReturnValue({
        doc: vi.fn().mockReturnValue({
          update: updateFn,
        }),
      }),
    } as unknown as Firestore;

    const mockResend = {
      emails: {
        send: vi.fn().mockResolvedValue({
          data: null,
          error: { message: 'Failed' },
        }),
      },
    } as unknown as ResendLike;

    vi.mocked(sendAdminInviteEmail).mockResolvedValue({
      ok: false,
      reason: 'Email provider failed',
    });

    const deps: DispatchInviteEmailDeps = {
      db: mockDb,
      client: mockResend,
      from: 'noreply@test.com',
      baseUrl: 'https://example.com',
    };

    const payload: DispatchInviteEmailPayload = {
      inviteToken: 'token-abc',
      email: 'admin@example.com',
      companyName: 'Test Company',
      expiresAt: new Date(),
    };

    const result = await dispatchAdminInviteEmail(deps, payload);

    expect(result.ok).toBe(false);
    expect(updateFn).toHaveBeenCalled();

    const updateCall = updateFn.mock.calls[0];
    const updateData = updateCall[0];
    expect(updateData.lastSendStatus).toBe('failed');
  });

  it('returns ok: true when email succeeds', async () => {
    const mockDb = {
      collection: vi.fn().mockReturnValue({
        doc: vi.fn().mockReturnValue({
          update: vi.fn().mockResolvedValue(undefined),
        }),
      }),
    } as unknown as Firestore;

    const mockResend = {
      emails: {
        send: vi.fn().mockResolvedValue({
          data: { id: 'msg-123' },
          error: null,
        }),
      },
    } as unknown as ResendLike;

    vi.mocked(sendAdminInviteEmail).mockResolvedValue({ ok: true, messageId: 'msg-123' });

    const deps: DispatchInviteEmailDeps = {
      db: mockDb,
      client: mockResend,
      from: 'noreply@test.com',
      baseUrl: 'https://example.com',
    };

    const payload: DispatchInviteEmailPayload = {
      inviteToken: 'token-abc',
      email: 'admin@example.com',
      companyName: 'Test Company',
      expiresAt: new Date(),
    };

    const result = await dispatchAdminInviteEmail(deps, payload);

    expect(result.ok).toBe(true);
  });

  it('returns ok: false when email fails', async () => {
    const mockDb = {
      collection: vi.fn().mockReturnValue({
        doc: vi.fn().mockReturnValue({
          update: vi.fn().mockResolvedValue(undefined),
        }),
      }),
    } as unknown as Firestore;

    const mockResend = {
      emails: {
        send: vi.fn().mockResolvedValue({
          data: null,
          error: { message: 'Failed' },
        }),
      },
    } as unknown as ResendLike;

    vi.mocked(sendAdminInviteEmail).mockResolvedValue({
      ok: false,
      reason: 'Email provider failed',
    });

    const deps: DispatchInviteEmailDeps = {
      db: mockDb,
      client: mockResend,
      from: 'noreply@test.com',
      baseUrl: 'https://example.com',
    };

    const payload: DispatchInviteEmailPayload = {
      inviteToken: 'token-abc',
      email: 'admin@example.com',
      companyName: 'Test Company',
      expiresAt: new Date(),
    };

    const result = await dispatchAdminInviteEmail(deps, payload);

    expect(result.ok).toBe(false);
  });

  it('builds claimUrl with baseUrl and inviteToken', async () => {
    const mockDb = {
      collection: vi.fn().mockReturnValue({
        doc: vi.fn().mockReturnValue({
          update: vi.fn().mockResolvedValue(undefined),
        }),
      }),
    } as unknown as Firestore;

    const mockResend = {
      emails: {
        send: vi.fn(),
      },
    } as unknown as ResendLike;

    vi.mocked(sendAdminInviteEmail).mockResolvedValue({ ok: true, messageId: 'msg-123' });

    const deps: DispatchInviteEmailDeps = {
      db: mockDb,
      client: mockResend,
      from: 'noreply@test.com',
      baseUrl: 'https://example.com',
    };

    const payload: DispatchInviteEmailPayload = {
      inviteToken: 'token-xyz',
      email: 'admin@example.com',
      companyName: 'Test Company',
      expiresAt: new Date(),
    };

    await dispatchAdminInviteEmail(deps, payload);

    // Check that sendAdminInviteEmail was called with the correct claimUrl
    const sendCall = vi.mocked(sendAdminInviteEmail).mock.calls[0];
    expect(sendCall[1].claimUrl).toBe('https://example.com/invite/token-xyz');
  });
});
