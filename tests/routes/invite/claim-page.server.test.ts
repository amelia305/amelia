import { describe, it, expect, vi, beforeEach } from 'vitest';

const { mockReadClaimableInvite, mockRedirect, mockError } = vi.hoisted(() => ({
  mockReadClaimableInvite: vi.fn(),
  mockRedirect: vi.fn(() => {
    const err = new Error() as any;
    err.status = 303;
    err.location = '/dashboard';
    throw err;
  }),
  mockError: vi.fn((status: number, message: string) => {
    const err = new Error(message) as any;
    err.status = status;
    throw err;
  }),
}));

vi.mock('@sveltejs/kit', () => ({
  error: mockError,
  redirect: mockRedirect,
}));

vi.mock('$lib/server/firebase', () => ({
  adminDb: {},
}));
vi.mock('$lib/server/admin-invites', () => ({
  readClaimableInvite: mockReadClaimableInvite,
}));

import { load } from '../../../src/routes/invite/[inviteToken]/+page.server';

describe('+page.server load for invite claim', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('throws error(404) when invite not found', async () => {
    mockReadClaimableInvite.mockResolvedValue({ state: 'not_found' });

    try {
      await load({
        params: { inviteToken: 'invalid' },
        locals: {},
      } as any);
      expect.fail('Should have thrown error');
    } catch (err: any) {
      expect(err.status).toBe(404);
      expect(mockError).toHaveBeenCalledWith(404, 'Invitación no encontrada');
    }
  });

  it('returns { state: expired } when invite expired', async () => {
    mockReadClaimableInvite.mockResolvedValue({ state: 'expired' });

    const result = await load({
      params: { inviteToken: 'token123' },
      locals: {},
    } as any);

    expect(result).toEqual({ state: 'expired' });
  });

  it('returns { state: claimed } when invite claimed', async () => {
    mockReadClaimableInvite.mockResolvedValue({ state: 'claimed' });

    const result = await load({
      params: { inviteToken: 'token123' },
      locals: {},
    } as any);

    expect(result).toEqual({ state: 'claimed' });
  });

  it('returns claimable state with company name and masked email', async () => {
    mockReadClaimableInvite.mockResolvedValue({
      state: 'claimable',
      companyName: 'Test Company',
      email: 'john.doe@example.com',
    });

    const result = await load({
      params: { inviteToken: 'token123' },
      locals: {},
    } as any);

    expect(result).toEqual({
      state: 'claimable',
      companyName: 'Test Company',
      maskedEmail: 'j***@example.com',
    });
  });

  it('masks email correctly with single character local part', async () => {
    mockReadClaimableInvite.mockResolvedValue({
      state: 'claimable',
      companyName: 'Test Company',
      email: 'a@example.com',
    });

    const result = await load({
      params: { inviteToken: 'token123' },
      locals: {},
    } as any);

    if (!result) throw new Error('expected load to return data');
    expect(result.maskedEmail).toBe('a***@example.com');
  });

  it('masks email correctly with multi-character local part', async () => {
    mockReadClaimableInvite.mockResolvedValue({
      state: 'claimable',
      companyName: 'Test Company',
      email: 'admin.user@company.co.uk',
    });

    const result = await load({
      params: { inviteToken: 'token123' },
      locals: {},
    } as any);

    if (!result) throw new Error('expected load to return data');
    expect(result.maskedEmail).toBe('a***@company.co.uk');
  });

  it('does not expose raw email in response', async () => {
    mockReadClaimableInvite.mockResolvedValue({
      state: 'claimable',
      companyName: 'Test Company',
      email: 'secret@example.com',
    });

    const result = await load({
      params: { inviteToken: 'token123' },
      locals: {},
    } as any);

    if (!result) throw new Error('expected load to return data');
    expect(result).not.toHaveProperty('email');
    expect(Object.values(result).join('')).not.toContain('secret@example.com');
  });

  it('redirects 303 to /dashboard when locals.user is set', async () => {
    try {
      await load({
        params: { inviteToken: 'token123' },
        locals: { user: { uid: 'user123', email: 'user@example.com' } },
      } as any);
      expect.fail('Should have thrown redirect');
    } catch (err: any) {
      expect(err.status).toBe(303);
      expect(err.location).toBe('/dashboard');
      expect(mockRedirect).toHaveBeenCalledWith(303, '/dashboard');
    }
  });

  it('does not read invite when already authenticated', async () => {
    try {
      await load({
        params: { inviteToken: 'token123' },
        locals: { user: { uid: 'user123', email: 'user@example.com' } },
      } as any);
    } catch (err) {
      // Expected redirect
    }

    // Should not have called readClaimableInvite
    expect(mockReadClaimableInvite).not.toHaveBeenCalled();
  });

  it('passes inviteToken from params to readClaimableInvite', async () => {
    mockReadClaimableInvite.mockResolvedValue({
      state: 'claimable',
      companyName: 'Test Co',
      email: 'test@example.com',
    });

    await load({
      params: { inviteToken: 'specific-token-123' },
      locals: {},
    } as any);

    expect(mockReadClaimableInvite).toHaveBeenCalledWith(
      expect.anything(),
      'specific-token-123'
    );
  });
});
