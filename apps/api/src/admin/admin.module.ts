import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module.js';
import { AccessAdminController } from './access-admin.controller.js';
import { AccessAdminService } from './access-admin.service.js';
import { SettingsAdminController } from './settings-admin.controller.js';
import { SettingsAdminService } from './settings-admin.service.js';
import { SuperAdminBootstrap } from './super-admin-bootstrap.js';

@Module({
  imports: [AuthModule],
  controllers: [AccessAdminController, SettingsAdminController],
  providers: [AccessAdminService, SettingsAdminService, SuperAdminBootstrap],
})
export class AdminModule {}
