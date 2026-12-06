CREATE TYPE "public"."credit_request_status" AS ENUM('pending', 'approved', 'rejected', 'cancelled');--> statement-breakpoint
CREATE TABLE "credit_requests" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"customer_id" bigint NOT NULL,
	"current_limit" bigint NOT NULL,
	"requested_limit" bigint NOT NULL,
	"reason" text,
	"status" "credit_request_status" DEFAULT 'pending' NOT NULL,
	"requested_by" bigint NOT NULL,
	"decided_by" bigint,
	"decided_at" timestamp with time zone,
	"decision_note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "buyers" ALTER COLUMN "level" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "buyers" ALTER COLUMN "level" SET DATA TYPE smallint USING (CASE "level"::text WHEN 'senior' THEN 5 WHEN 'regular' THEN 3 ELSE 1 END);--> statement-breakpoint
ALTER TABLE "buyers" ALTER COLUMN "level" SET DEFAULT 1;--> statement-breakpoint
ALTER TABLE "credit_requests" ADD CONSTRAINT "credit_requests_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_requests" ADD CONSTRAINT "credit_requests_requested_by_admin_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."admin_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_requests" ADD CONSTRAINT "credit_requests_decided_by_admin_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."admin_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "credit_requests_customer_idx" ON "credit_requests" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "credit_requests_status_idx" ON "credit_requests" USING btree ("status");--> statement-breakpoint
ALTER TABLE "buyers" ADD CONSTRAINT "buyers_level_range" CHECK ("buyers"."level" between 1 and 5);