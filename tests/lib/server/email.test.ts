import { describe, it, expect, vi } from 'vitest';
import { sendInvitationEmail, type ResendLike, type InvitationPayload } from '$lib/server/email';

describe('sendInvitationEmail', () => {
  const payload: InvitationPayload = {
    to: 'maria@co.com',
    employeeName: 'María García',
    companyName: 'TechCorp',
    testUrl: 'https://example.com/test/token123',
    expiresAt: new Date('2026-06-15'),
  };

  describe('happy path', () => {
    it('returns { ok: true, messageId } when Resend client resolves successfully', async () => {
      const mockClient: ResendLike = {
        emails: {
          send: vi.fn().mockResolvedValue({ data: { id: 'msg-1' }, error: null }),
        },
      };

      const result = await sendInvitationEmail(
        { client: mockClient, from: 'noreply@amelia.co' },
        payload
      );

      expect(result).toEqual({ ok: true, messageId: 'msg-1' });
      expect(mockClient.emails.send).toHaveBeenCalledWith(
        expect.objectContaining({
          from: 'noreply@amelia.co',
          to: 'maria@co.com',
          subject: 'Tu invitación a la evaluación DSME-Corp',
          text: expect.stringContaining('María García'),
          html: expect.stringContaining('María García'),
        })
      );
    });

    it('includes plain-text and HTML bodies in Resend send() call', async () => {
      const mockClient: ResendLike = {
        emails: {
          send: vi.fn().mockResolvedValue({ data: { id: 'msg-2' }, error: null }),
        },
      };

      await sendInvitationEmail(
        { client: mockClient, from: 'noreply@test.co' },
        payload
      );

      const call = vi.mocked(mockClient.emails.send).mock.calls[0][0];
      expect(call.text).toBeTruthy();
      expect(call.html).toBeTruthy();
      expect(call.text).not.toEqual(call.html); // Different formats
    });
  });

  describe('error handling: Resend throws', () => {
    it('catches thrown error and returns { ok: false, reason: error.message }', async () => {
      const mockClient: ResendLike = {
        emails: {
          send: vi.fn().mockRejectedValue(new Error('Network timeout')),
        },
      };

      const result = await sendInvitationEmail(
        { client: mockClient, from: 'noreply@amelia.co' },
        payload
      );

      expect(result).toEqual({ ok: false, reason: 'Network timeout' });
    });

    it('catches non-Error thrown values and converts to string', async () => {
      const mockClient: ResendLike = {
        emails: {
          send: vi.fn().mockRejectedValue('String error'),
        },
      };

      const result = await sendInvitationEmail(
        { client: mockClient, from: 'noreply@amelia.co' },
        payload
      );

      expect(result).toEqual({ ok: false, reason: 'String error' });
    });

    it('never throws — always returns EmailResult', async () => {
      const mockClient: ResendLike = {
        emails: {
          send: vi.fn().mockRejectedValue(new Error('BOOM')),
        },
      };

      let threw = false;
      try {
        await sendInvitationEmail(
          { client: mockClient, from: 'noreply@amelia.co' },
          payload
        );
      } catch {
        threw = true;
      }

      expect(threw).toBe(false);
    });
  });

  describe('error handling: Resend returns error object', () => {
    it('returns { ok: false, reason } when response contains error object (no throw)', async () => {
      const mockClient: ResendLike = {
        emails: {
          send: vi.fn().mockResolvedValue({
            data: null,
            error: { message: 'Invalid email address' },
          }),
        },
      };

      const result = await sendInvitationEmail(
        { client: mockClient, from: 'noreply@amelia.co' },
        payload
      );

      expect(result).toEqual({ ok: false, reason: 'Invalid email address' });
    });

    it('returns { ok: false, reason } when data is null (unexpected response)', async () => {
      const mockClient: ResendLike = {
        emails: {
          send: vi.fn().mockResolvedValue({
            data: null,
            error: null,
          }),
        },
      };

      const result = await sendInvitationEmail(
        { client: mockClient, from: 'noreply@amelia.co' },
        payload
      );

      expect(result).toEqual({ ok: false, reason: 'No data returned from email provider' });
    });
  });

  describe('email content construction', () => {
    it('uses the provided `from` address in Resend call', async () => {
      const mockClient: ResendLike = {
        emails: {
          send: vi.fn().mockResolvedValue({ data: { id: 'msg-3' }, error: null }),
        },
      };

      await sendInvitationEmail(
        { client: mockClient, from: 'custom-sender@domain.com' },
        payload
      );

      expect(mockClient.emails.send).toHaveBeenCalledWith(
        expect.objectContaining({
          from: 'custom-sender@domain.com',
        })
      );
    });

    it('uses the payload.to address in Resend call', async () => {
      const mockClient: ResendLike = {
        emails: {
          send: vi.fn().mockResolvedValue({ data: { id: 'msg-4' }, error: null }),
        },
      };

      await sendInvitationEmail(
        { client: mockClient, from: 'noreply@amelia.co' },
        { ...payload, to: 'different@email.com' }
      );

      expect(mockClient.emails.send).toHaveBeenCalledWith(
        expect.objectContaining({
          to: 'different@email.com',
        })
      );
    });

    it('includes testUrl in both text and HTML bodies', async () => {
      const mockClient: ResendLike = {
        emails: {
          send: vi.fn().mockResolvedValue({ data: { id: 'msg-5' }, error: null }),
        },
      };

      await sendInvitationEmail(
        { client: mockClient, from: 'noreply@amelia.co' },
        payload
      );

      const call = vi.mocked(mockClient.emails.send).mock.calls[0][0];
      expect(call.text).toContain('https://example.com/test/token123');
      expect(call.html).toContain('https://example.com/test/token123');
    });

    it('includes employeeName in both bodies', async () => {
      const mockClient: ResendLike = {
        emails: {
          send: vi.fn().mockResolvedValue({ data: { id: 'msg-6' }, error: null }),
        },
      };

      await sendInvitationEmail(
        { client: mockClient, from: 'noreply@amelia.co' },
        payload
      );

      const call = vi.mocked(mockClient.emails.send).mock.calls[0][0];
      expect(call.text).toContain('María García');
      expect(call.html).toContain('María García');
    });

    it('includes companyName in both bodies', async () => {
      const mockClient: ResendLike = {
        emails: {
          send: vi.fn().mockResolvedValue({ data: { id: 'msg-7' }, error: null }),
        },
      };

      await sendInvitationEmail(
        { client: mockClient, from: 'noreply@amelia.co' },
        payload
      );

      const call = vi.mocked(mockClient.emails.send).mock.calls[0][0];
      expect(call.text).toContain('TechCorp');
      expect(call.html).toContain('TechCorp');
    });
  });
});
