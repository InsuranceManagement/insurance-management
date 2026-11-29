import { Injectable } from '@nestjs/common'
import { NotificationsClient } from '@/modules/notifications/notifications.client'
import { createHash, randomBytes } from 'crypto'

import { environment } from '@/common/config/environment'
import { User } from '@/modules/user/entities/user'

@Injectable()
export class PasswordResetService {
  constructor(private readonly notificationsClient: NotificationsClient) {}

  createResetToken(): { token: string; tokenHash: string; expiresAt: Date } {
    const token = this.generatePasswordResetToken()
    const tokenHash = this.hashPasswordResetToken(token)
    const expiresAt = this.buildPasswordResetExpiry()

    return { token, tokenHash, expiresAt }
  }

  hashResetToken(token: string): string {
    return this.hashPasswordResetToken(token)
  }

  async sendPasswordResetNotification(user: User, token: string, expiresAt: Date): Promise<void> {
    const resetUrl = this.buildPasswordResetUrl(token)
    const expiresAtText = expiresAt.toISOString()
    const safeName = this.escapeHtml(user.name)

    const emailBody = resetUrl
      ? `<div style="font-family: Arial, sans-serif; max-width: 560px; margin: 0 auto; padding: 24px; color: #111827;">
          <h2 style="margin: 0 0 8px; color: #1d4ed8;">Redefina sua senha</h2>
          <p style="margin: 0 0 16px;">Olá, ${safeName},</p>
          <p style="margin: 0 0 20px;">Clique no botão abaixo para redefinir sua senha.</p>
          <div style="text-align: center; margin: 24px 0;">
            <a href="${this.escapeHtml(resetUrl)}" style="background: #2563eb; color: #ffffff; text-decoration: none; padding: 12px 20px; border-radius: 6px; display: inline-block;">
              Redefinir senha
            </a>
          </div>
          <p style="margin: 16px 0 0; color: #6b7280; font-size: 12px;">
            Este link expira em ${expiresAtText}.
          </p>
        </div>`
      : `<div style="font-family: Arial, sans-serif; max-width: 560px; margin: 0 auto; padding: 24px; color: #111827;">
          <h2 style="margin: 0 0 8px; color: #1d4ed8;">Redefina sua senha</h2>
          <p style="margin: 0 0 16px;">Olá, ${safeName},</p>
          <p style="margin: 0 0 8px;">Use o código abaixo para redefinir sua senha:</p>
          <div style="font-family: 'Courier New', monospace; background: #f3f4f6; padding: 12px; border-radius: 6px; word-break: break-all;">
            ${token}
          </div>
          <p style="margin: 16px 0 0; color: #6b7280; font-size: 12px;">
            Este código expira em ${expiresAtText}.
          </p>
        </div>`

    await this.notificationsClient.sendEmail({
      recipientEmail: user.email,
      subject: 'Reset password',
      emailBody,
      sensitive: true,
      expiresAt,
    })
  }

  private escapeHtml(value: string): string {
    const entities: Record<string, string> = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    }
    return value.replace(/[&<>"']/g, (character) => entities[character])
  }

  private generatePasswordResetToken(): string {
    return randomBytes(32).toString('hex')
  }

  private hashPasswordResetToken(token: string): string {
    return createHash('sha256').update(token).digest('hex')
  }

  private buildPasswordResetExpiry(): Date {
    const expiresAt = new Date()
    expiresAt.setMinutes(expiresAt.getMinutes() + environment.RESET_PASSWORD_TOKEN_TTL_MINUTES)
    return expiresAt
  }

  private buildPasswordResetUrl(token: string): string | null {
    if (!environment.RESET_PASSWORD_URL) {
      return null
    }

    const separator = environment.RESET_PASSWORD_URL.includes('?') ? '&' : '?'
    return `${environment.RESET_PASSWORD_URL}${separator}token=${encodeURIComponent(token)}`
  }
}
