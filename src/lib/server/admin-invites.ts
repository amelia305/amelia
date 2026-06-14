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
import { z } from 'zod';
import { nanoid } from 'nanoid';
import { ADMIN_INVITE_EXPIRY_DAYS } from '$env/static/private';
import { sendAdminInviteEmail, type ResendLike, type EmailResult } from '$lib/server/email';
import { AdminInviteSchema, type ClaimResult } from '$lib/types';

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

// ─── Claim ────────────────────────────────────────────────────────────────────

/** DI interface for Firebase Admin Auth — mirrors ResendLike (ADR-005). */
export interface AuthLike {
  verifyIdToken(token: string): Promise<{
    uid: string;
    email?: string;
    email_verified?: boolean;
    firebase?: { sign_in_provider?: string };
  }>;
  setCustomUserClaims(uid: string, claims: Record<string, unknown>): Promise<void>;
}

export type ReadClaimableInviteResult =
  | { state: 'claimable'; companyName: string; email: string }
  | { state: 'expired' }
  | { state: 'claimed' }
  | { state: 'not_found' };

export interface ClaimAdminInviteDeps {
  db: Firestore;
  auth: AuthLike;
}

// Extends AdminInviteSchema so that expiresAt is a Date | null after parsing.
const ParsedInviteSchema = AdminInviteSchema.extend({
  expiresAt: z.unknown().transform((val): Date | null => {
    if (
      val !== null &&
      typeof val === 'object' &&
      'toDate' in val &&
      typeof val.toDate === 'function'
    ) {
      const d = val.toDate();
      return d instanceof Date ? d : null;
    }
    return null;
  }),
});

export async function readClaimableInvite(
  db: Firestore,
  inviteToken: string
): Promise<ReadClaimableInviteResult> {
  const inviteRef = db.collection('adminInvites').doc(inviteToken);
  const snap = await inviteRef.get();
  if (!snap.exists) return { state: 'not_found' };

  const parsed = ParsedInviteSchema.safeParse(snap.data());
  if (!parsed.success) return { state: 'not_found' };

  const invite = parsed.data;

  if (invite.status === 'claimed') return { state: 'claimed' };
  if (invite.status !== 'pending') return { state: 'expired' };

  // null expiresAt (malformed field) is treated as expired — correct defensive behaviour.
  // Do not add a null-guard that would make broken invites claimable.
  if (invite.expiresAt === null || invite.expiresAt < new Date()) {
    await inviteRef.update({ status: 'expired' });
    return { state: 'expired' };
  }

  const companySnap = await db.collection('companies').doc(invite.companyId).get();
  const rawName: unknown = companySnap.data()?.['name'];
  const liveCompanyName = typeof rawName === 'string' ? rawName : invite.companyName;

  return { state: 'claimable', companyName: liveCompanyName, email: invite.email };
}

class ClaimTxnError extends Error {
  constructor(public readonly reason: 'already_claimed' | 'expired') {
    super(reason);
  }
}

export async function claimAdminInvite(
  deps: ClaimAdminInviteDeps,
  input: { inviteToken: string; idToken: string }
): Promise<ClaimResult> {
  const { db, auth } = deps;
  const { inviteToken, idToken } = input;

  let decoded: Awaited<ReturnType<AuthLike['verifyIdToken']>>;
  try {
    decoded = await auth.verifyIdToken(idToken);
  } catch {
    return { ok: false, reason: 'invalid_token' };
  }

  // Microsoft Azure accounts may omit email_verified — skip check for microsoft.com
  if (!decoded.email_verified && decoded.firebase?.sign_in_provider !== 'microsoft.com') {
    return { ok: false, reason: 'email_unverified' };
  }

  const inviteRef = db.collection('adminInvites').doc(inviteToken);
  const snap = await inviteRef.get();
  if (!snap.exists) return { ok: false, reason: 'not_found' };

  const parsedPre = ParsedInviteSchema.safeParse(snap.data());
  if (!parsedPre.success) return { ok: false, reason: 'not_found' };

  const invite = parsedPre.data;

  // invite.email is already lowercase (stored at creation time)
  if (decoded.email?.toLowerCase() !== invite.email) {
    return { ok: false, reason: 'email_mismatch' };
  }

  // Idempotent re-claim: same uid → re-apply claims and return ok (self-healing path)
  if (invite.status === 'claimed' && invite.claimedByUid === decoded.uid) {
    await auth.setCustomUserClaims(decoded.uid, { role: 'adminEmpresa', companyIds: [invite.companyId] });
    return { ok: true };
  }

  if (invite.status === 'claimed') return { ok: false, reason: 'already_claimed' };

  // null expiresAt (malformed field) is treated as expired — do not add a null-guard here.
  if (invite.status !== 'pending' || invite.expiresAt === null || invite.expiresAt < new Date()) {
    return { ok: false, reason: 'expired' };
  }

  const companyRef = db.collection('companies').doc(invite.companyId);
  const auditRef = db.collection('companies').doc(invite.companyId).collection('audit').doc();

  try {
    await db.runTransaction(async (t) => {
      const inTxnSnap = await t.get(inviteRef);
      if (!inTxnSnap.exists) throw new ClaimTxnError('already_claimed');

      const inTxn = ParsedInviteSchema.safeParse(inTxnSnap.data());
      if (!inTxn.success) throw new ClaimTxnError('already_claimed');

      if (inTxn.data.status === 'claimed') throw new ClaimTxnError('already_claimed');
      if (
        inTxn.data.status !== 'pending' ||
        inTxn.data.expiresAt === null ||
        inTxn.data.expiresAt < new Date()
      ) {
        throw new ClaimTxnError('expired');
      }

      t.update(companyRef, { companyAdminUid: decoded.uid, pendingAdminEmail: FieldValue.delete() });
      t.update(inviteRef, {
        status: 'claimed',
        claimedAt: FieldValue.serverTimestamp(),
        claimedByUid: decoded.uid,
      });
      t.set(auditRef, {
        action: 'adminInvite.claimed',
        actorUid: decoded.uid,
        timestamp: FieldValue.serverTimestamp(),
        meta: { inviteToken, companyId: invite.companyId },
      });
    });
  } catch (err) {
    if (err instanceof ClaimTxnError) return { ok: false, reason: err.reason };
    throw err;
  }

  // setCustomUserClaims must run AFTER the transaction commits (ADR-007)
  await auth.setCustomUserClaims(decoded.uid, { role: 'adminEmpresa', companyIds: [invite.companyId] });
  return { ok: true };
}

// ─── resendAdminInvite ────────────────────────────────────────────────────────

export type ResendAdminInviteResult =
  | { ok: true; emailSent: boolean }
  | { ok: false; reason: 'not_found' | 'already_claimed' | 'no_pending_invite' | 'mint_failed' };

export interface ResendAdminInviteInput {
  companyId: string;
  partnerUid: string;
  actorUid: string;
}

export async function resendAdminInvite(
  deps: DispatchInviteEmailDeps,
  input: ResendAdminInviteInput
): Promise<ResendAdminInviteResult> {
  const { db } = deps;
  const { companyId, partnerUid, actorUid } = input;

  // 1. Ownership check
  const companySnap = await db.collection('companies').doc(companyId).get();
  if (!companySnap.exists) return { ok: false, reason: 'not_found' };
  const companyData = companySnap.data();
  if (!companyData || companyData['partnerUid'] !== partnerUid) {
    return { ok: false, reason: 'not_found' };
  }

  // 2. Already claimed?
  if (companyData['companyAdminUid'] !== null && companyData['companyAdminUid'] !== undefined) {
    return { ok: false, reason: 'already_claimed' };
  }

  // 3. Find pending invite
  const inviteQuery = await db
    .collection('adminInvites')
    .where('companyId', '==', companyId)
    .where('status', '==', 'pending')
    .limit(1)
    .get();

  if (inviteQuery.empty) return { ok: false, reason: 'no_pending_invite' };

  const inviteDoc = inviteQuery.docs[0];
  const inviteToken = inviteDoc.id;

  const parsed = ParsedInviteSchema.safeParse(inviteDoc.data());
  if (!parsed.success) return { ok: false, reason: 'no_pending_invite' };

  const { email, companyName, expiresAt } = parsed.data;

  if (expiresAt !== null && expiresAt >= new Date()) {
    // 6. Reuse branch — same token, same URL (expiresAt narrowed to Date)
    const auditRef = db.collection('companies').doc(companyId).collection('audit').doc();
    await auditRef.set({
      action: 'adminInvite.resent',
      actorUid,
      timestamp: FieldValue.serverTimestamp(),
      meta: { inviteToken, companyId, reused: true },
    });

    const emailResult = await dispatchAdminInviteEmail(deps, {
      inviteToken,
      email,
      companyName,
      expiresAt,
    });

    return { ok: true, emailSent: emailResult.ok };
  }

  // 7. Remint branch — old invite expired
  const tokenResult = await generateUniqueInviteToken(db);
  if (!tokenResult.ok) return { ok: false, reason: 'mint_failed' };

  const newToken = tokenResult.value;
  const newExpiresAt = new Date(Date.now() + inviteExpiryDays * 24 * 60 * 60 * 1000);

  const oldInviteRef = db.collection('adminInvites').doc(inviteToken);
  const newInviteRef = db.collection('adminInvites').doc(newToken);
  const auditRef = db.collection('companies').doc(companyId).collection('audit').doc();

  await db.runTransaction(async (t) => {
    t.update(oldInviteRef, { status: 'expired' });
    t.set(newInviteRef, {
      companyId,
      companyName,
      email,
      status: 'pending',
      createdAt: FieldValue.serverTimestamp(),
      expiresAt: newExpiresAt,
      createdBy: actorUid,
      claimedAt: null,
      claimedByUid: null,
      lastSentAt: null,
      lastSendStatus: null,
      sendCount: 0,
    });
    t.set(auditRef, {
      action: 'adminInvite.resent',
      actorUid,
      timestamp: FieldValue.serverTimestamp(),
      meta: { oldToken: inviteToken, newToken, companyId, reused: false },
    });
  });

  const emailResult = await dispatchAdminInviteEmail(deps, {
    inviteToken: newToken,
    email,
    companyName,
    expiresAt: newExpiresAt,
  });

  return { ok: true, emailSent: emailResult.ok };
}
