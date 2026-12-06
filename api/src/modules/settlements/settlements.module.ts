import { Module } from '@nestjs/common';
import { BuyerEarningsController, SettlementsController } from './settlements.controller';
import { SettlementsService } from './settlements.service';

@Module({ controllers: [SettlementsController, BuyerEarningsController], providers: [SettlementsService], exports: [SettlementsService] })
export class SettlementsModule {}
