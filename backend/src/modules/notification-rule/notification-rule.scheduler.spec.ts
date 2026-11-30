jest.mock('@nestjs/schedule', () => ({ Cron: () => () => undefined }))

import { NotificationRuleProcessor } from './notification-rule.processor'
import { NotificationRuleRepository } from './notification-rule.repository'
import { NotificationRuleScheduler } from './notification-rule.scheduler'
import { NotificationRuleService } from './notification-rule.service'

describe('NotificationRuleScheduler', () => {
  const repository = {
    claimDailyRun: jest.fn(),
    renewDailyRun: jest.fn(),
    completeDailyRun: jest.fn(),
    releaseDailyRun: jest.fn(),
  }
  const service = { executeDailyRules: jest.fn() }
  const scheduler = new NotificationRuleScheduler(
    service as unknown as NotificationRuleService,
    repository as unknown as NotificationRuleRepository,
    new NotificationRuleProcessor(),
  )
  beforeEach(() => {
    jest.resetAllMocks()
    repository.claimDailyRun.mockResolvedValue(true)
    service.executeDailyRules.mockResolvedValue(undefined)
  })

  it('executes once when the day is claimed and skips when already claimed', async () => {
    const now = new Date('2026-11-30T03:30:00Z')
    repository.claimDailyRun.mockResolvedValueOnce(true).mockResolvedValueOnce(false)
    await scheduler.runDailyRules(now)
    await scheduler.runDailyRules(now)
    expect(repository.claimDailyRun).toHaveBeenCalledWith(
      '2026-11-30',
      expect.any(String),
      now,
      expect.any(Date),
    )
    expect(service.executeDailyRules).toHaveBeenCalledTimes(1)
    expect(repository.completeDailyRun).toHaveBeenCalledTimes(1)
  })

  it('releases a failed run for a later retry without marking it completed', async () => {
    service.executeDailyRules.mockRejectedValue(new Error('unavailable'))
    await scheduler.runDailyRules(new Date('2026-11-30T12:00:00Z'))
    expect(repository.completeDailyRun).not.toHaveBeenCalled()
    expect(repository.releaseDailyRun).toHaveBeenCalledWith(
      '2026-11-30',
      expect.any(String),
      expect.any(Date),
    )
  })

  it('uses the São Paulo calendar date at the UTC boundary', async () => {
    await scheduler.runDailyRules(new Date('2026-12-01T01:00:00Z'))
    expect(repository.claimDailyRun).toHaveBeenCalledWith(
      '2026-11-30',
      expect.any(String),
      expect.any(Date),
      expect.any(Date),
    )
  })
})
