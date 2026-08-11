import { Module } from '@nestjs/common';

import { ModerationModule } from '../moderation/moderation.module.js';
import { CommentsController } from './comments.controller.js';
import { RecognitionsController } from './recognitions.controller.js';
import { RecognitionsService } from './recognitions.service.js';

/**
 * ModerationModule is imported for exactly one reason: the send path checks the
 * forbidden-word list. The browser runs the same check first as a courtesy, but
 * anything enforced only in a browser is not enforced.
 */
@Module({
  imports: [ModerationModule],
  controllers: [CommentsController, RecognitionsController],
  providers: [RecognitionsService],
  exports: [RecognitionsService],
})
export class RecognitionsModule {}
