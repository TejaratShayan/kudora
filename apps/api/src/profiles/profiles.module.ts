import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module.js';

import { NotificationsController } from './notifications.controller.js';
import { MeController } from './me.controller.js';
import { PersonnelAdminController } from './personnel-admin.controller.js';
import { PeopleAdminController, UserSuspensionController } from './people-admin.controller.js';
import { ProfilesController } from './profiles.controller.js';
import { ProfilesService } from './profiles.service.js';

/** Features 2 and 10 — public profiles, the activity timeline, and avatars. */
@Module({
  imports: [AuthModule],
  controllers: [
    MeController,
    PeopleAdminController,
    PersonnelAdminController,
    UserSuspensionController,
    ProfilesController,
    NotificationsController,
  ],
  providers: [ProfilesService],
  exports: [ProfilesService],
})
export class ProfilesModule {}
