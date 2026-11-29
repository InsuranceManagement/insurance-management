import { Logger } from '@nestjs/common'
import { environment } from '@/common/config/environment'
import { JwtService } from '@nestjs/jwt'
import { NotificationsMsClient } from './notifications-ms.client'

describe('NotificationsMsClient.sendEmail', () => {
  const originalEnvironment = { ...environment }

  afterEach(() => {
    Object.assign(environment, originalEnvironment)
    jest.restoreAllMocks()
  })

  it('sends the configured Resend credentials and email payload', async () => {
    environment.NOTIFICATIONS_API_URL = 'https://notifications.example'
    environment.JWT_SECRET = ''
    environment.RESEND_API_KEY = 'test-key'
    environment.RESEND_FROM = 'Example <sender@example.com>'
    const fetchMock = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({}),
    } as Response)
    const client = new NotificationsMsClient({} as JwtService)

    await client.sendEmail({
      recipientEmail: 'recipient@example.com',
      subject: 'Novo contato recebido',
      emailBody: '<p>Novo contato.</p>',
    })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, options] = fetchMock.mock.calls[0]
    expect(url).toBe('https://notifications.example/notifications/send')
    expect(JSON.parse(options?.body as string)).toEqual({
      type: 'ResendEmail',
      resendApiKey: 'test-key',
      resendFrom: 'Example <sender@example.com>',
      recipientEmail: 'recipient@example.com',
      subject: 'Novo contato recebido',
      emailBody: '<p>Novo contato.</p>',
    })
  })
})

describe('NotificationsMsClient cold start', () => {
  const originalEnvironment = { ...environment }

  afterEach(() => {
    Object.assign(environment, originalEnvironment)
    jest.useRealTimers()
    jest.restoreAllMocks()
  })

  it('allows up to five minutes for a response', async () => {
    jest.useFakeTimers()
    environment.NOTIFICATIONS_API_URL = 'https://notifications.example'
    environment.JWT_SECRET = ''
    let signal: AbortSignal | undefined
    jest.spyOn(global, 'fetch').mockImplementation((_url, options) => {
      signal = options?.signal as AbortSignal
      return new Promise<Response>((_resolve, reject) => {
        signal?.addEventListener('abort', () =>
          reject(Object.assign(new Error('Aborted'), { name: 'AbortError' })),
        )
      })
    })
    const client = new NotificationsMsClient({} as JwtService)
    const result = client.getTemplates()
    const rejection = expect(result).rejects.toThrow('demorou para responder')
    await Promise.resolve()

    await jest.advanceTimersByTimeAsync(299_999)
    expect(signal?.aborted).toBe(false)
    await jest.advanceTimersByTimeAsync(1)
    expect(signal?.aborted).toBe(true)
    await rejection
  })
})

describe('NotificationsMsClient rate limit diagnostics', () => {
  const originalEnvironment = { ...environment }

  afterEach(() => {
    Object.assign(environment, originalEnvironment)
    jest.restoreAllMocks()
  })

  it('logs only selected response headers without leaking credentials', async () => {
    environment.NOTIFICATIONS_API_URL = 'https://notifications.example'
    environment.JWT_SECRET = ''
    jest.spyOn(global, 'fetch').mockResolvedValue(
      new Response('private body', {
        status: 429,
        headers: { server: 'cloudflare', 'retry-after': '60', 'set-cookie': 'secret-cookie' },
      }),
    )
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    const client = new NotificationsMsClient({} as JwtService)

    await expect(client.getTemplates()).rejects.toThrow()
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('retry-after=60'))
    const output = JSON.stringify(warn.mock.calls)
    expect(output).toContain('server=cloudflare')
    expect(output).not.toContain('secret-cookie')
    expect(output).not.toContain('private body')
  })
})
