import { Global, Module } from '@nestjs/common';

import { AppConfigService } from './config.service.js';
import { loadEnv, readCaBundle } from './load-env.js';
import type { Env } from './env.schema.js';

/**
 * Global so no feature module has to remember to import it. The environment is
 * parsed once here, at module construction, which is before any controller,
 * guard or queue worker exists.
 */
@Global()
@Module({
  providers: [
    {
      provide: AppConfigService,
      useFactory: (): AppConfigService => {
        const env: Env = loadEnv();
        return new AppConfigService(env, readCaBundle(env));
      },
    },
  ],
  exports: [AppConfigService],
})
export class AppConfigModule {}
