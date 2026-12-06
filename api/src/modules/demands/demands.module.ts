import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module';
import { OrdersModule } from '../orders/orders.module';
import { DemandsController } from './demands.controller';
import { DemandsService } from './demands.service';

@Module({ imports: [CatalogModule, OrdersModule], controllers: [DemandsController], providers: [DemandsService], exports: [DemandsService] })
export class DemandsModule {}
