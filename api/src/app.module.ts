import { DynamicModule, MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { AuthGuard } from './common/auth/auth.guard';
import { runWithContext } from './common/request-context';
import { AuthModule } from './modules/auth/auth.module';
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
import { DemandsModule } from './modules/demands/demands.module';
import { SettlementsModule } from './modules/settlements/settlements.module';
import { DashboardModule } from './modules/dashboard/dashboard.module';
import { ShopModule } from './modules/shop/shop.module';
import { AfterSalesModule } from './modules/aftersales/aftersales.module';
import { ReportsModule } from './modules/reports/reports.module';
import { SystemModule } from './modules/system/system.module';

@Module({})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply((_req: unknown, _res: unknown, next: () => void) => runWithContext(next)).forRoutes('{*path}');
  }

  static forRoot(cfg: AppConfig): DynamicModule {
    return {
      module: AppModule,
      imports: [
        { module: ConfigHolder, global: true, providers: [{ provide: APP_CONFIG, useValue: cfg }], exports: [APP_CONFIG] },
        DbModule, ScheduleModule.forRoot(),
        AuthModule, CatalogModule, PartiesModule, DispatchModule, OrdersModule, FulfillmentModule, TaxModule, DemandsModule, SettlementsModule, DashboardModule, ShopModule, AfterSalesModule, ReportsModule, SystemModule,
      ],
      controllers: [HealthController],
      providers: [{ provide: APP_FILTER, useClass: ErrorFilter }, { provide: APP_GUARD, useClass: AuthGuard }],
    };
  }
}

@Module({})
class ConfigHolder {}
