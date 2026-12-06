import { Module } from '@nestjs/common';
import { PartiesController } from './parties.controller';
import { CreditService } from './credit.service';
import { PartiesService } from './parties.service';
import { FollowupsService } from './followups.service';
import { PortalUsersService } from './portal-users.service';

@Module({ controllers: [PartiesController], providers: [PartiesService, CreditService, PortalUsersService, FollowupsService], exports: [PartiesService, CreditService, PortalUsersService] })
export class PartiesModule {}
