import { Module } from '@nestjs/common';

import { ProfilesController } from './profiles.controller.js';
import { ProfilesService } from './profiles.service.js';

/** Features 2 and 10 — public profiles, the activity timeline, and avatars. */
@Module({
  controllers: [ProfilesController],
  providers: [ProfilesService],
  exports: [ProfilesService],
})
export class ProfilesModule {}
