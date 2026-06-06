import { error, fail } from '@sveltejs/kit';
import { z } from 'zod';
import type { PageServerLoad, Actions } from './$types';
import { adminDb } from '$lib/server/firebase';
import {
  listEmployeesForCompany,
  createEmployee,
  archiveEmployee,
} from '$lib/server/employees';
import { orchestrateInvitation } from '$lib/server/invitation';
import { RoleSchema } from '$lib/types';
import { Resend } from 'resend';
import { RESEND_API_KEY, EMAIL_FROM } from '$env/static/private';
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
