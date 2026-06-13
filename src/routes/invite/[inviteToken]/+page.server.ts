import { error, redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { adminDb } from '$lib/server/firebase';
import { readClaimableInvite } from '$lib/server/admin-invites';

export const load: PageServerLoad = async ({ params, locals }) => {
  if (locals.user) redirect(303, '/dashboard');

  const result = await readClaimableInvite(adminDb, params.inviteToken);

  if (result.state === 'not_found') {
    error(404, 'Invitación no encontrada');
  }

  if (result.state === 'expired') return { state: 'expired' as const };
  if (result.state === 'claimed') return { state: 'claimed' as const };

  const [local, domain] = result.email.split('@');
  const maskedEmail = `${local[0]}***@${domain}`;

  return {
    state: 'claimable' as const,
    companyName: result.companyName,
    maskedEmail,
  };
};
