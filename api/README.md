# GlobalBuy API（M1 后端）

Node.js 22 · NestJS 11 · PostgreSQL 16 · Drizzle ORM · Zod

## 本地启动

```bash
cp .env.example .env            # 在仓库根目录；填写 COMPANY_NAME（出口人名称）
docker compose up -d postgres   # 或使用已有的 PostgreSQL
npm install
npm run db:migrate              # 建表
npm run db:seed                 # 导入 data/brands.csv 的 92 个品牌 + 同行报价规则 + 仓库
npm run dev                     # http://localhost:3000
```

> 根目录 `.env` 需复制一份到 `api/.env`（或在环境变量中设置）。

## 测试

```bash
npm test             # 单元测试：报价、利润、状态流转、退税单据检查
npm run test:e2e     # 端到端：在临时数据库里跑完整业务流程（需要 TEST_DATABASE_URL，默认 postgres://globalbuy:globalbuy@localhost:5432/postgres）
```

## 代码结构

```
src/
  domain/         纯业务规则（无数据库）：pricing 报价与利润 · status 状态流转 · tax 退税单据检查
  db/             schema.ts 表结构 · migrate · seed
  common/         配置、数据库模块、参数校验、错误处理、审计日志、买手身份
  modules/
    catalog/      品牌、款式规格、报价规则、采购渠道与折扣、汇率、报价试算
    parties/      客户（含授信）、买手档案
    orders/       建单（自动报价 + 利润预警）、收款、授信确认、取消、签收
    dispatch/     付款后生成采购任务、抢单、指派、到店、小票、核验、买不到、超时改派
    fulfillment/  入库质检、发货（出口人强制为本公司）、补录出口单据
    tax/          退税台账、按期汇总、导出 CSV、标记已申报
    workflow/     跨模块共用：刷新订单状态、重算退税台账、任务日志
drizzle/          数据库迁移 SQL
```

修改表结构后运行 `npm run db:generate -w api` 生成新的迁移。

## 接口一览

所有接口前缀 `/api`。后台接口在 `/api/admin/*`；买手接口在 `/api/buyer/*`，暂用请求头 `x-buyer-id` 识别买手（登录功能待做）。

| 模块 | 接口 |
|---|---|
| 商品 | `GET /admin/brands?q=` · `GET/PATCH /admin/brands/:id` · `GET /admin/brands/:id/channels` · `POST/GET /admin/products` · `GET /admin/products/:id` · `POST /admin/products/:id/skus` · `PATCH /admin/skus/:id`（改官网价自动记历史） |
| 报价 | `GET/POST /admin/price-rules` · `PATCH/DELETE /admin/price-rules/:id` · `POST /admin/fx-rates` · `GET /admin/fx-rates/:currency` · `POST /admin/quote`（报价试算） |
| 采购渠道 | `GET/POST /admin/channels` · `POST /admin/channels/:id/discounts` |
| 客户 / 买手 | `GET/POST /admin/customers` · `GET/PATCH /admin/customers/:id` · `GET /admin/customers/:id/credit` · `POST /admin/customers/:id/addresses` · `GET/POST /admin/buyers` · `GET/PATCH /admin/buyers/:id` |
| 订单 | `POST/GET /admin/orders` · `GET /admin/orders/:id` · `POST /admin/orders/:id/approve` · `/payments` · `/confirm-credit` · `/cancel` · `/delivered` · `/complete` · `PATCH /admin/orders/:id/shipping-fee` · `POST /admin/order-items/:id/cancel` |
| 派单 | `GET /admin/tasks` · `POST /admin/tasks/:id/assign` · `POST /admin/tasks/process-timeouts` · `POST /admin/order-items/:id/redispatch` · `POST /admin/order-items/:id/purchase-records`（A 类 / 员工直接登记） · `GET /admin/purchase-records/pending` · `POST /admin/purchase-records/:id/verify` |
| 买手端 | `GET /buyer/hall` · `GET /buyer/tasks` · `POST /buyer/tasks/:id/grab` · `/arrive` · `/receipt` · `/fail` |
| 仓储物流 | `POST /admin/inbounds` · `GET /admin/inbounds/pending-shipment` · `POST /admin/shipments` · `GET/PATCH /admin/shipments/:id` |
| 退税 | `GET /admin/tax-ledger?period=&status=` · `GET /admin/tax-ledger/summary` · `GET /admin/tax-ledger/export?period=`（CSV） · `POST /admin/tax-ledger/file` |

## 关键业务规则（代码中已实现）

- **报价**：同行 = 官网含税价 × 品牌折扣；零售按规则上浮（未设置时必须手工报价）。规则优先级：规格 > 款式 > 品牌，指定客户等级的优先。
- **利润预估**：自动选折扣最大的采购渠道；退税按**实付 × 10/110**；低于最低利润率（未设置时按亏损判断）的订单进入"待审核"，审核后才能收款。
- **派单**：付款后 A 类等待官网下单（M1 由员工登记），B 类进抢单大厅（只显示不超过买手单笔额度的任务，同城优先），C 类只能定向派给资深买手；抢单并发安全。
- **超时**：每分钟检查，超过截止时间未完成 → 关闭任务、扣信用分、自动生成新任务。
- **凭证**：自动检查登记号格式（T + 13 位）、税额是否等于实付 × 10/110、是否超预算；登记号无效的凭证不能核验通过。
- **退税台账**：四项单据（已核验凭证、入库、出口许可书、运单号）齐全后自动变为"可申报"，申报期 = 出口月份（日本时间）。
- **出口人**：发货单的出口人固定为配置中的公司名称，不能手填。
