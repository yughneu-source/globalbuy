import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module';
import { DispatchModule } from '../dispatch/dispatch.module';
import { PartiesModule } from '../parties/parties.module';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';
import { OrdersImportService } from './orders-import.service';

@Module({ imports: [CatalogModule, PartiesModule, DispatchModule], controllers: [OrdersController], providers: [OrdersService, OrdersImportService], exports: [OrdersService] })
export class OrdersModule {}
