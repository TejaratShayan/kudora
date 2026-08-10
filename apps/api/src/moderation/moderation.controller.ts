/**
 * `/moderation`, `/users/:id/emoji` and `/me/emoji/claim`.
 *
 * ROLES. The config READ is open to anyone signed in, and that is a decision
 * rather than an omission: the compose box checks a message against the word
 * list before sending, and the wall needs to know whether Servatjoo mode is on.
 * House rules people cannot read are rules they cannot follow. The WRITE is
 * SUPER_ADMIN, and goes through the ordinary settings endpoint — there is no
 * second way to write these four keys, so there is no second thing to secure.
 */
import { Body, Controller, HttpCode, HttpStatus, Param, Post, Get } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';

import { createZodDto } from '../common/validation/zod-dto.js';
import { ApiZodBody } from '../common/openapi/zod-api.decorators.js';
import { CurrentUser } from '../auth/auth.decorators.js';
import { ModerationService } from './moderation.service.js';
import type { Principal } from '../auth/principal.service.js';

/**
 * One emoji, and the length bound is the interesting part.
 *
 * A family emoji is a ZWJ sequence of several code points, so "one character"
 * cannot be `.length === 1`. 32 is generous enough for any real grapheme and
 * short enough that the field cannot carry a sentence — which is what stops
 * this becoming an unmoderated message channel with no message box.
 */
export const throwEmojiSchema = z
  .object({ emoji: z.string().trim().min(1).max(32) })
  .strict();

export class ThrowEmojiDto extends createZodDto('ThrowEmoji', throwEmojiSchema) {}

@ApiTags('moderation')
@Controller()
export class ModerationController {
  constructor(private readonly moderation: ModerationService) {}

  @Get('moderation')
  @ApiOperation({
    summary: 'The house rules: forbidden words, tone, and Servatjoo mode',
    description:
      'Readable by anyone signed in. The compose box needs the word list to check a message before it is sent, and the wall needs to know whether Servatjoo mode is on.',
  })
  async config() {
    return this.moderation.config();
  }

  @Post('users/:id/emoji')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Throw one emoji at a colleague',
    description:
      'Rains on their wall the next time they open it, once. Refused when the mode is off, when the emoji is forbidden, or when the sender has thrown their daily allotment.',
  })
  @ApiZodBody(ThrowEmojiDto)
  async throwEmoji(
    @Param('id') id: string,
    @Body() body: ThrowEmojiDto,
    @CurrentUser() principal: Principal,
  ): Promise<void> {
    await this.moderation.throwEmoji(principal.user.id, id, body.emoji);
  }

  /**
   * POST, not GET, and the method is load-bearing: claiming DELETES. A GET that
   * mutates is a GET a proxy, a prefetcher or a browser's back button will
   * happily replay — and every replay would silently consume somebody's emoji.
   */
  @Post('me/emoji/claim')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Take everything waiting for me, and empty the queue',
    description: 'The rain plays once. Reading is what consumes it.',
  })
  async claim(@CurrentUser() principal: Principal) {
    return this.moderation.claim(principal.user.id);
  }
}
