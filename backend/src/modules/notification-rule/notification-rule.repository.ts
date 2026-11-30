import { PrismaService } from '@/modules/database/prisma.service'
import { Injectable } from '@nestjs/common'
import type { Prisma } from '@generated/prisma'
import { NotificationRule } from './entities/notification-rule'
import type { NotificationRuleCondition } from './entities/notification-rule-condition'

export type NotificationRuleClient = Prisma.ClientGetPayload<{
  select: {
    id: true
    name: true
    email: true
    phoneNumber: true
    birthDate: true
    createdAt: true
  }
}>

type NotificationRuleInput = {
  name: string
  templateId: string
  condition: NotificationRuleCondition
  isActive?: boolean
}

@Injectable()
export class NotificationRuleRepository {
  constructor(private readonly prisma: PrismaService) {}

  async claimDailyRun(date: string, owner: string, now: Date, leaseUntil: Date): Promise<boolean> {
    await this.prisma.notificationRuleDailyRun.createMany({
      data: [{ date }],
      skipDuplicates: true,
    })
    const result = await this.prisma.notificationRuleDailyRun.updateMany({
      where: {
        date,
        completedAt: null,
        AND: [
          { OR: [{ leaseUntil: null }, { leaseUntil: { lt: now } }] },
          { OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }] },
        ],
      },
      data: { leaseOwner: owner, leaseUntil, nextAttemptAt: null },
    })
    return result.count === 1
  }

  async renewDailyRun(date: string, owner: string, now: Date, leaseUntil: Date): Promise<boolean> {
    const result = await this.prisma.notificationRuleDailyRun.updateMany({
      where: { date, leaseOwner: owner, completedAt: null, leaseUntil: { gt: now } },
      data: { leaseUntil },
    })
    return result.count === 1
  }

  async completeDailyRun(date: string, owner: string): Promise<void> {
    await this.prisma.notificationRuleDailyRun.updateMany({
      where: { date, leaseOwner: owner, completedAt: null },
      data: { completedAt: new Date(), leaseOwner: null, leaseUntil: null },
    })
  }

  async releaseDailyRun(date: string, owner: string, nextAttemptAt: Date): Promise<void> {
    await this.prisma.notificationRuleDailyRun.updateMany({
      where: { date, leaseOwner: owner, completedAt: null },
      data: { leaseOwner: null, leaseUntil: null, nextAttemptAt },
    })
  }

  listDelivered(date: string) {
    return this.prisma.notificationRuleDailyDelivery.findMany({
      where: { date },
      select: { ruleId: true, clientId: true },
    })
  }

  async markDelivered(date: string, ruleId: string, clientId: string): Promise<void> {
    await this.prisma.notificationRuleDailyDelivery.createMany({
      data: [{ date, ruleId, clientId }],
      skipDuplicates: true,
    })
  }

  async create(input: NotificationRuleInput): Promise<NotificationRule> {
    const rule = await this.prisma.notificationRule.create({
      data: {
        name: input.name,
        templateId: input.templateId,
        condition: input.condition,
        isActive: input.isActive,
      },
    })

    return NotificationRule.fromPrisma(rule)
  }

  async list(): Promise<NotificationRule[]> {
    const rules = await this.prisma.notificationRule.findMany({ orderBy: { createdAt: 'desc' } })
    return rules.map((rule) => NotificationRule.fromPrisma(rule))
  }

  async findById(id: string): Promise<NotificationRule | null> {
    const rule = await this.prisma.notificationRule.findUnique({ where: { id } })
    return rule ? NotificationRule.fromPrisma(rule) : null
  }

  async listActive(): Promise<NotificationRule[]> {
    const rules = await this.prisma.notificationRule.findMany({
      where: { isActive: true },
      orderBy: { createdAt: 'asc' },
    })
    return rules.map((rule) => NotificationRule.fromPrisma(rule))
  }

  async update(id: string, input: Partial<NotificationRuleInput>): Promise<NotificationRule> {
    const rule = await this.prisma.notificationRule.update({
      where: { id },
      data: {
        name: input.name,
        templateId: input.templateId,
        condition: input.condition,
        isActive: input.isActive,
      },
    })

    return NotificationRule.fromPrisma(rule)
  }

  async deleteMany(ids: string[]): Promise<number> {
    const { count } = await this.prisma.notificationRule.deleteMany({ where: { id: { in: ids } } })
    return count
  }

  async listClients(): Promise<NotificationRuleClient[]> {
    return this.prisma.client.findMany({
      where: { deletedAt: null },
      select: {
        id: true,
        name: true,
        email: true,
        phoneNumber: true,
        birthDate: true,
        createdAt: true,
      },
    })
  }
}
