import { PrismaService } from '@/modules/database/prisma.service'
import { type CreateTemplateInput } from '@/modules/notifications/inputs/create-template.input'
import { type UpdateTemplateInput } from '@/modules/notifications/inputs/update-template.input'
import { Injectable } from '@nestjs/common'
import { Prisma } from '@generated/prisma'

@Injectable()
export class NotificationsRepository {
  constructor(private readonly prisma: PrismaService) {}

  listTemplates() {
    return this.prisma.notificationTemplate.findMany({ orderBy: { createdAt: 'desc' } })
  }

  findTemplate(id: string) {
    return this.prisma.notificationTemplate.findUnique({ where: { id } })
  }

  createTemplate(input: CreateTemplateInput & { notificationTypeId: string }) {
    return this.prisma.notificationTemplate.create({
      data: {
        ...input,
        variableSchema: input.variableSchema ?? Prisma.DbNull,
      },
    })
  }

  updateTemplate(id: string, input: UpdateTemplateInput) {
    return this.prisma.notificationTemplate.update({
      where: { id },
      data: {
        name: input.name ?? undefined,
        description: input.description,
        subject: input.subject ?? undefined,
        body: input.body ?? undefined,
        variableSchema: input.variableSchema ?? Prisma.DbNull,
        isActive: input.isActive ?? undefined,
        notificationTypeId: input.notificationTypeId ?? undefined,
        updatedAt: new Date(),
      },
    })
  }

  listLogs() {
    return this.prisma.notificationLog.findMany({ orderBy: { timestamp: 'desc' } })
  }

  createLog(input: { recipient: string; sentBy: string; body: string }) {
    return this.prisma.notificationLog.create({
      data: { ...input, notificationStatusId: 'Pending', notificationTypeId: 'ResendEmail' },
    })
  }

  async prepareRuleLog(id: string, input: { recipient: string; sentBy: string; body: string }) {
    await this.prisma.notificationLog.upsert({
      where: { id },
      create: { id, ...input, notificationStatusId: 'Pending', notificationTypeId: 'ResendEmail' },
      update: {},
    })
    await this.prisma.notificationLog.updateMany({
      where: { id, notificationStatusId: 'Failed' },
      data: { notificationStatusId: 'Pending', errorMessage: null },
    })
    return this.prisma.notificationLog.findUniqueOrThrow({ where: { id } })
  }

  findLog(id: string) {
    return this.prisma.notificationLog.findUnique({ where: { id } })
  }

  updateLog(id: string, notificationStatusId: 'Sent' | 'Failed', errorMessage: string | null) {
    return this.prisma.notificationLog.update({
      where: { id },
      data: { notificationStatusId, errorMessage },
    })
  }
}
