import { Module } from '@nestjs/common';

import { LdapModule } from '../ldap/ldap.module.js';
import { DepartmentResolverService } from './department-resolver.service.js';
import { UserProvisioningService } from './user-provisioning.service.js';

@Module({
  imports: [LdapModule],
  providers: [DepartmentResolverService, UserProvisioningService],
  exports: [DepartmentResolverService, UserProvisioningService, LdapModule],
})
export class DirectoryModule {}
