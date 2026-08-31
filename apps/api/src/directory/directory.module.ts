import { Module } from '@nestjs/common';

import { LdapModule } from '../ldap/ldap.module.js';
import { DepartmentResolverService } from './department-resolver.service.js';
import { PeopleController } from './people.controller.js';
import { UserProvisioningService } from './user-provisioning.service.js';
import { DepartmentBootstrap } from './department-bootstrap.js';

@Module({
  imports: [LdapModule],
  controllers: [PeopleController],
  providers: [DepartmentBootstrap, DepartmentResolverService, UserProvisioningService],
  exports: [DepartmentResolverService, UserProvisioningService, LdapModule],
})
export class DirectoryModule {}
