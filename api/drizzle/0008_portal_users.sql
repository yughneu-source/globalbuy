CREATE TYPE "public"."portal_role" AS ENUM('owner', 'orderer', 'finance');--> statement-breakpoint
CREATE TABLE "portal_users" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"customer_id" bigint NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"password_hash" text NOT NULL,
	"role" "portal_role" DEFAULT 'orderer' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"failed_logins" integer DEFAULT 0 NOT NULL,
	"locked_until" timestamp with time zone,
	"last_login_at" timestamp with time zone,
	"token_version" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "portal_users_email_unique" UNIQUE("email")
);
--> statement-breakpoint
-- 现有商城账号转为各客户的主账号（旧令牌类型不同，迁移后需要重新登录）
INSERT INTO "portal_users" ("customer_id", "name", "email", "password_hash", "role", "active", "last_login_at", "created_at")
SELECT "id", "name", "portal_email", "portal_password_hash", 'owner', "portal_active", "portal_last_login_at", "created_at"
FROM "customers" WHERE "portal_email" IS NOT NULL AND "portal_password_hash" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "customers" DROP CONSTRAINT "customers_portal_email_unique";--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "placed_by" bigint;--> statement-breakpoint
ALTER TABLE "portal_users" ADD CONSTRAINT "portal_users_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "portal_users_customer_idx" ON "portal_users" USING btree ("customer_id");--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_placed_by_portal_users_id_fk" FOREIGN KEY ("placed_by") REFERENCES "public"."portal_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customers" DROP COLUMN "portal_email";--> statement-breakpoint
ALTER TABLE "customers" DROP COLUMN "portal_password_hash";--> statement-breakpoint
ALTER TABLE "customers" DROP COLUMN "portal_active";--> statement-breakpoint
ALTER TABLE "customers" DROP COLUMN "portal_failed_logins";--> statement-breakpoint
ALTER TABLE "customers" DROP COLUMN "portal_locked_until";--> statement-breakpoint
ALTER TABLE "customers" DROP COLUMN "portal_last_login_at";--> statement-breakpoint
ALTER TABLE "customers" DROP COLUMN "token_version";