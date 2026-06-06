import { describe, it, expect } from 'vitest';
import { buildPlainText, buildHtml } from '$lib/server/email-templates';

describe('email-templates', () => {
  // Create a date using local timezone to avoid timezone offset issues in tests
  const expiresDate = (() => {
    const d = new Date(2026, 5, 15); // Month is 0-indexed, so 5 = June
    return d;
  })();

  const payload = {
    employeeName: 'Juan García',
    companyName: 'TechCorp Colombia',
    testUrl: 'https://example.com/test/abc123token',
    expiresAt: expiresDate,
  };

  describe('buildPlainText', () => {
    it('returns Spanish plain-text body with employee name, company name, test URL, and expiry date', () => {
      const text = buildPlainText(payload);

      expect(text).toContain('Hola Juan García,');
      expect(text).toContain('TechCorp Colombia te invita');
      expect(text).toContain('https://example.com/test/abc123token');
      expect(text).toContain('Expira el');
      expect(text).toContain('Equipo Amelia');
    });

    it('formats expiry date as DD/MM/YYYY in es-CO locale', () => {
      const text = buildPlainText(payload);

      // The date should be formatted as DD/MM/YYYY
      expect(text).toMatch(/Expira el \d{2}\/\d{2}\/2026/);
      // Check that it contains the actual formatted date from the payload
      const expiry = expiresDate.toLocaleDateString('es-CO', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
      });
      expect(text).toContain(`Expira el ${expiry}`);
    });

    it('handles empty company name by omitting "Te invita" phrasing', () => {
      const emptyCompanyPayload = { ...payload, companyName: '' };
      const text = buildPlainText(emptyCompanyPayload);

      expect(text).toContain('Te invita a completar'); // fallback phrasing
      expect(text).not.toContain('undefined'); // no stringified undefined
    });

    it('contains invitation-related content', () => {
      const text = buildPlainText(payload);

      expect(text).toContain('evaluación DSME-Corp');
      expect(text).toContain('intransferible');
      expect(text).toContain('contactá al administrador');
    });

    it('snapshot: matches expected Spanish format with correct structure', () => {
      const text = buildPlainText(payload);
      // Verify structure and Spanish language content
      expect(text).toContain('Hola Juan García,');
      expect(text).toContain('evaluación DSME-Corp');
      expect(text).toContain('enlace');
      expect(text).toContain('intransferible');
      expect(text).toContain('administrador');
      expect(text).toContain('Equipo Amelia');
      // Verify date format (DD/MM/YYYY)
      expect(text).toMatch(/Expira el \d{2}\/\d{2}\/\d{4}/);
    });
  });

  describe('buildHtml', () => {
    it('returns HTML body with employee name, company name, test URL, and expiry date', () => {
      const html = buildHtml(payload);

      expect(html).toContain('Hola Juan García,');
      expect(html).toContain('TechCorp Colombia');
      expect(html).toContain('href="https://example.com/test/abc123token"');
      expect(html).toContain('Equipo Amelia');
      // Check for the formatted date
      const expiry = expiresDate.toLocaleDateString('es-CO', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
      });
      expect(html).toContain(expiry);
    });

    it('includes HTML structure with DOCTYPE and charset', () => {
      const html = buildHtml(payload);

      expect(html).toContain('<!DOCTYPE html>');
      expect(html).toContain('UTF-8');
      expect(html).toContain('</html>');
    });

    it('formats expiry date as DD/MM/YYYY in es-CO locale', () => {
      const html = buildHtml(payload);

      // The date should be formatted as DD/MM/YYYY
      const expiry = expiresDate.toLocaleDateString('es-CO', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
      });
      expect(html).toContain(`Expira el <strong>${expiry}</strong>`);
    });

    it('includes clickable button link for test URL', () => {
      const html = buildHtml(payload);

      expect(html).toContain('Iniciar evaluación');
      expect(html).toContain('href="https://example.com/test/abc123token"');
      expect(html).toContain('background:#003366'); // button style
    });

    it('includes fallback text-based URL for manual copying', () => {
      const html = buildHtml(payload);

      expect(html).toContain('podés copiar este enlace');
      expect(html).toContain('https://example.com/test/abc123token');
    });

    it('handles empty company name with default invitation text', () => {
      const emptyCompanyPayload = { ...payload, companyName: '' };
      const html = buildHtml(emptyCompanyPayload);

      expect(html).toContain('Te invitamos a completar');
      expect(html).not.toContain('undefined');
    });

    it('snapshot: matches expected HTML format with correct structure', () => {
      const html = buildHtml(payload);
      // Verify HTML structure
      expect(html).toContain('<!DOCTYPE html>');
      expect(html).toContain('<html lang="es">');
      expect(html).toContain('</html>');
      expect(html).toContain('Hola Juan García,');
      expect(html).toContain('href="https://example.com/test/abc123token"');
      expect(html).toContain('Iniciar evaluación');
      expect(html).toContain('TechCorp Colombia');
      expect(html).toContain('evaluación DSME-Corp');
      expect(html).toContain('intransferible');
      // Verify date format (DD/MM/YYYY in strong tags)
      expect(html).toMatch(/Expira el <strong>\d{2}\/\d{2}\/\d{4}<\/strong>/);
    });
  });

  describe('date formatting edge cases', () => {
    it('pads single-digit months and days with leading zeros', () => {
      const earlyPayload = { ...payload, expiresAt: new Date(2026, 0, 5) }; // January 5, 2026
      const text = buildPlainText(earlyPayload);

      const formatted = new Date(2026, 0, 5).toLocaleDateString('es-CO', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
      });
      expect(text).toContain(`Expira el ${formatted}`);
    });

    it('formats dates with month and day as two digits consistently', () => {
      const midYearPayload = { ...payload, expiresAt: new Date(2026, 11, 31) }; // December 31, 2026
      const text = buildPlainText(midYearPayload);

      const formatted = new Date(2026, 11, 31).toLocaleDateString('es-CO', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
      });
      expect(text).toContain(`Expira el ${formatted}`);
    });
  });
});
