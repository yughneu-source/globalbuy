CREATE TYPE "public"."demand_status" AS ENUM('open', 'quoted', 'waiting', 'ordered', 'closed');--> statement-breakpoint
CREATE TYPE "public"."settlement_kind" AS ENUM('buyer_commission', 'wholesale_statement');--> statement-breakpoint
CREATE TYPE "public"."settlement_status" AS ENUM('draft', 'confirmed', 'partially_paid', 'paid');--> statement-breakpoint
CREATE TABLE "demand_requests" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"request_no" text NOT NULL,
	"customer_id" bigint NOT NULL,
	"brand_id" bigint,
	"description" text NOT NULL,
	"images" text[] DEFAULT '{}' NOT NULL,
	"links" text[] DEFAULT '{}' NOT NULL,
	"qty" integer DEFAULT 1 NOT NULL,
	"max_price" bigint,
	"status" "demand_status" DEFAULT 'open' NOT NULL,
	"assignee_id" bigint,
	"sku_id" bigint,
	"list_price" bigint,
	"unit_price" bigint,
	"price_factor" numeric(6,4),
	"procurement" "procurement_type",
	"est_margin" numeric(6,4),
	"quote_note" text,
	"quoted_at" timestamp with time zone,
	"order_id" bigint,
	"close_reason" text,
	"created_by" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "demand_requests_request_no_unique" UNIQUE("request_no")
);
--> statement-breakpoint
CREATE TABLE "settlement_lines" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"settlement_id" bigint NOT NULL,
	"line_type" text NOT NULL,
	"task_id" bigint,
	"order_id" bigint,
	"description" text NOT NULL,
	"amount" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "settlement_lines_task_id_unique" UNIQUE("task_id"),
	CONSTRAINT "settlement_lines_order_id_unique" UNIQUE("order_id")
);
--> statement-breakpoint
CREATE TABLE "settlement_payments" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"settlement_id" bigint NOT NULL,
	"amount" bigint NOT NULL,
	"method" text NOT NULL,
	"reference" text,
	"paid_at" timestamp with time zone NOT NULL,
	"allocation" jsonb,
	"created_by" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "settlements" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"settlement_no" text NOT NULL,
	"kind" "settlement_kind" NOT NULL,
	"buyer_id" bigint,
	"customer_id" bigint,
	"period_from" date NOT NULL,
	"period_to" date NOT NULL,
	"amount" bigint DEFAULT 0 NOT NULL,
	"paid_amount" bigint DEFAULT 0 NOT NULL,
	"status" "settlement_status" DEFAULT 'draft' NOT NULL,
	"note" text,
	"created_by" bigint,
	"confirmed_by" bigint,
	"confirmed_at" timestamp with time zone,
	"paid_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "settlements_settlement_no_unique" UNIQUE("settlement_no")
);
--> statement-breakpoint
ALTER TABLE "order_items" ADD COLUMN "demand_id" bigint;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "shipping_paid_jpy" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "demand_requests" ADD CONSTRAINT "demand_requests_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "demand_requests" ADD CONSTRAINT "demand_requests_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "demand_requests" ADD CONSTRAINT "demand_requests_assignee_id_admin_users_id_fk" FOREIGN KEY ("assignee_id") REFERENCES "public"."admin_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "demand_requests" ADD CONSTRAINT "demand_requests_sku_id_skus_id_fk" FOREIGN KEY ("sku_id") REFERENCES "public"."skus"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "demand_requests" ADD CONSTRAINT "demand_requests_created_by_admin_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."admin_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "settlement_lines" ADD CONSTRAINT "settlement_lines_settlement_id_settlements_id_fk" FOREIGN KEY ("settlement_id") REFERENCES "public"."settlements"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "settlement_lines" ADD CONSTRAINT "settlement_lines_task_id_buyer_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."buyer_tasks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "settlement_lines" ADD CONSTRAINT "settlement_lines_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "settlement_payments" ADD CONSTRAINT "settlement_payments_settlement_id_settlements_id_fk" FOREIGN KEY ("settlement_id") REFERENCES "public"."settlements"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "settlement_payments" ADD CONSTRAINT "settlement_payments_created_by_admin_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."admin_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "settlements" ADD CONSTRAINT "settlements_buyer_id_buyers_id_fk" FOREIGN KEY ("buyer_id") REFERENCES "public"."buyers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "settlements" ADD CONSTRAINT "settlements_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "settlements" ADD CONSTRAINT "settlements_created_by_admin_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."admin_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "settlements" ADD CONSTRAINT "settlements_confirmed_by_admin_users_id_fk" FOREIGN KEY ("confirmed_by") REFERENCES "public"."admin_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "demand_requests_status_index" ON "demand_requests" USING btree ("status");--> statement-breakpoint
CREATE INDEX "demand_requests_customer_id_index" ON "demand_requests" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "settlement_lines_settlement_id_index" ON "settlement_lines" USING btree ("settlement_id");--> statement-breakpoint
CREATE INDEX "settlements_kind_status_index" ON "settlements" USING btree ("kind","status");--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_demand_id_demand_requests_id_fk" FOREIGN KEY ("demand_id") REFERENCES "public"."demand_requests"("id") ON DELETE no action ON UPDATE no action;