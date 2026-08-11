/**
 * Replies.
 *
 * The length floor is 1, not the 10 that recognitions require. A recognition has
 * to say something — that is the product — but "thank you!" is a complete and
 * welcome reply, and a minimum that refuses it would be the app telling people
 * their agreement is insufficiently substantial.
 */
import { z } from 'zod';

import { createZodDto } from '../common/validation/zod-dto.js';

export const createCommentSchema = z
  .object({
    body: z.string().trim().min(1).max(1000),
  })
  .strict();

export class CreateCommentDto extends createZodDto('CreateComment', createCommentSchema) {}
