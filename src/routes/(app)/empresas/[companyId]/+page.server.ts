import { error } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { adminDb } from '$lib/server/firebase';
import {
  getCompanyForPartner,
  listAnonymousAssessmentsForCompany,
  computePillarAverages,
  type CompanyWithId,
  type PartnerAssessmentRow,
  type PillarAverages,
} from '$lib/server/companies';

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
