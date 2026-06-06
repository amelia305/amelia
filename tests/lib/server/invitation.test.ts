import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Timestamp } from 'firebase-admin/firestore';

const { mockCreateTokenForEmployee, mockSendInvitationEmail } = vi.hoisted(() => {
  return {
    mockCreateTokenForEmployee: vi.fn(),
    mockSendInvitationEmail: vi.fn(),
  };
});

vi.mock('$lib/server/tokens', () => ({
  createTokenForEmployee: mockCreateTokenForEmployee,
}));

vi.mock('$lib/server/email', () => ({
  sendInvitationEmail: mockSendInvitationEmail,
}));

import { orchestrateInvitation } from '$lib/server/invitation';
import type { OrchestrationParams } from '$lib/server/invitation';

describe('orchestrateInvitation', () => {
  let mockDb: any;
  let mockResend: any;
  let baseParams: OrchestrationParams;

  beforeEach(() => {
    vi.clearAllMocks();

    // Mock Resend client
    mockResend = {
      emails: {
        send: vi.fn().mockResolvedValue({ id: 'msg-123' }),
      },
    };

    baseParams = {
      db: mockDb,
      companyId: 'company-1',
      employeeId: 'emp-1',
      employeeName: 'John Doe',
      employeeEmail: 'john@example.com',
      actorUid: 'user-123',
      activeToken: undefined,
      resend: mockResend,
      from: 'test@example.com',
      baseUrl: 'https://example.com',
    };

    // Default mock implementations
    mockCreateTokenForEmployee.mockResolvedValue({
      ok: true,
      value: {
        value: 'new-token-value',
        expiresAt: Timestamp.now(),
      },
    });

    mockSendInvitationEmail.mockResolvedValue({
      ok: true,
      messageId: 'msg-123',
    });
  });

  it('reuses pending token and sends email', async () => {
    const now = Timestamp.now();
    const employeesCollection = {
      doc: vi.fn().mockReturnThis(),
      update: vi.fn().mockResolvedValue(undefined),
    };

    const companiesDoc = {
      collection: vi.fn(() => employeesCollection),
      get: vi.fn().mockResolvedValue({
        data: () => ({ name: 'Empresa Test' }),
      }),
    };

    const companiesCollection = {
      doc: vi.fn().mockReturnValue(companiesDoc),
    };

    const tokensCollection = {
      doc: vi.fn().mockReturnThis(),
      get: vi.fn().mockResolvedValue({
        exists: true,
        data: () => ({
          status: 'pending',
          expiresAt: now,
        }),
      }),
    };

    mockDb = {
      collection: vi.fn((name) => {
        if (name === 'tokens') return tokensCollection;
        if (name === 'companies') return companiesCollection;
        return mockDb;
      }),
    };

    const result = await orchestrateInvitation({
      ...baseParams,
      db: mockDb,
      activeToken: 'active-token-1',
    });

    expect(result.ok).toBe(true);
    expect(result.email).toBe('john@example.com');
    expect(mockCreateTokenForEmployee).not.toHaveBeenCalled();
    expect(mockSendInvitationEmail).toHaveBeenCalled();
    expect(employeesCollection.update).toHaveBeenCalled();
  });

  it('reuses inProgress token and sends email', async () => {
    const now = Timestamp.now();
    const employeesCollection = {
      doc: vi.fn().mockReturnThis(),
      update: vi.fn().mockResolvedValue(undefined),
    };

    const companiesDoc = {
      collection: vi.fn(() => employeesCollection),
      get: vi.fn().mockResolvedValue({
        data: () => ({ name: 'Empresa Test' }),
      }),
    };

    const companiesCollection = {
      doc: vi.fn().mockReturnValue(companiesDoc),
    };

    const tokensCollection = {
      doc: vi.fn().mockReturnThis(),
      get: vi.fn().mockResolvedValue({
        exists: true,
        data: () => ({
          status: 'inProgress',
          expiresAt: now,
        }),
      }),
    };

    mockDb = {
      collection: vi.fn((name) => {
        if (name === 'tokens') return tokensCollection;
        if (name === 'companies') return companiesCollection;
        return mockDb;
      }),
    };

    const result = await orchestrateInvitation({
      ...baseParams,
      db: mockDb,
      activeToken: 'active-token-1',
    });

    expect(result.ok).toBe(true);
    expect(mockCreateTokenForEmployee).not.toHaveBeenCalled();
    expect(mockSendInvitationEmail).toHaveBeenCalled();
  });

  it('mints new token when existing token is expired', async () => {
    const now = Timestamp.now();
    const employeesCollection = {
      doc: vi.fn().mockReturnThis(),
      update: vi.fn().mockResolvedValue(undefined),
    };

    const companiesDoc = {
      collection: vi.fn(() => employeesCollection),
      get: vi.fn().mockResolvedValue({
        data: () => ({ name: 'Empresa Test' }),
      }),
    };

    const companiesCollection = {
      doc: vi.fn().mockReturnValue(companiesDoc),
    };

    const tokensCollection = {
      doc: vi.fn().mockReturnThis(),
      get: vi.fn().mockResolvedValue({
        exists: true,
        data: () => ({
          status: 'expired',
          expiresAt: now,
        }),
      }),
    };

    mockDb = {
      collection: vi.fn((name) => {
        if (name === 'tokens') return tokensCollection;
        if (name === 'companies') return companiesCollection;
        return mockDb;
      }),
    };

    const result = await orchestrateInvitation({
      ...baseParams,
      db: mockDb,
      activeToken: 'expired-token-1',
    });

    expect(result.ok).toBe(true);
    expect(mockCreateTokenForEmployee).toHaveBeenCalledWith(
      mockDb,
      expect.objectContaining({
        companyId: 'company-1',
        employeeId: 'emp-1',
        actorUid: 'user-123',
      })
    );
    expect(mockSendInvitationEmail).toHaveBeenCalled();
  });

  it('mints new token when no activeToken exists', async () => {
    const employeesCollection = {
      doc: vi.fn().mockReturnThis(),
      update: vi.fn().mockResolvedValue(undefined),
    };

    const companiesDoc = {
      collection: vi.fn(() => employeesCollection),
      get: vi.fn().mockResolvedValue({
        data: () => ({ name: 'Empresa Test' }),
      }),
    };

    const companiesCollection = {
      doc: vi.fn().mockReturnValue(companiesDoc),
    };

    mockDb = {
      collection: vi.fn((name) => {
        if (name === 'companies') return companiesCollection;
        return mockDb;
      }),
    };

    const result = await orchestrateInvitation({
      ...baseParams,
      db: mockDb,
      activeToken: undefined,
    });

    expect(result.ok).toBe(true);
    expect(mockCreateTokenForEmployee).toHaveBeenCalled();
    expect(mockSendInvitationEmail).toHaveBeenCalled();
  });

  it('writes failed status when email send fails', async () => {
    const employeesCollection = {
      doc: vi.fn().mockReturnThis(),
      update: vi.fn().mockResolvedValue(undefined),
    };

    const companiesDoc = {
      collection: vi.fn(() => employeesCollection),
      get: vi.fn().mockResolvedValue({
        data: () => ({ name: 'Empresa Test' }),
      }),
    };

    const companiesCollection = {
      doc: vi.fn().mockReturnValue(companiesDoc),
    };

    mockDb = {
      collection: vi.fn((name) => {
        if (name === 'companies') return companiesCollection;
        return mockDb;
      }),
    };

    mockSendInvitationEmail.mockResolvedValue({
      ok: false,
      reason: 'Email service error',
    });

    const result = await orchestrateInvitation({
      ...baseParams,
      db: mockDb,
      activeToken: undefined,
    });

    expect(result.ok).toBe(false);
    expect(mockSendInvitationEmail).toHaveBeenCalled();
    expect(employeesCollection.update).toHaveBeenCalledWith(
      expect.objectContaining({
        lastInvitationStatus: 'failed',
      })
    );
  });

  it('returns failed when createTokenForEmployee fails', async () => {
    mockCreateTokenForEmployee.mockResolvedValue({
      ok: false,
      message: 'Token creation failed',
    });

    const employeesCollection = {
      doc: vi.fn().mockReturnThis(),
      update: vi.fn().mockResolvedValue(undefined),
    };

    const companiesDoc = {
      collection: vi.fn(() => employeesCollection),
    };

    const companiesCollection = {
      doc: vi.fn().mockReturnValue(companiesDoc),
    };

    mockDb = {
      collection: vi.fn((name) => {
        if (name === 'companies') return companiesCollection;
        return mockDb;
      }),
    };

    const result = await orchestrateInvitation({
      ...baseParams,
      db: mockDb,
      activeToken: undefined,
    });

    expect(result.ok).toBe(false);
    expect(mockSendInvitationEmail).not.toHaveBeenCalled();
    expect(employeesCollection.update).toHaveBeenCalledWith(
      expect.objectContaining({
        lastInvitationStatus: 'failed',
      })
    );
  });
});
