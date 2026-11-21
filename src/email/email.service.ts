import { Injectable } from '@nestjs/common';
import { envs } from '../config/envs.js';

interface SendVerificationEmailParams {
  toEmail: string;
  toName: string;
  code: string;
}

interface SendPasswordResetEmailParams {
  toEmail: string;
  toName: string;
  token: string;
}

type DestructiveAction = 'RESET_RESTAURANT_DATA' | 'DELETE_ACCOUNT';

@Injectable()
export class EmailService {
  async sendDestructiveActionOtpEmail({
    toEmail,
    toName,
    action,
    code,
  }: {
    toEmail: string;
    toName: string;
    action: DestructiveAction;
    code: string;
  }): Promise<void> {
    const actionLabel =
      action === 'RESET_RESTAURANT_DATA'
        ? 'Limpiar mis datos'
        : 'Eliminar mi cuenta';

    await this.sendEmail({
      toEmail,
      toName,
      subject: `Código para ${actionLabel} | Ristio`,
      htmlContent: this.buildDestructiveActionOtpTemplate(
        toName,
        actionLabel,
        code,
      ),
    });
  }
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

  async sendPasswordResetEmail({
    toEmail,
    toName,
    token,
  }: SendPasswordResetEmailParams): Promise<void> {
    const resetUrl = this.buildPasswordResetUrl(token);
    await this.sendEmail({
      toEmail,
      toName,
      subject: 'Restablecé tu contraseña | Ristio',
      htmlContent: this.buildPasswordResetTemplate(toName, resetUrl),
    });
  }

  async sendPasswordChangedEmail({
    toEmail,
    toName,
  }: Omit<SendPasswordResetEmailParams, 'token'>): Promise<void> {
    await this.sendEmail({
      toEmail,
      toName,
      subject: 'Tu contraseña fue actualizada | Ristio',
      htmlContent: this.buildPasswordChangedTemplate(toName),
    });
  }

  private async sendEmail({
    toEmail,
    toName,
    subject,
    htmlContent,
  }: {
    toEmail: string;
    toName: string;
    subject: string;
    htmlContent: string;
  }): Promise<void> {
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
        subject,
        htmlContent,
      }),
    });

    if (!response.ok) {
      throw new Error(`Brevo rechazó el envío (${response.status})`);
    }
  }

  private buildPasswordResetUrl(token: string): string {
    return `${envs.frontendUrl.replace(/\/$/, '')}/auth/reset-password?token=${encodeURIComponent(token)}`;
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

  private buildPasswordResetTemplate(name: string, resetUrl: string): string {
    const safeName = this.escapeHtml(name);
    const safeUrl = this.escapeHtml(resetUrl);

    return `
      <div style="background:#f6f7fb;padding:32px 16px;font-family:Arial,sans-serif;color:#172033">
        <div style="max-width:600px;margin:0 auto;background:#ffffff;border-radius:12px;padding:40px 32px">
          <h1 style="margin:0 0 24px;font-size:28px;color:#172033">Ristio</h1>
          <h2 style="margin:0 0 16px;font-size:22px">Restablecé tu contraseña</h2>
          <p style="line-height:1.6">Hola, ${safeName}. Recibimos una solicitud para cambiar la contraseña de tu cuenta.</p>
          <p style="margin:32px 0">
            <a href="${safeUrl}" style="display:inline-block;background:#2563eb;color:#ffffff;padding:14px 22px;border-radius:8px;text-decoration:none;font-weight:bold">Restablecer contraseña</a>
          </p>
          <p style="line-height:1.6">Este enlace vence en 15 minutos. Si no solicitaste el cambio, podés ignorar este correo.</p>
        </div>
      </div>
    `;
  }

  private buildPasswordChangedTemplate(name: string): string {
    const safeName = this.escapeHtml(name);

    return `
      <div style="background:#f6f7fb;padding:32px 16px;font-family:Arial,sans-serif;color:#172033">
        <div style="max-width:600px;margin:0 auto;background:#ffffff;border-radius:12px;padding:40px 32px">
          <h1 style="margin:0 0 24px;font-size:28px;color:#172033">Ristio</h1>
          <h2 style="margin:0 0 16px;font-size:22px">Tu contraseña fue actualizada</h2>
          <p style="line-height:1.6">Hola, ${safeName}. La contraseña de tu cuenta fue cambiada correctamente.</p>
          <p style="line-height:1.6">Si no realizaste este cambio, contactate con el equipo de Ristio cuanto antes.</p>
        </div>
      </div>
    `;
  }

  private buildDestructiveActionOtpTemplate(
    name: string,
    actionLabel: string,
    code: string,
  ): string {
    const safeName = this.escapeHtml(name);
    const safeActionLabel = this.escapeHtml(actionLabel);
    const safeCode = this.escapeHtml(code);

    return `
      <div style="background:#f6f7fb;padding:32px 16px;font-family:Arial,sans-serif;color:#172033">
        <div style="max-width:600px;margin:0 auto;background:#ffffff;border-radius:12px;padding:40px 32px">
          <h1 style="margin:0 0 24px;font-size:28px;color:#172033">Ristio</h1>
          <h2 style="margin:0 0 16px;font-size:22px">Código para ${safeActionLabel}</h2>
          <p style="line-height:1.6">Hola, ${safeName}. Recibimos una solicitud para ${safeActionLabel.toLowerCase()}.</p>
          <p style="margin:32px 0;text-align:center">
            <span style="display:inline-block;background:#fff1ed;color:#c2410c;padding:16px 24px;border-radius:8px;font-size:30px;letter-spacing:8px;font-weight:bold">${safeCode}</span>
          </p>
          <p style="line-height:1.6">Este código vence en 60 minutos y solo puede usarse una vez. Si no realizaste esta solicitud, podés ignorar este correo.</p>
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
