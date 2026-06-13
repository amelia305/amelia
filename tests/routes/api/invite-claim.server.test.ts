import { describe, it, expect, vi, beforeEach } from 'vitest';

const { mockClaimAdminInvite, mockGetAuth } = vi.hoisted(() => ({
  mockClaimAdminInvite: vi.fn(),
  mockGetAuth: vi.fn(() => ({})),
}));

vi.mock('firebase-admin/auth', () => ({
  getAuth: mockGetAuth,
}));

vi.mock('$lib/server/firebase', () => ({
  adminDb: {},
  adminApp: {},
}));
vi.mock('$lib/server/admin-invites', () => ({
  claimAdminInvite: mockClaimAdminInvite,
}));

import { POST } from '../../../src/routes/api/invite/claim/+server';

describe('POST /api/invite/claim', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  async function callEndpoint(body: any) {
    const request = {
      json: async () => body,
    } as any;

    const response = await POST({ request } as any);
    const responseBody = await response.json();
    return { status: response.status, body: responseBody };
  }

  it('returns 400 on malformed JSON', async () => {
    const request = {
      json: async () => {
        throw new Error('Invalid JSON');
      },
    } as any;

    const response = await POST({ request } as any);

    expect(response.status).toBe(400);
  });

  it('returns 400 on missing idToken field', async () => {
    const { status } = await callEndpoint({ inviteToken: 'token123' });
    expect(status).toBe(400);
  });

  it('returns 400 on missing inviteToken field', async () => {
    const { status } = await callEndpoint({ idToken: 'idtoken123' });
    expect(status).toBe(400);
  });

  it('returns 200 when claimAdminInvite returns { ok: true }', async () => {
    mockClaimAdminInvite.mockResolvedValue({ ok: true });

    const { status, body } = await callEndpoint({
      idToken: 'idtoken123',
      inviteToken: 'token123',
    });

    expect(status).toBe(200);
    expect(body).toEqual({ ok: true });
  });

  it('returns 403 when reason is email_mismatch', async () => {
    mockClaimAdminInvite.mockResolvedValue({
      ok: false,
      reason: 'email_mismatch',
    });

    const { status, body } = await callEndpoint({
      idToken: 'idtoken123',
      inviteToken: 'token123',
    });

    expect(status).toBe(403);
    expect(body).toEqual({ ok: false, reason: 'email_mismatch' });
  });

  it('returns 403 when reason is email_unverified', async () => {
    mockClaimAdminInvite.mockResolvedValue({
      ok: false,
      reason: 'email_unverified',
    });

    const { status, body } = await callEndpoint({
      idToken: 'idtoken123',
      inviteToken: 'token123',
    });

    expect(status).toBe(403);
    expect(body).toEqual({ ok: false, reason: 'email_unverified' });
  });

  it('returns 409 when reason is already_claimed', async () => {
    mockClaimAdminInvite.mockResolvedValue({
      ok: false,
      reason: 'already_claimed',
    });

    const { status, body } = await callEndpoint({
      idToken: 'idtoken123',
      inviteToken: 'token123',
    });

    expect(status).toBe(409);
    expect(body).toEqual({ ok: false, reason: 'already_claimed' });
  });

  it('returns 410 when reason is expired', async () => {
    mockClaimAdminInvite.mockResolvedValue({
      ok: false,
      reason: 'expired',
    });

    const { status, body } = await callEndpoint({
      idToken: 'idtoken123',
      inviteToken: 'token123',
    });

    expect(status).toBe(410);
    expect(body).toEqual({ ok: false, reason: 'expired' });
  });

  it('returns 404 when reason is not_found', async () => {
    mockClaimAdminInvite.mockResolvedValue({
      ok: false,
      reason: 'not_found',
    });

    const { status, body } = await callEndpoint({
      idToken: 'idtoken123',
      inviteToken: 'token123',
    });

    expect(status).toBe(404);
    expect(body).toEqual({ ok: false, reason: 'not_found' });
  });

  it('returns 400 when reason is invalid_token', async () => {
    mockClaimAdminInvite.mockResolvedValue({
      ok: false,
      reason: 'invalid_token',
    });

    const { status, body } = await callEndpoint({
      idToken: 'badtoken',
      inviteToken: 'token123',
    });

    expect(status).toBe(400);
    expect(body).toEqual({ ok: false, reason: 'invalid_token' });
  });

  it('passes correct params to claimAdminInvite', async () => {
    mockClaimAdminInvite.mockResolvedValue({ ok: true });

    await callEndpoint({
      idToken: 'test-id-token',
      inviteToken: 'test-invite-token',
    });

    expect(mockClaimAdminInvite).toHaveBeenCalledWith(
      expect.objectContaining({
        db: expect.anything(),
        auth: expect.anything(),
      }),
      { idToken: 'test-id-token', inviteToken: 'test-invite-token' }
    );
  });
});
