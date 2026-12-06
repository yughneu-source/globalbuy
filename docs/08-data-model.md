# 08 数据模型

表结构以代码为准：[`api/src/db/schema.ts`](../api/src/db/schema.ts)（Drizzle ORM），迁移 SQL 在 [`api/drizzle/`](../api/drizzle/)。

**M1 已实现 30 张表**（含商品分类 `categories`，登录用的 `admin_users`、`login_codes`，需求单 `demand_requests`，结算用的 `settlements`、`settlement_lines`、`settlement_payments`）；以下按计划放到后续：`virtual_cards`（M2）、`rpa_jobs`（M3）。

## 1. 约定

- 金额：**日元整数**（bigint）；外币金额只出现在报价和收款记录里，并记录汇率。
- 比例：numeric(6,4)，如 `0.9000` = 9 折，`1.0500` = 上浮 5%，`0.0500` = 商场折扣 5%。
- 关键状态变化写入 `task_events` / `audit_logs`。

## 2. 实体关系

```mermaid
erDiagram
  brands ||--o{ products : has
  products ||--o{ skus : has
  skus ||--o{ sku_price_history : tracks
  brands ||--o{ price_rules : priced_by
  purchase_channels ||--o{ channel_brand_discounts : offers
  brands ||--o{ channel_brand_discounts : discounted_at

  customers ||--o{ customer_addresses : has
  customers ||--o{ demand_requests : wants
  customers ||--o{ orders : places
  orders ||--o{ order_items : contains
  orders ||--o{ payments : paid_by
  skus ||--o{ order_items : ordered_as

  order_items ||--o| buyer_tasks : "B/C 类派给买手"
  order_items ||--o| rpa_jobs : "A 类自动下单"
  buyers ||--o{ buyer_tasks : takes
  buyer_tasks ||--o{ task_events : logs
  buyer_tasks ||--o| virtual_cards : pays_with

  order_items ||--o{ purchase_records : bought_as
  purchase_records ||--o| inbounds : received_as
  warehouses ||--o{ inbounds : stores
  shipments ||--o{ shipment_items : contains
  inbounds ||--o{ shipment_items : shipped_in

  purchase_records ||--|| tax_ledger : "退税台账"
  shipments ||--o{ tax_ledger : proves_export
```

## 3. 按模块分组

| 模块 | 表 | 说明 |
|---|---|---|
| 商品 | brands, categories, products, skus, sku_price_history | 品牌 → 款式 → 规格；官网价变化留历史；两级分类，款式带标签、说明和上架状态 |
| 报价 | price_rules, fx_rates | 同行 = 含税价 × 折扣；零售 = 含税价 × (1 + 上浮)；优先级 规格 > 款式 > 品牌 |
| 采购渠道 | purchase_channels, channel_brand_discounts | 商场 / 门店 / 官网，按品牌配置折扣、排除品牌 |
| 客户 | customers, customer_addresses, demand_requests | 三类客户共用一张表（含商城登录邮箱与密码）；需求单用于"发图找货"和配货排队 |
| 订单 | orders, order_items, payments | 订单明细级别区分采购类型 A/B/C，记录下单时的价格和预估净利 |
| 买手 | buyers, buyer_tasks, task_events, virtual_cards | 一个订单明细对应一个采购任务；状态变化全部留痕 |
| 自动下单 | rpa_jobs | 失败自动转人工（转成 B 类任务） |
| 采购凭证 | purchase_records | 实付金额、消费税、登记号、小票图片、OCR 结果、人工核验 |
| 仓储物流 | warehouses, inbounds, shipments, shipment_items | 入库条码、质检照片；发货记录出口人、出口许可书编号 |
| 财务 | tax_ledger, settlements, settlement_lines, settlement_payments | 退税台账自动检查缺失单据；买手佣金、同行对账单 |
| 系统 | admin_users, audit_logs | 后台账号、审计日志 |

## 4. 退税单据链（数据上如何保证）

```
purchase_records（小票 + 登记号 + 实付税额，需人工核验 verified）
   → inbounds（入库条码 + 质检照片）
   → shipment_items → shipments（出口人 = 本公司 + 出口许可书编号 + 运单号）
   → tax_ledger（missing_docs 为空时状态变为 ready，才可计入当月申报）
```

`tax_ledger.missing_docs` 由系统每次单据变更时重新计算：`receipt`（凭证未核验）、`inbound`（未入库）、`export`（无出口许可书）、`tracking`（无运单号）。

## 5. 关键计算

```
客户单价（日元）  = 含税价 × price_factor + scarcity_premium
采购实付          = 含税价 × (1 − 渠道折扣)
消费税退还        = 采购实付 × 10/110
预估净利          = 客户单价 − 采购实付 × 10/11 − 买手佣金 − 收款手续费 − 资金成本
```

## 6. 待后续补充

- 售后 / 退货表（M2）
- 批发客户 API 密钥表（M3）
- 品牌 RPA 脚本配置表（M3）
