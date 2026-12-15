ALTER TABLE "casos" ADD COLUMN "resumen_ia" jsonb;--> statement-breakpoint
ALTER TABLE "casos" ADD COLUMN "resumen_ia_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "whatsapp_mensajes" ADD COLUMN "transcripcion" text;