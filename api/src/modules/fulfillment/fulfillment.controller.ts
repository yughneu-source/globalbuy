import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { Roles } from '../../common/auth/decorators';
import { idParam, ZodPipe } from '../../common/zod.pipe';
import { FulfillmentService } from './fulfillment.service';

const inboundSchema = z.object({
  purchaseRecordId: z.number().int().positive(), warehouseCode: z.string().min(1),
  qcStatus: z.enum(['passed', 'failed']).optional(), qcNote: z.string().optional(), photos: z.array(z.string()).optional(),
  qcChecklist: z.record(z.string(), z.boolean()).optional(),
});
const shipmentSchema = z.object({
  inboundIds: z.array(z.number().int().positive()).min(1), route: z.enum(['jp_direct', 'cbec', 'hk_transit']),
  warehouseCode: z.string().min(1), carrier: z.string().min(1), trackingNo: z.string().optional(),
  exportDeclarationNo: z.string().optional(), exportDocFiles: z.array(z.string()).optional(),
  declaredValue: z.number().int().nonnegative().optional(), insured: z.boolean().optional(),
  toWarehouseCode: z.string().min(1).optional(),
});
const shipmentPatch = z.object({
  trackingNo: z.string(), exportDeclarationNo: z.string(), exportDocFiles: z.array(z.string()), deliveredAt: z.coerce.date(),
}).partial();

@Controller('admin')
@Roles('warehouse')
export class FulfillmentController {
  constructor(private readonly svc: FulfillmentService) {}

  /** 仓库列表：所有员工可看 */
  @Roles() @Get('warehouses') warehouses() { return this.svc.listWarehouses(); }
  @Post('inbounds') receive(@Body(new ZodPipe(inboundSchema)) b: z.infer<typeof inboundSchema>) { return this.svc.receive(b); }
  @Get('inbounds/pending-shipment') pending(@Query('warehouse') w?: string) { return this.svc.pendingShipment(w); }
  @Get('purchase-records/pending-inbound') pendingInbound() { return this.svc.pendingInbound(); }
  @Roles('warehouse', 'finance') @Get('shipments') list(@Query('missingDocs') m?: string) { return this.svc.listShipments({ missingDocs: m === '1' }); }
  @Post('shipments') ship(@Body(new ZodPipe(shipmentSchema)) b: z.infer<typeof shipmentSchema>) { return this.svc.ship(b); }
  /** 香港仓：在途中转单、确认收货 */
  @Get('shipments/in-transit') inTransit(@Query('warehouse') w: string) { return this.svc.inTransit(w); }
  @Post('shipments/:id/receive') receiveTransfer(@Param('id', idParam) id: number, @Body(new ZodPipe(z.object({ note: z.string().optional() }))) b: { note?: string }) {
    return this.svc.receiveTransfer(id, b.note);
  }
  @Get('shipments/:id') get(@Param('id', idParam) id: number) { return this.svc.getShipment(id); }
  @Roles('warehouse', 'finance') @Patch('shipments/:id') update(@Param('id', idParam) id: number, @Body(new ZodPipe(shipmentPatch)) b: z.infer<typeof shipmentPatch>) {
    return this.svc.updateShipment(id, b);
  }
}
