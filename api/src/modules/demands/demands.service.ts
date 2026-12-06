import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, getTableColumns, inArray } from 'drizzle-orm';
import { audit } from '../../common/audit';
import { DB } from '../../common/db.module';
import { contextUser } from '../../common/request-context';
import { assertCustomerVisible, blank, byCustomerScope, canSeeProfit } from '../../common/auth/scope';
import { businessNo, tempNo } from '../../common/util';
import { Db } from '../../db/client';
import { brands, customers, demandRequests } from '../../db/schema';
import { conflict, DomainError, notFound } from '../../domain/errors';
import { QuoteService } from '../catalog/quote.service';
import { OrdersService } from '../orders/orders.service';

type Status = 'open' | 'quoted' | 'waiting' | 'ordered' | 'closed';
const QUOTE_VALID_HOURS = 24;
/** 当前操作人是员工时返回其 id（客户在商城自己提交的需求没有登记人） */
const staffId = () => { const u = contextUser(); return u?.type === 'admin' ? u.id : null; };

export interface DemandInput {
  customerId: number; description: string; brandId?: number; images?: string[]; links?: string[]; qty?: number; maxPrice?: number;
}
export interface DemandQuoteInput {
  skuId?: number; brandId?: number; listPrice?: number; unitPriceOverride?: number; procurement?: 'A' | 'B' | 'C'; note?: string;
}

@Injectable()
export class DemandsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly quotes: QuoteService,
    private readonly orders: OrdersService,
  ) {}

  async create(input: DemandInput) {
    const [c] = await this.db.select().from(customers).where(eq(customers.id, input.customerId));
    if (!c) throw notFound('客户', input.customerId);
    assertCustomerVisible(c);
    return this.db.transaction(async (tx) => {
      const [d] = await tx.insert(demandRequests).values({
        ...input, requestNo: tempNo(), images: input.images ?? [], links: input.links ?? [], qty: input.qty ?? 1,
        createdBy: staffId(),
      }).returning();
      const [row] = await tx.update(demandRequests).set({ requestNo: businessNo('D', d.id) }).where(eq(demandRequests.id, d.id)).returning();
      return row;
    });
  }

  /** 列表；waiting（排队）按登记时间先后排，方便按顺序通知 */
  async list(f: { status?: Status; customerId?: number; brandId?: number; mine?: number }) {
    const rows = await this.view().where(and(
      byCustomerScope(demandRequests.customerId),
      f.status ? eq(demandRequests.status, f.status) : inArray(demandRequests.status, ['open', 'quoted', 'waiting']),
      f.customerId ? eq(demandRequests.customerId, f.customerId) : undefined,
      f.brandId ? eq(demandRequests.brandId, f.brandId) : undefined,
      f.mine ? eq(demandRequests.assigneeId, f.mine) : undefined,
    )).orderBy(f.status === 'waiting' ? asc(demandRequests.createdAt) : desc(demandRequests.id)).limit(500);
    return rows.map((r) => this.redact(r));
  }

  /** 无权看利润的员工不返回预估利润率 */
  private redact<T extends object>(d: T): T { return canSeeProfit() ? d : blank(d, ['estMargin']); }

  /** 带客户名称、品牌名称（商品专员看不到客户列表，也要知道是谁要的） */
  private view() {
    return this.db.select({
      ...getTableColumns(demandRequests), customerName: customers.name, customerType: customers.type, customerOwnerId: customers.ownerId, brandName: brands.nameZh,
    }).from(demandRequests).innerJoin(customers, eq(customers.id, demandRequests.customerId))
      .leftJoin(brands, eq(brands.id, demandRequests.brandId));
  }

  async get(id: number) {
    const [d] = await this.view().where(eq(demandRequests.id, id));
    if (!d) throw notFound('需求单', id);
    assertCustomerVisible({ ownerId: d.customerOwnerId });
    return this.redact(d);
  }

  /** 认领：由当前员工负责找货报价 */
  async claim(id: number) {
    const d = await this.get(id);
    this.assertOpen(d.status);
    return this.patch(id, { assigneeId: staffId() });
  }

  /** 找到商品后报价（系统自动算利润）；超过客户最高价时提示 */
  async quote(id: number, q: DemandQuoteInput) {
    const d = await this.get(id);
    this.assertOpen(d.status);
    const result = await this.quotes.quote({
      customerId: d.customerId, skuId: q.skuId, brandId: q.brandId ?? d.brandId ?? undefined,
      listPrice: q.listPrice, unitPriceOverride: q.unitPriceOverride, procurement: q.procurement,
    });
    const row = await this.patch(id, {
      status: 'quoted', brandId: result.brandId, skuId: result.skuId, listPrice: result.listPrice, unitPrice: result.unitPrice,
      priceFactor: result.priceFactor, procurement: result.procurement, estMargin: result.margin.marginRate,
      quoteNote: q.note ?? null, quotedAt: new Date(), assigneeId: d.assigneeId ?? staffId(),
    });
    await audit(this.db, 'demand', id, 'quoted', { unitPrice: result.unitPrice, margin: result.margin.marginRate });
    return {
      demand: row, quote: canSeeProfit() ? result : { ...result, channel: null, margin: null },
      overMaxPrice: d.maxPrice != null && result.unitPrice > d.maxPrice,
    };
  }

  /** 暂时买不到：进入"到货即买 / 配货排队" */
  async wait(id: number, note?: string) {
    const d = await this.get(id);
    this.assertOpen(d.status);
    return this.patch(id, { status: 'waiting', quoteNote: note ?? d.quoteNote });
  }

  /** 客户确认报价 → 生成订单（同一事务） */
  async convert(id: number, opts: { payMode?: 'full' | 'credit' | 'deposit'; route?: 'jp_direct' | 'cbec' | 'hk_transit'; addressId?: number; currency?: string }, by: { channel?: string; customerId?: number } = {}) {
    return this.db.transaction(async (tx) => {
      const [d] = await tx.select().from(demandRequests).where(eq(demandRequests.id, id)).for('update');
      if (!d || (by.customerId && d.customerId !== by.customerId)) throw notFound('需求单', id);
      if (d.status !== 'quoted' || !d.unitPrice || !d.listPrice || !d.brandId) throw conflict('not_quoted', '需求单尚未报价');
      if (!d.quotedAt || Date.now() - d.quotedAt.getTime() > QUOTE_VALID_HOURS * 3600 * 1000) {
        throw new DomainError('quote_expired', `报价已超过 ${QUOTE_VALID_HOURS} 小时，请重新报价`);
      }
      const order = await this.orders.create({
        customerId: d.customerId, channel: by.channel ?? 'admin', remark: `需求单 ${d.requestNo}`, ...opts,
        items: [{
          skuId: d.skuId ?? undefined, brandId: d.brandId, listPrice: d.listPrice, unitPriceOverride: d.unitPrice,
          procurement: d.procurement ?? undefined, qty: d.qty, description: d.description, demandId: d.id,
        }],
      }, tx);
      await tx.update(demandRequests).set({ status: 'ordered', orderId: order.id, updatedAt: new Date() }).where(eq(demandRequests.id, id));
      return order;
    });
  }

  async close(id: number, reason: string) {
    const d = await this.get(id);
    if (d.status === 'ordered' || d.status === 'closed') throw conflict('invalid_status', '需求单已转订单或已关闭');
    const row = await this.patch(id, { status: 'closed', closeReason: reason });
    await audit(this.db, 'demand', id, 'closed', { reason });
    return row;
  }

  private assertOpen(status: Status) {
    if (!['open', 'quoted', 'waiting'].includes(status)) throw conflict('invalid_status', '需求单已转订单或已关闭');
  }

  private async patch(id: number, set: Partial<typeof demandRequests.$inferInsert>) {
    await this.db.update(demandRequests).set({ ...set, updatedAt: new Date() }).where(eq(demandRequests.id, id));
    return this.get(id);
  }
}
