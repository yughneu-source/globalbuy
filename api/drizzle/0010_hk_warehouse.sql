ALTER TABLE "shipment_items" DROP CONSTRAINT "shipment_items_inbound_id_unique";--> statement-breakpoint
ALTER TABLE "admin_users" ADD COLUMN "warehouse_id" bigint;--> statement-breakpoint
ALTER TABLE "shipments" ADD COLUMN "is_export" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "shipments" ADD COLUMN "to_warehouse_id" bigint;--> statement-breakpoint
ALTER TABLE "shipments" ADD COLUMN "received_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "shipments" ADD COLUMN "received_by" bigint;--> statement-breakpoint
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_to_warehouse_id_warehouses_id_fk" FOREIGN KEY ("to_warehouse_id") REFERENCES "public"."warehouses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_received_by_admin_users_id_fk" FOREIGN KEY ("received_by") REFERENCES "public"."admin_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "shipment_items_inbound_idx" ON "shipment_items" USING btree ("inbound_id");--> statement-breakpoint
ALTER TABLE "admin_users" ADD CONSTRAINT "admin_users_warehouse_id_warehouses_id_fk" FOREIGN KEY ("warehouse_id") REFERENCES "public"."warehouses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- 已有的香港中转发货单都是日本出口段
UPDATE "shipments" SET "is_export" = true;