import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';
import { resendAdminInvite } from '$lib/server/admin-invites';
import type { DispatchInviteEmailDeps } from '$lib/server/admin-invites';
import { sendAdminInviteEmail } from '$lib/server/email';

// Mock sendAdminInviteEmail
vi.mock('$lib/server/email', () => ({
  sendAdminInviteEmail: vi.fn(),
}));

// A full invite doc that satisfies ParsedInviteSchema (extends AdminInviteSchema).
// Partial docs fail safeParse and fall through to `no_pending_invite`.
function completeInviteData(overrides: Record<string, unknown>): Record<string, unknown> {
  return {
    companyId: 'company-123',
    companyName: 'Test Company',
    email: 'admin@example.com',
    status: 'pending',
    createdAt: { toDate: () => new Date() },
    createdBy: 'partner-456',
    claimedAt: null,
    claimedByUid: null,
    lastSentAt: null,
    lastSendStatus: null,
    sendCount: 0,
    ...overrides,
  };
}

// Collection-name-aware Firestore mock so `companies` reads, the `adminInvites`
// pending query, generateUniqueInviteToken's `adminInvites.doc(x).get()`, and the
// post-dispatch `adminInvites.doc(x).update()` all resolve independently.
function makeResendDb(config: {
  companyData: Record<string, unknown> | null;
  invite: { id: string; data: Record<string, unknown> } | null;
  tokenUnique?: boolean;
  txn?: { update: ReturnType<typeof vi.fn>; set: ReturnType<typeof vi.fn> };
}): Firestore {
  const companyDoc = {
    get: vi.fn().mockResolvedValue(
      config.companyData === null
        ? { exists: false }
        : { exists: true, data: () => config.companyData }
    ),
    collection: vi.fn().mockReturnValue({
      doc: vi.fn().mockReturnValue({ set: vi.fn().mockResolvedValue(undefined) }),
    }),
    update: vi.fn().mockResolvedValue(undefined),
  };

  const inviteQueryGet = vi.fn().mockResolvedValue(
    config.invite === null
      ? { empty: true, docs: [] }
      : {
          empty: false,
          docs: [{ id: config.invite.id, data: () => config.invite!.data }],
        }
  );

  const adminInviteDoc = {
    // generateUniqueInviteToken succeeds when the candidate token doesn't exist
    get: vi.fn().mockResolvedValue({ exists: config.tokenUnique === false }),
    update: vi.fn().mockResolvedValue(undefined),
  };

  const db = {
    collection: vi.fn((name: string) => {
      if (name === 'companies') {
        return { doc: vi.fn().mockReturnValue(companyDoc) };
      }
      return {
        where: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            limit: vi.fn().mockReturnValue({ get: inviteQueryGet }),
          }),
        }),
        doc: vi.fn().mockReturnValue(adminInviteDoc),
      };
    }),
    runTransaction: vi.fn().mockImplementation(async (fn: (t: unknown) => Promise<void>) => {
      await fn(config.txn ?? { update: vi.fn(), set: vi.fn() });
    }),
  };

  return db as unknown as Firestore;
}

const baseDeps = (db: Firestore): DispatchInviteEmailDeps => ({
  db,
  client: {} as never,
  from: 'noreply@example.com',
  baseUrl: 'https://example.com',
});

describe('resendAdminInvite', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('not_found: company doc absent', async () => {
    const mockDb = {
      collection: vi.fn().mockReturnValue({
        doc: vi.fn().mockReturnValue({
          get: vi.fn().mockResolvedValue({ exists: false }),
        }),
      }),
    } as unknown as Firestore;

    const deps: DispatchInviteEmailDeps = {
      db: mockDb,
      client: {} as any,
      from: 'noreply@example.com',
      baseUrl: 'https://example.com',
    };

    const result = await resendAdminInvite(deps, {
      companyId: 'nonexistent',
      partnerUid: 'partner-123',
      actorUid: 'actor-456',
    });

    expect(result).toEqual({ ok: false, reason: 'not_found' });
  });

  it('not_found: ownership mismatch', async () => {
    const mockDb = {
      collection: vi.fn().mockReturnValue({
        doc: vi.fn().mockReturnValue({
          get: vi.fn().mockResolvedValue({
            exists: true,
            data: () => ({ partnerUid: 'wrong-partner' }),
          }),
        }),
      }),
    } as unknown as Firestore;

    const deps: DispatchInviteEmailDeps = {
      db: mockDb,
      client: {} as any,
      from: 'noreply@example.com',
      baseUrl: 'https://example.com',
    };

    const result = await resendAdminInvite(deps, {
      companyId: 'company-123',
      partnerUid: 'partner-456',
      actorUid: 'actor-789',
    });

    expect(result).toEqual({ ok: false, reason: 'not_found' });
  });

  it('already_claimed: companyAdminUid is not null', async () => {
    const mockDb = {
      collection: vi.fn().mockReturnValue({
        doc: vi.fn().mockReturnValue({
          get: vi.fn().mockResolvedValue({
            exists: true,
            data: () => ({ partnerUid: 'partner-456', companyAdminUid: 'admin-uid-123' }),
          }),
        }),
      }),
    } as unknown as Firestore;

    const deps: DispatchInviteEmailDeps = {
      db: mockDb,
      client: {} as any,
      from: 'noreply@example.com',
      baseUrl: 'https://example.com',
    };

    const result = await resendAdminInvite(deps, {
      companyId: 'company-123',
      partnerUid: 'partner-456',
      actorUid: 'actor-789',
    });

    expect(result).toEqual({ ok: false, reason: 'already_claimed' });
  });

  it('no_pending_invite: no adminInvites doc with pending status', async () => {
    const mockDb = {
      collection: vi.fn().mockReturnValue({
        doc: vi.fn().mockReturnValue({
          get: vi.fn().mockResolvedValue({
            exists: true,
            data: () => ({ partnerUid: 'partner-456', companyAdminUid: null }),
          }),
        }),
        where: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            limit: vi.fn().mockReturnValue({
              get: vi.fn().mockResolvedValue({ empty: true, docs: [] }),
            }),
          }),
        }),
      }),
    } as unknown as Firestore;

    const deps: DispatchInviteEmailDeps = {
      db: mockDb,
      client: {} as any,
      from: 'noreply@example.com',
      baseUrl: 'https://example.com',
    };

    const result = await resendAdminInvite(deps, {
      companyId: 'company-123',
      partnerUid: 'partner-456',
      actorUid: 'actor-789',
    });

    expect(result).toEqual({ ok: false, reason: 'no_pending_invite' });
  });

  it('reuse: pending invite, not expired → same token, audit, emailSent true', async () => {
    const futureDate = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const db = makeResendDb({
      companyData: { partnerUid: 'partner-456', companyAdminUid: null },
      invite: {
        id: 'original-token-123',
        data: completeInviteData({ expiresAt: { toDate: () => futureDate } }),
      },
    });

    vi.mocked(sendAdminInviteEmail).mockResolvedValue({ ok: true, messageId: 'msg-1' });

    const result = await resendAdminInvite(baseDeps(db), {
      companyId: 'company-123',
      partnerUid: 'partner-456',
      actorUid: 'actor-789',
    });

    expect(result).toEqual({ ok: true, emailSent: true });
    expect(sendAdminInviteEmail).toHaveBeenCalledTimes(1);
    expect(vi.mocked(sendAdminInviteEmail).mock.calls[0][1].claimUrl).toContain('original-token-123');
  });

  it('remint: pending invite expired → marks old expired, mints new, emailSent true', async () => {
    const pastDate = new Date(Date.now() - 1 * 24 * 60 * 60 * 1000);
    const txn = { update: vi.fn(), set: vi.fn() };
    const db = makeResendDb({
      companyData: { partnerUid: 'partner-456', companyAdminUid: null },
      invite: {
        id: 'old-token-456',
        data: completeInviteData({ expiresAt: { toDate: () => pastDate } }),
      },
      tokenUnique: true,
      txn,
    });

    vi.mocked(sendAdminInviteEmail).mockResolvedValue({ ok: true, messageId: 'msg-2' });

    const result = await resendAdminInvite(baseDeps(db), {
      companyId: 'company-123',
      partnerUid: 'partner-456',
      actorUid: 'actor-789',
    });

    expect(result).toEqual({ ok: true, emailSent: true });
    // Old invite flipped to expired and a new invite doc written in the same txn
    expect(txn.update).toHaveBeenCalledWith(expect.anything(), { status: 'expired' });
    expect(txn.set).toHaveBeenCalled();
    // Email dispatched with a freshly minted token, not the old one
    expect(vi.mocked(sendAdminInviteEmail).mock.calls[0][1].claimUrl).not.toContain('old-token-456');
  });

  it('email_failure: reuse path but send fails → emailSent false (ADR-005)', async () => {
    const futureDate = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const db = makeResendDb({
      companyData: { partnerUid: 'partner-456', companyAdminUid: null },
      invite: {
        id: 'token-789',
        data: completeInviteData({ expiresAt: { toDate: () => futureDate } }),
      },
    });

    vi.mocked(sendAdminInviteEmail).mockResolvedValue({ ok: false, reason: 'send failed' });

    const result = await resendAdminInvite(baseDeps(db), {
      companyId: 'company-123',
      partnerUid: 'partner-456',
      actorUid: 'actor-789',
    });

    // Invite state is written before dispatch; email failure does not roll back.
    expect(result).toEqual({ ok: true, emailSent: false });
  });

  it('mint_failed: expired invite but token generation exhausted', async () => {
    const pastDate = new Date(Date.now() - 1 * 24 * 60 * 60 * 1000);
    const db = makeResendDb({
      companyData: { partnerUid: 'partner-456', companyAdminUid: null },
      invite: {
        id: 'old-token-999',
        data: completeInviteData({ expiresAt: { toDate: () => pastDate } }),
      },
      tokenUnique: false, // every candidate token collides → generateUniqueInviteToken fails
    });

    const result = await resendAdminInvite(baseDeps(db), {
      companyId: 'company-123',
      partnerUid: 'partner-456',
      actorUid: 'actor-789',
    });

    expect(result).toEqual({ ok: false, reason: 'mint_failed' });
    expect(sendAdminInviteEmail).not.toHaveBeenCalled();
  });
});
