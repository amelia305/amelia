/**
 * Tests for sendEmail core function and error handling.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  sendEmail,
  type EmailMessage,
  type ResendLike,
} from '$lib/server/email';

describe('sendEmail', () => {
  let mockClient: ResendLike;

  beforeEach(() => {
    mockClient = {
      emails: {
        send: vi.fn(),
      },
    };
  });

  it('resolves to { ok: true, messageId } when client returns { data: { id }, error: null }', async () => {
    vi.mocked(mockClient.emails.send).mockResolvedValueOnce({
      data: { id: 'msg-1' },
      error: null,
    });

    const msg: EmailMessage = {
      to: 'user@example.com',
      subject: 'Test Subject',
      text: 'Test body',
      html: '<p>Test body</p>',
    };

    const result = await sendEmail(
      { client: mockClient, from: 'noreply@example.com' },
      msg
    );

    expect(result).toEqual({ ok: true, messageId: 'msg-1' });
  });

  it('resolves to { ok: false, reason } when client returns error object', async () => {
    vi.mocked(mockClient.emails.send).mockResolvedValueOnce({
      data: null,
      error: { message: 'Bad request' },
    });

    const msg: EmailMessage = {
      to: 'user@example.com',
      subject: 'Test Subject',
      text: 'Test body',
      html: '<p>Test body</p>',
    };

    const result = await sendEmail(
      { client: mockClient, from: 'noreply@example.com' },
      msg
    );

    expect(result).toEqual({ ok: false, reason: 'Bad request' });
  });

  it('resolves to error reason when client returns { data: null, error: null }', async () => {
    vi.mocked(mockClient.emails.send).mockResolvedValueOnce({
      data: null,
      error: null,
    });

    const msg: EmailMessage = {
      to: 'user@example.com',
      subject: 'Test Subject',
      text: 'Test body',
      html: '<p>Test body</p>',
    };

    const result = await sendEmail(
      { client: mockClient, from: 'noreply@example.com' },
      msg
    );

    expect(result).toEqual({
      ok: false,
      reason: 'No data returned from email provider',
    });
  });

  it('catches thrown Error and returns { ok: false, reason: error.message }, never throws', async () => {
    vi.mocked(mockClient.emails.send).mockRejectedValueOnce(
      new Error('Network timeout')
    );

    const msg: EmailMessage = {
      to: 'user@example.com',
      subject: 'Test Subject',
      text: 'Test body',
      html: '<p>Test body</p>',
    };

    const result = await sendEmail(
      { client: mockClient, from: 'noreply@example.com' },
      msg
    );

    expect(result).toEqual({ ok: false, reason: 'Network timeout' });
  });

  it('catches thrown non-Error value and returns { ok: false, reason: stringified }, never throws', async () => {
    vi.mocked(mockClient.emails.send).mockRejectedValueOnce('oops');

    const msg: EmailMessage = {
      to: 'user@example.com',
      subject: 'Test Subject',
      text: 'Test body',
      html: '<p>Test body</p>',
    };

    const result = await sendEmail(
      { client: mockClient, from: 'noreply@example.com' },
      msg
    );

    expect(result).toEqual({ ok: false, reason: 'oops' });
  });

  it('passes from, to, subject, text, html through to client.emails.send verbatim', async () => {
    vi.mocked(mockClient.emails.send).mockResolvedValueOnce({
      data: { id: 'msg-1' },
      error: null,
    });

    const msg: EmailMessage = {
      to: 'user@example.com',
      subject: 'Test Subject',
      text: 'Test body',
      html: '<p>Test body</p>',
    };
    const from = 'noreply@example.com';

    await sendEmail({ client: mockClient, from }, msg);

    expect(mockClient.emails.send).toHaveBeenCalledWith({
      from,
      to: msg.to,
      subject: msg.subject,
      text: msg.text,
      html: msg.html,
    });
  });
});
