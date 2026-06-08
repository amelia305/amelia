import { Timestamp } from 'firebase-admin/firestore';
import type { Firestore } from 'firebase-admin/firestore';
import { z } from 'zod';
import { createTokenForEmployee } from './tokens';
import { sendInvitationEmail } from './email';
import type { ResendLike } from './email';

export interface OrchestrationParams {
  db: Firestore;
  companyId: string;
  employeeId: string;
  employeeName: string;
  employeeEmail: string;
  actorUid: string;
  activeToken?: string;
  resend: ResendLike;
  from: string;
  baseUrl: string;
  /** Pre-fetched company name. When provided, skips the internal Firestore point-read. */
  companyName?: string;
}

export interface OrchestrationResult {
  ok: boolean;
  email: string;
}

const StoredTokenStatusSchema = z.object({
  status: z.enum(['pending', 'inProgress', 'completed', 'expired']),
  expiresAt: z.instanceof(Timestamp),
});

async function resolveTokenValue(
  db: Firestore,
  companyId: string,
  employeeId: string,
  actorUid: string,
  activeToken: string | undefined
): Promise<{ ok: true; value: string; expiresAt: Timestamp } | { ok: false; email: undefined }> {
  if (activeToken) {
    const snap = await db.collection('tokens').doc(activeToken).get();
    const parsed = StoredTokenStatusSchema.safeParse(snap.data());
    if (snap.exists && parsed.success) {
      const { status, expiresAt } = parsed.data;
      if (status === 'completed') return { ok: false, email: undefined };
      if (status === 'pending' || status === 'inProgress') {
        return { ok: true, value: activeToken, expiresAt };
      }
    }
  }

  const result = await createTokenForEmployee(db, { companyId, employeeId, actorUid });
  if (!result.ok) return { ok: false, email: undefined };
  return { ok: true, value: result.value.value, expiresAt: result.value.expiresAt };
}

export async function orchestrateInvitation(params: OrchestrationParams): Promise<OrchestrationResult> {
  const { db, companyId, employeeId, employeeName, employeeEmail, actorUid, activeToken, resend, from, baseUrl } =
    params;

  const employeeRef = db
    .collection('companies')
    .doc(companyId)
    .collection('employees')
    .doc(employeeId);

  const tokenResolution = await resolveTokenValue(db, companyId, employeeId, actorUid, activeToken);

  if (!tokenResolution.ok) {
    await employeeRef.update({ lastInvitationStatus: 'failed' });
    return { ok: false, email: employeeEmail };
  }

  const companyName =
    params.companyName !== undefined
      ? params.companyName
      : z.string().catch('').parse(
          (await db.collection('companies').doc(companyId).get()).data()?.['name']
        );

  const testUrl = `${baseUrl}/test/${tokenResolution.value}`;

  const emailResult = await sendInvitationEmail(
    { client: resend, from },
    {
      to: employeeEmail,
      employeeName,
      companyName,
      testUrl,
      expiresAt: tokenResolution.expiresAt.toDate(),
    }
  );

  await employeeRef.update({
    lastInvitationSentAt: emailResult.ok ? Timestamp.now() : null,
    lastInvitationStatus: emailResult.ok ? 'sent' : 'failed',
  });

  return { ok: emailResult.ok, email: employeeEmail };
}
