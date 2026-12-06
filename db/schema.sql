-- GlobalBuy 数据库结构（PostgreSQL 16）初版
-- 约定：金额为日元整数（bigint）；比例为 numeric(6,4)，如 0.1000 = 10%；时间为 timestamptz。

-- ========== 枚举 ==========
CREATE TYPE customer_type     AS ENUM ('retail', 'wholesale', 'overseas');
CREATE TYPE procurement_type  AS ENUM ('A', 'B', 'C');            -- A 自动下单 / B 门店买手 / C 配货定向
CREATE TYPE order_status      AS ENUM ('quoting','pending_payment','paid','purchasing','purchased',
                                       'inbound','shipped','delivered','completed','cancelled','refunding','refunded','after_sale');
CREATE TYPE item_status       AS ENUM ('pending','purchasing','purchased','failed','inbound','shipped','cancelled');
CREATE TYPE task_status       AS ENUM ('waiting_dispatch','accepted','arrived','paid_unverified','verified',
                                       'delivered','settled','timeout','failed','reassigned','cancelled');
CREATE TYPE dispatch_mode     AS ENUM ('rpa','grab','assign','directed');
CREATE TYPE ship_route        AS ENUM ('jp_direct','cbec','hk_transit');  -- 日本直发 / 跨境电商 / 香港中转
CREATE TYPE tax_status        AS ENUM ('pending_docs','ready','filed','refunded','rejected');
CREATE TYPE buyer_level       AS ENUM ('novice','regular','senior');

-- ========== 基础 ==========
CREATE TABLE admin_users (
  id            bigserial PRIMARY KEY,
  name          text NOT NULL,
  email         text UNIQUE NOT NULL,
  role          text NOT NULL,                  -- super_admin / merchandiser / cs / wholesale_manager / purchase_lead / warehouse / finance
  active        boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE fx_rates (
  id            bigserial PRIMARY KEY,
  currency      char(3) NOT NULL,               -- CNY / HKD / USD
  jpy_per_unit  numeric(12,6) NOT NULL,         -- 1 单位外币 = ? 日元
  markup        numeric(6,4) NOT NULL DEFAULT 0,-- 汇率加点
  effective_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE audit_logs (
  id            bigserial PRIMARY KEY,
  actor_type    text NOT NULL,                  -- admin / buyer / customer / system
  actor_id      bigint,
  entity        text NOT NULL,
  entity_id     bigint NOT NULL,
  action        text NOT NULL,
  before        jsonb,
  after         jsonb,
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- ========== 商品 ==========
CREATE TABLE brands (
  id                 bigserial PRIMARY KEY,
  code               text UNIQUE NOT NULL,      -- B001
  name_zh            text NOT NULL,
  name_en            text NOT NULL,
  category           text NOT NULL,
  site_url           text,
  site_type          text,
  online_purchasable text,                      -- 是 / 否 / 部分 / 待核实
  default_procurement procurement_type NOT NULL DEFAULT 'B',
  limit_note         text,                      -- 限购 / 稀缺说明
  logistics_flags    text[] NOT NULL DEFAULT '{}', -- high_value / cites / liquid / battery / voltage_100v / bulky / fur
  active             boolean NOT NULL DEFAULT true,
  notes              text
);

CREATE TABLE products (
  id            bigserial PRIMARY KEY,
  brand_id      bigint NOT NULL REFERENCES brands(id),
  series        text,
  model_no      text,
  name          text NOT NULL,
  category      text,
  material      text,                           -- 用于识别 CITES 稀有皮
  images        text[] NOT NULL DEFAULT '{}',
  source_url    text,
  procurement   procurement_type,               -- 为空则用品牌默认
  scarcity      smallint NOT NULL DEFAULT 0,    -- 0 普通 1 热门 2 稀缺 3 配货
  active        boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (brand_id, model_no)
);

CREATE TABLE skus (
  id              bigserial PRIMARY KEY,
  product_id      bigint NOT NULL REFERENCES products(id),
  color           text,
  size            text,
  sku_code        text,                         -- 官网货号
  list_price      bigint,                       -- 日本官网含税价
  stock_status    text,                         -- in_stock / out_of_stock / unknown
  last_checked_at timestamptz
);

CREATE TABLE sku_price_history (
  id          bigserial PRIMARY KEY,
  sku_id      bigint NOT NULL REFERENCES skus(id),
  list_price  bigint NOT NULL,
  source      text NOT NULL,                    -- scraper / manual
  recorded_at timestamptz NOT NULL DEFAULT now()
);

-- 报价规则：同行 = 含税价 × 折扣；零售/海外 = 含税价 × (1 + 上浮)
-- 优先级：sku > product > brand；customer_level 为空表示该类型全部等级
CREATE TABLE price_rules (
  id             bigserial PRIMARY KEY,
  brand_id       bigint REFERENCES brands(id),
  product_id     bigint REFERENCES products(id),
  sku_id         bigint REFERENCES skus(id),
  customer_type  customer_type NOT NULL,
  customer_level text,
  price_factor   numeric(6,4) NOT NULL,         -- 0.9000 = 9 折；1.0000 = 原价；1.0500 = 上浮 5%
  scarcity_premium bigint NOT NULL DEFAULT 0,   -- 稀缺溢价（日元）
  min_margin     numeric(6,4),                  -- 最低可接受净利率
  valid_from     date,
  valid_to       date,
  CHECK (brand_id IS NOT NULL OR product_id IS NOT NULL OR sku_id IS NOT NULL)
);

-- ========== 采购渠道 ==========
CREATE TABLE purchase_channels (
  id          bigserial PRIMARY KEY,
  name        text NOT NULL,                    -- 某百货 银座店 / 品牌官网
  kind        text NOT NULL,                    -- department_store / boutique / online
  city        text,
  address     text,
  geo_lat     numeric(9,6),
  geo_lng     numeric(9,6),
  conditions  text,                             -- 会员卡 / 外商 / 支付方式 / 金额门槛
  active      boolean NOT NULL DEFAULT true
);

CREATE TABLE channel_brand_discounts (
  id             bigserial PRIMARY KEY,
  channel_id     bigint NOT NULL REFERENCES purchase_channels(id),
  brand_id       bigint NOT NULL REFERENCES brands(id),
  discount_rate  numeric(6,4) NOT NULL DEFAULT 0, -- 0.0500 = 商场折扣 5%
  excluded       boolean NOT NULL DEFAULT false,  -- 该品牌不参加折扣
  valid_from     date,
  valid_to       date,
  UNIQUE (channel_id, brand_id, valid_from)
);

-- ========== 客户 ==========
CREATE TABLE customers (
  id            bigserial PRIMARY KEY,
  type          customer_type NOT NULL,
  level         text NOT NULL DEFAULT 'normal', -- normal / vip / 批发分级
  name          text NOT NULL,
  company_name  text,                           -- 同行
  phone         text,
  email         text,
  wechat_openid text UNIQUE,
  currency      char(3) NOT NULL DEFAULT 'CNY',
  kyc_status    text NOT NULL DEFAULT 'none',   -- none / pending / verified
  id_number_enc bytea,                          -- 加密存储
  credit_limit  bigint NOT NULL DEFAULT 0,      -- 同行授信
  deposit       bigint NOT NULL DEFAULT 0,      -- 同行保证金
  source        text,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE customer_addresses (
  id            bigserial PRIMARY KEY,
  customer_id   bigint NOT NULL REFERENCES customers(id),
  country       char(2) NOT NULL,
  recipient     text NOT NULL,
  phone         text NOT NULL,
  id_number_enc bytea,                          -- 内地清关需要
  address       text NOT NULL,
  is_default    boolean NOT NULL DEFAULT false
);

-- 心愿单 / 到货即买 / 配货排队
CREATE TABLE demand_requests (
  id           bigserial PRIMARY KEY,
  customer_id  bigint NOT NULL REFERENCES customers(id),
  sku_id       bigint REFERENCES skus(id),
  description  text,                            -- 客户发的图片/文字需求
  images       text[] NOT NULL DEFAULT '{}',
  max_price    bigint,
  status       text NOT NULL DEFAULT 'open',    -- open / quoted / ordered / closed
  created_at   timestamptz NOT NULL DEFAULT now()
);

-- ========== 订单 ==========
CREATE TABLE orders (
  id              bigserial PRIMARY KEY,
  order_no        text UNIQUE NOT NULL,
  customer_id     bigint NOT NULL REFERENCES customers(id),
  channel         text NOT NULL,                -- miniapp / wholesale_portal / overseas_web / admin / api
  status          order_status NOT NULL DEFAULT 'quoting',
  currency        char(3) NOT NULL,
  fx_rate_id      bigint REFERENCES fx_rates(id),
  goods_amount    bigint NOT NULL DEFAULT 0,    -- 商品报价合计（日元）
  shipping_fee    bigint NOT NULL DEFAULT 0,    -- 邮费另计
  insurance_fee   bigint NOT NULL DEFAULT 0,
  total_jpy       bigint NOT NULL DEFAULT 0,
  total_quote     numeric(14,2) NOT NULL DEFAULT 0, -- 报价币种金额
  paid_jpy        bigint NOT NULL DEFAULT 0,
  pay_mode        text NOT NULL DEFAULT 'full', -- full / deposit / credit
  route           ship_route,
  address_id      bigint REFERENCES customer_addresses(id),
  quote_expires_at timestamptz,
  remark          text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE order_items (
  id               bigserial PRIMARY KEY,
  order_id         bigint NOT NULL REFERENCES orders(id),
  sku_id           bigint REFERENCES skus(id),
  demand_id        bigint REFERENCES demand_requests(id),
  qty              int NOT NULL DEFAULT 1,
  list_price       bigint NOT NULL,             -- 下单时官网含税价
  price_factor     numeric(6,4) NOT NULL,       -- 下单时报价系数
  unit_price       bigint NOT NULL,             -- 客户单价（日元）
  procurement      procurement_type NOT NULL,
  est_margin       numeric(6,4),                -- 预估净利率
  status           item_status NOT NULL DEFAULT 'pending'
);

CREATE TABLE payments (
  id            bigserial PRIMARY KEY,
  order_id      bigint NOT NULL REFERENCES orders(id),
  method        text NOT NULL,                  -- wechat / alipay / card / bank / credit
  currency      char(3) NOT NULL,
  amount        numeric(14,2) NOT NULL,
  amount_jpy    bigint NOT NULL,
  fee_jpy       bigint NOT NULL DEFAULT 0,
  direction     text NOT NULL DEFAULT 'in',     -- in / refund
  external_id   text,
  status        text NOT NULL DEFAULT 'pending',
  paid_at       timestamptz
);

-- ========== 买手与采购 ==========
CREATE TABLE buyers (
  id              bigserial PRIMARY KEY,
  name            text NOT NULL,
  phone           text NOT NULL,
  line_id         text,
  city            text NOT NULL,
  areas           text[] NOT NULL DEFAULT '{}', -- 银座 / 新宿 / 心斋桥 ...
  brand_ids       bigint[] NOT NULL DEFAULT '{}',   -- 擅长品牌
  vip_channel_ids bigint[] NOT NULL DEFAULT '{}',   -- 有关系的门店
  level           buyer_level NOT NULL DEFAULT 'novice',
  per_order_limit bigint NOT NULL DEFAULT 300000,
  credit_score    int NOT NULL DEFAULT 100,
  deposit         bigint NOT NULL DEFAULT 0,
  commission_rate numeric(6,4) NOT NULL DEFAULT 0.02,
  status          text NOT NULL DEFAULT 'active', -- active / frozen / left
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE buyer_tasks (
  id             bigserial PRIMARY KEY,
  task_no        text UNIQUE NOT NULL,
  order_item_id  bigint NOT NULL REFERENCES order_items(id),
  buyer_id       bigint REFERENCES buyers(id),
  channel_id     bigint REFERENCES purchase_channels(id),  -- 指定采购渠道
  mode           dispatch_mode NOT NULL,
  status         task_status NOT NULL DEFAULT 'waiting_dispatch',
  budget         bigint NOT NULL,                -- 可支付上限（含税）
  commission     bigint NOT NULL DEFAULT 0,
  deadline       timestamptz,
  accepted_at    timestamptz,
  arrived_at     timestamptz,
  arrived_lat    numeric(9,6),
  arrived_lng    numeric(9,6),
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE task_events (
  id         bigserial PRIMARY KEY,
  task_id    bigint NOT NULL REFERENCES buyer_tasks(id),
  from_status task_status,
  to_status  task_status NOT NULL,
  actor_type text NOT NULL,
  actor_id   bigint,
  note       text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE virtual_cards (
  id           bigserial PRIMARY KEY,
  task_id      bigint NOT NULL REFERENCES buyer_tasks(id),
  provider     text NOT NULL,
  external_id  text,
  last4        char(4),
  limit_amount bigint NOT NULL,
  expires_at   timestamptz NOT NULL,
  status       text NOT NULL DEFAULT 'active'  -- active / used / expired / cancelled
);

CREATE TABLE rpa_jobs (
  id            bigserial PRIMARY KEY,
  order_item_id bigint NOT NULL REFERENCES order_items(id),
  brand_id      bigint NOT NULL REFERENCES brands(id),
  status        text NOT NULL DEFAULT 'queued', -- queued / running / succeeded / failed / manual
  attempts      int NOT NULL DEFAULT 0,
  brand_order_no text,
  error         text,
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- 采购凭证（退税单据链起点）
CREATE TABLE purchase_records (
  id               bigserial PRIMARY KEY,
  order_item_id    bigint NOT NULL REFERENCES order_items(id),
  task_id          bigint REFERENCES buyer_tasks(id),
  rpa_job_id       bigint REFERENCES rpa_jobs(id),
  channel_id       bigint REFERENCES purchase_channels(id),
  store_name       text NOT NULL,
  paid_amount      bigint NOT NULL,             -- 实付含税
  consumption_tax  bigint NOT NULL,             -- 实付中的消费税
  discount_rate    numeric(6,4) NOT NULL DEFAULT 0,
  invoice_reg_no   text,                        -- 适格请求书登记号 T+13 位
  receipt_images   text[] NOT NULL DEFAULT '{}',
  ocr_result       jsonb,
  verified         boolean NOT NULL DEFAULT false,
  verified_by      bigint REFERENCES admin_users(id),
  purchased_at     timestamptz NOT NULL
);

-- ========== 仓储物流 ==========
CREATE TABLE warehouses (
  id       bigserial PRIMARY KEY,
  code     text UNIQUE NOT NULL,                -- JP-TYO / HK-01
  name     text NOT NULL,
  country  char(2) NOT NULL,
  operator text                                 -- self / 外包商名称
);

CREATE TABLE inbounds (
  id                 bigserial PRIMARY KEY,
  purchase_record_id bigint NOT NULL REFERENCES purchase_records(id),
  warehouse_id       bigint NOT NULL REFERENCES warehouses(id),
  barcode            text UNIQUE NOT NULL,
  qc_status          text NOT NULL DEFAULT 'pending', -- pending / passed / failed
  qc_note            text,
  photos             text[] NOT NULL DEFAULT '{}',
  received_by        bigint REFERENCES admin_users(id),
  received_at        timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE shipments (
  id                    bigserial PRIMARY KEY,
  order_id              bigint REFERENCES orders(id),     -- 批发合箱可为空，用 shipment_items 关联
  route                 ship_route NOT NULL,
  from_warehouse_id     bigint NOT NULL REFERENCES warehouses(id),
  carrier               text NOT NULL,                    -- EMS / DHL / ...
  tracking_no           text,
  exporter_name         text NOT NULL,                    -- 必须是本公司
  export_declaration_no text,                             -- 输出许可书编号
  export_doc_files      text[] NOT NULL DEFAULT '{}',
  declared_value        bigint,
  insured               boolean NOT NULL DEFAULT false,
  shipped_at            timestamptz,
  delivered_at          timestamptz
);

CREATE TABLE shipment_items (
  shipment_id bigint NOT NULL REFERENCES shipments(id),
  inbound_id  bigint NOT NULL REFERENCES inbounds(id),
  PRIMARY KEY (shipment_id, inbound_id)
);

-- ========== 财务 ==========
-- 退税台账：一条采购凭证对应一条，单据齐全才可申报
CREATE TABLE tax_ledger (
  id                 bigserial PRIMARY KEY,
  purchase_record_id bigint UNIQUE NOT NULL REFERENCES purchase_records(id),
  shipment_id        bigint REFERENCES shipments(id),
  tax_amount         bigint NOT NULL,
  period             char(7),                   -- 申报期 YYYY-MM
  status             tax_status NOT NULL DEFAULT 'pending_docs',
  missing_docs       text[] NOT NULL DEFAULT '{}', -- receipt / inbound / export / tracking
  filed_at           date,
  refunded_at        date
);

CREATE TABLE settlements (
  id          bigserial PRIMARY KEY,
  kind        text NOT NULL,                    -- buyer_commission / wholesale_statement / refund
  party_type  text NOT NULL,                    -- buyer / customer
  party_id    bigint NOT NULL,
  period_from date,
  period_to   date,
  amount_jpy  bigint NOT NULL,
  status      text NOT NULL DEFAULT 'draft',    -- draft / confirmed / paid
  detail      jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- ========== 索引 ==========
CREATE INDEX ON products (brand_id);
CREATE INDEX ON skus (product_id);
CREATE INDEX ON orders (customer_id, created_at DESC);
CREATE INDEX ON orders (status);
CREATE INDEX ON order_items (order_id);
CREATE INDEX ON buyer_tasks (status, deadline);
CREATE INDEX ON buyer_tasks (buyer_id, status);
CREATE INDEX ON purchase_records (order_item_id);
CREATE INDEX ON tax_ledger (period, status);
CREATE INDEX ON audit_logs (entity, entity_id);
