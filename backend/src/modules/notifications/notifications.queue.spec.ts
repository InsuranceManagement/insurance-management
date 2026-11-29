import { environment } from '@/common/config/environment'
import { type ConfirmChannel, type ConsumeMessage } from 'amqplib'
import { NotificationsQueue } from './notifications.queue'
import { NotificationsRepository } from './notifications.repository'

describe('NotificationsQueue consumer', () => {
  const originalEnvironment = { ...environment }
  const repository = { findLog: jest.fn(), updateLog: jest.fn() }
  const channel = {
    ack: jest.fn(),
    nack: jest.fn(),
    sendToQueue: jest.fn(),
    waitForConfirms: jest.fn(),
  }
  const queue = new NotificationsQueue(repository as unknown as NotificationsRepository)
  const job = {
    logId: 'id-1',
    recipientEmail: 'test@example.com',
    subject: 'Test',
    emailBody: 'Body',
  }
  const message = (retries = 0, payload: object = job) =>
    ({
      content: Buffer.from(JSON.stringify(payload)),
      properties: { headers: { 'x-retry-count': retries } },
    }) as unknown as ConsumeMessage
  const process = (msg: ConsumeMessage) =>
    queue['process'](channel as unknown as ConfirmChannel, msg)

  beforeEach(() => {
    jest.resetAllMocks()
    repository.findLog.mockResolvedValue({ notificationStatusId: 'Pending' })
    repository.updateLog.mockResolvedValue({})
    channel.waitForConfirms.mockResolvedValue(undefined)
    environment.RESEND_API_KEY = 'test-key'
    environment.RESEND_FROM = 'Test <test@example.com>'
    environment.RESEND_API_URL = 'https://resend.example/emails'
  })
  afterEach(() => {
    Object.assign(environment, originalEnvironment)
    jest.restoreAllMocks()
  })

  it('sends through Resend with an idempotency key, records success and acknowledges', async () => {
    const fetchMock = jest.spyOn(global, 'fetch').mockResolvedValue({ ok: true } as Response)
    const msg = message()
    await process(msg)
    expect(fetchMock).toHaveBeenCalledWith(
      'https://resend.example/emails',
      expect.objectContaining({
        headers: expect.objectContaining({ 'Idempotency-Key': 'notification/id-1' }),
      }),
    )
    expect(repository.updateLog).toHaveBeenCalledWith('id-1', 'Sent', null)
    expect(channel.ack).toHaveBeenCalledWith(msg)
  })

  it('waits for retry publication confirmation before acknowledging a failed attempt', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue({ ok: false, status: 503 } as Response)
    const msg = message()
    await process(msg)
    expect(channel.sendToQueue).toHaveBeenCalledWith(
      'insurance_notifications_v1_retry',
      msg.content,
      expect.objectContaining({ headers: { 'x-retry-count': 1 }, persistent: true }),
    )
    expect(channel.waitForConfirms).toHaveBeenCalled()
    expect(channel.ack).toHaveBeenCalledWith(msg)
    expect(repository.updateLog).not.toHaveBeenCalled()
  })

  it('marks exhausted messages as failed and sends them to the dead-letter queue', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue({ ok: false, status: 503 } as Response)
    const msg = message(3)
    await process(msg)
    expect(repository.updateLog).toHaveBeenCalledWith('id-1', 'Failed', expect.any(String))
    expect(channel.nack).toHaveBeenCalledWith(msg, false, false)
  })

  it('does not deliver an expired password reset or retain it in dead-letter storage', async () => {
    const fetchMock = jest.spyOn(global, 'fetch')
    const msg = message(0, { ...job, expiresAt: '2000-01-01T00:00:00Z' })
    await process(msg)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(repository.updateLog).toHaveBeenCalledWith('id-1', 'Failed', expect.any(String))
    expect(channel.ack).toHaveBeenCalledWith(msg)
  })

  it('delays the message when the database cannot record a final failure', async () => {
    repository.findLog.mockRejectedValue(new Error('database unavailable'))
    repository.updateLog.mockRejectedValue(new Error('database unavailable'))
    const msg = message(3)
    await process(msg)
    expect(channel.sendToQueue).toHaveBeenCalledWith(
      'insurance_notifications_v1_retry',
      msg.content,
      expect.objectContaining({ headers: { 'x-retry-count': 3 } }),
    )
    expect(channel.waitForConfirms).toHaveBeenCalled()
    expect(channel.ack).toHaveBeenCalledWith(msg)
  })

  it('does not send again when the log was already delivered', async () => {
    repository.findLog.mockResolvedValue({ notificationStatusId: 'Sent' })
    const fetchMock = jest.spyOn(global, 'fetch')
    const msg = message()
    await process(msg)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(channel.ack).toHaveBeenCalledWith(msg)
  })
})
