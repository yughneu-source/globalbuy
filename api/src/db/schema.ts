/**
 * GlobalBuy 数据库结构（Drizzle ORM / PostgreSQL 16）
 * 约定：金额为日元整数；比例为 numeric(6,4)，在代码里是 number（0.1 = 10%）。
 */
import {
  pgTable, pgEnum, bigserial, bigint, text, boolean, timestamp, integer, smallint,
  numeric, jsonb, date, char, customType, uniqueIndex, index, primaryKey, check,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

/** numeric(6,4) ↔ number */
const rate = customType<{ data: number; driverData: string }>({
  dataType: () => 'numeric(6,4)',
  toDriver: (v) => v.toFixed(4),
  fromDriver: (v) => Number(v),
});
/** numeric(12,6) ↔ number（汇率） */
const fx = customType<{ data: number; driverData: string }>({
  dataType: () => 'numeric(12,6)',
  toDriver: (v) => String(v),
  fromDriver: (v) => Number(v),
});
const yen = (name: string) => bigint(name, { mode: 'number' });
const id = () => bigserial('id', { mode: 'number' }).primaryKey();
const ref = (name: string) => bigint(name, { mode: 'number' });
const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });
const createdAt = () => ts('created_at').notNull().defaultNow();
const textArr = (name: string) => text(name).array().notNull().default([]);

// ========== 枚举 ==========
export const customerType = pgEnum('customer_type', ['retail', 'wholesale', 'overseas']);
export const procurementType = pgEnum('procurement_type', ['A', 'B', 'C']);
export const orderStatus = pgEnum('order_status', [
  'quoting', 'pending_payment', 'paid', 'purchasing', 'purchased', 'inbound',
  'shipped', 'delivered', 'completed', 'cancelled',
]);
export const itemStatus = pgEnum('item_status', [
  'pending', 'purchasing', 'purchased', 'inbound', 'shipped', 'cancelled',
]);
export const taskStatus = pgEnum('task_status', [
  'waiting_dispatch', 'accepted', 'arrived', 'paid_unverified', 'verified',
  'delivered', 'timeout', 'failed', 'cancelled',
]);
export const dispatchMode = pgEnum('dispatch_mode', ['grab', 'assign', 'directed']);
export const shipRoute = pgEnum('ship_route', ['jp_direct', 'cbec', 'hk_transit']);
export const taxStatus = pgEnum('tax_status', ['pending_docs', 'ready', 'filed', 'refunded', 'rejected']);
export const portalRole = pgEnum('portal_role', ['owner', 'orderer', 'finance']);
export const refundStatus = pgEnum('refund_status', ['pending', 'paid', 'rejected']);
export const afterSaleType = pgEnum('after_sale_type', ['qc_issue', 'damaged', 'wrong_item', 'customer_return', 'other']);
export const afterSaleStatus = pgEnum('after_sale_status', ['open', 'awaiting_return', 'resolved', 'rejected']);
export const creditRequestStatus = pgEnum('credit_request_status', ['pending', 'approved', 'rejected', 'cancelled']);
export const demandStatus = pgEnum('demand_status', ['open', 'quoted', 'waiting', 'ordered', 'closed']);
export const settlementKind = pgEnum('settlement_kind', ['buyer_commission', 'wholesale_statement']);
export const settlementStatus = pgEnum('settlement_status', ['draft', 'confirmed', 'partially_paid', 'paid']);
export const adminRole = pgEnum('admin_role', [
  'super_admin', 'merchandiser', 'cs', 'wholesale_manager', 'purchase_lead', 'warehouse', 'finance',
]);

// ========== 登录 ==========
export const adminUsers = pgTable('admin_users', {
  id: id(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),          // 小写保存
  passwordHash: text('password_hash').notNull(),
  roles: adminRole('roles').array().notNull(),       // 一人可兼多个岗位，权限取并集
  active: boolean('active').notNull().default(true),
  tokenVersion: integer('token_version').notNull().default(0), // +1 即让所有已签发令牌失效
  failedLogins: integer('failed_logins').notNull().default(0),
  lockedUntil: ts('locked_until'),
  lastLoginAt: ts('last_login_at'),
  warehouseId: ref('warehouse_id'), // 仓库员工所属仓库（只能操作这个仓）；外键在迁移里加，避免和仓库表循环引用
  createdAt: createdAt(),
});

/** 买手短信验证码（只存哈希） */
export const loginCodes = pgTable('login_codes', {
  id: id(),
  phone: text('phone').notNull(),
  codeHash: text('code_hash').notNull(),
  attempts: integer('attempts').notNull().default(0),
  expiresAt: ts('expires_at').notNull(),
  consumedAt: ts('consumed_at'),
  createdAt: createdAt(),
}, (t) => [index().on(t.phone, t.createdAt)]);

// ========== 系统 ==========
export const fxRates = pgTable('fx_rates', {
  id: id(),
  currency: char('currency', { length: 3 }).notNull(),
  jpyPerUnit: fx('jpy_per_unit').notNull(),
  markup: rate('markup').notNull().default(0),
  effectiveAt: ts('effective_at').notNull().defaultNow(),
});

export const auditLogs = pgTable('audit_logs', {
  id: id(),
  actorType: text('actor_type').notNull(),
  actorId: ref('actor_id'),
  entity: text('entity').notNull(),
  entityId: ref('entity_id').notNull(),
  action: text('action').notNull(),
  detail: jsonb('detail'),
  createdAt: createdAt(),
}, (t) => [index().on(t.entity, t.entityId)]);

/** 系统参数：后台修改的值覆盖环境变量默认值（启动和修改时载入） */
export const systemSettings = pgTable('system_settings', {
  key: text('key').primaryKey(),
  value: jsonb('value').notNull(),
  updatedBy: ref('updated_by').references(() => adminUsers.id),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

// ========== 商品 ==========
export const brands = pgTable('brands', {
  id: id(),
  code: text('code').notNull().unique(),
  nameZh: text('name_zh').notNull(),
  nameEn: text('name_en').notNull(),
  category: text('category').notNull(),
  siteUrl: text('site_url'),
  siteType: text('site_type'),
  onlinePurchasable: text('online_purchasable'),
  defaultProcurement: procurementType('default_procurement').notNull().default('B'),
  limitNote: text('limit_note'),
  logisticsNote: text('logistics_note'),
  active: boolean('active').notNull().default(true),
  notes: text('notes'),
});

/** 商品分类（两级）：全站统一，商城按它导航 */
export const categories = pgTable('categories', {
  id: id(),
  parentId: ref('parent_id'),
  name: text('name').notNull(),
  sort: integer('sort').notNull().default(0),
  active: boolean('active').notNull().default(true),
}, (t) => [uniqueIndex().on(t.parentId, t.name)]);

export const products = pgTable('products', {
  id: id(),
  brandId: ref('brand_id').notNull().references(() => brands.id),
  series: text('series'),
  modelNo: text('model_no'),
  name: text('name').notNull(),
  nameZh: text('name_zh'),                                           // 中文名（给国内客户看；空则显示原名）
  category: text('category'),
  material: text('material'),
  images: textArr('images'),
  sourceUrl: text('source_url'),
  procurement: procurementType('procurement'),
  scarcity: smallint('scarcity').notNull().default(0),
  active: boolean('active').notNull().default(true),
  categoryId: ref('category_id').references(() => categories.id),   // 二级分类
  tags: textArr('tags'),                                             // hot / new / limited / allocation
  description: text('description'),
  listed: boolean('listed').notNull().default(false),               // 是否在商城上架
  listedAt: ts('listed_at'),
  createdAt: createdAt(),
}, (t) => [index().on(t.brandId), uniqueIndex().on(t.brandId, t.modelNo), index().on(t.listed, t.categoryId)]);

export const skus = pgTable('skus', {
  id: id(),
  productId: ref('product_id').notNull().references(() => products.id),
  color: text('color'),
  size: text('size'),
  skuCode: text('sku_code'),
  listPrice: yen('list_price'),
  stockStatus: text('stock_status').notNull().default('unknown'),
  lastCheckedAt: ts('last_checked_at'),
}, (t) => [index().on(t.productId)]);

export const skuPriceHistory = pgTable('sku_price_history', {
  id: id(),
  skuId: ref('sku_id').notNull().references(() => skus.id),
  listPrice: yen('list_price').notNull(),
  source: text('source').notNull(),
  recordedAt: ts('recorded_at').notNull().defaultNow(),
});

/** 同行 = 含税价 × 折扣；零售/海外 = 含税价 × (1 + 上浮)。优先级：规格 > 款式 > 品牌 */
export const priceRules = pgTable('price_rules', {
  id: id(),
  brandId: ref('brand_id').references(() => brands.id),
  productId: ref('product_id').references(() => products.id),
  skuId: ref('sku_id').references(() => skus.id),
  customerType: customerType('customer_type').notNull(),
  customerLevel: text('customer_level'),
  priceFactor: rate('price_factor').notNull(),
  scarcityPremium: yen('scarcity_premium').notNull().default(0),
  minMargin: rate('min_margin'),
  validFrom: date('valid_from'),
  validTo: date('valid_to'),
});

// ========== 采购渠道 ==========
export const purchaseChannels = pgTable('purchase_channels', {
  id: id(),
  name: text('name').notNull(),
  kind: text('kind').notNull(),
  city: text('city'),
  address: text('address'),
  conditions: text('conditions'),
  active: boolean('active').notNull().default(true),
});

export const channelBrandDiscounts = pgTable('channel_brand_discounts', {
  id: id(),
  channelId: ref('channel_id').notNull().references(() => purchaseChannels.id),
  brandId: ref('brand_id').notNull().references(() => brands.id),
  discountRate: rate('discount_rate').notNull().default(0),
  excluded: boolean('excluded').notNull().default(false),
  validFrom: date('valid_from'),
  validTo: date('valid_to'),
}, (t) => [index().on(t.brandId)]);

// ========== 客户 ==========
export const customers = pgTable('customers', {
  id: id(),
  type: customerType('type').notNull(),
  level: text('level').notNull().default('normal'),
  name: text('name').notNull(),
  companyName: text('company_name'),
  phone: text('phone'),
  email: text('email'),
  currency: char('currency', { length: 3 }).notNull().default('CNY'),
  kycStatus: text('kyc_status').notNull().default('none'),
  creditLimit: yen('credit_limit').notNull().default(0),
  deposit: yen('deposit').notNull().default(0),
  source: text('source'),
  ownerId: ref('owner_id').references(() => adminUsers.id), // 负责的客服 / 客户经理；空 = 公共池
  createdAt: createdAt(),
});


/**
 * 商城账号（同行批发门户）：一个客户可有多个登录账号。
 *  owner 主账号：全部功能，可管理子账号；orderer 下单员：看货、下单、询价，不看对账单；finance 财务：看订单和对账单，不能下单
 */
export const portalUsers = pgTable('portal_users', {
  id: id(),
  customerId: ref('customer_id').notNull().references(() => customers.id),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  role: portalRole('role').notNull().default('orderer'),
  active: boolean('active').notNull().default(true),
  failedLogins: integer('failed_logins').notNull().default(0),
  lockedUntil: ts('locked_until'),
  lastLoginAt: ts('last_login_at'),
  tokenVersion: integer('token_version').notNull().default(0),
  createdAt: createdAt(),
}, (t) => [index('portal_users_customer_idx').on(t.customerId)]);

/** 授信额度调整申请：额度 ≤ 审批线（默认 200 万日元）由财务批准，超过需超级管理员；申请人不能自己批 */
export const creditRequests = pgTable('credit_requests', {
  id: id(),
  customerId: ref('customer_id').notNull().references(() => customers.id),
  currentLimit: yen('current_limit').notNull(),
  requestedLimit: yen('requested_limit').notNull(),
  reason: text('reason'),
  status: creditRequestStatus('status').notNull().default('pending'),
  requestedBy: ref('requested_by').notNull().references(() => adminUsers.id),
  decidedBy: ref('decided_by').references(() => adminUsers.id),
  decidedAt: timestamp('decided_at', { withTimezone: true }),
  decisionNote: text('decision_note'),
  createdAt: createdAt(),
}, (t) => [index('credit_requests_customer_idx').on(t.customerId), index('credit_requests_status_idx').on(t.status)]);

/** 客户跟进记录：电话 / 微信 / 拜访等沟通要点，可设下次跟进日（到期在工作台提醒记录人） */
export const customerFollowups = pgTable('customer_followups', {
  id: id(),
  customerId: ref('customer_id').notNull().references(() => customers.id),
  channel: text('channel').notNull(),                  // phone / wechat / line / email / visit / other
  content: text('content').notNull(),
  nextAt: date('next_at'),
  doneAt: ts('done_at'),
  createdBy: ref('created_by').references(() => adminUsers.id),
  createdAt: createdAt(),
}, (t) => [index().on(t.customerId), index().on(t.createdBy, t.nextAt)]);

export const customerAddresses = pgTable('customer_addresses', {
  id: id(),
  customerId: ref('customer_id').notNull().references(() => customers.id),
  country: char('country', { length: 2 }).notNull(),
  recipient: text('recipient').notNull(),
  phone: text('phone').notNull(),
  address: text('address').notNull(),
  isDefault: boolean('is_default').notNull().default(false),
});

// ========== 需求单（发图找货 / 到货即买 / 配货排队） ==========
export const demandRequests = pgTable('demand_requests', {
  id: id(),
  requestNo: text('request_no').notNull().unique(),
  customerId: ref('customer_id').notNull().references(() => customers.id),
  brandId: ref('brand_id').references(() => brands.id),
  description: text('description').notNull(),
  images: textArr('images'),
  links: textArr('links'),
  qty: integer('qty').notNull().default(1),
  maxPrice: yen('max_price'),                         // 客户可接受的最高价（日元，可空）
  status: demandStatus('status').notNull().default('open'),
  assigneeId: ref('assignee_id').references(() => adminUsers.id),
  // 报价结果
  skuId: ref('sku_id').references(() => skus.id),
  listPrice: yen('list_price'),
  unitPrice: yen('unit_price'),
  priceFactor: rate('price_factor'),
  procurement: procurementType('procurement'),
  estMargin: rate('est_margin'),
  quoteNote: text('quote_note'),
  quotedAt: ts('quoted_at'),
  orderId: ref('order_id'),
  closeReason: text('close_reason'),
  createdBy: ref('created_by').references(() => adminUsers.id),
  createdAt: createdAt(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
}, (t) => [index().on(t.status), index().on(t.customerId)]);

// ========== 订单 ==========
export const orders = pgTable('orders', {
  id: id(),
  orderNo: text('order_no').notNull().unique(),
  customerId: ref('customer_id').notNull().references(() => customers.id),
  channel: text('channel').notNull(),
  status: orderStatus('status').notNull().default('quoting'),
  currency: char('currency', { length: 3 }).notNull(),
  fxRate: fx('fx_rate'),
  goodsAmount: yen('goods_amount').notNull().default(0),
  shippingFee: yen('shipping_fee').notNull().default(0),
  paidJpy: yen('paid_jpy').notNull().default(0),
  shippingPaidJpy: yen('shipping_paid_jpy').notNull().default(0),
  payMode: text('pay_mode').notNull().default('full'),   // full 全款 / credit 授信 / deposit 定金
  depositAmount: yen('deposit_amount').notNull().default(0), // 定金模式：收到这个数开始采购，付清才能发货
  route: shipRoute('route'),
  addressId: ref('address_id').references(() => customerAddresses.id),
  needsReview: boolean('needs_review').notNull().default(false),
  placedBy: ref('placed_by').references(() => portalUsers.id), // 商城下单时的子账号
  remark: text('remark'),
  createdAt: createdAt(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
}, (t) => [index().on(t.customerId), index().on(t.status)]);

export const orderItems = pgTable('order_items', {
  id: id(),
  orderId: ref('order_id').notNull().references(() => orders.id),
  skuId: ref('sku_id').references(() => skus.id),
  brandId: ref('brand_id').notNull().references(() => brands.id),
  demandId: ref('demand_id').references(() => demandRequests.id),
  description: text('description').notNull(),
  qty: integer('qty').notNull().default(1),
  listPrice: yen('list_price').notNull(),
  priceFactor: rate('price_factor').notNull(),
  unitPrice: yen('unit_price').notNull(),
  procurement: procurementType('procurement').notNull(),
  estMargin: rate('est_margin'),
  marginWarning: boolean('margin_warning').notNull().default(false),
  status: itemStatus('status').notNull().default('pending'),
}, (t) => [index().on(t.orderId)]);

export const payments = pgTable('payments', {
  id: id(),
  orderId: ref('order_id').notNull().references(() => orders.id),
  method: text('method').notNull(),
  currency: char('currency', { length: 3 }).notNull(),
  amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
  amountJpy: yen('amount_jpy').notNull(),
  purpose: text('purpose').notNull().default('goods'), // goods / shipping
  externalId: text('external_id'),
  paidAt: ts('paid_at').notNull().defaultNow(),
});

// ========== 买手与采购 ==========
export const buyers = pgTable('buyers', {
  id: id(),
  name: text('name').notNull(),
  phone: text('phone').notNull().unique(),           // 规范化后（只保留数字和开头的 +）
  lineId: text('line_id'),
  city: text('city').notNull(),
  areas: textArr('areas'),
  brandIds: bigint('brand_ids', { mode: 'number' }).array().notNull().default([]),
  level: smallint('level').notNull().default(1),       // 1–5 级；4 级以上可接定向（配货 / 稀缺款）任务
  perOrderLimit: yen('per_order_limit').notNull().default(300000),
  creditScore: integer('credit_score').notNull().default(100),
  deposit: yen('deposit').notNull().default(0),
  commissionRate: rate('commission_rate').notNull().default(0.02),
  status: text('status').notNull().default('active'),
  tokenVersion: integer('token_version').notNull().default(0),
  createdAt: createdAt(),
}, (t) => [check('buyers_level_range', sql`${t.level} between 1 and 5`)]);

export const buyerTasks = pgTable('buyer_tasks', {
  id: id(),
  taskNo: text('task_no').notNull().unique(),
  orderItemId: ref('order_item_id').notNull().references(() => orderItems.id),
  buyerId: ref('buyer_id').references(() => buyers.id),
  channelId: ref('channel_id').references(() => purchaseChannels.id),
  mode: dispatchMode('mode').notNull(),
  status: taskStatus('status').notNull().default('waiting_dispatch'),
  budget: yen('budget').notNull(),
  commission: yen('commission').notNull().default(0),
  deadline: ts('deadline'),
  acceptedAt: ts('accepted_at'),
  arrivedAt: ts('arrived_at'),
  arrivedLat: numeric('arrived_lat', { precision: 9, scale: 6 }),
  arrivedLng: numeric('arrived_lng', { precision: 9, scale: 6 }),
  failReason: text('fail_reason'),
  createdAt: createdAt(),
}, (t) => [index().on(t.status, t.deadline), index().on(t.buyerId, t.status)]);

export const taskEvents = pgTable('task_events', {
  id: id(),
  taskId: ref('task_id').notNull().references(() => buyerTasks.id),
  fromStatus: taskStatus('from_status'),
  toStatus: taskStatus('to_status').notNull(),
  actorType: text('actor_type').notNull(),
  actorId: ref('actor_id'),
  note: text('note'),
  createdAt: createdAt(),
});

/** 采购凭证：退税单据链起点 */
export const purchaseRecords = pgTable('purchase_records', {
  id: id(),
  orderItemId: ref('order_item_id').notNull().references(() => orderItems.id),
  taskId: ref('task_id').references(() => buyerTasks.id),
  channelId: ref('channel_id').references(() => purchaseChannels.id),
  storeName: text('store_name').notNull(),
  paidAmount: yen('paid_amount').notNull(),
  consumptionTax: yen('consumption_tax').notNull(),
  invoiceRegNo: text('invoice_reg_no'),
  receiptImages: textArr('receipt_images'),
  ocrResult: jsonb('ocr_result'),
  flags: textArr('flags'),
  registeredBy: ref('registered_by').references(() => adminUsers.id), // 员工代登记时记录；买手上传为空
  verified: boolean('verified').notNull().default(false),
  verifiedAt: ts('verified_at'),
  verifiedBy: ref('verified_by').references(() => adminUsers.id),
  purchasedAt: ts('purchased_at').notNull(),
}, (t) => [index().on(t.orderItemId)]);

// ========== 仓储物流 ==========
export const warehouses = pgTable('warehouses', {
  id: id(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  country: char('country', { length: 2 }).notNull(),
});

export const inbounds = pgTable('inbounds', {
  id: id(),
  purchaseRecordId: ref('purchase_record_id').notNull().unique().references(() => purchaseRecords.id),
  warehouseId: ref('warehouse_id').notNull().references(() => warehouses.id),
  barcode: text('barcode').notNull().unique(),
  qcStatus: text('qc_status').notNull().default('passed'),
  qcNote: text('qc_note'),
  qcChecklist: jsonb('qc_checklist'),                  // 质检清单：{ body: true, box: false, ... }
  photos: textArr('photos'),
  // 质检不合格的处理：released 客户同意照发 / returned 退回门店重买 / cancelled 退回门店并取消
  qcResolution: text('qc_resolution'),
  qcResolvedBy: ref('qc_resolved_by').references(() => adminUsers.id),
  qcResolvedAt: ts('qc_resolved_at'),
  receivedAt: ts('received_at').notNull().defaultNow(),
});

export const shipments = pgTable('shipments', {
  id: id(),
  shipmentNo: text('shipment_no').notNull().unique(),
  route: shipRoute('route').notNull(),
  fromWarehouseId: ref('from_warehouse_id').notNull().references(() => warehouses.id),
  // 香港中转：日本仓 → 自营香港仓（出口，退税用这一段）；香港仓收货后再发给客户（不是日本出口）
  isExport: boolean('is_export').notNull().default(true),
  toWarehouseId: ref('to_warehouse_id').references(() => warehouses.id),
  receivedAt: ts('received_at'),
  receivedBy: ref('received_by').references(() => adminUsers.id),
  carrier: text('carrier').notNull(),
  trackingNo: text('tracking_no'),
  exporterName: text('exporter_name').notNull(),
  exportDeclarationNo: text('export_declaration_no'),
  exportDocFiles: textArr('export_doc_files'),
  declaredValue: yen('declared_value'),
  insured: boolean('insured').notNull().default(false),
  shippedAt: ts('shipped_at').notNull().defaultNow(),
  deliveredAt: ts('delivered_at'),
});

export const shipmentItems = pgTable('shipment_items', {
  shipmentId: ref('shipment_id').notNull().references(() => shipments.id),
  inboundId: ref('inbound_id').notNull().references(() => inbounds.id), // 香港中转的商品会出现在两张发货单里
}, (t) => [primaryKey({ columns: [t.shipmentId, t.inboundId] }), index('shipment_items_inbound_idx').on(t.inboundId)]);

// ========== 财务 ==========
export const taxLedger = pgTable('tax_ledger', {
  id: id(),
  purchaseRecordId: ref('purchase_record_id').notNull().unique().references(() => purchaseRecords.id),
  shipmentId: ref('shipment_id').references(() => shipments.id),
  taxAmount: yen('tax_amount').notNull(),
  period: char('period', { length: 7 }),
  status: taxStatus('status').notNull().default('pending_docs'),
  missingDocs: textArr('missing_docs'),
  filedAt: date('filed_at'),
  refundedAt: date('refunded_at'),
}, (t) => [index().on(t.period, t.status)]);

/** 退税到账：税务署退还的消费税按申报期登记，和台账已申报金额对比 */
export const taxRefundReceipts = pgTable('tax_refund_receipts', {
  id: id(),
  period: char('period', { length: 7 }).notNull(),
  amount: yen('amount').notNull(),
  receivedAt: date('received_at').notNull(),
  reference: text('reference'),
  note: text('note'),
  createdBy: ref('created_by').references(() => adminUsers.id),
  createdAt: createdAt(),
}, (t) => [index().on(t.period), check('tax_refund_receipts_amount_positive', sql`${t.amount} > 0`)]);

/** 结算单：买手佣金 / 同行对账单 */
export const settlements = pgTable('settlements', {
  id: id(),
  settlementNo: text('settlement_no').notNull().unique(),
  kind: settlementKind('kind').notNull(),
  buyerId: ref('buyer_id').references(() => buyers.id),
  customerId: ref('customer_id').references(() => customers.id),
  periodFrom: date('period_from').notNull(),
  periodTo: date('period_to').notNull(),
  amount: yen('amount').notNull().default(0),          // 合计应付 / 应收
  paidAmount: yen('paid_amount').notNull().default(0),
  status: settlementStatus('status').notNull().default('draft'),
  note: text('note'),
  createdBy: ref('created_by').references(() => adminUsers.id),
  confirmedBy: ref('confirmed_by').references(() => adminUsers.id),
  confirmedAt: ts('confirmed_at'),
  paidAt: ts('paid_at'),
  createdAt: createdAt(),
}, (t) => [index().on(t.kind, t.status)]);

/** 结算明细：一个任务 / 一个订单只能进入一张结算单（唯一约束防重复结算） */
export const settlementLines = pgTable('settlement_lines', {
  id: id(),
  settlementId: ref('settlement_id').notNull().references(() => settlements.id, { onDelete: 'cascade' }),
  lineType: text('line_type').notNull(),              // task / order / adjustment
  taskId: ref('task_id').unique().references(() => buyerTasks.id),
  orderId: ref('order_id').unique().references(() => orders.id),
  description: text('description').notNull(),
  amount: yen('amount').notNull(),                     // 调整项可为负
  createdAt: createdAt(),
}, (t) => [index().on(t.settlementId)]);

export const settlementPayments = pgTable('settlement_payments', {
  id: id(),
  settlementId: ref('settlement_id').notNull().references(() => settlements.id),
  amount: yen('amount').notNull(),
  method: text('method').notNull(),
  reference: text('reference'),
  paidAt: ts('paid_at').notNull(),
  allocation: jsonb('allocation'),                     // 同行对账：冲抵到哪些订单
  createdBy: ref('created_by').references(() => adminUsers.id),
  createdAt: createdAt(),
});

// ========== 售后与退款 ==========
/** 售后单：客服 / 客户经理发起，财务决定处理方式；需要退货的仓库收到后才退款 */
export const afterSales = pgTable('after_sales', {
  id: id(),
  caseNo: text('case_no').notNull().unique(),
  orderId: ref('order_id').notNull().references(() => orders.id),
  orderItemId: ref('order_item_id').references(() => orderItems.id),
  type: afterSaleType('type').notNull(),
  description: text('description').notNull(),
  photos: textArr('photos'),
  status: afterSaleStatus('status').notNull().default('open'),
  resolution: text('resolution'),                      // refund 全额退 / partial_refund 部分退 / reship 补发 / none 不处理
  refundAmount: yen('refund_amount'),
  needsReturn: boolean('needs_return').notNull().default(false),
  returnedAt: ts('returned_at'),
  decisionNote: text('decision_note'),
  taxNote: text('tax_note'),                           // 退货对退税台账的影响
  createdBy: ref('created_by').references(() => adminUsers.id),
  decidedBy: ref('decided_by').references(() => adminUsers.id),
  decidedAt: ts('decided_at'),
  resolvedAt: ts('resolved_at'),
  createdAt: createdAt(),
}, (t) => [index().on(t.status), index().on(t.orderId)]);

/** 退款单：取消订单 / 取消单件 / 售后产生的应退金额，由财务执行 */
export const refunds = pgTable('refunds', {
  id: id(),
  refundNo: text('refund_no').notNull().unique(),
  orderId: ref('order_id').notNull().references(() => orders.id),
  afterSaleId: ref('after_sale_id').references(() => afterSales.id),
  source: text('source').notNull(),                    // order_cancel / item_cancel / after_sale / qc_cancel
  amount: yen('amount').notNull(),                     // 日元
  reason: text('reason').notNull(),
  status: refundStatus('status').notNull().default('pending'),
  method: text('method'),
  reference: text('reference'),
  note: text('note'),
  requestedBy: ref('requested_by').references(() => adminUsers.id),
  decidedBy: ref('decided_by').references(() => adminUsers.id),
  decidedAt: ts('decided_at'),
  createdAt: createdAt(),
}, (t) => [index().on(t.status), index().on(t.orderId), check('refund_amount_positive', sql`${t.amount} > 0`)]);
