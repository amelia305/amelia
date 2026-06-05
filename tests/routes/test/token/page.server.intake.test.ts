import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Timestamp } from 'firebase-admin/firestore';

// ─── Module mocks (must be at top level, outside describe) ───────────────────

vi.mock('$lib/server/firebase', () => ({
  adminDb: {},
}));

vi.mock('$lib/server/tokens', () => ({
  readActiveToken: vi.fn(),
  saveInProgressAnswers: vi.fn(),
}));

vi.mock('$lib/server/employees', () => ({
  getEmployee: vi.fn(),
  saveIntakeAnswer: vi.fn(),
}));

vi.mock('$lib/server/assessments', () => ({
  submitExcludedAssessment: vi.fn(),
}));

vi.mock('@sveltejs/kit', async () => {
  const actual = await vi.importActual('@sveltejs/kit');
  return {
    ...actual,
    redirect: vi.fn((status, path) => {
      const error = new Error(`REDIRECT_${status}_${path}`);
      error.name = 'SvelteKitRedirectError';
      throw error;
    }),
  };
});

vi.mock('$lib/instrument/seed', () => ({
  getQuestions: vi.fn(() => []),
  PILLAR_NAMES: {
    executive: { 1: 'Resiliencia', 2: 'V', 3: 'S', 4: 'C', 5: 'P', 6: 'L' },
    middleManagement: { 1: 'Resiliencia', 2: 'V', 3: 'S', 4: 'C', 5: 'P', 6: 'L' },
    operational: { 1: 'Resiliencia', 2: 'S', 3: 'So', 4: 'C', 5: 'B', 6: 'A' },
  },
  PILLAR_INTROS: {
    executive: { 1: '', 2: '', 3: '', 4: '', 5: '', 6: '' },
    middleManagement: { 1: '', 2: '', 3: '', 4: '', 5: '', 6: '' },
    operational: { 1: '', 2: '', 3: '', 4: '', 5: '', 6: '' },
  },
}));

// Import after mocks are registered
import { load, actions } from '../../../../src/routes/test/[token]/+page.server';
import { readActiveToken, saveInProgressAnswers } from '$lib/server/tokens';
import { getEmployee, saveIntakeAnswer } from '$lib/server/employees';
import { submitExcludedAssessment } from '$lib/server/assessments';
import { getQuestions } from '$lib/instrument/seed';

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makeLoadEvent(token: string) {
  return {
    params: { token },
  } as Parameters<typeof load>[0];
}

function makeMockTimestamp(ms: number): Timestamp {
  return { toMillis: () => ms } as unknown as Timestamp;
}

function pendingTokenValue(overrides: Record<string, unknown> = {}) {
  return {
    companyId: 'company-1',
    employeeId: 'employee-1',
    role: 'executive' as const,
    status: 'pending' as const,
    createdAt: makeMockTimestamp(Date.now() - 1000),
    expiresAt: makeMockTimestamp(Date.now() + 86_400_000),
    partialAnswers: undefined,
    ...overrides,
  };
}

function validEmployeeDetail(overrides: Record<string, unknown> = {}) {
  return {
    id: 'employee-1',
    name: 'Juan Pérez',
    email: 'juan@co.com',
    role: 'executive' as const,
    nationalId: '12345678',
    birthDate: null,
    gender: null,
    tenureMonths: null,
    archived: false,
    createdAt: new Date(),
    createdBy: 'admin-uid',
    ...overrides,
  };
}

function makeSaveProgressRequest(payload: unknown): Request {
  const body = new URLSearchParams({ payload: JSON.stringify(payload) });
  return new Request('http://localhost/test/tok', {
    method: 'POST',
    body: body.toString(),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  });
}

function makeNoPayloadRequest(): Request {
  const body = new URLSearchParams();
  return new Request('http://localhost/test/tok', {
    method: 'POST',
    body: body.toString(),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  });
}

function makeActionEvent(token: string, request: Request) {
  return {
    params: { token },
    request,
  } as Parameters<typeof actions['saveProgress']>[0];
}

// ─── load — intakeFields ──────────────────────────────────────────────────────

describe('load — intake fields', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns intakeFields from employee doc', async () => {
    const tokenData = pendingTokenValue();
    vi.mocked(readActiveToken).mockResolvedValue({
      ok: true,
      value: { ref: {} as never, data: tokenData },
    });
    vi.mocked(getEmployee).mockResolvedValue(
      validEmployeeDetail({
        birthDate: '1990-01-15',
        gender: 'male',
        tenureMonths: 24,
      })
    );
    vi.mocked(getQuestions).mockReturnValue([]);

    const result = await load(makeLoadEvent('tok-abc'));
    if (!result) throw new Error('expected load to return data');

    expect(result.intakeFields).toEqual({
      birthDate: '1990-01-15',
      gender: 'male',
      tenureMonths: 24,
    });
  });

  it('returns all 3 intakeFields as null when employee has nulls', async () => {
    const tokenData = pendingTokenValue();
    vi.mocked(readActiveToken).mockResolvedValue({
      ok: true,
      value: { ref: {} as never, data: tokenData },
    });
    vi.mocked(getEmployee).mockResolvedValue(validEmployeeDetail());
    vi.mocked(getQuestions).mockReturnValue([]);

    const result = await load(makeLoadEvent('tok-abc'));
    if (!result) throw new Error('expected load to return data');

    expect(result.intakeFields).toEqual({
      birthDate: null,
      gender: null,
      tenureMonths: null,
    });
  });

  it('throws 500 when getEmployee returns null (employee doc missing)', async () => {
    const tokenData = pendingTokenValue();
    vi.mocked(readActiveToken).mockResolvedValue({
      ok: true,
      value: { ref: {} as never, data: tokenData },
    });
    vi.mocked(getEmployee).mockResolvedValue(null);

    await expect(load(makeLoadEvent('tok-abc'))).rejects.toMatchObject({ status: 500 });
  });

  it('calls getEmployee with companyId and employeeId from token', async () => {
    const tokenData = pendingTokenValue({
      companyId: 'cmp-custom',
      employeeId: 'emp-custom',
    });
    vi.mocked(readActiveToken).mockResolvedValue({
      ok: true,
      value: { ref: {} as never, data: tokenData },
    });
    vi.mocked(getEmployee).mockResolvedValue(validEmployeeDetail());
    vi.mocked(getQuestions).mockReturnValue([]);

    await load(makeLoadEvent('tok-abc'));

    expect(getEmployee).toHaveBeenCalledWith(
      {},
      'emp-custom',
      'cmp-custom'
    );
  });
});

// ─── actions.saveProgress — kind: 'intake' ────────────────────────────────────

describe('actions.saveProgress — kind: "intake"', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('valid intake payload returns { ok: true }', async () => {
    const tokenData = pendingTokenValue();
    vi.mocked(readActiveToken).mockResolvedValue({
      ok: true,
      value: { ref: {} as never, data: tokenData },
    });
    vi.mocked(saveIntakeAnswer).mockResolvedValue({ ok: true, value: undefined });

    const payload = {
      kind: 'intake',
      birthDate: '1990-01-15',
      gender: 'male',
      tenureMonths: 24,
    };
    const result = await actions.saveProgress(
      makeActionEvent('tok-abc', makeSaveProgressRequest(payload))
    );

    expect(result).toEqual({ ok: true });
    expect(saveIntakeAnswer).toHaveBeenCalledWith(
      {},
      'company-1',
      'employee-1',
      expect.objectContaining({
        birthDate: '1990-01-15',
        gender: 'male',
        tenureMonths: 24,
      })
    );
  });

  it('missing kind field returns fail(400)', async () => {
    const payload = {
      birthDate: '1990-01-15',
      gender: 'male',
      tenureMonths: 24,
    };
    const result = await actions.saveProgress(
      makeActionEvent('tok-abc', makeSaveProgressRequest(payload))
    );

    expect((result as { status: number }).status).toBe(400);
  });

  it('invalid gender enum returns fail(400)', async () => {
    const tokenData = pendingTokenValue();
    vi.mocked(readActiveToken).mockResolvedValue({
      ok: true,
      value: { ref: {} as never, data: tokenData },
    });

    const payload = {
      kind: 'intake',
      birthDate: '1990-01-15',
      gender: 'invalid',
      tenureMonths: 24,
    };
    const result = await actions.saveProgress(
      makeActionEvent('tok-abc', makeSaveProgressRequest(payload))
    );

    expect((result as { status: number }).status).toBe(400);
  });

  it('tenureMonths > 600 returns fail(400)', async () => {
    const tokenData = pendingTokenValue();
    vi.mocked(readActiveToken).mockResolvedValue({
      ok: true,
      value: { ref: {} as never, data: tokenData },
    });

    const payload = {
      kind: 'intake',
      birthDate: '1990-01-15',
      gender: 'male',
      tenureMonths: 601,
    };
    const result = await actions.saveProgress(
      makeActionEvent('tok-abc', makeSaveProgressRequest(payload))
    );

    expect((result as { status: number }).status).toBe(400);
  });

  it('invalid birthDate format returns fail(400)', async () => {
    const tokenData = pendingTokenValue();
    vi.mocked(readActiveToken).mockResolvedValue({
      ok: true,
      value: { ref: {} as never, data: tokenData },
    });

    const payload = {
      kind: 'intake',
      birthDate: '01-15-1990',
      gender: 'male',
      tenureMonths: 24,
    };
    const result = await actions.saveProgress(
      makeActionEvent('tok-abc', makeSaveProgressRequest(payload))
    );

    expect((result as { status: number }).status).toBe(400);
  });

  it('resolves companyId and employeeId from token doc, not request body', async () => {
    const tokenData = pendingTokenValue({
      companyId: 'cmp-from-token',
      employeeId: 'emp-from-token',
    });
    vi.mocked(readActiveToken).mockResolvedValue({
      ok: true,
      value: { ref: {} as never, data: tokenData },
    });
    vi.mocked(saveIntakeAnswer).mockResolvedValue({ ok: true, value: undefined });

    const payload = {
      kind: 'intake',
      birthDate: '1990-01-15',
      gender: 'female',
      tenureMonths: 36,
      companyId: 'spoofed-company',
      employeeId: 'spoofed-employee',
    };
    await actions.saveProgress(
      makeActionEvent('tok-abc', makeSaveProgressRequest(payload))
    );

    // Verify the token doc was read (companyId/employeeId come from there)
    expect(readActiveToken).toHaveBeenCalledWith({}, 'tok-abc');
    expect(saveIntakeAnswer).toHaveBeenCalledWith(
      expect.anything(),
      'cmp-from-token',
      'emp-from-token',
      expect.anything()
    );
  });

  it('returns fail(400) when payload field is missing', async () => {
    const result = await actions.saveProgress(
      makeActionEvent('tok-abc', makeNoPayloadRequest())
    );

    expect((result as { status: number }).status).toBe(400);
  });

  it('propagates saveIntakeAnswer error as fail(status, message)', async () => {
    const tokenData = pendingTokenValue();
    vi.mocked(readActiveToken).mockResolvedValue({
      ok: true,
      value: { ref: {} as never, data: tokenData },
    });
    vi.mocked(saveIntakeAnswer).mockResolvedValue({
      ok: false,
      status: 500,
      message: 'Firestore error',
    });

    const payload = {
      kind: 'intake',
      birthDate: '1990-01-15',
      gender: 'male',
      tenureMonths: 24,
    };
    const result = await actions.saveProgress(
      makeActionEvent('tok-abc', makeSaveProgressRequest(payload))
    );

    expect((result as Record<string, unknown>).status).toBe(500);
    // SvelteKit fail() wraps data in a .data property
    const resultData = (result as unknown as { data: Record<string, unknown> }).data || {};
    expect(resultData.message).toBe('Firestore error');
  });

  it('tenureMonths < 3 (tenure=0) calls submitExcludedAssessment and redirects to /test/thank-you?reason=excluded', async () => {
    const tokenData = pendingTokenValue({
      role: 'operational',
    });
    vi.mocked(readActiveToken).mockResolvedValue({
      ok: true,
      value: { ref: {} as never, data: tokenData },
    });
    vi.mocked(saveIntakeAnswer).mockResolvedValue({ ok: true, value: undefined });
    vi.mocked(submitExcludedAssessment).mockResolvedValue({ assessmentId: 'assessment-001' });

    const payload = {
      kind: 'intake',
      birthDate: '1990-01-15',
      gender: 'male',
      tenureMonths: 0,
    };

    try {
      await actions.saveProgress(
        makeActionEvent('tok-abc', makeSaveProgressRequest(payload))
      );
      throw new Error('Expected redirect to be thrown');
    } catch (err: any) {
      expect(err.message).toContain('REDIRECT_303_/test/thank-you?reason=excluded');
    }

    expect(submitExcludedAssessment).toHaveBeenCalledWith(
      {},
      expect.objectContaining({
        tokenValue: 'tok-abc',
        companyId: 'company-1',
        employeeId: 'employee-1',
        role: 'operational',
        tenureMonths: 0,
      })
    );
  });

  it('tenureMonths < 3 (tenure=1) calls submitExcludedAssessment and redirects', async () => {
    const tokenData = pendingTokenValue();
    vi.mocked(readActiveToken).mockResolvedValue({
      ok: true,
      value: { ref: {} as never, data: tokenData },
    });
    vi.mocked(saveIntakeAnswer).mockResolvedValue({ ok: true, value: undefined });
    vi.mocked(submitExcludedAssessment).mockResolvedValue({ assessmentId: 'assessment-002' });

    const payload = {
      kind: 'intake',
      birthDate: '1990-01-15',
      gender: 'female',
      tenureMonths: 1,
    };

    try {
      await actions.saveProgress(
        makeActionEvent('tok-abc', makeSaveProgressRequest(payload))
      );
      throw new Error('Expected redirect to be thrown');
    } catch (err: any) {
      expect(err.message).toContain('REDIRECT_303_/test/thank-you?reason=excluded');
    }

    expect(submitExcludedAssessment).toHaveBeenCalled();
  });

  it('tenureMonths < 3 (tenure=2) calls submitExcludedAssessment and redirects', async () => {
    const tokenData = pendingTokenValue();
    vi.mocked(readActiveToken).mockResolvedValue({
      ok: true,
      value: { ref: {} as never, data: tokenData },
    });
    vi.mocked(saveIntakeAnswer).mockResolvedValue({ ok: true, value: undefined });
    vi.mocked(submitExcludedAssessment).mockResolvedValue({ assessmentId: 'assessment-003' });

    const payload = {
      kind: 'intake',
      birthDate: '1990-01-15',
      gender: 'male',
      tenureMonths: 2,
    };

    try {
      await actions.saveProgress(
        makeActionEvent('tok-abc', makeSaveProgressRequest(payload))
      );
      throw new Error('Expected redirect to be thrown');
    } catch (err: any) {
      expect(err.message).toContain('REDIRECT_303_/test/thank-you?reason=excluded');
    }

    expect(submitExcludedAssessment).toHaveBeenCalled();
  });

  it('tenureMonths >= 3 (tenure=3) returns { ok: true } without calling submitExcludedAssessment', async () => {
    const tokenData = pendingTokenValue();
    vi.mocked(readActiveToken).mockResolvedValue({
      ok: true,
      value: { ref: {} as never, data: tokenData },
    });
    vi.mocked(saveIntakeAnswer).mockResolvedValue({ ok: true, value: undefined });

    const payload = {
      kind: 'intake',
      birthDate: '1990-01-15',
      gender: 'male',
      tenureMonths: 3,
    };

    const result = await actions.saveProgress(
      makeActionEvent('tok-abc', makeSaveProgressRequest(payload))
    );

    expect(result).toEqual({ ok: true });
    expect(submitExcludedAssessment).not.toHaveBeenCalled();
  });

  it('tenureMonths >= 3 (tenure=24) returns { ok: true } without calling submitExcludedAssessment', async () => {
    const tokenData = pendingTokenValue();
    vi.mocked(readActiveToken).mockResolvedValue({
      ok: true,
      value: { ref: {} as never, data: tokenData },
    });
    vi.mocked(saveIntakeAnswer).mockResolvedValue({ ok: true, value: undefined });

    const payload = {
      kind: 'intake',
      birthDate: '1990-01-15',
      gender: 'female',
      tenureMonths: 24,
    };

    const result = await actions.saveProgress(
      makeActionEvent('tok-abc', makeSaveProgressRequest(payload))
    );

    expect(result).toEqual({ ok: true });
    expect(submitExcludedAssessment).not.toHaveBeenCalled();
  });

  it('tenureMonths < 3 propagates submitExcludedAssessment errors (no longer masked as fail(500))', async () => {
    // The bare try/catch that masked real errors as a generic fail(500) was removed
    // (it hid token-state errors and broke the redirect). Errors now propagate so the
    // real status/cause surfaces instead of a silent 500.
    const tokenData = pendingTokenValue();
    vi.mocked(readActiveToken).mockResolvedValue({
      ok: true,
      value: { ref: {} as never, data: tokenData },
    });
    vi.mocked(saveIntakeAnswer).mockResolvedValue({ ok: true, value: undefined });
    vi.mocked(submitExcludedAssessment).mockRejectedValue(new Error('Firestore error'));

    const payload = {
      kind: 'intake',
      birthDate: '1990-01-15',
      gender: 'male',
      tenureMonths: 2,
    };

    await expect(
      actions.saveProgress(makeActionEvent('tok-abc', makeSaveProgressRequest(payload)))
    ).rejects.toThrow('Firestore error');
  });
});

// ─── actions.saveProgress — kind: 'pillar' (unchanged) ────────────────────────

describe('actions.saveProgress — kind: "pillar" (unchanged)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('pillar branch still routes to saveInProgressAnswers', async () => {
    vi.mocked(saveInProgressAnswers).mockResolvedValue({ ok: true, value: undefined });

    const answers = Array.from({ length: 7 }, (_, i) => ({
      questionId: `executive-p1-q${i + 1}`,
      value: 3 as const,
    }));
    const payload = {
      kind: 'pillar',
      pillar: 1,
      answers,
    };
    const result = await actions.saveProgress(
      makeActionEvent('tok-abc', makeSaveProgressRequest(payload))
    );

    expect(result).toEqual({ ok: true });
    expect(saveInProgressAnswers).toHaveBeenCalledWith(
      {},
      'tok-abc',
      1,
      expect.arrayContaining([expect.objectContaining({ questionId: 'executive-p1-q1' })])
    );
  });

  it('pillar_mismatch validation still rejects mismatched pillar/answers', async () => {
    const answers = Array.from({ length: 7 }, (_, i) => ({
      questionId: `executive-p2-q${i + 1}`,
      value: 3 as const,
    }));
    const payload = {
      kind: 'pillar',
      pillar: 1,
      answers,
    };
    const result = await actions.saveProgress(
      makeActionEvent('tok-abc', makeSaveProgressRequest(payload))
    );

    expect((result as { status: number }).status).toBe(400);
  });
});
