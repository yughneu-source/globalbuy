import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module';
import { BuyerController, DispatchAdminController } from './dispatch.controller';
import { DispatchService } from './dispatch.service';

@Module({
  imports: [CatalogModule],
  controllers: [DispatchAdminController, BuyerController],
  providers: [DispatchService],
  exports: [DispatchService],
})
export class DispatchModule {}
