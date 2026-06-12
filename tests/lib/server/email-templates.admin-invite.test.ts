/**
 * Tests for buildAdminInviteText and buildAdminInviteHtml template builders.
 */

import { describe, it, expect } from 'vitest';
import {
  buildAdminInviteText,
  buildAdminInviteHtml,
} from '$lib/server/email-templates';

describe('buildAdminInviteText', () => {
  const payload = {
    companyName: 'Acme Corp',
    claimUrl: 'https://example.com/claim?token=abc123',
    expiresAt: new Date('2026-06-30T23:59:59Z'),
  };

  it('contains companyName in body', () => {
    const text = buildAdminInviteText(payload);
    expect(text).toContain('Acme Corp');
  });

  it('contains claimUrl in body', () => {
    const text = buildAdminInviteText(payload);
    expect(text).toContain('https://example.com/claim?token=abc123');
  });

  it('contains "Fuiste invitado a administrar"', () => {
    const text = buildAdminInviteText(payload);
    expect(text).toContain('Fuiste invitado a administrar');
  });

  it('contains "Creá tu cuenta"', () => {
    const text = buildAdminInviteText(payload);
    expect(text).toContain('Creá tu cuenta');
  });

  it('formats expiresAt as DD/MM/YYYY (es-CO locale)', () => {
    const text = buildAdminInviteText(payload);
    // 2026-06-30 should format as 30/06/2026 in es-CO locale
    expect(text).toContain('30/06/2026');
  });
});

describe('buildAdminInviteHtml', () => {
  const payload = {
    companyName: 'Acme Corp',
    claimUrl: 'https://example.com/claim?token=abc123',
    expiresAt: new Date('2026-06-30T23:59:59Z'),
  };

  it('claimUrl appears in href="..." attribute', () => {
    const html = buildAdminInviteHtml(payload);
    expect(html).toContain('href="https://example.com/claim?token=abc123"');
  });

  it('HTML-escapes companyName (e.g., < & > " \' characters)', () => {
    const html = buildAdminInviteHtml({
      companyName: '<Acme & Co>',
      claimUrl: 'https://example.com/claim',
      expiresAt: new Date('2026-06-30T23:59:59Z'),
    });
    expect(html).toContain('&lt;Acme &amp; Co&gt;');
    expect(html).not.toContain('<Acme & Co>');
  });

  it('HTML-escapes claimUrl (e.g., & in URL)', () => {
    const html = buildAdminInviteHtml({
      companyName: 'Acme Corp',
      claimUrl: 'https://example.com/claim?a=1&b=2',
      expiresAt: new Date('2026-06-30T23:59:59Z'),
    });
    expect(html).toContain('href="https://example.com/claim?a=1&amp;b=2"');
    expect(html).not.toContain('href="https://example.com/claim?a=1&b=2"');
  });

  it('formats expiry as DD/MM/YYYY in <strong> tag', () => {
    const html = buildAdminInviteHtml(payload);
    expect(html).toContain('<strong>30/06/2026</strong>');
  });

  it('contains DOCTYPE, UTF-8 meta, and closing </html> tag', () => {
    const html = buildAdminInviteHtml(payload);
    expect(html).toContain('<!DOCTYPE html>');
    expect(html).toContain('charset="UTF-8"');
    expect(html).toContain('</html>');
  });
});
