import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common'
import { Cron } from '@nestjs/schedule'
import { randomUUID } from 'crypto'
import { NotificationRuleProcessor } from './notification-rule.processor'
import { NotificationRuleRepository } from './notification-rule.repository'
import { NotificationRuleService } from './notification-rule.service'

const LEASE_MS = 5 * 60_000
const RENEW_MS = 60_000
const RETRY_MS = 60_000

@Injectable()
export class NotificationRuleScheduler implements OnApplicationBootstrap {
  private readonly logger = new Logger(NotificationRuleScheduler.name)
  private running = false

  constructor(
    private readonly notificationRuleService: NotificationRuleService,
    private readonly repository: NotificationRuleRepository,
    private readonly processor: NotificationRuleProcessor,
  ) {}

  onApplicationBootstrap(): void {
    void this.runDailyRules()
  }

  @Cron('0 * * * * *', { timeZone: 'America/Sao_Paulo' })
  async tick(): Promise<void> {
    await this.runDailyRules()
  }

  async runDailyRules(now = new Date()): Promise<void> {
    if (this.running) return
    this.running = true
    const date = this.processor.getCalendarDate(now).fullDate
    const owner = randomUUID()
    let renewal: ReturnType<typeof setInterval> | undefined
    let lostLease = false
    try {
      const claimed = await this.repository.claimDailyRun(
        date,
        owner,
        now,
        new Date(now.getTime() + LEASE_MS),
      )
      if (!claimed) return
      renewal = setInterval(() => {
        const current = new Date()
        void this.repository
          .renewDailyRun(date, owner, current, new Date(current.getTime() + LEASE_MS))
          .then((renewed) => {
            if (!renewed) lostLease = true
          })
          .catch(() => {
            lostLease = true
          })
      }, RENEW_MS)
      renewal.unref()
      await this.notificationRuleService.executeDailyRules(now)
      if (lostLease) throw new Error('Reserva de execução perdida')
      await this.repository.completeDailyRun(date, owner)
    } catch {
      this.logger.error('Falha ao executar regras diárias; será feita nova tentativa.')
      try {
        await this.repository.releaseDailyRun(date, owner, new Date(Date.now() + RETRY_MS))
      } catch {
        this.logger.error('Falha ao liberar a execução diária; a reserva expirará automaticamente.')
      }
    } finally {
      if (renewal) clearInterval(renewal)
      this.running = false
    }
  }
}
