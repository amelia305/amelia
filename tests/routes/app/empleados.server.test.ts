import { describe, it, expect, vi, beforeEach } from 'vitest';

// ─── Mock firebase ────────────────────────────────────────────────────────────
const { mockAdminDb } = vi.hoisted(() => ({
  mockAdminDb: {
    collection: vi.fn(),
  },
}));

vi.mock('$lib/server/firebase', () => ({
  adminDb: mockAdminDb,
}));

// ─── Mock employees module ────────────────────────────────────────────────────
const { mockListEmployeesForCompany, mockCreateEmployee, mockArchiveEmployee, mockBulkCreateFromCsv, mockBulkResendInvitations } = vi.hoisted(() => ({
  mockListEmployeesForCompany: vi.fn(),
  mockCreateEmployee: vi.fn(),
  mockArchiveEmployee: vi.fn(),
  mockBulkCreateFromCsv: vi.fn(),
  mockBulkResendInvitations: vi.fn(),
}));

vi.mock('$lib/server/employees', () => ({
  listEmployeesForCompany: mockListEmployeesForCompany,
  createEmployee: mockCreateEmployee,
  archiveEmployee: mockArchiveEmployee,
  bulkCreateEmployeesFromCsv: mockBulkCreateFromCsv,
  bulkResendInvitations: mockBulkResendInvitations,
}));

// ─── Mock tokens module ───────────────────────────────────────────────────────
const { mockCreateTokenForEmployee } = vi.hoisted(() => ({
  mockCreateTokenForEmployee: vi.fn(),
}));

vi.mock('$lib/server/tokens', () => ({
  createTokenForEmployee: mockCreateTokenForEmployee,
}));

// ─── Mock email module ────────────────────────────────────────────────────────
const { mockSendInvitationEmail } = vi.hoisted(() => ({
  mockSendInvitationEmail: vi.fn(),
}));

vi.mock('$lib/server/email', () => ({
  sendInvitationEmail: mockSendInvitationEmail,
}));

// ─── Mock Resend ──────────────────────────────────────────────────────────────
vi.mock('resend', () => ({
  Resend: vi.fn(() => ({})),
}));

// ─── Mock env vars ────────────────────────────────────────────────────────────
vi.mock('$env/static/private', () => ({
  RESEND_API_KEY: 'test_key_123',
  EMAIL_FROM: 'noreply@test.amelia.co',
  CSV_MAX_ROWS: '500',
}));

vi.mock('$env/static/public', () => ({
  PUBLIC_BASE_URL: 'https://test.amelia.co',
}));

import { load, actions } from '../../../src/routes/(app)/empleados/+page.server';
import type { LocalsUser } from '$lib/types';

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makeAdminLocals(companyIds: string[] = ['cmp-1']): { user: LocalsUser } {
  return {
    user: {
      uid: 'u1',
      email: 'admin@co.com',
      role: 'adminEmpresa',
      companyIds,
    },
  };
}

function makeUrl(params: Record<string, string> = {}) {
  const sp = new URLSearchParams(params);
  return { searchParams: sp } as unknown as URL;
}

function makeFormData(fields: Record<string, string>) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  return fd;
}

function makeMockFile(content: string, name: string = 'test.csv') {
  // Create a File-like object that will pass instanceof(File) and has text() method
  const file = new File([content], name, { type: 'text/csv' });
  // Ensure text() method exists on this File object
  if (!file.text) {
    Object.defineProperty(file, 'text', {
      value: async () => content,
      configurable: true,
    });
  }
  return file;
}

// ─── load ─────────────────────────────────────────────────────────────────────

describe('empleados load', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns employees scoped to admin companyId', async () => {
    const employees = [
      { id: 'e1', name: 'Ana', email: 'ana@co.com', role: 'executive', archived: false },
    ];
    mockListEmployeesForCompany.mockResolvedValue(employees);

    const raw = await load({
      locals: makeAdminLocals(['cmp-1']),
      url: makeUrl(),
      depends: vi.fn(),
    } as unknown as Parameters<typeof load>[0]);
    const result = raw as unknown as { employees: Promise<unknown[]>; companyId: string };
    const resolvedEmployees = await result.employees;

    expect(resolvedEmployees).toEqual(employees);
    expect(result.companyId).toBe('cmp-1');
    expect(mockListEmployeesForCompany).toHaveBeenCalledWith(
      expect.anything(),
      'cmp-1',
      { showArchived: false }
    );
  });

  it('passes showArchived: true when ?showArchived=1', async () => {
    mockListEmployeesForCompany.mockResolvedValue([]);

    const raw2 = await load({
      locals: makeAdminLocals(['cmp-1']),
      url: makeUrl({ showArchived: '1' }),
      depends: vi.fn(),
    } as unknown as Parameters<typeof load>[0]);
    await (raw2 as unknown as { employees: Promise<unknown[]> }).employees;

    expect(mockListEmployeesForCompany).toHaveBeenCalledWith(
      expect.anything(),
      'cmp-1',
      { showArchived: true }
    );
  });

  it('returns empty employees when admin has no companyIds', async () => {
    const raw = await load({
      locals: makeAdminLocals([]),
      url: makeUrl(),
      depends: vi.fn(),
    } as unknown as Parameters<typeof load>[0]);
    const result = raw as unknown as { employees: Promise<unknown[]> | unknown[]; companyId: string };
    const resolvedEmployees = await Promise.resolve(result.employees);

    expect(resolvedEmployees).toEqual([]);
    expect(result.companyId).toBe('');
    expect(mockListEmployeesForCompany).not.toHaveBeenCalled();
  });

  it('throws 403 for non-adminEmpresa role', async () => {
    let thrownStatus: number | undefined;
    try {
      await load({
        locals: { user: { uid: 'p1', email: 'p@b.com', role: 'socio', companyIds: [] } },
        url: makeUrl(),
        depends: vi.fn(),
      } as unknown as Parameters<typeof load>[0]);
    } catch (e: unknown) {
      thrownStatus = (e as { status: number }).status;
    }
    expect(thrownStatus).toBe(403);
  });
});

// ─── createEmployee action ────────────────────────────────────────────────────

describe('createEmployee action', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Reset Firestore mocks
    mockAdminDb.collection = vi.fn();
  });

  it('returns 422 when email is missing', async () => {
    const formData = makeFormData({ name: 'Test', email: '', role: 'executive' });
    const result = await actions.createEmployee({
      locals: makeAdminLocals(),
      request: { formData: () => Promise.resolve(formData) } as unknown as Request,
    } as Parameters<typeof actions['createEmployee']>[0]);

    expect((result as { status: number }).status).toBe(422);
    expect(mockCreateEmployee).not.toHaveBeenCalled();
  });

  it('returns 422 when role is invalid', async () => {
    const formData = makeFormData({ name: 'Test', email: 'test@co.com', role: 'INVALID' });
    const result = await actions.createEmployee({
      locals: makeAdminLocals(),
      request: { formData: () => Promise.resolve(formData) } as unknown as Request,
    } as Parameters<typeof actions['createEmployee']>[0]);

    expect((result as { status: number }).status).toBe(422);
  });

  it('returns 422 when name is empty', async () => {
    const formData = makeFormData({ name: '', email: 'test@co.com', role: 'executive' });
    const result = await actions.createEmployee({
      locals: makeAdminLocals(),
      request: { formData: () => Promise.resolve(formData) } as unknown as Request,
    } as Parameters<typeof actions['createEmployee']>[0]);

    expect((result as { status: number }).status).toBe(422);
  });

  it('4-field form submission (4 fields only: name, email, role, nationalId) succeeds with invitation', async () => {
    mockCreateEmployee.mockResolvedValue({ id: 'new-emp-1' });
    mockCreateTokenForEmployee.mockResolvedValue({
      ok: true,
      value: { value: 'token123', expiresAt: { toDate: () => new Date('2026-06-15') } },
    });
    mockSendInvitationEmail.mockResolvedValue({ ok: true, messageId: 'msg-1' });

    const mockCompaniesCollection = {
      doc: vi.fn(() => ({
        get: vi.fn().mockResolvedValue({
          data: () => ({ name: 'Empresa Test' }),
        }),
        collection: vi.fn(() => ({
          doc: vi.fn(() => ({
            update: vi.fn().mockResolvedValue(undefined),
          })),
        })),
      })),
    };
    mockAdminDb.collection.mockReturnValue(mockCompaniesCollection);

    const formData = makeFormData({
      name: 'María',
      email: 'maria@co.com',
      role: 'executive',
      nationalId: '123456',
    });

    const result = await actions.createEmployee({
      locals: makeAdminLocals(['authoritative-cmp-id']),
      request: { formData: () => Promise.resolve(formData) } as unknown as Request,
    } as Parameters<typeof actions['createEmployee']>[0]);

    expect((result as { success: boolean }).success).toBe(true);
    expect((result as { employeeId: string }).employeeId).toBe('new-emp-1');
    expect((result as { invitation: { ok: boolean; email: string } }).invitation).toEqual({
      ok: true,
      email: 'maria@co.com',
    });
    expect(mockCreateEmployee).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ name: 'María', email: 'maria@co.com', role: 'executive', nationalId: '123456' }),
      'authoritative-cmp-id',
      'u1'
    );
  });

  it('writes employee with companyId from locals, not from form body', async () => {
    mockCreateEmployee.mockResolvedValue({ id: 'new-emp-1' });
    mockCreateTokenForEmployee.mockResolvedValue({
      ok: true,
      value: { value: 'token123', expiresAt: { toDate: () => new Date('2026-06-15') } },
    });
    mockSendInvitationEmail.mockResolvedValue({ ok: true, messageId: 'msg-1' });

    const mockCompaniesCollection = {
      doc: vi.fn(() => ({
        get: vi.fn().mockResolvedValue({
          data: () => ({ name: 'Empresa Test' }),
        }),
        collection: vi.fn(() => ({
          doc: vi.fn(() => ({
            update: vi.fn().mockResolvedValue(undefined),
          })),
        })),
      })),
    };
    mockAdminDb.collection.mockReturnValue(mockCompaniesCollection);

    const formData = makeFormData({
      name: 'María',
      email: 'maria@co.com',
      role: 'executive',
      nationalId: '123456',
      // form body does NOT contain companyId — must not be used
    });

    const result = await actions.createEmployee({
      locals: makeAdminLocals(['authoritative-cmp-id']),
      request: { formData: () => Promise.resolve(formData) } as unknown as Request,
    } as Parameters<typeof actions['createEmployee']>[0]);

    expect((result as { success: boolean }).success).toBe(true);
    // companyId comes from locals, actorUid is the authenticated user's UID
    expect(mockCreateEmployee).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ name: 'María', email: 'maria@co.com' }),
      'authoritative-cmp-id',
      'u1'
    );
  });

  it('strips birthDate field from FormData — not passed to service', async () => {
    mockCreateEmployee.mockResolvedValue({ id: 'new-emp-1' });
    mockCreateTokenForEmployee.mockResolvedValue({
      ok: true,
      value: { value: 'token123', expiresAt: { toDate: () => new Date('2026-06-15') } },
    });
    mockSendInvitationEmail.mockResolvedValue({ ok: true, messageId: 'msg-1' });

    const mockCompaniesCollection = {
      doc: vi.fn(() => ({
        get: vi.fn().mockResolvedValue({
          data: () => ({ name: 'Empresa Test' }),
        }),
        collection: vi.fn(() => ({
          doc: vi.fn(() => ({
            update: vi.fn().mockResolvedValue(undefined),
          })),
        })),
      })),
    };
    mockAdminDb.collection.mockReturnValue(mockCompaniesCollection);

    const formData = makeFormData({
      name: 'Test',
      email: 'test@co.com',
      role: 'executive',
      nationalId: '123456',
      birthDate: '1990-01-01', // This field is in FormData but should be ignored
    });

    const result = await actions.createEmployee({
      locals: makeAdminLocals(['cmp-1']),
      request: { formData: () => Promise.resolve(formData) } as unknown as Request,
    } as Parameters<typeof actions['createEmployee']>[0]);

    expect((result as { success: boolean }).success).toBe(true);
    // Verify that the input passed to createEmployee does NOT contain birthDate
    expect(mockCreateEmployee).toHaveBeenCalledWith(
      expect.anything(),
      expect.not.objectContaining({ birthDate: expect.anything() }),
      'cmp-1',
      'u1'
    );
  });

  it('missing nationalId field returns fail(422) with fieldErrors', async () => {
    const formData = makeFormData({
      name: 'Test',
      email: 'test@co.com',
      role: 'executive',
      // nationalId is missing
    });

    const result = await actions.createEmployee({
      locals: makeAdminLocals(['cmp-1']),
      request: { formData: () => Promise.resolve(formData) } as unknown as Request,
    } as Parameters<typeof actions['createEmployee']>[0]);

    expect((result as { status: number }).status).toBe(422);
    // SvelteKit fail() wraps data in a .data property
    const resultData = (result as unknown as { data: Record<string, unknown> }).data || {};
    expect(resultData.fieldErrors).toBeDefined();
  });

  it('returns 403 when user is not adminEmpresa', async () => {
    const formData = makeFormData({ name: 'Test', email: 'test@co.com', role: 'executive' });
    const result = await actions.createEmployee({
      locals: { user: null },
      request: { formData: () => Promise.resolve(formData) } as unknown as Request,
    } as Parameters<typeof actions['createEmployee']>[0]);

    expect((result as { status: number }).status).toBe(403);
  });

  it('createEmployee action success + email sent → result has invitation: { ok: true, email } and lastInvitationStatus: "sent" written', async () => {
    mockCreateEmployee.mockResolvedValue({ id: 'new-emp-2' });
    mockCreateTokenForEmployee.mockResolvedValue({
      ok: true,
      value: { value: 'token456', expiresAt: { toDate: () => new Date('2026-06-20') } },
    });
    mockSendInvitationEmail.mockResolvedValue({ ok: true, messageId: 'msg-success' });

    const mockUpdateDoc = vi.fn().mockResolvedValue(undefined);
    const mockCompaniesCollection = {
      doc: vi.fn(() => ({
        get: vi.fn().mockResolvedValue({
          data: () => ({ name: 'Empresa Test' }),
        }),
        collection: vi.fn(() => ({
          doc: vi.fn(() => ({
            update: mockUpdateDoc,
          })),
        })),
      })),
    };
    mockAdminDb.collection.mockReturnValue(mockCompaniesCollection);

    const formData = makeFormData({
      name: 'María',
      email: 'maria@co.com',
      role: 'executive',
      nationalId: '123456',
    });

    const result = await actions.createEmployee({
      locals: makeAdminLocals(['cmp-2']),
      request: { formData: () => Promise.resolve(formData) } as unknown as Request,
    } as Parameters<typeof actions['createEmployee']>[0]);

    expect((result as { success: boolean }).success).toBe(true);
    expect((result as { invitation: { ok: boolean; email: string } }).invitation).toEqual({
      ok: true,
      email: 'maria@co.com',
    });
    // Verify lastInvitationStatus: 'sent' was written
    expect(mockUpdateDoc).toHaveBeenCalledWith(
      expect.objectContaining({
        lastInvitationStatus: 'sent',
      })
    );
  });

  it('createEmployee action success + email fails → result has invitation: { ok: false } and lastInvitationStatus: "failed" written', async () => {
    mockCreateEmployee.mockResolvedValue({ id: 'new-emp-3' });
    mockCreateTokenForEmployee.mockResolvedValue({
      ok: true,
      value: { value: 'token789', expiresAt: { toDate: () => new Date('2026-06-22') } },
    });
    mockSendInvitationEmail.mockResolvedValue({ ok: false, reason: 'Email service unavailable' });

    const mockUpdateDoc = vi.fn().mockResolvedValue(undefined);
    const mockCompaniesCollection = {
      doc: vi.fn(() => ({
        get: vi.fn().mockResolvedValue({
          data: () => ({ name: 'Empresa Test' }),
        }),
        collection: vi.fn(() => ({
          doc: vi.fn(() => ({
            update: mockUpdateDoc,
          })),
        })),
      })),
    };
    mockAdminDb.collection.mockReturnValue(mockCompaniesCollection);

    const formData = makeFormData({
      name: 'José',
      email: 'jose@co.com',
      role: 'executive',
      nationalId: '654321',
    });

    const result = await actions.createEmployee({
      locals: makeAdminLocals(['cmp-3']),
      request: { formData: () => Promise.resolve(formData) } as unknown as Request,
    } as Parameters<typeof actions['createEmployee']>[0]);

    expect((result as { success: boolean }).success).toBe(true);
    expect((result as { invitation: { ok: boolean; email: string } }).invitation).toEqual({
      ok: false,
      email: 'jose@co.com',
    });
    // Verify lastInvitationStatus: 'failed' was written
    expect(mockUpdateDoc).toHaveBeenCalledWith(
      expect.objectContaining({
        lastInvitationStatus: 'failed',
      })
    );
  });

  it('createEmployee action — createTokenForEmployee fails → returns success: true with invitation: { ok: false, email } and lastInvitationStatus: "failed" written (no invitation sent)', async () => {
    mockCreateEmployee.mockResolvedValue({ id: 'new-emp-4' });
    mockCreateTokenForEmployee.mockResolvedValue({
      ok: false,
      status: 500,
      message: 'Failed to create token',
    });

    const mockUpdateDoc = vi.fn().mockResolvedValue(undefined);
    const mockCompaniesCollection = {
      doc: vi.fn(() => ({
        get: vi.fn().mockResolvedValue({
          data: () => ({ name: 'Empresa Test' }),
        }),
        collection: vi.fn(() => ({
          doc: vi.fn(() => ({
            update: mockUpdateDoc,
          })),
        })),
      })),
    };
    mockAdminDb.collection.mockReturnValue(mockCompaniesCollection);

    const formData = makeFormData({
      name: 'Carlos',
      email: 'carlos@co.com',
      role: 'executive',
      nationalId: '789012',
    });

    const result = await actions.createEmployee({
      locals: makeAdminLocals(['cmp-4']),
      request: { formData: () => Promise.resolve(formData) } as unknown as Request,
    } as Parameters<typeof actions['createEmployee']>[0]);

    expect((result as { success: boolean }).success).toBe(true);
    expect((result as { invitation: { ok: boolean; email: string } }).invitation).toEqual({
      ok: false,
      email: 'carlos@co.com',
    });
    // Verify that sendInvitationEmail was NOT called
    expect(mockSendInvitationEmail).not.toHaveBeenCalled();
    // Verify lastInvitationStatus: 'failed' was written
    expect(mockUpdateDoc).toHaveBeenCalledWith(
      expect.objectContaining({
        lastInvitationStatus: 'failed',
      })
    );
  });

  it('fetches company name from companies/{companyId}.name and falls back to empty string if missing', async () => {
    mockCreateEmployee.mockResolvedValue({ id: 'new-emp-5' });
    mockCreateTokenForEmployee.mockResolvedValue({
      ok: true,
      value: { value: 'token999', expiresAt: { toDate: () => new Date('2026-06-25') } },
    });
    mockSendInvitationEmail.mockResolvedValue({ ok: true, messageId: 'msg-fallback' });

    const mockUpdateDoc = vi.fn().mockResolvedValue(undefined);
    const mockCompaniesCollection = {
      doc: vi.fn(() => ({
        get: vi.fn().mockResolvedValue({
          data: () => undefined, // No company doc or no name field
        }),
        collection: vi.fn(() => ({
          doc: vi.fn(() => ({
            update: mockUpdateDoc,
          })),
        })),
      })),
    };
    mockAdminDb.collection.mockReturnValue(mockCompaniesCollection);

    const formData = makeFormData({
      name: 'Test Employee',
      email: 'test@co.com',
      role: 'executive',
      nationalId: '111111',
    });

    const result = await actions.createEmployee({
      locals: makeAdminLocals(['cmp-missing']),
      request: { formData: () => Promise.resolve(formData) } as unknown as Request,
    } as Parameters<typeof actions['createEmployee']>[0]);

    expect((result as { success: boolean }).success).toBe(true);
    // Verify sendInvitationEmail was called with empty string as companyName
    expect(mockSendInvitationEmail).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        companyName: '',
      })
    );
  });
});

// ─── archiveEmployee action ───────────────────────────────────────────────────

describe('archiveEmployee action', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('archives the employee by ID with companyId from locals', async () => {
    mockArchiveEmployee.mockResolvedValue(undefined);
    const formData = makeFormData({ employeeId: 'emp-123' });

    const result = await actions.archiveEmployee({
      locals: makeAdminLocals(['cmp-1']),
      request: { formData: () => Promise.resolve(formData) } as unknown as Request,
    } as Parameters<typeof actions['archiveEmployee']>[0]);

    expect((result as { success: boolean }).success).toBe(true);
    expect(mockArchiveEmployee).toHaveBeenCalledWith(
      expect.anything(),
      'emp-123',
      'cmp-1',
      'u1'
    );
  });

  it('returns 500 with error message when archiveEmployee throws (cross-company attempt)', async () => {
    mockArchiveEmployee.mockRejectedValue(new Error('Employee emp-bad not found in company cmp-1'));
    const formData = makeFormData({ employeeId: 'emp-bad' });

    const result = await actions.archiveEmployee({
      locals: makeAdminLocals(['cmp-1']),
      request: { formData: () => Promise.resolve(formData) } as unknown as Request,
    } as Parameters<typeof actions['archiveEmployee']>[0]);

    expect((result as { status: number }).status).toBe(500);
  });

  it('returns 422 when employeeId is missing from form', async () => {
    const formData = makeFormData({});
    const result = await actions.archiveEmployee({
      locals: makeAdminLocals(['cmp-1']),
      request: { formData: () => Promise.resolve(formData) } as unknown as Request,
    } as Parameters<typeof actions['archiveEmployee']>[0]);

    expect((result as { status: number }).status).toBe(422);
  });

  it('returns 403 when user is unauthenticated', async () => {
    const formData = makeFormData({ employeeId: 'emp-1' });
    const result = await actions.archiveEmployee({
      locals: { user: null },
      request: { formData: () => Promise.resolve(formData) } as unknown as Request,
    } as Parameters<typeof actions['archiveEmployee']>[0]);

    expect((result as { status: number }).status).toBe(403);
  });
});

// ─── uploadCsv action ────────────────────────────────────────────────────────

describe('uploadCsv action', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAdminDb.collection = vi.fn();
  });

  it('returns 403 when user is not adminEmpresa', async () => {
    const formData = new FormData();
    formData.append('csvFile', new File([''], 'test.csv', { type: 'text/csv' }));

    const result = await actions.uploadCsv({
      locals: { user: { uid: 'p1', email: 'p@b.com', role: 'socio', companyIds: [] } },
      request: { formData: () => Promise.resolve(formData) } as unknown as Request,
    } as unknown as Parameters<typeof actions['uploadCsv']>[0]);

    expect((result as { status: number }).status).toBe(403);
    expect(mockBulkCreateFromCsv).not.toHaveBeenCalled();
  });

  it('returns 422 when csvFile field is missing', async () => {
    const formData = new FormData();
    // No csvFile appended

    const result = await actions.uploadCsv({
      locals: makeAdminLocals(['cmp-1']),
      request: { formData: () => Promise.resolve(formData) } as unknown as Request,
    } as Parameters<typeof actions['uploadCsv']>[0]);

    expect((result as { status: number }).status).toBe(422);
    expect(mockBulkCreateFromCsv).not.toHaveBeenCalled();
  });

  it('returns 400 when file size exceeds maxBytes (maxRows * 200)', async () => {
    // Create oversized content
    const csvContent = 'nombre,cedula,rol,email\n' + 'A,1,Directivo,a@a.com\n'.repeat(501);
    const file = makeMockFile(csvContent, 'large.csv');

    const mockFormData = {
      get: vi.fn().mockReturnValue(file),
    };

    const result = await actions.uploadCsv({
      locals: makeAdminLocals(['cmp-1']),
      request: { formData: () => Promise.resolve(mockFormData) } as unknown as Request,
    } as Parameters<typeof actions['uploadCsv']>[0]);

    expect((result as { status: number }).status).toBe(400);
    expect(mockBulkCreateFromCsv).not.toHaveBeenCalled();
  });

  it('returns 400 when row count exceeds CSV_MAX_ROWS', async () => {
    // CSV_MAX_ROWS is 500, so 501 rows should fail
    const header = 'nombre,cedula,rol,email\n';
    const rows = Array.from({ length: 501 }, (_, i) => `Row${i},${i},Directivo,row${i}@co.com\n`).join('');
    const csvContent = header + rows;

    const file = makeMockFile(csvContent, 'oversized.csv');

    const mockFormData = {
      get: vi.fn().mockReturnValue(file),
    };

    const result = await actions.uploadCsv({
      locals: makeAdminLocals(['cmp-1']),
      request: { formData: () => Promise.resolve(mockFormData) } as unknown as Request,
    } as Parameters<typeof actions['uploadCsv']>[0]);

    expect((result as { status: number }).status).toBe(400);
    expect(mockBulkCreateFromCsv).not.toHaveBeenCalled();
  });

  it('returns valid results after processing CSV with mixed valid/invalid rows', async () => {
    mockBulkCreateFromCsv.mockResolvedValue([
      { kind: 'created', employeeId: 'emp-1', row: 1 },
      { kind: 'skipped', reason: 'invalid_role', row: 2 },
      { kind: 'created', employeeId: 'emp-3', row: 3 },
    ]);

    const mockCompanyDoc = {
      data: () => ({ name: 'Test Company' }),
    };
    const mockCompaniesCollection = {
      doc: vi.fn(() => ({
        get: vi.fn().mockResolvedValue(mockCompanyDoc),
      })),
    };
    mockAdminDb.collection.mockReturnValue(mockCompaniesCollection);

    const csvContent = `nombre,cedula,rol,email
Ana,111,Directivo,ana@co.com
Juan,222,InvalidRole,juan@co.com
Carlos,333,Operativo,carlos@co.com`;

    const file = makeMockFile(csvContent, 'valid.csv');
    const mockFormData = {
      get: vi.fn().mockReturnValue(file),
    };

    const result = await actions.uploadCsv({
      locals: makeAdminLocals(['cmp-1']),
      request: { formData: () => Promise.resolve(mockFormData) } as unknown as Request,
    } as Parameters<typeof actions['uploadCsv']>[0]);

    expect((result as { results: unknown[] }).results).toHaveLength(3);
    expect(mockBulkCreateFromCsv).toHaveBeenCalledTimes(1);
  });

  it('fetches company name exactly once for multi-row upload', async () => {
    mockBulkCreateFromCsv.mockResolvedValue([
      { kind: 'created', employeeId: 'emp-1', row: 1 },
      { kind: 'created', employeeId: 'emp-2', row: 2 },
      { kind: 'created', employeeId: 'emp-3', row: 3 },
    ]);

    const mockGetDoc = vi.fn().mockResolvedValue({
      data: () => ({ name: 'Acme Corp' }),
    });
    const mockCompaniesCollection = {
      doc: vi.fn(() => ({
        get: mockGetDoc,
      })),
    };
    mockAdminDb.collection.mockReturnValue(mockCompaniesCollection);

    const csvContent = `nombre,cedula,rol,email
Ana,111,Directivo,ana@co.com
Juan,222,Mando Medio,juan@co.com
Carlos,333,Operativo,carlos@co.com`;

    const file = makeMockFile(csvContent, 'multi.csv');
    const mockFormData = {
      get: vi.fn().mockReturnValue(file),
    };

    await actions.uploadCsv({
      locals: makeAdminLocals(['cmp-1']),
      request: { formData: () => Promise.resolve(mockFormData) } as unknown as Request,
    } as Parameters<typeof actions['uploadCsv']>[0]);

    // Verify company-doc was fetched exactly once
    expect(mockGetDoc).toHaveBeenCalledTimes(1);
    expect(mockBulkCreateFromCsv).toHaveBeenCalledTimes(1);
    // Verify the companyName was passed to bulkCreateEmployeesFromCsv
    expect(mockBulkCreateFromCsv).toHaveBeenCalledWith(
      expect.objectContaining({
        companyName: 'Acme Corp',
      }),
      'cmp-1',
      'u1',
      expect.any(Array)
    );
  });

  it('sorts results by row number ascending', async () => {
    // Fix 2: a malformed-but-present email now passes parseEmployeeCsv (CsvRowSchema
    // only checks non-empty string) and reaches bulkCreateEmployeesFromCsv, which
    // emits reason:'invalid_email'. The mock returns 3 results including the skip.
    mockBulkCreateFromCsv.mockResolvedValue([
      { kind: 'created', employeeId: 'emp-1', row: 1 },
      { kind: 'created', employeeId: 'emp-2', row: 2 },
      { kind: 'skipped', reason: 'invalid_email', row: 3 },
    ]);

    const mockCompanyDoc = {
      data: () => ({ name: 'Test Company' }),
    };
    const mockCompaniesCollection = {
      doc: vi.fn(() => ({
        get: vi.fn().mockResolvedValue(mockCompanyDoc),
      })),
    };
    mockAdminDb.collection.mockReturnValue(mockCompaniesCollection);

    const csvContent = `nombre,cedula,rol,email
Ana,111,Directivo,ana@co.com
Juan,222,Mando Medio,juan@co.com
Carlos,333,Operativo,bad-email`;

    const file = makeMockFile(csvContent, 'sort.csv');
    const mockFormData = {
      get: vi.fn().mockReturnValue(file),
    };

    const result = await actions.uploadCsv({
      locals: makeAdminLocals(['cmp-1']),
      request: { formData: () => Promise.resolve(mockFormData) } as unknown as Request,
    } as Parameters<typeof actions['uploadCsv']>[0]);

    const results = (result as { results: Array<{ row: number }> }).results;
    // Should have 2 created + 1 invalid_email skip (row 3 has bad email, NOT a parse_error)
    expect(results).toHaveLength(3);
    expect(results[0].row).toBe(1);
    expect(results[1].row).toBe(2);
    expect(results[2].row).toBe(3);
    expect(results[2]).toEqual({ kind: 'skipped', reason: 'invalid_email', row: 3 });
  });

  it('merges parse errors into results as skipped/parse_error entries', async () => {
    mockBulkCreateFromCsv.mockResolvedValue([
      { kind: 'created', employeeId: 'emp-1', row: 1 },
    ]);

    const mockCompanyDoc = {
      data: () => ({ name: 'Test Company' }),
    };
    const mockCompaniesCollection = {
      doc: vi.fn(() => ({
        get: vi.fn().mockResolvedValue(mockCompanyDoc),
      })),
    };
    mockAdminDb.collection.mockReturnValue(mockCompaniesCollection);

    // This CSV has one valid row and one malformed row (missing cedula)
    const csvContent = `nombre,cedula,rol,email
Ana,111,Directivo,ana@co.com
Juan,,Mando Medio,juan@co.com`;

    const file = makeMockFile(csvContent, 'errors.csv');
    const mockFormData = {
      get: vi.fn().mockReturnValue(file),
    };

    const result = await actions.uploadCsv({
      locals: makeAdminLocals(['cmp-1']),
      request: { formData: () => Promise.resolve(mockFormData) } as unknown as Request,
    } as Parameters<typeof actions['uploadCsv']>[0]);

    const results = (result as { results: Array<{ row: number; kind: string; reason?: string }> }).results;
    expect(results).toHaveLength(2);
    expect(results.find((r) => r.row === 1)?.kind).toBe('created');
    expect(results.find((r) => r.row === 2)?.kind).toBe('skipped');
    expect(results.find((r) => r.row === 2)?.reason).toBe('parse_error');
  });
});

// ─── bulkResend action ────────────────────────────────────────────────────────

describe('bulkResend action', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAdminDb.collection = vi.fn();
  });

  it('missing employeeIds field → fail(422)', async () => {
    const formData = new FormData();
    // No employeeIds appended

    const result = await actions.bulkResend({
      locals: makeAdminLocals(['cmp-1']),
      request: { formData: () => Promise.resolve(formData) } as unknown as Request,
    } as Parameters<typeof actions['bulkResend']>[0]);

    expect((result as { status: number }).status).toBe(422);
    expect(mockBulkResendInvitations).not.toHaveBeenCalled();
  });

  it('employeeIds is empty array → fail(422)', async () => {
    const formData = new FormData();
    // Append nothing or empty array

    const result = await actions.bulkResend({
      locals: makeAdminLocals(['cmp-1']),
      request: { formData: () => Promise.resolve(formData) } as unknown as Request,
    } as Parameters<typeof actions['bulkResend']>[0]);

    expect((result as { status: number }).status).toBe(422);
    expect(mockBulkResendInvitations).not.toHaveBeenCalled();
  });

  it('valid IDs, mocked bulkResendInvitations returns mixed outcomes → action returns { outcomes }', async () => {
    mockBulkResendInvitations.mockResolvedValue([
      { employeeId: 'emp-1', outcome: 'sent' },
      { employeeId: 'emp-2', outcome: 'failed' },
      { employeeId: 'emp-3', outcome: 'ineligible' },
    ]);

    const mockCompanyDoc = {
      data: () => ({ name: 'Test Company' }),
    };
    const mockCompaniesCollection = {
      doc: vi.fn(() => ({
        get: vi.fn().mockResolvedValue(mockCompanyDoc),
      })),
    };
    mockAdminDb.collection.mockReturnValue(mockCompaniesCollection);

    const formData = new FormData();
    formData.append('employeeIds', 'emp-1');
    formData.append('employeeIds', 'emp-2');
    formData.append('employeeIds', 'emp-3');

    const result = await actions.bulkResend({
      locals: makeAdminLocals(['cmp-1']),
      request: { formData: () => Promise.resolve(formData) } as unknown as Request,
    } as Parameters<typeof actions['bulkResend']>[0]);

    expect((result as { outcomes: unknown[] }).outcomes).toEqual([
      { employeeId: 'emp-1', outcome: 'sent' },
      { employeeId: 'emp-2', outcome: 'failed' },
      { employeeId: 'emp-3', outcome: 'ineligible' },
    ]);
    expect(mockBulkResendInvitations).toHaveBeenCalledTimes(1);
    expect(mockBulkResendInvitations).toHaveBeenCalledWith(
      expect.objectContaining({
        companyName: 'Test Company',
      }),
      'cmp-1',
      'u1',
      ['emp-1', 'emp-2', 'emp-3']
    );
  });

  it('non-adminEmpresa user → fail(403)', async () => {
    const formData = new FormData();
    formData.append('employeeIds', 'emp-1');

    const socioLocals: { user: LocalsUser } = {
      user: { uid: 'p1', email: 'p@b.com', role: 'socio', companyIds: [] },
    };
    const result = await actions.bulkResend({
      locals: socioLocals,
      request: { formData: () => Promise.resolve(formData) } as unknown as Request,
    } as Parameters<typeof actions['bulkResend']>[0]);

    expect((result as { status: number }).status).toBe(403);
    expect(mockBulkResendInvitations).not.toHaveBeenCalled();
  });
});
