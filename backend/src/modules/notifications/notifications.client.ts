import { environment } from '@/common/config/environment'
import { NotificationLog } from '@/modules/notifications/entities/notification-log'
import { Template } from '@/modules/notifications/entities/template'
import type { CreateTemplateInput } from '@/modules/notifications/inputs/create-template.input'
import type { UpdateTemplateInput } from '@/modules/notifications/inputs/update-template.input'
import {
  NOTIFICATION_EMAIL_TYPE,
  type NotificationTemplateVariables,
} from '@/modules/notifications/notification-email.contract'
import { NotificationsRepository } from '@/modules/notifications/notifications.repository'
import { NotificationsQueue } from '@/modules/notifications/notifications.queue'
import {
  BadRequestException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common'

type SendEmailInput = {
  recipientEmail: string
  subject: string
  emailBody: string
  sensitive?: boolean
  expiresAt?: Date
  ruleLogId?: string
}
type SendTemplateEmailInput = {
  recipientEmail: string
  templateId: string
  templateVariables: NotificationTemplateVariables
  ruleLogId?: string
}

@Injectable()
export class NotificationsClient {
  constructor(
    private readonly repository: NotificationsRepository,
    private readonly queue: NotificationsQueue,
  ) {}

  async getTemplates(): Promise<Template[]> {
    return (await this.repository.listTemplates()).map((item) => this.toTemplate(item))
  }

  async createTemplate(
    input: CreateTemplateInput & { notificationTypeId: string },
  ): Promise<Template> {
    return this.toTemplate(await this.repository.createTemplate(input))
  }

  async updateTemplate(id: string, input: UpdateTemplateInput): Promise<Template> {
    if (!(await this.repository.findTemplate(id)))
      throw new NotFoundException('Template não encontrado')
    return this.toTemplate(await this.repository.updateTemplate(id, input))
  }

  async getNotificationLogs(): Promise<NotificationLog[]> {
    return (await this.repository.listLogs()).map(
      (item) =>
        new NotificationLog(
          item.id,
          item.recipient,
          item.sentBy,
          item.body,
          item.errorMessage,
          item.timestamp,
          item.notificationStatusId,
          item.notificationTypeId,
          null,
          null,
        ),
    )
  }

  async sendTemplateEmail(input: SendTemplateEmailInput): Promise<void> {
    const template = await this.repository.findTemplate(input.templateId)
    if (!template || !template.isActive)
      throw new NotFoundException('Template não encontrado ou inativo')
    if (template.notificationTypeId !== NOTIFICATION_EMAIL_TYPE) {
      throw new BadRequestException('O tipo do template não corresponde ao envio por Resend')
    }
    const schema = template.variableSchema
    const names =
      schema && typeof schema === 'object' && !Array.isArray(schema) ? Object.keys(schema) : []
    const missing = names.filter((key) => !Object.hasOwn(input.templateVariables, key))
    if (missing.length) throw new BadRequestException(`Variáveis ausentes: ${missing.join(', ')}`)
    const escapeHtml = (value: string): string => {
      const entities: Record<string, string> = {
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
      }
      return value.replace(/[&<>"']/g, (character) => entities[character])
    }
    const render = (text: string, html = false) =>
      text.replace(/{{\s*([\w.-]+)\s*}}/g, (match, name: string) => {
        if (!Object.hasOwn(input.templateVariables, name)) return match
        const value = String(input.templateVariables[name])
        return html ? escapeHtml(value) : value
      })
    await this.sendEmail({
      recipientEmail: input.recipientEmail,
      subject: render(template.subject),
      emailBody: render(template.body, true),
      ruleLogId: input.ruleLogId,
    })
  }

  async sendEmail(input: SendEmailInput): Promise<void> {
    if (!environment.RESEND_API_KEY || !environment.RESEND_FROM) {
      throw new ServiceUnavailableException('Envio de e-mail não está configurado.')
    }
    const logData = {
      recipient: input.recipientEmail,
      sentBy: environment.RESEND_FROM,
      body: input.sensitive ? '[Conteúdo sensível omitido]' : input.emailBody,
    }
    const log = input.ruleLogId
      ? await this.repository.prepareRuleLog(input.ruleLogId, logData)
      : await this.repository.createLog(logData)
    if (log.notificationStatusId === 'Sent') return
    try {
      await this.queue.publish({
        logId: log.id,
        recipientEmail: input.recipientEmail,
        subject: input.subject,
        emailBody: input.emailBody,
        expiresAt: input.expiresAt?.toISOString(),
      })
    } catch {
      await this.repository.updateLog(
        log.id,
        'Failed',
        'Não foi possível publicar a mensagem na fila.',
      )
      throw new ServiceUnavailableException('Não foi possível enviar a mensagem para a fila.')
    }
  }

  private toTemplate(
    item: Awaited<ReturnType<NotificationsRepository['listTemplates']>>[number],
  ): Template {
    const schema = item.variableSchema
    const variableSchema =
      schema && typeof schema === 'object' && !Array.isArray(schema)
        ? (schema as Record<string, string>)
        : null
    return new Template(
      item.id,
      item.name,
      item.description,
      item.subject,
      item.body,
      variableSchema,
      item.isActive,
      item.createdAt,
      item.updatedAt,
      item.notificationTypeId,
      null,
    )
  }
}
