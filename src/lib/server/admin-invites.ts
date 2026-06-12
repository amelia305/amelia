/**
 * Admin invite lifecycle: create company + invite token in a single transaction,
 * then dispatch invite email outside the transaction (ADR-005).
 *
 * ARCH NOTE: expiresAt is computed BEFORE entering runTransaction because
 * serverTimestamp() is an opaque FieldValue sentinel that resolves only after
 * the write commits — it cannot be used in JavaScript arithmetic.
 */

import { FieldValue } from 'firebase-admin/firestore';
import type { Firestore } from 'firebase-admin/firestore';
import { nanoid } from 'nanoid';
import { ADMIN_INVITE_EXPIRY_DAYS } from '$env/static/private';
import { sendAdminInviteEmail, type ResendLike, type EmailResult } from '$lib/server/email';

// ─── Config ───────────────────────────────────────────────────────────────────

const inviteExpiryDays = Math.max(1, parseInt(ADMIN_INVITE_EXPIRY_DAYS ?? '7', 10) || 7);

// ─── Token uniqueness ─────────────────────────────────────────────────────────

import type { TokenResult } from '$lib/server/tokens';

export async function generateUniqueInviteToken(
  db: Firestore,
  maxAttempts = 3
): Promise<TokenResult<string>> {
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const value = nanoid(21);
    const snap = await db.collection('adminInvites').doc(value).get();
    if (!snap.exists) {
      return { ok: true, value };
    }
  }
  return {
    ok: false,
    status: 500,
    message: `Failed to generate unique invite token after ${maxAttempts} attempts`,
  };
}

// ─── createCompanyWithAdminInvite ─────────────────────────────────────────────

export interface CreateCompanyWithAdminInviteInput {
  name: string;
  adminEmail: string;
  partnerUid: string;
  actorUid: string;
}

export type CreateCompanyWithAdminInviteResult =
  | { ok: true; companyId: string; inviteToken: string; email: string; companyName: string; expiresAt: Date }
  | { ok: false; status: number; message: string };

export async function createCompanyWithAdminInvite(
  db: Firestore,
  input: CreateCompanyWithAdminInviteInput
): Promise<CreateCompanyWithAdminInviteResult> {
  const { name, adminEmail, partnerUid, actorUid } = input;
  const email = adminEmail.toLowerCase();

  // Uniqueness pre-check outside the transaction (pattern from tokens.ts)
  const tokenResult = await generateUniqueInviteToken(db);
  if (!tokenResult.ok) {
    return { ok: false, status: tokenResult.status, message: tokenResult.message };
  }
  const inviteToken = tokenResult.value;

  // Pre-compute expiresAt before entering transaction — serverTimestamp() sentinels
  // cannot be used in JavaScript arithmetic (ARCH AMENDMENT).
  const expiresAt = new Date(Date.now() + inviteExpiryDays * 24 * 60 * 60 * 1000);

  const companyId = nanoid(21);
  const companyRef = db.collection('companies').doc(companyId);
  const inviteRef = db.collection('adminInvites').doc(inviteToken);
  const auditCompanyRef = db.collection('companies').doc(companyId).collection('audit').doc();
  // Admin invite audit goes under the company audit subcollection
  const auditInviteRef = db.collection('companies').doc(companyId).collection('audit').doc();

  await db.runTransaction(async (t) => {
    t.set(companyRef, {
      name,
      partnerUid,
      companyAdminUid: null,
      pendingAdminEmail: email,
      createdAt: FieldValue.serverTimestamp(),
      createdBy: actorUid,
      counters: {
        tokensCreated: 0,
        employeesActive: 0,
        employeesCompleted: 0,
        updatedAt: FieldValue.serverTimestamp(),
      },
    });

    t.set(inviteRef, {
      companyId,
      companyName: name,
      email,
      status: 'pending',
      createdAt: FieldValue.serverTimestamp(),
      expiresAt,
      createdBy: actorUid,
      claimedAt: null,
      claimedByUid: null,
      lastSentAt: null,
      lastSendStatus: null,
      sendCount: 0,
    });

    t.set(auditCompanyRef, {
      action: 'company.created',
      actorUid,
      timestamp: FieldValue.serverTimestamp(),
      meta: { companyId, name, partnerUid },
    });

    t.set(auditInviteRef, {
      action: 'adminInvite.created',
      actorUid,
      timestamp: FieldValue.serverTimestamp(),
      meta: { inviteToken, email, expiresAt: expiresAt.toISOString() },
    });
  });

  return { ok: true, companyId, inviteToken, email, companyName: name, expiresAt };
}

// ─── dispatchAdminInviteEmail ─────────────────────────────────────────────────

export interface DispatchInviteEmailDeps {
  db: Firestore;
  client: ResendLike;
  from: string;
  baseUrl: string;
}

export interface DispatchInviteEmailPayload {
  inviteToken: string;
  email: string;
  companyName: string;
  expiresAt: Date;
}

export async function dispatchAdminInviteEmail(
  deps: DispatchInviteEmailDeps,
  payload: DispatchInviteEmailPayload
): Promise<EmailResult> {
  const { db, client, from, baseUrl } = deps;
  const { inviteToken, email, companyName, expiresAt } = payload;

  const claimUrl = `${baseUrl}/invite/${inviteToken}`;

  const result = await sendAdminInviteEmail(
    { client, from },
    { to: email, companyName, claimUrl, expiresAt }
  );

  const inviteRef = db.collection('adminInvites').doc(inviteToken);

  if (result.ok) {
    await inviteRef.update({
      lastSentAt: FieldValue.serverTimestamp(),
      lastSendStatus: 'sent',
      sendCount: FieldValue.increment(1),
    });
  } else {
    await inviteRef.update({
      lastSentAt: FieldValue.serverTimestamp(),
      lastSendStatus: 'failed',
      sendCount: FieldValue.increment(1),
    });
  }

  return result;
}
