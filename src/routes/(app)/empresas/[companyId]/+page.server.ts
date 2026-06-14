import { error, fail } from '@sveltejs/kit';
import { z } from 'zod';
import { Resend } from 'resend';
import { RESEND_API_KEY, EMAIL_FROM } from '$env/static/private';
import { PUBLIC_BASE_URL } from '$env/static/public';
import type { PageServerLoad, Actions } from './$types';
import { adminDb } from '$lib/server/firebase';
import {
  getCompanyForPartner,
  listAnonymousAssessmentsForCompany,
  computePillarAverages,
  renameCompany,
  type CompanyWithId,
  type PartnerAssessmentRow,
  type PillarAverages,
} from '$lib/server/companies';
import { resendAdminInvite } from '$lib/server/admin-invites';

// Module-scope Resend client (same pattern as empresas/+page.server.ts)
const resend = new Resend(RESEND_API_KEY);

const RenameSchema = z.object({
  name: z.string().min(1, 'El nombre es requerido'),
});

interface LoadResult {
  company: CompanyWithId;
  rows: PartnerAssessmentRow[];
  pillarAverages: PillarAverages;
  excludedCount: number;
}

export const load: PageServerLoad = async ({ locals, params }): Promise<LoadResult> => {
  const user = locals.user!; // guaranteed by (app)/+layout.server.ts

  if (user.role !== 'socio') {
    error(403, 'Acceso denegado');
  }

  const company = await getCompanyForPartner(adminDb, params.companyId, user.uid);
  if (!company) {
    error(404, 'Empresa no encontrada');
  }

  const rows = await listAnonymousAssessmentsForCompany(adminDb, params.companyId);
  const excludedCount = rows.filter((r) => r.excludedFromStats).length;
  const pillarAverages = computePillarAverages(rows);

  return { company, rows, pillarAverages, excludedCount };
};

export const actions: Actions = {
  rename: async ({ locals, params, request }) => {
    const user = locals.user!;

    if (user.role !== 'socio') {
      error(403, 'Acceso denegado');
    }

    const formData = await request.formData();
    const parsed = RenameSchema.safeParse({ name: formData.get('name') });
    if (!parsed.success) {
      return fail(422, { errors: parsed.error.flatten().fieldErrors });
    }

    const result = await renameCompany(adminDb, {
      companyId: params.companyId,
      partnerUid: user.uid,
      name: parsed.data.name,
      actorUid: user.uid,
    });

    if (!result.ok) {
      if (result.reason === 'not_found') {
        return fail(404, { message: 'Empresa no encontrada' });
      }
    }

    return { success: true, action: 'renamed' };
  },

  resendInvite: async ({ locals, params }) => {
    const user = locals.user!;

    if (user.role !== 'socio') {
      error(403, 'Acceso denegado');
    }

    const result = await resendAdminInvite(
      { db: adminDb, client: resend, from: EMAIL_FROM, baseUrl: PUBLIC_BASE_URL },
      { companyId: params.companyId, partnerUid: user.uid, actorUid: user.uid }
    );

    if (!result.ok) {
      if (result.reason === 'not_found') {
        return fail(404, { message: 'Empresa no encontrada' });
      }
      if (result.reason === 'already_claimed') {
        return fail(409, { reason: 'already_claimed' });
      }
      if (result.reason === 'no_pending_invite') {
        return fail(409, { reason: 'no_pending_invite' });
      }
      // mint_failed
      return fail(500, { message: 'Error al generar nueva invitación' });
    }

    return { success: true, action: 'resent', emailSent: result.emailSent };
  },
};
