/**
 * Invitation email dispatch.
 *
 * `sendEmail` NEVER throws — all errors are caught and returned as
 * `EmailResult` discriminated union. The caller is responsible for persisting
 * the outcome to Firestore; a Resend failure does NOT roll back the employee
 * doc or token (ADR-005).
 */

import {
  buildHtml,
  buildPlainText,
  buildAdminInviteText,
  buildAdminInviteHtml,
  type InvitationTemplatePayload,
  type AdminInviteTemplatePayload,
} from './email-templates';

// ─── DI interface ─────────────────────────────────────────────────────────────

/** Subset of the Resend client API used by sendEmail. */
export interface ResendSendPayload {
  from: string;
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface ResendLike {
  emails: {
    send(
      payload: ResendSendPayload
    ): Promise<{ data: { id: string } | null; error: { message: string } | null }>;
  };
}

// ─── Result type ──────────────────────────────────────────────────────────────

export type EmailResult = { ok: true; messageId: string } | { ok: false; reason: string };

// ─── Message type ─────────────────────────────────────────────────────────────

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

// ─── Payloads ─────────────────────────────────────────────────────────────────

export interface InvitationPayload {
  to: string;
  employeeName: string;
  companyName: string;
  testUrl: string;
  expiresAt: Date;
}

export interface AdminInvitePayload {
  to: string;
  companyName: string;
  claimUrl: string;
  expiresAt: Date;
}

// ─── Core send ────────────────────────────────────────────────────────────────

/**
 * Send an email via a ResendLike client.
 *
 * Never throws. All Resend errors (thrown exceptions, or returned error objects)
 * are caught and returned as `{ ok: false, reason }`.
 */
export async function sendEmail(
  deps: { client: ResendLike; from: string },
  msg: EmailMessage
): Promise<EmailResult> {
  try {
    const { data, error } = await deps.client.emails.send({
      from: deps.from,
      to: msg.to,
      subject: msg.subject,
      text: msg.text,
      html: msg.html,
    });

    if (error) {
      return { ok: false, reason: error.message };
    }

    if (!data) {
      return { ok: false, reason: 'No data returned from email provider' };
    }

    return { ok: true, messageId: data.id };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    return { ok: false, reason };
  }
}

// ─── High-level senders ───────────────────────────────────────────────────────

/**
 * Send an invitation email via a ResendLike client.
 *
 * Thin wrapper over `sendEmail`. Never throws.
 */
export async function sendInvitationEmail(
  deps: { client: ResendLike; from: string },
  payload: InvitationPayload
): Promise<EmailResult> {
  const templatePayload: InvitationTemplatePayload = {
    employeeName: payload.employeeName,
    companyName: payload.companyName,
    testUrl: payload.testUrl,
    expiresAt: payload.expiresAt,
  };

  return sendEmail(deps, {
    to: payload.to,
    subject: 'Tu invitación a la evaluación DSME-Corp',
    text: buildPlainText(templatePayload),
    html: buildHtml(templatePayload),
  });
}

/**
 * Send an admin-invite email via a ResendLike client.
 *
 * Thin wrapper over `sendEmail`. Never throws.
 */
export async function sendAdminInviteEmail(
  deps: { client: ResendLike; from: string },
  payload: AdminInvitePayload
): Promise<EmailResult> {
  const templatePayload: AdminInviteTemplatePayload = {
    companyName: payload.companyName,
    claimUrl: payload.claimUrl,
    expiresAt: payload.expiresAt,
  };

  return sendEmail(deps, {
    to: payload.to,
    subject: `Invitación para administrar ${payload.companyName} en DSME-Corp`,
    text: buildAdminInviteText(templatePayload),
    html: buildAdminInviteHtml(templatePayload),
  });
}
