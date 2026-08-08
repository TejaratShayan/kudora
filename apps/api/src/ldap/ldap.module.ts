import { Module } from '@nestjs/common';

import { LdapService } from './ldap.service.js';

@Module({
  providers: [LdapService],
  exports: [LdapService],
})
export class LdapModule {}
