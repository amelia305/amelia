import { error } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { adminDb } from '$lib/server/firebase';
import { listCompaniesForPartner, type PartnerPortfolioRow } from '$lib/server/companies';

interface LoadResult {
  portfolio: Promise<PartnerPortfolioRow[]>;
}

export const load: PageServerLoad = async ({ locals, depends }): Promise<LoadResult> => {
  depends('app:empresas');

  const user = locals.user!; // guaranteed by (app)/+layout.server.ts

  if (user.role !== 'socio') {
    error(403, 'Acceso denegado');
  }

  return {
    portfolio: listCompaniesForPartner(adminDb, user.uid),
  };
};
