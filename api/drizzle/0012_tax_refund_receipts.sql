CREATE TABLE "tax_refund_receipts" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"period" char(7) NOT NULL,
	"amount" bigint NOT NULL,
	"received_at" date NOT NULL,
	"reference" text,
	"note" text,
	"created_by" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tax_refund_receipts_amount_positive" CHECK ("tax_refund_receipts"."amount" > 0)
);
--> statement-breakpoint
ALTER TABLE "tax_refund_receipts" ADD CONSTRAINT "tax_refund_receipts_created_by_admin_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."admin_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tax_refund_receipts_period_index" ON "tax_refund_receipts" USING btree ("period");