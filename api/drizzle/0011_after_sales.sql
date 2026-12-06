CREATE TYPE "public"."after_sale_status" AS ENUM('open', 'awaiting_return', 'resolved', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."after_sale_type" AS ENUM('qc_issue', 'damaged', 'wrong_item', 'customer_return', 'other');--> statement-breakpoint
CREATE TYPE "public"."refund_status" AS ENUM('pending', 'paid', 'rejected');--> statement-breakpoint
CREATE TABLE "after_sales" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"case_no" text NOT NULL,
	"order_id" bigint NOT NULL,
	"order_item_id" bigint,
	"type" "after_sale_type" NOT NULL,
	"description" text NOT NULL,
	"photos" text[] DEFAULT '{}' NOT NULL,
	"status" "after_sale_status" DEFAULT 'open' NOT NULL,
	"resolution" text,
	"refund_amount" bigint,
	"needs_return" boolean DEFAULT false NOT NULL,
	"returned_at" timestamp with time zone,
	"decision_note" text,
	"tax_note" text,
	"created_by" bigint,
	"decided_by" bigint,
	"decided_at" timestamp with time zone,
	"resolved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "after_sales_case_no_unique" UNIQUE("case_no")
);
--> statement-breakpoint
CREATE TABLE "refunds" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"refund_no" text NOT NULL,
	"order_id" bigint NOT NULL,
	"after_sale_id" bigint,
	"source" text NOT NULL,
	"amount" bigint NOT NULL,
	"reason" text NOT NULL,
	"status" "refund_status" DEFAULT 'pending' NOT NULL,
	"method" text,
	"reference" text,
	"note" text,
	"requested_by" bigint,
	"decided_by" bigint,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "refunds_refund_no_unique" UNIQUE("refund_no"),
	CONSTRAINT "refund_amount_positive" CHECK ("refunds"."amount" > 0)
);
--> statement-breakpoint
ALTER TABLE "inbounds" ADD COLUMN "qc_checklist" jsonb;--> statement-breakpoint
ALTER TABLE "inbounds" ADD COLUMN "qc_resolution" text;--> statement-breakpoint
ALTER TABLE "inbounds" ADD COLUMN "qc_resolved_by" bigint;--> statement-breakpoint
ALTER TABLE "inbounds" ADD COLUMN "qc_resolved_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "after_sales" ADD CONSTRAINT "after_sales_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "after_sales" ADD CONSTRAINT "after_sales_order_item_id_order_items_id_fk" FOREIGN KEY ("order_item_id") REFERENCES "public"."order_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "after_sales" ADD CONSTRAINT "after_sales_created_by_admin_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."admin_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "after_sales" ADD CONSTRAINT "after_sales_decided_by_admin_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."admin_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_after_sale_id_after_sales_id_fk" FOREIGN KEY ("after_sale_id") REFERENCES "public"."after_sales"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_requested_by_admin_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."admin_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_decided_by_admin_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."admin_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "after_sales_status_index" ON "after_sales" USING btree ("status");--> statement-breakpoint
CREATE INDEX "after_sales_order_id_index" ON "after_sales" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "refunds_status_index" ON "refunds" USING btree ("status");--> statement-breakpoint
CREATE INDEX "refunds_order_id_index" ON "refunds" USING btree ("order_id");--> statement-breakpoint
ALTER TABLE "inbounds" ADD CONSTRAINT "inbounds_qc_resolved_by_admin_users_id_fk" FOREIGN KEY ("qc_resolved_by") REFERENCES "public"."admin_users"("id") ON DELETE no action ON UPDATE no action;