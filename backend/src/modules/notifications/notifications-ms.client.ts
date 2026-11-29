import { environment } from '@/common/config/environment'
import {
  NotificationLog,
  type NotificationLogMsPayload,
} from '@/modules/notifications/entities/notification-log'
import { Template, type TemplateMsPayload } from '@/modules/notifications/entities/template'
import type { CreateTemplateInput } from '@/modules/notifications/inputs/create-template.input'
import type { UpdateTemplateInput } from '@/modules/notifications/inputs/update-template.input'
import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import {
  NOTIFICATION_EMAIL_TYPE,
  type NotificationTemplateVariables,
} from './notification-email.contract'

const REQUEST_TIMEOUT_MS = 300_000

type MsRequestOptions = {
  method: 'GET' | 'POST' | 'PUT'
  body?: unknown
}

export type SendTemplateEmailInput = {
  recipientEmail: string
  templateId: string
  templateVariables: NotificationTemplateVariables
}

export type SendEmailInput = {
  recipientEmail: string
  subject: string
  emailBody: string
}

@Injectable()
export class NotificationsMsClient {
  private readonly logger = new Logger(NotificationsMsClient.name)

  constructor(private readonly jwtService: JwtService) {}

  async getNotificationLogs(): Promise<NotificationLog[]> {
    const raw = await this.request<NotificationLogMsPayload[]>('/notifications/', {
      method: 'GET',
    })

    return raw.map((item) => NotificationLog.fromMs(item))
  }

  async getTemplates(): Promise<Template[]> {
    const raw = await this.request<TemplateMsPayload[]>('/template/', {
      method: 'GET',
    })

    return raw.map((item) => Template.fromMs(item))
  }

  async createTemplate(payload: CreateTemplateInput): Promise<Template> {
    const raw = await this.request<TemplateMsPayload>('/template/', {
      method: 'POST',
      body: payload,
    })

    return Template.fromMs(raw)
  }

  async updateTemplate(templateId: string, payload: UpdateTemplateInput): Promise<Template> {
    const raw = await this.request<TemplateMsPayload>(`/template/${templateId}`, {
      method: 'PUT',
      body: payload,
    })

    return Template.fromMs(raw)
  }

  async sendTemplateEmail(input: SendTemplateEmailInput): Promise<void> {
    if (!environment.RESEND_API_KEY || !environment.RESEND_FROM) {
      throw new ServiceUnavailableException('Envio de e-mail não está configurado.')
    }

    await this.request('/notifications/send', {
      method: 'POST',
      body: {
        type: NOTIFICATION_EMAIL_TYPE,
        resendApiKey: environment.RESEND_API_KEY,
        resendFrom: environment.RESEND_FROM,
        recipientEmail: input.recipientEmail,
        templateId: input.templateId,
        templateVariables: input.templateVariables,
      },
    })
  }

  async sendEmail(input: SendEmailInput): Promise<void> {
    if (!environment.RESEND_API_KEY || !environment.RESEND_FROM) {
      throw new ServiceUnavailableException('Envio de e-mail não está configurado.')
    }

    await this.request('/notifications/send', {
      method: 'POST',
      body: {
        type: NOTIFICATION_EMAIL_TYPE,
        resendApiKey: environment.RESEND_API_KEY,
        resendFrom: environment.RESEND_FROM,
        ...input,
      },
    })
  }

  private async request<T>(path: string, options: MsRequestOptions): Promise<T> {
    if (!environment.NOTIFICATIONS_API_URL) {
      throw new ServiceUnavailableException('Serviço de notificações não está configurado.')
    }

    const headers: Record<string, string> = {}
    const authHeader = await this.buildAuthorizationHeader()

    if (authHeader) {
      headers.Authorization = authHeader
    }

    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json'
    }

    const controller = new AbortController()

    const timeout = setTimeout(() => {
      controller.abort()
    }, REQUEST_TIMEOUT_MS)

    try {
      const response = await fetch(`${environment.NOTIFICATIONS_API_URL}${path}`, {
        method: options.method,
        headers,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        signal: controller.signal,
      })

      clearTimeout(timeout)

      if (!response.ok) {
        if (response.status === 429) {
          const diagnosticHeaders = ['server', 'retry-after', 'cf-ray', 'x-render-origin-server']
            .map((name) => {
              const value = response.headers.get(name)
              return value
                ? `${name}=${value.replace(/[^a-zA-Z0-9., :+_/-]/g, '').slice(0, 120)}`
                : null
            })
            .filter((header): header is string => header !== null)
          this.logger.warn(
            `Notification service responded with status 429; redirected=${response.redirected}; ${diagnosticHeaders.join('; ') || 'diagnostic headers absent'}`,
          )
        } else {
          this.logger.warn(`Notification service responded with status ${response.status}`)
        }

        throw new ServiceUnavailableException(
          'Não foi possível obter os dados do serviço de notificações. Tente novamente mais tarde.',
        )
      }

      return (await response.json()) as T
    } catch (error) {
      clearTimeout(timeout)

      if (error instanceof Error && error.name === 'AbortError') {
        this.logger.warn(`Notification service timeout after ${REQUEST_TIMEOUT_MS / 1000} seconds`)

        throw new ServiceUnavailableException(
          'O serviço de notificações demorou para responder. Tente novamente mais tarde.',
        )
      }

      if (error instanceof ServiceUnavailableException) {
        throw error
      }

      this.logger.warn(`Failed to call notification service: ${String(error)}`)

      throw new ServiceUnavailableException(
        'Não foi possível comunicar com o serviço de notificações. Tente novamente mais tarde.',
      )
    }
  }

  private async buildAuthorizationHeader(): Promise<string | null> {
    if (!environment.JWT_SECRET) {
      return null
    }

    const token = await this.jwtService.signAsync(
      { features: ['notification-service'] },
      {
        secret: environment.JWT_SECRET,
        expiresIn: environment.JWT_EXPIRES_IN_SECONDS,
      },
    )

    return `Bearer ${token}`
  }
}
