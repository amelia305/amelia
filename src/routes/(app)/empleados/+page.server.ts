import { error, fail } from '@sveltejs/kit';
import { z } from 'zod';
import type { PageServerLoad, Actions } from './$types';
import { adminDb } from '$lib/server/firebase';
import {
  listEmployeesForCompany,
  createEmployee,
  archiveEmployee,
  bulkCreateEmployeesFromCsv,
  bulkResendInvitations,
  type BulkResendOutcome,
} from '$lib/server/employees';
import { orchestrateInvitation } from '$lib/server/invitation';
import { parseEmployeeCsv } from '$lib/server/csv';
import { RoleSchema, type CsvIngestResult } from '$lib/types';
import { Resend } from 'resend';
import { RESEND_API_KEY, EMAIL_FROM, CSV_MAX_ROWS } from '$env/static/private';
import { PUBLIC_BASE_URL } from '$env/static/public';

interface LoadResult {
  employees: Promise<Awaited<ReturnType<typeof listEmployeesForCompany>>>;
  companyId: string;
}

export const load: PageServerLoad = async ({ locals, url, depends }): Promise<LoadResult> => {
  depends('app:employees');

  const user = locals.user!;

  if (user.role !== 'adminEmpresa') {
    throw error(403, 'Acceso denegado');
  }

  const companyId = (user.companyIds ?? [])[0];
  if (!companyId) {
    return { employees: Promise.resolve([]), companyId: '' };
  }

  const showArchived = url.searchParams.get('showArchived') === '1';

  return {
    employees: listEmployeesForCompany(adminDb, companyId, { showArchived }),
    companyId,
  };
};

// ─── Zod schemas for form actions ─────────────────────────────────────────────

const CreateEmployeeSchema = z.object({
  name: z.string().min(1, 'Nombre requerido'),
  email: z.string().email('Correo inválido'),
  role: RoleSchema,
  nationalId: z.string().min(1, 'Cédula requerida'),
});

const ArchiveEmployeeSchema = z.object({
  employeeId: z.string().min(1),
});

const BulkResendSchema = z.object({
  employeeIds: z.array(z.string().min(1)).min(1, 'Seleccioná al menos un empleado'),
});

// ─── Actions ──────────────────────────────────────────────────────────────────

export const actions: Actions = {
  createEmployee: async ({ request, locals }) => {
    const user = locals.user;
    if (!user || user.role !== 'adminEmpresa') {
      return fail(403, { error: 'Acceso denegado' });
    }

    const companyId = (user.companyIds ?? [])[0];
    if (!companyId) {
      return fail(400, { error: 'Sin empresa asignada' });
    }

    const formData = await request.formData();
    const raw = {
      name: formData.get('name'),
      email: formData.get('email'),
      role: formData.get('role'),
      nationalId: formData.get('nationalId'),
    };

    const parsed = CreateEmployeeSchema.safeParse(raw);
    if (!parsed.success) {
      const fieldErrors = parsed.error.flatten().fieldErrors;
      return fail(422, { fieldErrors });
    }

    try {
      const { id } = await createEmployee(adminDb, parsed.data, companyId, user.uid);

      const invitation = await orchestrateInvitation({
        db: adminDb,
        companyId,
        employeeId: id,
        employeeName: parsed.data.name,
        employeeEmail: parsed.data.email,
        actorUid: user.uid,
        resend: new Resend(RESEND_API_KEY),
        from: EMAIL_FROM,
        baseUrl: PUBLIC_BASE_URL,
      });

      return {
        success: true,
        employeeId: id,
        invitation,
      };
    } catch (err) {
      return fail(500, { error: 'Error al crear empleado' });
    }
  },

  uploadCsv: async ({ request, locals }) => {
    const user = locals.user;
    if (!user || user.role !== 'adminEmpresa') {
      return fail(403, { error: 'Acceso denegado' });
    }

    const companyId = (user.companyIds ?? [])[0];
    if (!companyId) {
      return fail(400, { error: 'Sin empresa asignada' });
    }

    // Parse CSV_MAX_ROWS env var — coerce to int, default 500 on any failure.
    const maxRows = z.coerce.number().int().min(1).catch(500).parse(CSV_MAX_ROWS);
    const maxBytes = maxRows * 200;

    const formData = await request.formData();
    const fileRaw = formData.get('csvFile');

    // Guard: must be a File (multipart upload), not a plain string.
    const fileParsed = z.instanceof(File).safeParse(fileRaw);
    if (!fileParsed.success) {
      return fail(422, { error: 'Archivo CSV requerido' });
    }
    const file = fileParsed.data;

    // Byte-size pre-check before reading the stream.
    if (file.size > maxBytes) {
      return fail(400, { error: 'Archivo demasiado grande' });
    }

    const text = await file.text();
    const { rows, parseErrors } = parseEmployeeCsv(text);

    // Row count check (total parsed + errors counts toward the cap).
    if (rows.length + parseErrors.length > maxRows) {
      return fail(400, { error: `El CSV supera las ${maxRows} filas` });
    }

    // Pre-fetch company name once — passed to bulkCreateEmployeesFromCsv so
    // orchestrateInvitation skips 1 point-read per employee (arch amendment).
    const companyDoc = await adminDb.collection('companies').doc(companyId).get();
    const companyName = z.string().catch('').parse(companyDoc.data()?.['name']);

    const resend = new Resend(RESEND_API_KEY);
    const bulkResults = await bulkCreateEmployeesFromCsv(
      { db: adminDb, resend, from: EMAIL_FROM, baseUrl: PUBLIC_BASE_URL, companyName },
      companyId,
      user.uid,
      rows
    );

    // Merge parse errors into results as skipped/parse_error entries.
    const parseErrorResults: CsvIngestResult[] = parseErrors.map(({ row }) => ({
      kind: 'skipped',
      reason: 'parse_error',
      row,
    }));

    const results: CsvIngestResult[] = [...bulkResults, ...parseErrorResults].sort(
      (a, b) => a.row - b.row
    );

    return { results };
  },

  bulkResend: async ({ request, locals }) => {
    const user = locals.user;
    if (!user || user.role !== 'adminEmpresa') {
      return fail(403, { error: 'Acceso denegado' });
    }

    const companyId = (user.companyIds ?? [])[0];
    if (!companyId) {
      return fail(400, { error: 'Sin empresa asignada' });
    }

    const formData = await request.formData();
    const parsed = BulkResendSchema.safeParse({ employeeIds: formData.getAll('employeeIds') });
    if (!parsed.success) {
      return fail(422, { error: parsed.error.flatten().fieldErrors.employeeIds?.[0] ?? 'IDs inválidos' });
    }

    // Pre-fetch company name once so orchestrateInvitation skips per-employee point-reads.
    const companyDoc = await adminDb.collection('companies').doc(companyId).get();
    const companyName = z.string().catch('').parse(companyDoc.data()?.['name']);

    const outcomes: BulkResendOutcome[] = await bulkResendInvitations(
      { db: adminDb, resend: new Resend(RESEND_API_KEY), from: EMAIL_FROM, baseUrl: PUBLIC_BASE_URL, companyName },
      companyId,
      user.uid,
      parsed.data.employeeIds
    );

    return { outcomes };
  },

  archiveEmployee: async ({ request, locals }) => {
    const user = locals.user;
    if (!user || user.role !== 'adminEmpresa') {
      return fail(403, { error: 'Acceso denegado' });
    }

    const companyId = (user.companyIds ?? [])[0];
    if (!companyId) {
      return fail(400, { error: 'Sin empresa asignada' });
    }

    const formData = await request.formData();
    const parsed = ArchiveEmployeeSchema.safeParse({ employeeId: formData.get('employeeId') });
    if (!parsed.success) {
      return fail(422, { error: 'ID de empleado inválido' });
    }

    try {
      await archiveEmployee(adminDb, parsed.data.employeeId, companyId, user.uid);
      return { success: true };
    } catch (err) {
      return fail(500, { error: err instanceof Error ? err.message : 'Error al archivar empleado' });
    }
  },
};
