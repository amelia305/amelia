/**
 * Pure functions for building email bodies.
 * No external assets, no untrusted interpolation.
 */

/** Escape HTML special characters to prevent injection. */
function escHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Format a Date as DD/MM/YYYY in es-CO locale. */
function formatExpiry(date: Date): string {
  return date.toLocaleDateString('es-CO', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

// ─── Invitation (employee) ────────────────────────────────────────────────────

export interface InvitationTemplatePayload {
  employeeName: string;
  companyName: string;
  testUrl: string;
  expiresAt: Date;
}

export function buildPlainText(p: InvitationTemplatePayload): string {
  const expiry = formatExpiry(p.expiresAt);
  return [
    `Hola ${p.employeeName},`,
    '',
    `${p.companyName ? `${p.companyName} te` : 'Te'} invita a completar la evaluación DSME-Corp.`,
    '',
    'Para iniciar tu evaluación, ingresá al siguiente enlace:',
    p.testUrl,
    '',
    `Este enlace es personal e intransferible. Expira el ${expiry}.`,
    '',
    'Si tenés alguna pregunta, contactá al administrador de tu empresa.',
    '',
    'Equipo Amelia',
  ].join('\n');
}

export function buildHtml(p: InvitationTemplatePayload): string {
  const expiry = formatExpiry(p.expiresAt);
  const safeName = escHtml(p.employeeName);
  const safeCompany = escHtml(p.companyName);
  const safeUrl = escHtml(p.testUrl);
  const companyLine = safeCompany
    ? `<strong>${safeCompany}</strong> te invita a completar la evaluación DSME-Corp.`
    : 'Te invitamos a completar la evaluación DSME-Corp.';

  return `<!DOCTYPE html>
<html lang="es">
<head><meta charset="UTF-8" /><meta name="viewport" content="width=device-width, initial-scale=1.0" /></head>
<body style="font-family:sans-serif;color:#1e293b;max-width:600px;margin:0 auto;padding:24px;">
  <h2 style="color:#003366;">Hola ${safeName},</h2>
  <p>${companyLine}</p>
  <p>Para iniciar tu evaluación, hacé clic en el siguiente enlace:</p>
  <p style="margin:24px 0;">
    <a href="${safeUrl}" style="background:#003366;color:#ffffff;padding:12px 24px;border-radius:6px;text-decoration:none;font-weight:600;">
      Iniciar evaluación
    </a>
  </p>
  <p style="font-size:0.875rem;color:#64748b;">
    También podés copiar este enlace en tu navegador:<br />
    <span style="word-break:break-all;">${safeUrl}</span>
  </p>
  <p style="font-size:0.875rem;color:#64748b;">
    Este enlace es personal e intransferible. Expira el <strong>${expiry}</strong>.
  </p>
  <p style="font-size:0.875rem;color:#64748b;">
    Si tenés alguna pregunta, contactá al administrador de tu empresa.
  </p>
  <hr style="border:none;border-top:1px solid #e2e8f0;margin:24px 0;" />
  <p style="font-size:0.75rem;color:#94a3b8;">Equipo Amelia</p>
</body>
</html>`;
}

// ─── Admin invite ─────────────────────────────────────────────────────────────

export interface AdminInviteTemplatePayload {
  companyName: string;
  claimUrl: string;
  expiresAt: Date;
}

export function buildAdminInviteText(p: AdminInviteTemplatePayload): string {
  const expiry = formatExpiry(p.expiresAt);
  return [
    `Fuiste invitado a administrar ${p.companyName} en DSME-Corp.`,
    '',
    'Creá tu cuenta con Google o Microsoft para aceptar la invitación:',
    p.claimUrl,
    '',
    `Este enlace expira el ${expiry}.`,
    '',
    'Si no esperabas esta invitación, podés ignorar este correo.',
    '',
    'Equipo Amelia',
  ].join('\n');
}

export function buildAdminInviteHtml(p: AdminInviteTemplatePayload): string {
  const expiry = formatExpiry(p.expiresAt);
  const safeCompany = escHtml(p.companyName);
  const safeUrl = escHtml(p.claimUrl);

  return `<!DOCTYPE html>
<html lang="es">
<head><meta charset="UTF-8" /><meta name="viewport" content="width=device-width, initial-scale=1.0" /></head>
<body style="font-family:sans-serif;color:#1e293b;max-width:600px;margin:0 auto;padding:24px;">
  <h2 style="color:#003366;">Invitación para administrar ${safeCompany}</h2>
  <p>Fuiste invitado a administrar <strong>${safeCompany}</strong> en DSME-Corp.</p>
  <p>Creá tu cuenta con Google o Microsoft para aceptar la invitación:</p>
  <p style="margin:24px 0;">
    <a href="${safeUrl}" style="background:#003366;color:#ffffff;padding:12px 24px;border-radius:6px;text-decoration:none;font-weight:600;">
      Crear mi cuenta
    </a>
  </p>
  <p style="font-size:0.875rem;color:#64748b;">
    También podés copiar este enlace en tu navegador:<br />
    <span style="word-break:break-all;">${safeUrl}</span>
  </p>
  <p style="font-size:0.875rem;color:#64748b;">
    Este enlace expira el <strong>${expiry}</strong>.
  </p>
  <p style="font-size:0.875rem;color:#64748b;">
    Si no esperabas esta invitación, podés ignorar este correo.
  </p>
  <hr style="border:none;border-top:1px solid #e2e8f0;margin:24px 0;" />
  <p style="font-size:0.75rem;color:#94a3b8;">Equipo Amelia</p>
</body>
</html>`;
}
