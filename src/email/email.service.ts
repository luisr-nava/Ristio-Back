import { Injectable } from '@nestjs/common';
import { envs } from '../config/envs.js';

interface SendVerificationEmailParams {
  toEmail: string;
  toName: string;
  code: string;
}

@Injectable()
export class EmailService {
  async sendVerificationCodeEmail({
    toEmail,
    toName,
    code,
  }: SendVerificationEmailParams): Promise<void> {
    const response = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'api-key': envs.brevoApiKey,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        sender: {
          email: envs.brevoSenderEmail,
          name: envs.brevoSenderName,
        },
        to: [{ email: toEmail, name: toName }],
        subject: 'Tu código de verificación | Ristio',
        htmlContent: this.buildVerificationTemplate(toName, code),
      }),
    });

    if (!response.ok) {
      throw new Error(`Brevo rechazó el envío (${response.status})`);
    }
  }

  private buildVerificationTemplate(name: string, code: string): string {
    const safeName = this.escapeHtml(name);
    const safeCode = this.escapeHtml(code);

    return `
      <div style="background:#f6f7fb;padding:32px 16px;font-family:Arial,sans-serif;color:#172033">
        <div style="max-width:600px;margin:0 auto;background:#ffffff;border-radius:12px;padding:40px 32px">
          <h1 style="margin:0 0 24px;font-size:28px;color:#172033">Ristio</h1>
          <h2 style="margin:0 0 16px;font-size:22px">¡Bienvenido, ${safeName}!</h2>
          <p style="line-height:1.6">Confirmá tu correo electrónico para activar tu cuenta.</p>
          <p style="margin:32px 0;text-align:center">
            <span style="display:inline-block;background:#eff6ff;color:#1d4ed8;padding:16px 24px;border-radius:8px;font-size:30px;letter-spacing:8px;font-weight:bold">${safeCode}</span>
          </p>
          <p style="line-height:1.6">Este código vence en 10 minutos. Si no solicitaste esta cuenta, podés ignorar este correo.</p>
        </div>
      </div>
    `;
  }

  private escapeHtml(value: string): string {
    return value.replace(/[&<>'"]/g, (character) => {
      const entities: Record<string, string> = {
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        "'": '&#39;',
        '"': '&quot;',
      };

      return entities[character];
    });
  }
}
