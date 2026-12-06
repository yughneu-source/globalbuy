CREATE TYPE "public"."buyer_level" AS ENUM('novice', 'regular', 'senior');--> statement-breakpoint
CREATE TYPE "public"."customer_type" AS ENUM('retail', 'wholesale', 'overseas');--> statement-breakpoint
CREATE TYPE "public"."dispatch_mode" AS ENUM('grab', 'assign', 'directed');--> statement-breakpoint
CREATE TYPE "public"."item_status" AS ENUM('pending', 'purchasing', 'purchased', 'inbound', 'shipped', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."order_status" AS ENUM('quoting', 'pending_payment', 'paid', 'purchasing', 'purchased', 'inbound', 'shipped', 'delivered', 'completed', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."procurement_type" AS ENUM('A', 'B', 'C');--> statement-breakpoint
CREATE TYPE "public"."ship_route" AS ENUM('jp_direct', 'cbec', 'hk_transit');--> statement-breakpoint
CREATE TYPE "public"."task_status" AS ENUM('waiting_dispatch', 'accepted', 'arrived', 'paid_unverified', 'verified', 'delivered', 'timeout', 'failed', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."tax_status" AS ENUM('pending_docs', 'ready', 'filed', 'refunded', 'rejected');--> statement-breakpoint
CREATE TABLE "audit_logs" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"actor_type" text NOT NULL,
	"actor_id" bigint,
	"entity" text NOT NULL,
	"entity_id" bigint NOT NULL,
	"action" text NOT NULL,
	"detail" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "brands" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"name_zh" text NOT NULL,
	"name_en" text NOT NULL,
	"category" text NOT NULL,
	"site_url" text,
	"site_type" text,
	"online_purchasable" text,
	"default_procurement" "procurement_type" DEFAULT 'B' NOT NULL,
	"limit_note" text,
	"logistics_note" text,
	"active" boolean DEFAULT true NOT NULL,
	"notes" text,
	CONSTRAINT "brands_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "buyer_tasks" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"task_no" text NOT NULL,
	"order_item_id" bigint NOT NULL,
	"buyer_id" bigint,
	"channel_id" bigint,
	"mode" "dispatch_mode" NOT NULL,
	"status" "task_status" DEFAULT 'waiting_dispatch' NOT NULL,
	"budget" bigint NOT NULL,
	"commission" bigint DEFAULT 0 NOT NULL,
	"deadline" timestamp with time zone,
	"accepted_at" timestamp with time zone,
	"arrived_at" timestamp with time zone,
	"arrived_lat" numeric(9, 6),
	"arrived_lng" numeric(9, 6),
	"fail_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "buyer_tasks_task_no_unique" UNIQUE("task_no")
);
--> statement-breakpoint
CREATE TABLE "buyers" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"phone" text NOT NULL,
	"line_id" text,
	"city" text NOT NULL,
	"areas" text[] DEFAULT '{}' NOT NULL,
	"brand_ids" bigint[] DEFAULT '{}' NOT NULL,
	"level" "buyer_level" DEFAULT 'novice' NOT NULL,
	"per_order_limit" bigint DEFAULT 300000 NOT NULL,
	"credit_score" integer DEFAULT 100 NOT NULL,
	"deposit" bigint DEFAULT 0 NOT NULL,
	"commission_rate" numeric(6,4) DEFAULT 0.02 NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "channel_brand_discounts" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"channel_id" bigint NOT NULL,
	"brand_id" bigint NOT NULL,
	"discount_rate" numeric(6,4) DEFAULT 0 NOT NULL,
	"excluded" boolean DEFAULT false NOT NULL,
	"valid_from" date,
	"valid_to" date
);
--> statement-breakpoint
CREATE TABLE "customer_addresses" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"customer_id" bigint NOT NULL,
	"country" char(2) NOT NULL,
	"recipient" text NOT NULL,
	"phone" text NOT NULL,
	"address" text NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "customers" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"type" "customer_type" NOT NULL,
	"level" text DEFAULT 'normal' NOT NULL,
	"name" text NOT NULL,
	"company_name" text,
	"phone" text,
	"email" text,
	"currency" char(3) DEFAULT 'CNY' NOT NULL,
	"kyc_status" text DEFAULT 'none' NOT NULL,
	"credit_limit" bigint DEFAULT 0 NOT NULL,
	"deposit" bigint DEFAULT 0 NOT NULL,
	"source" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "fx_rates" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"currency" char(3) NOT NULL,
	"jpy_per_unit" numeric(12,6) NOT NULL,
	"markup" numeric(6,4) DEFAULT 0 NOT NULL,
	"effective_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "inbounds" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"purchase_record_id" bigint NOT NULL,
	"warehouse_id" bigint NOT NULL,
	"barcode" text NOT NULL,
	"qc_status" text DEFAULT 'passed' NOT NULL,
	"qc_note" text,
	"photos" text[] DEFAULT '{}' NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inbounds_purchase_record_id_unique" UNIQUE("purchase_record_id"),
	CONSTRAINT "inbounds_barcode_unique" UNIQUE("barcode")
);
--> statement-breakpoint
CREATE TABLE "order_items" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"order_id" bigint NOT NULL,
	"sku_id" bigint,
	"brand_id" bigint NOT NULL,
	"description" text NOT NULL,
	"qty" integer DEFAULT 1 NOT NULL,
	"list_price" bigint NOT NULL,
	"price_factor" numeric(6,4) NOT NULL,
	"unit_price" bigint NOT NULL,
	"procurement" "procurement_type" NOT NULL,
	"est_margin" numeric(6,4),
	"margin_warning" boolean DEFAULT false NOT NULL,
	"status" "item_status" DEFAULT 'pending' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "orders" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"order_no" text NOT NULL,
	"customer_id" bigint NOT NULL,
	"channel" text NOT NULL,
	"status" "order_status" DEFAULT 'quoting' NOT NULL,
	"currency" char(3) NOT NULL,
	"fx_rate" numeric(12,6),
	"goods_amount" bigint DEFAULT 0 NOT NULL,
	"shipping_fee" bigint DEFAULT 0 NOT NULL,
	"paid_jpy" bigint DEFAULT 0 NOT NULL,
	"pay_mode" text DEFAULT 'full' NOT NULL,
	"route" "ship_route",
	"address_id" bigint,
	"needs_review" boolean DEFAULT false NOT NULL,
	"remark" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "orders_order_no_unique" UNIQUE("order_no")
);
--> statement-breakpoint
CREATE TABLE "payments" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"order_id" bigint NOT NULL,
	"method" text NOT NULL,
	"currency" char(3) NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"amount_jpy" bigint NOT NULL,
	"purpose" text DEFAULT 'goods' NOT NULL,
	"external_id" text,
	"paid_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "price_rules" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"brand_id" bigint,
	"product_id" bigint,
	"sku_id" bigint,
	"customer_type" "customer_type" NOT NULL,
	"customer_level" text,
	"price_factor" numeric(6,4) NOT NULL,
	"scarcity_premium" bigint DEFAULT 0 NOT NULL,
	"min_margin" numeric(6,4),
	"valid_from" date,
	"valid_to" date
);
--> statement-breakpoint
CREATE TABLE "products" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"brand_id" bigint NOT NULL,
	"series" text,
	"model_no" text,
	"name" text NOT NULL,
	"category" text,
	"material" text,
	"images" text[] DEFAULT '{}' NOT NULL,
	"source_url" text,
	"procurement" "procurement_type",
	"scarcity" smallint DEFAULT 0 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "purchase_channels" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"city" text,
	"address" text,
	"conditions" text,
	"active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE "purchase_records" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"order_item_id" bigint NOT NULL,
	"task_id" bigint,
	"channel_id" bigint,
	"store_name" text NOT NULL,
	"paid_amount" bigint NOT NULL,
	"consumption_tax" bigint NOT NULL,
	"invoice_reg_no" text,
	"receipt_images" text[] DEFAULT '{}' NOT NULL,
	"ocr_result" jsonb,
	"flags" text[] DEFAULT '{}' NOT NULL,
	"verified" boolean DEFAULT false NOT NULL,
	"verified_at" timestamp with time zone,
	"purchased_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "shipment_items" (
	"shipment_id" bigint NOT NULL,
	"inbound_id" bigint NOT NULL,
	CONSTRAINT "shipment_items_shipment_id_inbound_id_pk" PRIMARY KEY("shipment_id","inbound_id"),
	CONSTRAINT "shipment_items_inbound_id_unique" UNIQUE("inbound_id")
);
--> statement-breakpoint
CREATE TABLE "shipments" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"shipment_no" text NOT NULL,
	"route" "ship_route" NOT NULL,
	"from_warehouse_id" bigint NOT NULL,
	"carrier" text NOT NULL,
	"tracking_no" text,
	"exporter_name" text NOT NULL,
	"export_declaration_no" text,
	"export_doc_files" text[] DEFAULT '{}' NOT NULL,
	"declared_value" bigint,
	"insured" boolean DEFAULT false NOT NULL,
	"shipped_at" timestamp with time zone DEFAULT now() NOT NULL,
	"delivered_at" timestamp with time zone,
	CONSTRAINT "shipments_shipment_no_unique" UNIQUE("shipment_no")
);
--> statement-breakpoint
CREATE TABLE "sku_price_history" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"sku_id" bigint NOT NULL,
	"list_price" bigint NOT NULL,
	"source" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "skus" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"product_id" bigint NOT NULL,
	"color" text,
	"size" text,
	"sku_code" text,
	"list_price" bigint,
	"stock_status" text DEFAULT 'unknown' NOT NULL,
	"last_checked_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "task_events" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"task_id" bigint NOT NULL,
	"from_status" "task_status",
	"to_status" "task_status" NOT NULL,
	"actor_type" text NOT NULL,
	"actor_id" bigint,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tax_ledger" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"purchase_record_id" bigint NOT NULL,
	"shipment_id" bigint,
	"tax_amount" bigint NOT NULL,
	"period" char(7),
	"status" "tax_status" DEFAULT 'pending_docs' NOT NULL,
	"missing_docs" text[] DEFAULT '{}' NOT NULL,
	"filed_at" date,
	"refunded_at" date,
	CONSTRAINT "tax_ledger_purchase_record_id_unique" UNIQUE("purchase_record_id")
);
--> statement-breakpoint
CREATE TABLE "warehouses" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"country" char(2) NOT NULL,
	CONSTRAINT "warehouses_code_unique" UNIQUE("code")
);
--> statement-breakpoint
ALTER TABLE "buyer_tasks" ADD CONSTRAINT "buyer_tasks_order_item_id_order_items_id_fk" FOREIGN KEY ("order_item_id") REFERENCES "public"."order_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "buyer_tasks" ADD CONSTRAINT "buyer_tasks_buyer_id_buyers_id_fk" FOREIGN KEY ("buyer_id") REFERENCES "public"."buyers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "buyer_tasks" ADD CONSTRAINT "buyer_tasks_channel_id_purchase_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."purchase_channels"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_brand_discounts" ADD CONSTRAINT "channel_brand_discounts_channel_id_purchase_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."purchase_channels"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_brand_discounts" ADD CONSTRAINT "channel_brand_discounts_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_addresses" ADD CONSTRAINT "customer_addresses_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbounds" ADD CONSTRAINT "inbounds_purchase_record_id_purchase_records_id_fk" FOREIGN KEY ("purchase_record_id") REFERENCES "public"."purchase_records"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbounds" ADD CONSTRAINT "inbounds_warehouse_id_warehouses_id_fk" FOREIGN KEY ("warehouse_id") REFERENCES "public"."warehouses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_sku_id_skus_id_fk" FOREIGN KEY ("sku_id") REFERENCES "public"."skus"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_address_id_customer_addresses_id_fk" FOREIGN KEY ("address_id") REFERENCES "public"."customer_addresses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_rules" ADD CONSTRAINT "price_rules_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_rules" ADD CONSTRAINT "price_rules_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_rules" ADD CONSTRAINT "price_rules_sku_id_skus_id_fk" FOREIGN KEY ("sku_id") REFERENCES "public"."skus"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_records" ADD CONSTRAINT "purchase_records_order_item_id_order_items_id_fk" FOREIGN KEY ("order_item_id") REFERENCES "public"."order_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_records" ADD CONSTRAINT "purchase_records_task_id_buyer_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."buyer_tasks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_records" ADD CONSTRAINT "purchase_records_channel_id_purchase_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."purchase_channels"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shipment_items" ADD CONSTRAINT "shipment_items_shipment_id_shipments_id_fk" FOREIGN KEY ("shipment_id") REFERENCES "public"."shipments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shipment_items" ADD CONSTRAINT "shipment_items_inbound_id_inbounds_id_fk" FOREIGN KEY ("inbound_id") REFERENCES "public"."inbounds"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_from_warehouse_id_warehouses_id_fk" FOREIGN KEY ("from_warehouse_id") REFERENCES "public"."warehouses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sku_price_history" ADD CONSTRAINT "sku_price_history_sku_id_skus_id_fk" FOREIGN KEY ("sku_id") REFERENCES "public"."skus"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skus" ADD CONSTRAINT "skus_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_events" ADD CONSTRAINT "task_events_task_id_buyer_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."buyer_tasks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_ledger" ADD CONSTRAINT "tax_ledger_purchase_record_id_purchase_records_id_fk" FOREIGN KEY ("purchase_record_id") REFERENCES "public"."purchase_records"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_ledger" ADD CONSTRAINT "tax_ledger_shipment_id_shipments_id_fk" FOREIGN KEY ("shipment_id") REFERENCES "public"."shipments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_logs_entity_entity_id_index" ON "audit_logs" USING btree ("entity","entity_id");--> statement-breakpoint
CREATE INDEX "buyer_tasks_status_deadline_index" ON "buyer_tasks" USING btree ("status","deadline");--> statement-breakpoint
CREATE INDEX "buyer_tasks_buyer_id_status_index" ON "buyer_tasks" USING btree ("buyer_id","status");--> statement-breakpoint
CREATE INDEX "channel_brand_discounts_brand_id_index" ON "channel_brand_discounts" USING btree ("brand_id");--> statement-breakpoint
CREATE INDEX "order_items_order_id_index" ON "order_items" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "orders_customer_id_index" ON "orders" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "orders_status_index" ON "orders" USING btree ("status");--> statement-breakpoint
CREATE INDEX "products_brand_id_index" ON "products" USING btree ("brand_id");--> statement-breakpoint
CREATE UNIQUE INDEX "products_brand_id_model_no_index" ON "products" USING btree ("brand_id","model_no");--> statement-breakpoint
CREATE INDEX "purchase_records_order_item_id_index" ON "purchase_records" USING btree ("order_item_id");--> statement-breakpoint
CREATE INDEX "skus_product_id_index" ON "skus" USING btree ("product_id");--> statement-breakpoint
CREATE INDEX "tax_ledger_period_status_index" ON "tax_ledger" USING btree ("period","status");