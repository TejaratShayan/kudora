import { Controller, Get, HttpStatus, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';

import { Public } from '../auth/auth.decorators.js';
import { HealthService } from './health.service.js';
import type { HealthReport } from './health.service.js';

/**
 * Registered outside the `/api/v1` prefix (see main.ts): a probe URL that moves when
 * the API is versioned would silently stop working on the day v2 ships.
 */
@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(private readonly health: HealthService) {}

  @Public()
  @Get()
  @ApiOperation({
    summary: 'Readiness: checks Postgres and Redis',
    description: 'Returns 503 when a dependency is down so a load balancer removes this instance.',
  })
  async check(@Res({ passthrough: true }) response: Response): Promise<HealthReport> {
    const report = await this.health.readiness();
    // The body describes what is wrong; the status code is what orchestrators act
    // on. Returning 200 with `status: "degraded"` would leave a broken instance in
    // rotation, which is the whole failure this endpoint exists to prevent.
    response.status(report.status === 'ok' ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE);
    return report;
  }

  @Public()
  @Get('live')
  @ApiOperation({
    summary: 'Liveness: is the process itself running',
    description: 'Touches no dependency, so a Redis outage cannot trigger a restart loop.',
  })
  live(): { status: 'ok'; uptimeSeconds: number } {
    return { status: 'ok', uptimeSeconds: Math.floor(process.uptime()) };
  }
}
