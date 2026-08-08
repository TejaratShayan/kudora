/**
 * Express request augmentation.
 *
 * `principal` is set by JwtAuthGuard and read by RolesGuard and `@CurrentUser()`.
 * Declaring it here rather than casting at each use means a guard that forgets to
 * set it, or a handler that reads it on a `@Public()` route, is a type error.
 *
 * `id` is attached by pino-http and echoed in the error envelope.
 */
import type { Principal } from '../auth/principal.service.js';

declare global {
  namespace Express {
    interface Request {
      principal?: Principal;
      id?: string;
    }
  }
}

export {};
