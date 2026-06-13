import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { ClaimRequestSchema, type ClaimResult } from '$lib/types';
import { claimAdminInvite } from '$lib/server/admin-invites';
import { adminDb, adminApp } from '$lib/server/firebase';
import { getAuth } from 'firebase-admin/auth';

type FailReason = Extract<ClaimResult, { ok: false }>['reason'];

const STATUS: Record<FailReason, number> = {
  not_found: 404,
  email_mismatch: 403,
  email_unverified: 403,
  invalid_token: 400,
  already_claimed: 409,
  expired: 410,
};

export const POST: RequestHandler = async ({ request }) => {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false }, { status: 400 });
  }

  const parsed = ClaimRequestSchema.safeParse(body);
  if (!parsed.success) {
    return json({ ok: false }, { status: 400 });
  }

  const { idToken, inviteToken } = parsed.data;
  const deps = { db: adminDb, auth: getAuth(adminApp) };
  const result = await claimAdminInvite(deps, { idToken, inviteToken });

  if (result.ok) return json(result, { status: 200 });
  return json(result, { status: STATUS[result.reason] });
};
