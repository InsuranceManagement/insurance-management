import { environment } from '@/common/config/environment'
import { NotificationsClient } from './notifications.client'
import { NotificationsQueue } from './notifications.queue'
import { NotificationsRepository } from './notifications.repository'

describe('NotificationsClient', () => {
  const originalEnvironment = { ...environment }
  const repository = {
    createLog: jest.fn(),
    updateLog: jest.fn(),
    findTemplate: jest.fn(),
    prepareRuleLog: jest.fn(),
  }
  const queue = { publish: jest.fn() }
  const client = new NotificationsClient(
    repository as unknown as NotificationsRepository,
    queue as unknown as NotificationsQueue,
  )

  beforeEach(() => {
    jest.resetAllMocks()
    environment.RESEND_API_KEY = 'test-key'
    environment.RESEND_FROM = 'Test <test@example.com>'
    repository.createLog.mockResolvedValue({ id: 'log-1' })
    repository.updateLog.mockResolvedValue({})
    queue.publish.mockResolvedValue(undefined)
  })
  afterAll(() => Object.assign(environment, originalEnvironment))

  it('records a pending log and publishes without sending provider credentials to the queue', async () => {
    await client.sendEmail({
      recipientEmail: 'client@example.com',
      subject: 'Olá',
      emailBody: 'Texto',
    })
    expect(repository.createLog).toHaveBeenCalledWith({
      recipient: 'client@example.com',
      sentBy: environment.RESEND_FROM,
      body: 'Texto',
    })
    expect(queue.publish).toHaveBeenCalledWith({
      logId: 'log-1',
      recipientEmail: 'client@example.com',
      subject: 'Olá',
      emailBody: 'Texto',
      expiresAt: undefined,
    })
    expect(JSON.stringify(queue.publish.mock.calls)).not.toContain('test-key')
  })

  it('does not put password reset content into the history', async () => {
    const expiresAt = new Date('2026-12-01T00:00:00Z')
    await client.sendEmail({
      recipientEmail: 'client@example.com',
      subject: 'Reset',
      emailBody: 'secret-token',
      sensitive: true,
      expiresAt,
    })
    expect(repository.createLog).toHaveBeenCalledWith(
      expect.objectContaining({ body: '[Conteúdo sensível omitido]' }),
    )
    expect(queue.publish).toHaveBeenCalledWith(
      expect.objectContaining({ expiresAt: expiresAt.toISOString() }),
    )
  })

  it('does not publish again when a daily notification was already sent', async () => {
    repository.prepareRuleLog.mockResolvedValue({ id: 'stable-id', notificationStatusId: 'Sent' })
    await client.sendEmail({
      recipientEmail: 'client@example.com',
      subject: 'Olá',
      emailBody: 'Texto',
      ruleLogId: 'stable-id',
    })
    expect(repository.prepareRuleLog).toHaveBeenCalledWith('stable-id', expect.any(Object))
    expect(queue.publish).not.toHaveBeenCalled()
  })

  it('marks the log failed if publishing fails', async () => {
    queue.publish.mockRejectedValue(new Error('connection failed'))
    await expect(
      client.sendEmail({
        recipientEmail: 'client@example.com',
        subject: 'Olá',
        emailBody: 'Texto',
      }),
    ).rejects.toThrow('fila')
    expect(repository.updateLog).toHaveBeenCalledWith('log-1', 'Failed', expect.any(String))
  })

  it('renders templates and validates required variables before queueing', async () => {
    repository.findTemplate.mockResolvedValue({
      isActive: true,
      notificationTypeId: 'ResendEmail',
      subject: 'Oi {{ name }}',
      body: 'Olá {{name}}',
      variableSchema: { name: 'string' },
    })
    await expect(
      client.sendTemplateEmail({
        recipientEmail: 'client@example.com',
        templateId: 'template-1',
        templateVariables: {},
      }),
    ).rejects.toThrow('Variáveis ausentes')
    expect(queue.publish).not.toHaveBeenCalled()
    await client.sendTemplateEmail({
      recipientEmail: 'client@example.com',
      templateId: 'template-1',
      templateVariables: { name: '<Maria>' },
    })
    expect(queue.publish).toHaveBeenCalledWith(
      expect.objectContaining({ subject: 'Oi <Maria>', emailBody: 'Olá &lt;Maria&gt;' }),
    )
  })
})
