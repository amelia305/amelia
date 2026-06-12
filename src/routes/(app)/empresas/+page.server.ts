import { error, fail } from '@sveltejs/kit';
import type { PageServerLoad, Actions } from './$types';
import { adminDb } from '$lib/server/firebase';
import { listCompaniesForPartner, type PartnerPortfolioRow } from '$lib/server/companies';
import { createCompanyWithAdminInvite, dispatchAdminInviteEmail } from '$lib/server/admin-invites';
import { RESEND_API_KEY, EMAIL_FROM } from '$env/static/private';
import { PUBLIC_BASE_URL } from '$env/static/public';
import { Resend } from 'resend';
import { z } from 'zod';

const resend = new Resend(RESEND_API_KEY);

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

// ─── Validation ───────────────────────────────────────────────────────────────

const CreateEmpresaSchema = z.object({
  name: z.string().min(1, 'El nombre es requerido'),
  adminEmail: z.string().email('Correo electrónico inválido'),
});

// ─── Actions ──────────────────────────────────────────────────────────────────

export const actions: Actions = {
  create: async ({ request, locals }) => {
    const user = locals.user!;

    if (user.role !== 'socio') {
      error(403, 'Acceso denegado');
    }

    const formData = await request.formData();
    const raw = {
      name: formData.get('name'),
      adminEmail: formData.get('adminEmail'),
    };

    const parsed = CreateEmpresaSchema.safeParse(raw);
    if (!parsed.success) {
      return fail(422, { errors: parsed.error.flatten().fieldErrors });
    }

    const { name, adminEmail } = parsed.data;

    const result = await createCompanyWithAdminInvite(adminDb, {
      name,
      adminEmail,
      partnerUid: user.uid,
      actorUid: user.uid,
    });

    if (!result.ok) {
      return fail(result.status, { message: result.message });
    }

    const emailResult = await dispatchAdminInviteEmail(
      { db: adminDb, client: resend, from: EMAIL_FROM, baseUrl: PUBLIC_BASE_URL },
      {
        inviteToken: result.inviteToken,
        email: result.email,
        companyName: result.companyName,
        expiresAt: result.expiresAt,
      }
    );

    return {
      success: true,
      invitation: {
        ok: emailResult.ok,
        email: result.email,
      },
    };
  },
};
