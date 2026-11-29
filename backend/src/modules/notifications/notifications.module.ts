import { Module } from '@nestjs/common'
import { PrismaModule } from '@/modules/database/prisma.module'
import { NotificationsClient } from './notifications.client'
import { NotificationsRepository } from './notifications.repository'
import { NotificationsQueue } from './notifications.queue'
import { NotificationsController } from './notifications.controller'
import { NotificationsService } from './services/notifications.service'

@Module({
  imports: [PrismaModule],
  controllers: [NotificationsController],
  providers: [
    NotificationsService,
    NotificationsClient,
    NotificationsRepository,
    NotificationsQueue,
  ],
  exports: [NotificationsClient],
})
export class NotificationsModule {}
