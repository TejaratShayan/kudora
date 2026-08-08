import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';

import { AuthModule } from '../auth/auth.module.js';
import { QUEUE_LDAP_SYNC } from '../queue/queue.module.js';
import { AccessAdminController } from './access-admin.controller.js';
import { AccessAdminService } from './access-admin.service.js';
import { SettingsAdminController } from './settings-admin.controller.js';
import { SettingsAdminService } from './settings-admin.service.js';

@Module({
  imports: [AuthModule, BullModule.registerQueue({ name: QUEUE_LDAP_SYNC })],
  controllers: [AccessAdminController, SettingsAdminController],
  providers: [AccessAdminService, SettingsAdminService],
})
export class AdminModule {}
