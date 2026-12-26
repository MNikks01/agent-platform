import nodemailer from 'nodemailer';

export interface Mailer {
  send(message: { to: string; subject: string; text: string }): Promise<void>;
}

export function createSmtpMailer(url: string, from: string): Mailer {
  // Nodemailer reads options from the URL's query string and lets them override the rest.
  const target = new URL(url);
  target.searchParams.set('connectionTimeout', '5000');
  target.searchParams.set('greetingTimeout', '5000');
  target.searchParams.set('socketTimeout', '10000');
  const transport = nodemailer.createTransport(target.href, { from });
  return {
    async send(message) {
      await transport.sendMail(message);
    },
  };
}
