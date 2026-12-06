import { DynamicModule, Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { ScheduleModule } from '@nestjs/schedule';
import { APP_CONFIG, AppConfig } from './common/config';
import { DbModule } from './common/db.module';
import { ErrorFilter } from './common/error.filter';
import { HealthController } from './health.controller';
import { CatalogModule } from './modules/catalog/catalog.module';
import { DispatchModule } from './modules/dispatch/dispatch.module';
import { FulfillmentModule } from './modules/fulfillment/fulfillment.module';
import { OrdersModule } from './modules/orders/orders.module';
import { PartiesModule } from './modules/parties/parties.module';
import { TaxModule } from './modules/tax/tax.module';

@Module({})
export class AppModule {
  static forRoot(cfg: AppConfig): DynamicModule {
    return {
      module: AppModule,
      imports: [
        { module: ConfigHolder, global: true, providers: [{ provide: APP_CONFIG, useValue: cfg }], exports: [APP_CONFIG] },
        DbModule, ScheduleModule.forRoot(),
        CatalogModule, PartiesModule, DispatchModule, OrdersModule, FulfillmentModule, TaxModule,
      ],
      controllers: [HealthController],
      providers: [{ provide: APP_FILTER, useClass: ErrorFilter }],
    };
  }
}

@Module({})
class ConfigHolder {}
