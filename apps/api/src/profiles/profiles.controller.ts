/**
 * `/users/:id/profile` and the avatar endpoints (features 2 and 10).
 *
 * THE UPLOAD TAKES A RAW BODY, not multipart. Two reasons, and the second is the one
 * that mattered: `@types/multer` is not in the lockfile, and adding a dependency for
 * a single endpoint is a poor trade — but more importantly, multipart parsing is
 * itself an attack surface (filename traversal, part-count exhaustion, boundary
 * confusion) that buys nothing here. There is exactly one file, it has no name we
 * would trust, and its type comes from the magic bytes. `PUT` with
 * `Content-Type: image/png` and the bytes is the whole protocol.
 */
import {
  Controller,
  Delete,
  Get,
  Header,
  Param,
  Put,
  Req,
  Res,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';

import { AppException } from '../common/errors.js';
import { CurrentUser, Public } from '../auth/auth.decorators.js';
import { ProfilesService } from './profiles.service.js';
import type { Principal } from '../auth/principal.service.js';

@ApiTags('people')
@Controller()
export class ProfilesController {
  constructor(private readonly profiles: ProfilesService) {}

  @Get('users/:id/profile')
  @ApiOperation({
    summary: 'A colleague’s profile',
    description:
      'The timeline is filtered by the same visibility rule as the wall: a private recognition appears only to the two people involved, and to an admin. Totals deliberately count everything, private included — a private thank-you is still real money, and hiding it would make this page disagree with the wallet.',
  })
  async profile(@Param('id') id: string, @CurrentUser() principal: Principal) {
    return this.profiles.profileOf(id, {
      userId: principal.user.id,
      isAdmin: principal.user.roles.some((r) => r === 'SUPER_ADMIN' || r === 'HR_ADMIN'),
    });
  }

  /**
   * Serves the bytes.
   *
   * PUBLIC, and it has to be: an `<img src>` cannot send an Authorization header,
   * and this guard is bearer-only on purpose — no cookie fallback, no
   * query-string fallback. Behind the guard this route returned 401 to every
   * browser that ever asked, and Avatar.tsx swallowed it as its ordinary
   * "directory photo went stale" fallback, so every picture in the product
   * silently rendered as initials and nothing anywhere said why.
   *
   * WHAT THAT COSTS, stated rather than glossed: anyone who can reach the API
   * and holds a user id can read that person's photo. The ids are uuidv7, so
   * they cannot be walked by counting, and they are only handed out to
   * authenticated callers — but there is no credential on this request, and a
   * leaked id is a permanently readable face. 404-vs-200 also tells an
   * unauthenticated caller whether a given id has a picture.
   *
   * That was weighed against the alternative — a signed capability URL — and
   * this is the deliberate choice for an internal directory on an internal
   * network. It is the ONLY unauthenticated read in the product, and it must
   * stay the only one: nothing here reveals a name, a department, a balance or
   * a message, and the next route that wants `@Public()` almost certainly does.
   *
   * THREE HEADERS ARE LOAD-BEARING:
   *
   *  - `X-Content-Type-Options: nosniff` stops a browser second-guessing the type we
   *    declare. Without it, content sniffing is what turns an uploaded file into
   *    stored XSS — and it is the reason the database also refuses to hold a
   *    content type other than PNG or JPEG.
   *  - `Content-Security-Policy: default-src 'none'` means that even if a byte
   *    sequence were somehow interpreted as a document, it could load nothing.
   *  - `Cache-Control: immutable` is safe ONLY because the URL carries a `?v=`
   *    stamped from `avatarUpdatedAt`. A new picture is a new URL.
   */
  @Get('users/:id/avatar')
  @Public()
  @Header('X-Content-Type-Options', 'nosniff')
  @Header('Content-Security-Policy', "default-src 'none'; sandbox")
  @Header('Cache-Control', 'private, max-age=31536000, immutable')
  @ApiOperation({ summary: 'Avatar image bytes' })
  async avatar(@Param('id') id: string, @Res() response: Response): Promise<void> {
    const avatar = await this.profiles.avatarBytes(id);
    response.type(avatar.contentType).send(Buffer.from(avatar.bytes));
  }

  /**
   * Replaces the signed-in person's own avatar. There is no endpoint for setting
   * somebody else's: an admin changing a colleague's photo is not a feature anybody
   * asked for, and it is a nasty one to have available.
   */
  @Put('me/avatar')
  @ApiOperation({
    summary: 'Upload my avatar',
    description:
      'Send the raw image bytes with Content-Type: image/png or image/jpeg. The format is decided from the magic bytes, not from that header. EXIF, IPTC and text metadata are stripped before storage — a photo taken on a phone carries GPS, and a company directory is the wrong place to publish where somebody lives.',
  })
  async upload(@Req() request: Request, @CurrentUser() principal: Principal) {
    const body = request.body as unknown;
    if (!Buffer.isBuffer(body)) {
      // The raw parser only engages for image content types; anything else arrives
      // as a parsed object or an empty one.
      throw new AppException(
        'VALIDATION_FAILED',
        'Send the raw image bytes with Content-Type: image/png or image/jpeg',
      );
    }
    return this.profiles.setAvatar(principal.user.id, body);
  }

  @Delete('me/avatar')
  @ApiOperation({
    summary: 'Remove my avatar',
    description:
      'Falls back to generated initials, not to the directory photo. Deleting your picture is a request not to have one.',
  })
  async remove(@CurrentUser() principal: Principal): Promise<{ ok: true }> {
    await this.profiles.clearAvatar(principal.user.id);
    return { ok: true };
  }
}
