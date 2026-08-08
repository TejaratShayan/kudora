import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';

import { AuthModule } from '../auth/auth.module.js';
import { DirectoryModule } from '../directory/directory.module.js';
import { QUEUE_LDAP_SYNC } from '../queue/queue.module.js';
import { LdapSyncProcessor } from './ldap-sync.processor.js';
import { LdapSyncService } from './ldap-sync.service.js';

@Module({
  imports: [DirectoryModule, AuthModule, BullModule.registerQueue({ name: QUEUE_LDAP_SYNC })],
  providers: [LdapSyncService, LdapSyncProcessor],
  exports: [LdapSyncService],
})
export class LdapSyncModule {}
