import { environment } from '@/common/config/environment'
import { NotificationsRepository } from '@/modules/notifications/notifications.repository'
import { Injectable, Logger, OnApplicationShutdown, OnModuleInit } from '@nestjs/common'
import { connect, type ChannelModel, type ConfirmChannel, type ConsumeMessage } from 'amqplib'

const QUEUE = 'insurance_notifications_v1'
const RETRY_QUEUE = `${QUEUE}_retry`
const DEAD_LETTER_QUEUE = `${QUEUE}_dlq`
const DEAD_LETTER_EXCHANGE = `${QUEUE}_dlx`
const MAX_RETRIES = 3
const RETRY_DELAY_MS = 30_000

type EmailJob = {
  logId: string
  recipientEmail: string
  subject: string
  emailBody: string
  expiresAt?: string
}

@Injectable()
export class NotificationsQueue implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(NotificationsQueue.name)
  private connection?: ChannelModel
  private channel?: ConfirmChannel
  private connecting?: Promise<ConfirmChannel>
  private reconnectTimer?: ReturnType<typeof setTimeout>
  private closing = false

  constructor(private readonly repository: NotificationsRepository) {}

  onModuleInit(): void {
    if (environment.MESSAGE_BROKER_URL && environment.RESEND_API_KEY && environment.RESEND_FROM)
      void this.start()
    else this.logger.warn('Fila de notificações não configurada; envios ficarão indisponíveis.')
  }

  async onApplicationShutdown(): Promise<void> {
    this.closing = true
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
    try {
      await this.connection?.close()
    } catch {
      this.logger.warn('Falha ao encerrar conexão da fila.')
    }
  }

  async publish(job: EmailJob): Promise<void> {
    if (!environment.MESSAGE_BROKER_URL) throw new Error('Fila não configurada')
    const channel = await this.getChannel()
    channel.sendToQueue(QUEUE, Buffer.from(JSON.stringify(job)), {
      persistent: true,
      contentType: 'application/json',
      headers: { 'x-retry-count': 0 },
    })
    await channel.waitForConfirms()
  }

  private async start(): Promise<void> {
    try {
      await this.getChannel()
    } catch {
      this.logger.warn('Não foi possível conectar à fila de notificações; tentando novamente.')
      this.scheduleReconnect()
    }
  }

  private scheduleReconnect(): void {
    if (this.closing || this.reconnectTimer) return
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined
      void this.start()
    }, 10_000)
    this.reconnectTimer.unref()
  }

  private async getChannel(): Promise<ConfirmChannel> {
    if (this.channel) return this.channel
    if (!this.connecting) {
      this.connecting = this.connect().finally(() => {
        this.connecting = undefined
      })
    }
    return this.connecting
  }

  private async connect(): Promise<ConfirmChannel> {
    const connection = await connect(environment.MESSAGE_BROKER_URL, { timeout: 10_000 })
    connection.on('error', () => this.logger.warn('Conexão com a fila interrompida.'))
    connection.on('close', () => {
      if (this.connection === connection) {
        this.connection = undefined
        this.channel = undefined
        this.scheduleReconnect()
      }
    })
    try {
      const channel = await connection.createConfirmChannel()
      channel.on('error', () => this.logger.warn('Canal da fila interrompido.'))
      channel.on('close', () => {
        if (this.channel === channel) {
          this.channel = undefined
          void connection.close().catch(() => undefined)
          this.scheduleReconnect()
        }
      })
      await channel.assertExchange(DEAD_LETTER_EXCHANGE, 'direct', { durable: true })
      await channel.assertQueue(DEAD_LETTER_QUEUE, { durable: true })
      await channel.bindQueue(DEAD_LETTER_QUEUE, DEAD_LETTER_EXCHANGE, DEAD_LETTER_QUEUE)
      await channel.assertQueue(QUEUE, {
        durable: true,
        deadLetterExchange: DEAD_LETTER_EXCHANGE,
        deadLetterRoutingKey: DEAD_LETTER_QUEUE,
      })
      await channel.assertQueue(RETRY_QUEUE, {
        durable: true,
        messageTtl: RETRY_DELAY_MS,
        deadLetterExchange: '',
        deadLetterRoutingKey: QUEUE,
      })
      await channel.prefetch(1)
      await channel.consume(QUEUE, (message) => {
        if (message) void this.process(channel, message)
        else void connection.close().catch(() => undefined)
      })
      this.connection = connection
      this.channel = channel
      this.logger.log('Fila de notificações conectada.')
      return channel
    } catch (error) {
      await connection.close().catch(() => undefined)
      throw error
    }
  }

  private async process(channel: ConfirmChannel, message: ConsumeMessage): Promise<void> {
    let job: EmailJob
    try {
      const parsed: unknown = JSON.parse(message.content.toString())
      if (
        !parsed ||
        typeof parsed !== 'object' ||
        !('logId' in parsed) ||
        !('recipientEmail' in parsed) ||
        !('subject' in parsed) ||
        !('emailBody' in parsed) ||
        typeof parsed.logId !== 'string' ||
        typeof parsed.recipientEmail !== 'string' ||
        typeof parsed.subject !== 'string' ||
        typeof parsed.emailBody !== 'string'
      )
        throw new Error('Mensagem inválida')
      job = parsed as EmailJob
    } catch {
      this.logger.warn('Mensagem inválida removida da fila de notificações.')
      channel.nack(message, false, false)
      return
    }

    try {
      const log = await this.repository.findLog(job.logId)
      if (!log || log.notificationStatusId !== 'Pending') {
        channel.ack(message)
        return
      }
      if (job.expiresAt && Date.parse(job.expiresAt) <= Date.now()) {
        await this.repository.updateLog(job.logId, 'Failed', 'Mensagem expirada antes do envio.')
        channel.ack(message)
        return
      }
      const response = await fetch(environment.RESEND_API_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${environment.RESEND_API_KEY}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': `notification/${job.logId}`,
        },
        body: JSON.stringify({
          from: environment.RESEND_FROM,
          to: [job.recipientEmail],
          subject: job.subject,
          html: job.emailBody,
        }),
        signal: AbortSignal.timeout(15_000),
      })
      if (!response.ok) throw new Error(`Resend status ${response.status}`)
      await this.repository.updateLog(job.logId, 'Sent', null)
      channel.ack(message)
    } catch (error) {
      const reason =
        error instanceof Error && /^Resend status [1-5]\d{2}$/.test(error.message)
          ? error.message
          : 'falha de conexão ou persistência'
      const rawRetries: unknown = message.properties.headers?.['x-retry-count']
      const retries =
        typeof rawRetries === 'number' && Number.isInteger(rawRetries) && rawRetries >= 0
          ? rawRetries
          : 0
      try {
        if (retries < MAX_RETRIES) {
          channel.sendToQueue(RETRY_QUEUE, message.content, {
            persistent: true,
            contentType: 'application/json',
            headers: { 'x-retry-count': retries + 1 },
          })
          await channel.waitForConfirms()
          channel.ack(message)
          this.logger.warn(
            `Falha ao enviar notificação (${reason}); tentativa ${retries + 1}/${MAX_RETRIES} agendada.`,
          )
        } else {
          await this.repository.updateLog(
            job.logId,
            'Failed',
            `Não foi possível entregar a mensagem (${reason}).`,
          )
          if (job.expiresAt) channel.ack(message)
          else channel.nack(message, false, false)
          this.logger.warn('Notificação não entregue após as tentativas.')
        }
      } catch {
        this.logger.warn('Falha ao registrar ou reagendar notificação; mensagem será reprocessada.')
        try {
          // Preserve the message without a tight redelivery loop when the database is unavailable.
          channel.sendToQueue(RETRY_QUEUE, message.content, {
            persistent: true,
            contentType: 'application/json',
            headers: { 'x-retry-count': retries },
          })
          await channel.waitForConfirms()
          channel.ack(message)
        } catch {
          try {
            channel.nack(message, false, true)
          } catch {
            /* Channel closure requeues unacknowledged messages. */
          }
        }
      }
    }
  }
}
