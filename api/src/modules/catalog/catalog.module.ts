import { Module } from '@nestjs/common';
import { CatalogAdminService } from './catalog-admin.service';
import { CatalogController } from './catalog.controller';
import { CatalogService } from './catalog.service';
import { QuoteService } from './quote.service';

@Module({
  controllers: [CatalogController],
  providers: [CatalogService, QuoteService, CatalogAdminService],
  exports: [CatalogService, QuoteService, CatalogAdminService],
})
export class CatalogModule {}
