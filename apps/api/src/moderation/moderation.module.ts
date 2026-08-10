import { Module } from '@nestjs/common';

import { ModerationController } from './moderation.controller.js';
import { ModerationService } from './moderation.service.js';

/**
 * Moderation config and the Servatjoo emoji queue.
 *
 * Exported because the recognitions service should also check the forbidden-word
 * list on the send path: the browser check is a courtesy that makes the error
 * kind and immediate, and anything enforced only in a browser is not enforced.
 */
@Module({
  controllers: [ModerationController],
  providers: [ModerationService],
  exports: [ModerationService],
})
export class ModerationModule {}
