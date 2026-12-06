import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DemandsModule } from '../demands/demands.module';
import { OrdersModule } from '../orders/orders.module';
import { PartiesModule } from '../parties/parties.module';
import { SettlementsModule } from '../settlements/settlements.module';
import { ShopController } from './shop.controller';
import { ShopService } from './shop.service';

@Module({ imports: [AuthModule, OrdersModule, PartiesModule, DemandsModule, SettlementsModule], controllers: [ShopController], providers: [ShopService] })
export class ShopModule {}
