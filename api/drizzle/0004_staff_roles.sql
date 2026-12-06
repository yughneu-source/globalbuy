ALTER TABLE "admin_users" ADD COLUMN "roles" "admin_role"[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "owner_id" bigint;--> statement-breakpoint
ALTER TABLE "purchase_records" ADD COLUMN "registered_by" bigint;--> statement-breakpoint
ALTER TABLE "purchase_records" ADD COLUMN "verified_by" bigint;--> statement-breakpoint
ALTER TABLE "customers" ADD CONSTRAINT "customers_owner_id_admin_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."admin_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_records" ADD CONSTRAINT "purchase_records_registered_by_admin_users_id_fk" FOREIGN KEY ("registered_by") REFERENCES "public"."admin_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_records" ADD CONSTRAINT "purchase_records_verified_by_admin_users_id_fk" FOREIGN KEY ("verified_by") REFERENCES "public"."admin_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
UPDATE "admin_users" SET "roles" = ARRAY["role"];