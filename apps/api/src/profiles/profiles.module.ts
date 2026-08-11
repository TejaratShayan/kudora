import { Module } from '@nestjs/common';

import { NotificationsController } from './notifications.controller.js';
import { PeopleAdminController } from './people-admin.controller.js';
import { ProfilesController } from './profiles.controller.js';
import { ProfilesService } from './profiles.service.js';

/** Features 2 and 10 — public profiles, the activity timeline, and avatars. */
@Module({
  controllers: [PeopleAdminController, ProfilesController, NotificationsController],
  providers: [ProfilesService],
  exports: [ProfilesService],
})
export class ProfilesModule {}
