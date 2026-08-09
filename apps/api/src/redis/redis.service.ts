/**
 * The single Redis connection used for caching and rate limiting.
 *
 * BullMQ deliberately does NOT share it: BullMQ needs `maxRetriesPerRequest: null`
 * and puts connections into blocking reads, which would stall every cache lookup
 * sharing the socket. The queue module opens its own.
 *
 * Every key is namespaced with REDIS_PREFIX so several environments can share one
 * Redis without a stale dev key answering a production lookup.
 */
import { Injectable, Logger } from '@nestjs/common';
import type { OnModuleDestroy } from '@nestjs/common';
import { Redis } from 'ioredis';

import { AppConfigService } from '../config/config.service.js';

@Injectable()
export class RedisService implements OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  private readonly prefix: string;
  readonly client: Redis;

  constructor(config: AppConfigService) {
    this.prefix = config.redis.prefix;
    this.client = new Redis(config.redis.url, {
      lazyConnect: false,
      maxRetriesPerRequest: 2,
      enableReadyCheck: true,
      // A cache that blocks the event loop while Redis is down is worse than no
      // cache. Callers treat every read as best-effort (see `get` below).
      connectTimeout: 3_000,
    });
    this.client.on('error', (error: Error) => {
      this.logger.warn({ err: error }, 'Redis connection error');
    });
  }

  async onModuleDestroy(): Promise<void> {
    await this.client.quit();
  }

  key(...parts: readonly string[]): string {
    return [this.prefix, ...parts].join(':');
  }

  async ping(): Promise<void> {
    const reply = await this.client.ping();
    if (reply !== 'PONG') throw new Error(`Unexpected PING reply: ${String(reply)}`);
  }

  /**
   * Best-effort read. A cache miss and a cache outage are the same thing to the
   * caller: recompute. Authentication must not fail because Redis is restarting.
   */
  async getJson<T>(key: string): Promise<T | null> {
    try {
      const raw = await this.client.get(this.key(key));
      return raw === null ? null : (JSON.parse(raw) as T);
    } catch (error) {
      this.logger.warn({ err: error, key }, 'Cache read failed; falling through');
      return null;
    }
  }

  async setJson(key: string, value: unknown, ttlSeconds: number): Promise<void> {
    try {
      await this.client.set(this.key(key), JSON.stringify(value), 'EX', Math.max(1, ttlSeconds));
    } catch (error) {
      this.logger.warn({ err: error, key }, 'Cache write failed; ignoring');
    }
  }

  async del(...keys: readonly string[]): Promise<void> {
    if (keys.length === 0) return;
    try {
      await this.client.del(...keys.map((k) => this.key(k)));
    } catch (error) {
      this.logger.warn({ err: error }, 'Cache delete failed; ignoring');
    }
  }

  /**
   * Fixed-window counter used to throttle credential checks.
   *
   * Fails OPEN on a Redis outage — returning "limit exceeded" when the cache is
   * down would lock every user out of the product because a cache is unavailable.
   * The directory itself still enforces AD lockout policy underneath.
   */
  async incrementWindow(key: string, windowSeconds: number): Promise<number> {
    try {
      const full = this.key(key);
      const count = await this.client.incr(full);
      if (count === 1) await this.client.expire(full, windowSeconds);
      return count;
    } catch (error) {
      this.logger.warn({ err: error, key }, 'Rate-limit counter failed; allowing request');
      return 0;
    }
  }
}
