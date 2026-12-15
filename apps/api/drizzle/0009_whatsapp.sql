CREATE TYPE "public"."wa_direccion" AS ENUM('IN', 'OUT');--> statement-breakpoint
ALTER TYPE "public"."caso_origen" ADD VALUE 'WHATSAPP';--> statement-breakpoint
CREATE TABLE "whatsapp_mensajes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"wamid" text NOT NULL,
	"direccion" "wa_direccion" NOT NULL,
	"telefono" text NOT NULL,
	"nombre_contacto" text,
	"client_id" uuid,
	"caso_id" uuid,
	"tipo" text NOT NULL,
	"texto" text,
	"adjunto_url" text,
	"adjunto_mime" text,
	"responde_a" text,
	"historial" boolean DEFAULT false NOT NULL,
	"enviado_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "whatsapp_mensajes" ADD CONSTRAINT "whatsapp_mensajes_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_mensajes" ADD CONSTRAINT "whatsapp_mensajes_caso_id_casos_id_fk" FOREIGN KEY ("caso_id") REFERENCES "public"."casos"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "whatsapp_mensajes_wamid_idx" ON "whatsapp_mensajes" USING btree ("wamid");--> statement-breakpoint
CREATE INDEX "whatsapp_mensajes_client_idx" ON "whatsapp_mensajes" USING btree ("client_id");--> statement-breakpoint
CREATE INDEX "whatsapp_mensajes_telefono_idx" ON "whatsapp_mensajes" USING btree ("telefono");--> statement-breakpoint
CREATE INDEX "whatsapp_mensajes_enviado_idx" ON "whatsapp_mensajes" USING btree ("enviado_at");