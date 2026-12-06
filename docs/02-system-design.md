# 02 系统设计

## 1. 总体架构

```
┌──────────── 客户端 ─────────────┐   ┌──── 买手端 ────┐   ┌──── 内部 ────┐
│ 零售小程序 │ 批发门户 │ 海外站 H5 │   │ 买手小程序/App │   │ 管理后台(Web) │
└──────┬──────────┬─────────┬──────┘   └───────┬────────┘   └──────┬───────┘
       └──────────┴─────────┴──────── API 网关 ┴───────────────────┘
                                    │
  ┌────────┬────────┬────────┬──────┴──┬────────┬────────┬────────┐
  │商品中心│客户中心│订单中心│买手派单 │自动下单│仓储物流│财务退税│ 数据看板
  └────────┴────────┴────────┴─────────┴────────┴────────┴────────┘
                                    │
          外部对接：品牌官网（抓取/RPA）、支付、虚拟卡、物流、汇率
```

## 2. 业务流程

```
客户提需求（选商品库里的款 / 发图片或链接）
   → 系统识别商品、自动报价 → 客户确认并付款（全款 / 定金 / 授信）
   → 判断订单类型
       ├─ A 类：官网可线上下单 → 自动下单（RPA）
       ├─ B 类：需门店购买     → 派给买手（抢单或指派）
       └─ C 类：配货 / 稀缺款   → 定向派给资深买手，排队跟进
   → 商品到日本仓：入库、质检、拍照，单据归档
   → 发货
       ├─ 日本直发客户（EMS / DHL / 跨境电商渠道）
       └─ 香港仓中转，再转发内地或海外
   → 客户签收 → 结算（客户尾款、买手佣金、记退税台账）
   → 每月汇总出口单据，申请消费税退还
```

## 3. 模块说明

### 3.1 商品中心
- 统一商品数据：品牌 / 系列 / 型号（SKU）/ 颜色 / 尺寸 / 日本官方价 / 图片 / 是否可线上购买 / 限购规则。
- 数据来源：官网定时抓取价格与库存 + 人工维护（门店独有款、配货款）。
- 行情：录入代拍价格基准，按"热度 × 稀缺度"给出溢价建议。
- 调价提醒：品牌调价时自动提醒，已报价未成交订单重新核价。

### 3.2 客户中心（CRM）
- 客户类型：零售（内地）/ 批发 / 海外；等级：普通 / VIP。
- 实名认证（KYC）、收件信息、同一人限购管控。
- 批发客户：保证金、授信额度、对账单、阶梯价。
- 心愿单与到货提醒，"到货即买"需求进入排队池。

### 3.3 订单中心
- 状态机见 §5；支持定金 / 尾款、超时自动取消、买不到自动退款。
- 批发：Excel 批量导入，后期开放 API。

### 3.4 买手派单
- 买手档案：城市、负责区域（银座 / 心斋桥 / 名古屋……）、擅长品牌、VIP 关系门店、等级、信用分、保证金。
- 买手小程序：接单 → 到店打卡（定位）→ 付款（公司虚拟卡）→ 上传小票与商品照片 → 交货入库 → 佣金结算。
- 派单规则见 §7。

### 3.5 自动下单（RPA）
- 仅针对可在日本官网线上购买的品牌：库存监控 → 自动加购 → 公司账户 / 公司卡下单 → 回写物流单号。
- 每个品牌单独维护脚本；遇风控或失败转人工。

### 3.6 仓储物流
- 日本仓：入库扫码、质检拍照（客户可见）、合箱、出库。
- 香港仓：转运、清关对接（可外包，系统对接其接口）。
- 物流接口：运单、追踪、保险。

### 3.7 财务与退税
- 单据链自动关联：适格请求书 / 小票 → 入库记录 → 出口单据 → 运单号（详见 [03 合规与税务](03-compliance-tax.md)）。
- 退税台账：按月生成申报用明细。
- 多币种收款、汇率记录、买手佣金结算、利润报表。

### 3.8 数据看板
- GMV、毛利、退税金额、品牌成交与成功率、买手效率、客户复购、资金在途。

## 4. 核心数据模型（初版）

```
Brand          品牌         id, name, site_url_jp, online_purchasable, purchase_limit_rule, notes
Product        商品(款)     id, brand_id, series, model_no, name, category, images
Sku            规格         id, product_id, color, size, jp_price_tax_incl, stock_status, last_checked_at
MarketPrice    行情         id, sku_id, market_price, heat_level, scarcity_level, source, recorded_at
Customer       客户         id, type(retail|wholesale|overseas), level, kyc_status, currency, credit_limit, deposit
Address        收件地址     id, customer_id, country, name, phone, id_number(加密), address
Order          订单         id, customer_id, channel, status, currency, total_quote, paid_amount, route(jp_direct|hk_transit)
OrderItem      订单明细     id, order_id, sku_id, qty, quote_price, procurement_type(A|B|C), task_id
Buyer          买手         id, name, city, areas, brands, level, credit_score, deposit, per_order_limit
BuyerTask      采购任务     id, order_item_id, buyer_id, dispatch_mode(grab|assign|directed), status, deadline, card_id
VirtualCard    虚拟卡       id, task_id, limit_amount, expires_at, status
PurchaseRecord 采购凭证     id, task_id, store, paid_amount_tax_incl, consumption_tax, invoice_reg_no, receipt_image, verified
Inbound        入库         id, purchase_record_id, warehouse(jp|hk), qc_status, photos, received_at
Shipment       发货         id, order_id, carrier, tracking_no, exporter, export_declaration_no, shipped_at
TaxLedger      退税台账     id, purchase_record_id, shipment_id, tax_amount, period(YYYY-MM), status
PurchaseChannel 采购渠道   id, name(商场/门店), city, brands, conditions, payment_method
ChannelDiscount 渠道折扣  id, channel_id, brand_id, discount_rate, excluded, valid_from, valid_to
PriceRule      报价规则     id, brand_id, sku_id(可空), customer_type(retail|wholesale|overseas), discount_on_list_price, min_margin
Settlement     结算         id, type(customer|buyer|wholesale), ref_id, amount, currency, fx_rate, settled_at
```

## 5. 订单状态

```
待报价 → 待付款 → 已付款 → 采购中 → 已买到 → 已入库(质检) → 已发货 → 已签收 → 已完成
                    │          │
                    │          └→ 采购失败 → 改派 / 退款
                    └→ 超时未付 → 已取消
已签收 → 售后中 → 已完成
```

采购任务（BuyerTask）状态：`待派单 → 已接单 → 已到店 → 已付款(待核验) → 已核验 → 已交货 → 已结算`，以及 `超时 / 失败 / 改派`。

## 6. 自动报价

```
客户报价 = 日本含税价 × 汇率 × (1 + 服务费率) + 国际运费 + 保险 + 稀缺溢价
公司毛利 = 服务费 + 退还的消费税 + 汇率差 + 稀缺溢价 − 买手佣金 − 物流成本 − 资金成本
```

- 服务费率按客户类型 / 等级配置（零售 10%–15%，批发 3%–6% 阶梯）。
- 汇率：取实时汇率 + 可配置的汇率加点。
- 稀缺溢价：参考 MarketPrice 中的行情价，可人工覆盖。
- 报价有效期（如 24 小时），过期或品牌调价后重新核价。

**按官网价折扣报价（行情模式）**：市场上按"官网价 × 折扣"报价（见 [06 代拍行情与利润测算](06-pricing-analysis.md)），系统需支持：

```
客户报价 = 日本含税价 × 报价折扣(按客户类型) × 汇率(含加点) + 国际运费 + 保价费
采购实付 = 日本含税价 × (1 − 渠道折扣)
预估净利 = 客户报价(不含运费) − 采购实付 × 10/11 + 卡积分 − 买手佣金 − 收款手续费 − 资金成本
```

- 每个品牌（可细到款式、客户类型）配置行情折扣和最低可接受利润率；低于最低利润率自动提醒或拒单。
- 同行供货价、零售价分别配置；采购渠道（商场）按品牌配置折扣率，派单时优先派到净利最高的渠道。
- 注意：消费税退还按**实际支付金额**的 10/110 计算。

## 7. 派单规则

| 订单类型 | 派单方式 | 规则 |
|---|---|---|
| A 类（官网可买） | 自动下单 | RPA 执行；失败转 B 类 |
| B 类（门店普通款） | 抢单大厅 | 按距离、成功率、等级排序可见；超时未接自动指派 |
| C 类（稀缺 / 配货） | 定向派单 | 只派给有该品牌关系的资深买手，不进抢单大厅 |

通用规则：
- 买手单笔金额不超过其等级额度（新手 ¥30 万起）。
- 同一门店 / 品牌的购买频率由系统统一控制，分散到不同门店与买手。
- 超过截止时间未完成自动改派，并扣信用分。

## 8. 技术选型（建议）

| 层 | 选型 |
|---|---|
| 后端 | Node.js（NestJS）或 Python（FastAPI） |
| 数据库 | PostgreSQL；Redis（缓存、队列） |
| 客户端 | 微信小程序（零售、买手）、Web（批发门户、海外站、管理后台） |
| 抓取 / RPA | Playwright + 任务队列 |
| 文件 | 对象存储（小票、质检照片、单据） |
| 部署 | 云服务（日本区域），内地访问可加 CDN |
