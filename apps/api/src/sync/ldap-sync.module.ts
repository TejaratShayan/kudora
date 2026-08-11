import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module.js';
import { DirectoryModule } from '../directory/directory.module.js';
import { LdapSyncJob } from './ldap-sync.job.js';
import { LdapSyncService } from './ldap-sync.service.js';

@Module({
  imports: [DirectoryModule, AuthModule],
  providers: [LdapSyncService, LdapSyncJob],
  exports: [LdapSyncService],
})
export class LdapSyncModule {}
