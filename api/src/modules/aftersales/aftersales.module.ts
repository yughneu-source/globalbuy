import { Module } from '@nestjs/common';
import { DispatchModule } from '../dispatch/dispatch.module';
import { AfterSalesController } from './aftersales.controller';
import { AfterSalesService } from './aftersales.service';

@Module({ imports: [DispatchModule], controllers: [AfterSalesController], providers: [AfterSalesService] })
export class AfterSalesModule {}
