import nodemailer from 'nodemailer';
import { env } from '../config/env';

export interface Mail {
  to: string;
  subject: string;
  text: string;
  replyTo?: string;
  idempotencyKey?: string;
}
export interface EmailProvider {
  name: string;
  send(mail: Mail): Promise<void>;
}

function smtp(url: string): EmailProvider {
  const transport = nodemailer.createTransport(url);
  return {
    name: 'smtp',
    async send({ idempotencyKey, ...mail }) {
      await transport.sendMail({
        from: env.EMAIL_FROM,
        ...mail,
        ...(idempotencyKey ? { messageId: `<${idempotencyKey}@personal-assistant>` } : {}),
      });
    },
  };
}
const resend = (key: string): EmailProvider => ({
  name: 'resend',
  async send(mail) {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        ...(mail.idempotencyKey ? { 'Idempotency-Key': mail.idempotencyKey } : {}),
      },
      body: JSON.stringify({ from: env.EMAIL_FROM, to: mail.to, subject: mail.subject, text: mail.text, reply_to: mail.replyTo }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw Object.assign(new Error('Email provider error'), { status: res.status });
  },
});

export const email: { provider: EmailProvider | null } = {
  provider: env.EMAIL_PROVIDER === 'smtp' ? smtp(env.SMTP_URL!) : env.EMAIL_PROVIDER === 'resend' ? resend(env.EMAIL_API_KEY!) : null,
};
