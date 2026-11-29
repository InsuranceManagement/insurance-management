import { environment } from '@/common/config/environment'
import { NotificationsClient } from '@/modules/notifications/notifications.client'
import { User } from '@/modules/user/entities/user'
import { PasswordResetService } from './passwordReset.service'

describe('PasswordResetService notification', () => {
  const originalEnvironment = { ...environment }
  const user = { name: 'Example', email: 'recipient@example.com' } as User
  const notifications = { sendEmail: jest.fn() }
  const service = new PasswordResetService(notifications as unknown as NotificationsClient)

  afterEach(() => {
    Object.assign(environment, originalEnvironment)
    jest.resetAllMocks()
  })

  it('queues the reset email as sensitive and expires it with the token', async () => {
    environment.RESET_PASSWORD_URL = 'https://example.com/reset'
    const expiresAt = new Date('2026-01-01T00:00:00Z')
    await service.sendPasswordResetNotification(user, 'token', expiresAt)
    expect(notifications.sendEmail).toHaveBeenCalledWith({
      recipientEmail: user.email,
      subject: 'Reset password',
      emailBody: expect.stringContaining('token=token') as string,
      sensitive: true,
      expiresAt,
    })
  })

  it('propagates queue failures for the caller to handle neutrally', async () => {
    notifications.sendEmail.mockRejectedValue(new Error('queue unavailable'))
    await expect(service.sendPasswordResetNotification(user, 'token', new Date())).rejects.toThrow()
  })
})
