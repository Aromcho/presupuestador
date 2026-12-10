ALTER TYPE "public"."quote_mode" ADD VALUE 'INFORME';--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "body" text;