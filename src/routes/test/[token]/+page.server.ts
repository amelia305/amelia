import type { PageServerLoad, Actions } from './$types';
import { error, fail, redirect } from '@sveltejs/kit';
import { z } from 'zod';
import { adminDb } from '$lib/server/firebase';
import { readActiveToken, saveInProgressAnswers } from '$lib/server/tokens';
import { getEmployee, saveIntakeAnswer } from '$lib/server/employees';
import { submitAssessment, submitExcludedAssessment } from '$lib/server/assessments';
import { getQuestions, PILLAR_NAMES } from '$lib/instrument/seed';
import { AnswerSchema, GenderSchema, isExcludedTenure } from '$lib/types';
import type { Role, Answer, Question } from '$lib/types';

const parseJsonString = (val: unknown): unknown => JSON.parse(String(val));

const PillarIndexSchema = z.union([
  z.literal(1),
  z.literal(2),
  z.literal(3),
  z.literal(4),
  z.literal(5),
  z.literal(6),
]);

// z.discriminatedUnion does not accept ZodEffects (produced by .refine()), so the
// pillar_mismatch check is applied as a superRefine on the overall union output.
const SaveProgressDiscriminatedSchema = z
  .discriminatedUnion('kind', [
    z.object({
      kind: z.literal('intake'),
      birthDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      gender: GenderSchema,
      tenureMonths: z.number().int().min(0).max(600),
    }),
    z.object({
      kind: z.literal('pillar'),
      pillar: PillarIndexSchema,
      answers: AnswerSchema.array().max(7),
    }),
  ])
  .superRefine((val, ctx) => {
    if (
      val.kind === 'pillar' &&
      !val.answers.every((a) => a.questionId.includes(`-p${val.pillar}-q`))
    ) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'pillar_mismatch' });
    }
  });

const JsonSaveProgressSchema = z.preprocess(parseJsonString, SaveProgressDiscriminatedSchema);

const JsonSubmitSchema = z.preprocess(parseJsonString, AnswerSchema.array().length(42));

interface LoadResult {
  tokenValue: string;
  role: Role;
  questions: readonly Question[];
  pillarNames: Record<1 | 2 | 3 | 4 | 5 | 6, string>;
  partialAnswers: Answer[];
  intakeFields: { birthDate: string | null; gender: string | null; tenureMonths: number | null };
}

export const load: PageServerLoad = async ({ params }): Promise<LoadResult> => {
  const result = await readActiveToken(adminDb, params.token);

  if (!result.ok) {
    if (result.status === 404) {
      error(404, 'Token de evaluación no encontrado.');
    }
    if (result.status === 410) {
      error(410, 'Este enlace ya fue utilizado o ha expirado.');
    }
    error(500, 'Error al verificar el token.');
  }

  const { data: token } = result.value;

  // getEmployee requires employeeId + companyId from the token doc, so it cannot
  // be parallelised with readActiveToken. This is a single point-read (not a
  // collection scan) and the added latency is acceptable.
  const employee = await getEmployee(adminDb, token.employeeId, token.companyId);
  if (employee === null) {
    // Token points to a non-existent employee — data integrity violation.
    error(500, 'Employee not found for token');
  }

  // Defense-in-depth: an employee whose tenure is already known to be insufficient
  // must never reach the instrument, regardless of client state (resume, stale
  // bundle, JS disabled). The excluded assessment itself is written by the intake
  // action; this load guard only prevents the pillars from rendering.
  if (employee.tenureMonths !== null && isExcludedTenure(employee.tenureMonths)) {
    redirect(303, '/test/thank-you?reason=excluded');
  }

  return {
    tokenValue: params.token,
    role: token.role,
    questions: getQuestions(token.role),
    pillarNames: PILLAR_NAMES[token.role],
    partialAnswers: token.partialAnswers ?? [],
    intakeFields: {
      birthDate: employee.birthDate,
      gender: employee.gender,
      tenureMonths: employee.tenureMonths,
    },
  };
};

export const actions: Actions = {
  saveProgress: async ({ request, params }) => {
    const formData = await request.formData();
    const rawPayload = formData.get('payload');

    if (rawPayload === null) {
      return fail(400, { message: 'Missing payload field.' });
    }

    const parsed = JsonSaveProgressSchema.safeParse(rawPayload);
    if (!parsed.success) {
      return fail(400, { message: 'Invalid payload format.' });
    }

    if (parsed.data.kind === 'intake') {
      // Resolve companyId + employeeId from the token doc — never from the request body.
      const tokenResult = await readActiveToken(adminDb, params.token);
      if (!tokenResult.ok) {
        return fail(tokenResult.status, { message: tokenResult.message });
      }
      const { companyId, employeeId } = tokenResult.value.data;
      const intakeResult = await saveIntakeAnswer(adminDb, companyId, employeeId, {
        birthDate: parsed.data.birthDate,
        gender: parsed.data.gender,
        tenureMonths: parsed.data.tenureMonths,
      });
      if (!intakeResult.ok) {
        return fail(intakeResult.status, { message: intakeResult.message });
      }

      // Short-circuit: employees with insufficient tenure are excluded from scoring (ADR-004).
      // Errors from submitExcludedAssessment propagate with their real status (409/410/500)
      // rather than being masked — redirect() throws and must not be wrapped in try/catch.
      if (isExcludedTenure(parsed.data.tenureMonths)) {
        await submitExcludedAssessment(adminDb, {
          tokenValue: params.token,
          companyId,
          employeeId,
          role: tokenResult.value.data.role,
          tenureMonths: parsed.data.tenureMonths,
        });
        redirect(303, '/test/thank-you?reason=excluded');
      }

      return { ok: true };
    }

    // kind === 'pillar' — existing flow unchanged.
    const { pillar, answers } = parsed.data;
    const result = await saveInProgressAnswers(adminDb, params.token, pillar, answers);
    if (!result.ok) {
      return fail(result.status, { message: result.message });
    }

    return { ok: true };
  },

  submitTest: async ({ request, params }) => {
    const formData = await request.formData();
    const rawAnswers = formData.get('answers');

    if (typeof rawAnswers !== 'string') {
      return fail(400, { message: 'Missing answers field.' });
    }

    const parsed = JsonSubmitSchema.safeParse(rawAnswers);
    if (!parsed.success) {
      return fail(400, { message: 'Se requieren exactamente 42 respuestas válidas.' });
    }

    const tokenResult = await readActiveToken(adminDb, params.token);
    if (!tokenResult.ok) {
      if (tokenResult.status === 410) {
        error(410, 'Este enlace ya fue utilizado o ha expirado.');
      }
      if (tokenResult.status === 404) {
        error(404, 'Token de evaluación no encontrado.');
      }
      error(500, 'Error al verificar el token.');
    }

    const { companyId, employeeId, role } = tokenResult.value.data;

    await submitAssessment(adminDb, {
      tokenValue: params.token,
      companyId,
      employeeId,
      role,
      answers: parsed.data,
    });

    redirect(303, '/test/thank-you');
  },
};
