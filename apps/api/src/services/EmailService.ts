import nodemailer from 'nodemailer';

const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST,
  port: Number(process.env.SMTP_PORT) || 587,
  secure: process.env.SMTP_SECURE === 'true',
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS
  }
});

export class EmailService {
  static async sendIssueReport(opts: {
    fromName: string;
    fromEmail: string;
    type: string;
    title: string;
    description: string;
  }): Promise<void> {
    const adminEmail = process.env.SMTP_USER || '';
    const typeLabel = opts.type.charAt(0).toUpperCase() + opts.type.slice(1);
    await transporter.sendMail({
      from: `"AI Validator" <${process.env.SMTP_FROM || process.env.SMTP_USER}>`,
      to: adminEmail,
      replyTo: opts.fromEmail,
      subject: `[${typeLabel}] ${opts.title}`,
      text: `Issue report from ${opts.fromName} (${opts.fromEmail})\n\nType: ${typeLabel}\nTitle: ${opts.title}\n\nDescription:\n${opts.description}`,
      html: `
        <div style="font-family:sans-serif;max-width:560px;margin:0 auto;padding:32px 24px">
          <h2 style="margin:0 0 4px;font-size:20px">[${typeLabel}] ${opts.title}</h2>
          <p style="color:#888;font-size:13px;margin:0 0 24px">From: ${opts.fromName} &lt;${opts.fromEmail}&gt;</p>
          <div style="background:#f4f4f5;border-radius:8px;padding:16px 20px;white-space:pre-wrap;font-size:14px;line-height:1.6">${opts.description.replace(/</g, '&lt;')}</div>
          <p style="color:#aaa;font-size:12px;margin:20px 0 0">Reply to this email to respond directly to the user.</p>
        </div>
      `
    });
  }

  static async sendVerificationCode(email: string, code: string): Promise<void> {
    await transporter.sendMail({
      from: `"AI Validator" <${process.env.SMTP_FROM || process.env.SMTP_USER}>`,
      to: email,
      subject: 'Verify your email — AI Validator',
      text: `Your verification code is: ${code}\n\nThis code expires in 15 minutes.`,
      html: `
        <div style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:32px 24px">
          <h2 style="margin:0 0 8px;font-size:22px">Verify your email</h2>
          <p style="color:#666;margin:0 0 24px">Enter this code in the app to activate your account:</p>
          <div style="background:#f4f4f5;border-radius:10px;padding:24px;text-align:center;letter-spacing:10px;font-size:32px;font-weight:700;font-family:monospace">
            ${code}
          </div>
          <p style="color:#999;font-size:13px;margin:20px 0 0">Expires in 15 minutes. If you didn't create an account, ignore this email.</p>
        </div>
      `
    });
  }
}
