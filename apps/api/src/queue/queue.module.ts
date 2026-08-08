/**
 * BullMQ wiring.
 *
 * The connection is separate from RedisService on purpose: BullMQ requires
 * `maxRetriesPerRequest: null` (it must never give up on a blocking read) and holds
 * connections in blocking `BRPOPLPUSH` calls. Sharing one client would mean a cache
 * lookup can sit behind a worker's blocking read.
 *
 * The queue prefix is namespaced with REDIS_PREFIX so a developer's local worker
 * cannot pick up a job from another environment sharing the same Redis.
 */
import { Global, Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';

import { AppConfigModule } from '../config/config.module.js';
import { AppConfigService } from '../config/config.service.js';

export const QUEUE_LDAP_SYNC = 'ldap-sync';

@Global()
@Module({
  imports: [
    BullModule.forRootAsync({
      imports: [AppConfigModule],
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => ({
        connection: {
          url: config.redis.url,
          // Required by BullMQ: a bounded retry count turns a brief Redis blip into
          // a permanently dead worker.
          maxRetriesPerRequest: null,
        },
        prefix: `${config.redis.prefix}:bull`,
        defaultJobOptions: {
          // Keep enough history to answer "did last night's sync run?" without
          // letting a nightly job accumulate forever.
          removeOnComplete: { age: 7 * 24 * 60 * 60, count: 50 },
          removeOnFail: { age: 30 * 24 * 60 * 60, count: 100 },
          attempts: 3,
          backoff: { type: 'exponential', delay: 60_000 },
        },
      }),
    }),
    BullModule.registerQueue({ name: QUEUE_LDAP_SYNC }),
  ],
  exports: [BullModule],
})
export class QueueModule {}
