import { Module } from '@nestjs/common';
import { CatalogController } from './catalog.controller';
import { CatalogService } from './catalog.service';
import { QuoteService } from './quote.service';

@Module({
  controllers: [CatalogController],
  providers: [CatalogService, QuoteService],
  exports: [CatalogService, QuoteService],
})
export class CatalogModule {}
