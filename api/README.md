# GlobalBuy API（M1 后端）

Node.js 22 · NestJS 11 · PostgreSQL 16 · Drizzle ORM · Zod

## 本地启动

```bash
cp .env.example .env            # 在仓库根目录；填写 COMPANY_NAME（出口人名称）
docker compose up -d postgres   # 或使用已有的 PostgreSQL
npm install
npm run db:migrate              # 建表
npm run db:seed                 # 导入 data/brands.csv 的 92 个品牌 + 同行报价规则 + 仓库 + 默认商品分类
ADMIN_PASSWORD='至少10位含字母数字' npm run admin:create -w api -- --email you@example.com --name 张三   # 第一个超级管理员
npm run dev                     # http://localhost:3000
npm run dev:web                 # 管理后台 http://localhost:5173（见 web/README.md）
npm run dev:shop                # 同行商城 http://localhost:5174（见 shop/README.md）
```

> 根目录 `.env` 需复制一份到 `api/.env`（或在环境变量中设置）。

## 测试

```bash
npm test             # 单元测试：报价、利润、状态流转、退税单据检查、令牌与密码
npm run test:e2e     # 端到端：完整业务流程 + 登录与权限 + 需求单与结算 + 商品库与商城，各自在临时数据库里运行（需要 TEST_DATABASE_URL，默认 postgres://globalbuy:globalbuy@localhost:5432/postgres）
```

## 代码结构

```
src/
  domain/         纯业务规则（无数据库）：pricing 报价与利润 · status 状态流转 · tax 退税单据检查
  db/             schema.ts 表结构 · migrate · seed
  common/         配置、数据库模块、参数校验、错误处理、审计日志、请求上下文
    auth/         令牌签名（HS256）、密码哈希（scrypt）、全局权限守卫、角色
  modules/
    catalog/      品牌、款式规格、报价规则、采购渠道与折扣、汇率、报价试算
    parties/      客户（含授信）、买手档案
    orders/       建单（自动报价 + 利润预警）、收款、授信确认、取消、签收
    dispatch/     付款后生成采购任务、抢单、指派、到店、小票、核验、买不到、超时改派
    fulfillment/  入库质检、发货（出口人强制为本公司）、补录出口单据
    tax/          退税台账、按期汇总、导出 CSV、标记已申报
    dashboard/    工作台：今日数字、需要马上处理的事项
    demands/      需求单：发图找货、认领、报价、排队、转订单
    settlements/  买手佣金结算单、同行对账单、收款冲账（allocation 冲账规则）
    auth/         员工登录、买手验证码登录、员工账号管理、短信发送接口
    workflow/     跨模块共用：刷新订单状态、重算退税台账、任务日志
drizzle/          数据库迁移 SQL
```

修改表结构后运行 `npm run db:generate -w api` 生成新的迁移。

## 接口一览

所有接口前缀 `/api`。除登录和 `/health` 外都需要请求头 `Authorization: Bearer <令牌>`：后台接口 `/api/admin/*` 用员工令牌，买手接口 `/api/buyer/*` 用买手令牌，商城接口 `/api/shop/*` 用客户令牌。

| 模块 | 接口 |
|---|---|
| 工作台 | `GET /admin/dashboard`（今日数字 + 需要马上处理的事项；所有员工） |
| 登录 | `POST /auth/admin/login` · `POST /auth/customer/login` · `POST /auth/buyer/code` · `POST /auth/buyer/login` · `GET /auth/me` · `POST /auth/password` · `POST /auth/logout-all` · `GET /buyer/me` · `POST /buyer/logout-all` |
| 员工管理 | `GET/POST /admin/users` · `PATCH /admin/users/:id`（改角色 / 停用 / 重置密码；仅超级管理员） |
| 商品 | `GET /admin/brands?q=` · `GET/PATCH /admin/brands/:id` · `GET /admin/brands/:id/channels` · `POST/GET /admin/products` · `GET /admin/products/:id` · `POST /admin/products/:id/skus` · `PATCH /admin/skus/:id`（改官网价自动记历史） |
| 商品库 | `GET/POST /admin/categories` · `PATCH/DELETE /admin/categories/:id` · `GET /admin/catalog/products?brandId=&categoryId=&listed=&tag=&q=&page=` · `PATCH /admin/products/:id`（分类、标签、说明、上下架） · `POST /admin/catalog/products/listing`（批量上下架） · `GET /admin/catalog/import-template` · `POST /admin/catalog/import`（`dryRun` 只校验不写入） |
| 商城（客户端） | `GET /shop/me` · `POST /shop/password` · `POST /shop/addresses` · `GET /shop/home` · `GET /shop/categories` · `GET /shop/brands` · `GET /shop/products?brandId=&categoryId=&tag=&q=&minPrice=&maxPrice=&sort=&page=` · `GET /shop/products/:id` · `POST/GET /shop/orders` · `GET /shop/orders/:id` · `POST /shop/orders/:id/cancel` · `GET /shop/statements` · `GET /shop/statements/:id` · `POST/GET /shop/demands` · `POST /shop/demands/:id/accept` |
| 报价 | `GET/POST /admin/price-rules` · `PATCH/DELETE /admin/price-rules/:id` · `POST/GET /admin/fx-rates` · `GET /admin/fx-rates/:currency` · `POST /admin/quote`（报价试算） |
| 采购渠道 | `GET/POST /admin/channels` · `POST /admin/channels/:id/discounts` |
| 客户 / 买手 | `GET/POST /admin/customers` · `GET/PATCH /admin/customers/:id` · `GET /admin/customers/:id/credit` · `POST /admin/customers/:id/addresses` · `POST /admin/customers/:id/portal-account`（开通 / 停用商城账号、重置密码） · `GET/POST /admin/buyers` · `GET/PATCH /admin/buyers/:id` |
| 订单 | `POST/GET /admin/orders?status=&customerId=&q=` · `GET /admin/orders/:id` · `POST /admin/orders/:id/approve` · `/payments` · `/confirm-credit` · `/cancel` · `/delivered` · `/complete` · `PATCH /admin/orders/:id/shipping-fee` · `POST /admin/order-items/:id/cancel` |
| 派单 | `GET /admin/tasks` · `GET /admin/tasks/:id/candidates`（推荐买手） · `POST /admin/tasks/:id/assign` · `POST /admin/tasks/process-timeouts` · `POST /admin/order-items/:id/redispatch` · `POST /admin/order-items/:id/purchase-records`（A 类 / 员工直接登记） · `GET /admin/purchase-records/pending` · `POST /admin/purchase-records/:id/verify` |
| 买手端 | `GET /buyer/hall` · `GET /buyer/tasks` · `POST /buyer/tasks/:id/grab` · `/arrive` · `/receipt` · `/fail` · `GET /buyer/earnings`（进行中 / 待结算 / 结算单） · `GET /buyer/settlements/:id` |
| 需求单 | `POST/GET /admin/demands?status=&mine=1` · `GET /admin/demands/:id` · `POST /admin/demands/:id/claim` · `/quote` · `/wait` · `/convert`（转订单） · `/close` |
| 结算 | `POST /admin/settlements/buyer-commissions/generate` · `POST /admin/settlements/wholesale-statements/generate` · `GET /admin/settlements?kind=&status=` · `GET/DELETE /admin/settlements/:id` · `GET /admin/settlements/:id/export`（CSV） · `POST /admin/settlements/:id/adjustments` · `DELETE /admin/settlements/:id/lines/:lineId` · `POST /admin/settlements/:id/confirm` · `/payments` |
| 仓储物流 | `GET /admin/warehouses` · `GET /admin/purchase-records/pending-inbound` · `POST /admin/inbounds` · `GET /admin/inbounds/pending-shipment` · `GET /admin/shipments?missingDocs=1` · `POST /admin/shipments` · `GET/PATCH /admin/shipments/:id` |
| 退税 | `GET /admin/tax-ledger?period=&status=` · `GET /admin/tax-ledger/summary` · `GET /admin/tax-ledger/export?period=`（CSV） · `POST /admin/tax-ledger/file` |

## 登录与权限

- **员工**：邮箱 + 密码（至少 10 位、含字母和数字）。连续输错 5 次锁定 15 分钟。令牌有效期 12 小时。
- **买手**：手机号 + 6 位验证码（5 分钟有效、60 秒内不能重发、输错 5 次作废）。未登记的号码也显示"已发送"，防止被用来探测谁是买手。令牌有效期 7 天。
- **客户（商城）**：由客服 / 批发经理在客户详情里开通，邮箱 + 密码登录；输错 5 次锁定 15 分钟；令牌有效期 7 天（`CUSTOMER_TOKEN_TTL`）。停用账号或重置密码后旧令牌立即失效。客户只能看到自己的订单、对账单和需求单，看不到利润、采购渠道和买手信息。
- **立即失效**：改密码、改角色、停用员工、冻结买手、"退出全部设备"后，旧令牌马上不能用（每次请求都核对账号状态）。
- **短信**：目前是 `LogSmsSender`（只写日志）。接入短信服务商时实现 `SmsSender` 接口替换即可（`src/modules/auth/sms.ts`）。
- **审计**：审计日志和任务日志自动记录操作人。

| 角色 | 主要权限 |
|---|---|
| 超级管理员 | 全部，含员工账号管理 |
| 商品专员 | 品牌、款式规格、报价规则、汇率、采购渠道、报价试算、需求单（不能转订单） |
| 客服 | 客户（不含授信额度）、建单、需求单（含转订单）、取消、邮费、签收、报价试算 |
| 批发客户经理 | 客户与授信、建单、需求单（含转订单）、授信确认、取消、报价试算、生成同行对账单 |
| 采购主管 | 买手、派单、改派、超时处理、员工代买登记、凭证核验、采购渠道、生成买手佣金结算单 |
| 仓库 | 入库质检、发货、补录运单 |
| 财务 | 收款、利润预警审核、授信确认、凭证核验、退税台账与申报、授信额度、结算单确认与付款 / 收款 |

品牌、款式等目录信息所有员工都能查看；没有标角色的接口任何已登录员工都可访问，其余默认拒绝。

## 关键业务规则（代码中已实现）

- **报价**：同行 = 官网含税价 × 品牌折扣；零售按规则上浮（未设置时必须手工报价）。规则优先级：规格 > 款式 > 品牌，指定客户等级的优先。
- **利润预估**：自动选折扣最大的采购渠道；退税按**实付 × 10/110**；低于最低利润率（未设置时按亏损判断）的订单进入"待审核"，审核后才能收款。
- **派单**：付款后 A 类等待官网下单（M1 由员工登记），B 类进抢单大厅（只显示不超过买手单笔额度的任务，同城优先），C 类只能定向派给资深买手；抢单并发安全。
- **超时**：每分钟检查，超过截止时间未完成 → 关闭任务、扣信用分、自动生成新任务。
- **凭证**：自动检查登记号格式（T + 13 位）、税额是否等于实付 × 10/110、是否超预算；登记号无效的凭证不能核验通过。
- **退税台账**：四项单据（已核验凭证、入库、出口许可书、运单号）齐全后自动变为"可申报"，申报期 = 出口月份（日本时间）。
- **出口人**：发货单的出口人固定为配置中的公司名称，不能手填。
- **需求单**：客户发图 / 链接 → 员工认领 → 匹配到规格后自动报价（超过客户心理价会提示）→ 报价 24 小时内可一键转订单（订单明细记录来源需求单）；暂时买不到的进入排队，按登记先后排序。
- **买手佣金**：按期间（日本时间）汇总已交货（入库）的任务，每位买手一张草稿；同一任务只会结算一次，作废草稿后可重新生成。可加扣款 / 奖励调整，财务确认后买手端才能看到，付款不能超过未付金额。
- **同行对账单**：按期间汇总已发货的授信订单（货款 + 邮费 − 已收），每个同行一张；收款按订单先后、先货款后邮费自动冲账，同步减少授信占用；对账单收齐后，因折让产生的订单尾差自动记为"对账调整"结平。
- **推荐买手**：在岗、单笔额度够；定向（C 类）只推荐资深；有该品牌关系的优先，其次按成功率、信用分；近 30 天在同一门店买过该品牌 3 次及以上的排除（避免账户被品牌限购）。
- **上架条件**：款式启用、已选二级分类、至少一个规格有官网价；不满足的不能上架，也不会出现在商城。
- **批量导入**：一行一个规格；款式按"品牌 + 型号"识别（没有型号时按"品牌 + 款式名"），规格按"规格编码"识别（没有时按"颜色 + 尺寸"）；已存在的只覆盖填了值的列，官网价变化记入价格历史；表头中文或字段名都可以，不认识的列会提示并忽略；任何一行有错则整批不写入；单次最多 2000 行。图片填官网图片链接，多张用空格或换行分隔。
- **商城价格**：只在服务端计算，按登录客户的类型和等级套用报价规则（同行 = 官网含税价 × 供货折扣），没有适用规则的规格显示"询价"、不能直接下单。
- **商城下单**：有授信额度的客户默认走授信，额度内自动确认并开始采购；超额度则停在"待付款"并提示；利润低于下限的订单进入"待审核"，商城显示"等待客户经理确认"。待付款 / 待确认的订单客户可自行取消。
- **取消单件**：减少订单应收金额与授信占用；已开始采购的订单只能逐件取消。
