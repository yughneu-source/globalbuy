import { Module } from '@nestjs/common';
import { PartiesController } from './parties.controller';
import { CreditService } from './credit.service';
import { PartiesService } from './parties.service';

@Module({ controllers: [PartiesController], providers: [PartiesService, CreditService], exports: [PartiesService, CreditService] })
export class PartiesModule {}
