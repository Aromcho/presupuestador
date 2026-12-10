CREATE TYPE "public"."caso_estado" AS ENUM('HACER', 'ESPERA', 'AGENDADO', 'LISTO', 'DESCARTADO');--> statement-breakpoint
CREATE TYPE "public"."caso_origen" AS ENUM('MANUAL', 'PRESUPUESTO', 'IA');--> statement-breakpoint
CREATE TABLE "caso_novedades" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"caso_id" uuid NOT NULL,
	"user_id" uuid,
	"texto" text NOT NULL,
	"manual" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "casos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" uuid,
	"quote_id" uuid,
	"asunto" text NOT NULL,
	"proximo" text,
	"estado" "caso_estado" DEFAULT 'HACER' NOT NULL,
	"fecha" date,
	"urgente" boolean DEFAULT false NOT NULL,
	"asignado_id" uuid,
	"origen" "caso_origen" DEFAULT 'MANUAL' NOT NULL,
	"created_by" uuid,
	"cerrado_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "caso_novedades" ADD CONSTRAINT "caso_novedades_caso_id_casos_id_fk" FOREIGN KEY ("caso_id") REFERENCES "public"."casos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "caso_novedades" ADD CONSTRAINT "caso_novedades_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "casos" ADD CONSTRAINT "casos_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "casos" ADD CONSTRAINT "casos_quote_id_quotes_id_fk" FOREIGN KEY ("quote_id") REFERENCES "public"."quotes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "casos" ADD CONSTRAINT "casos_asignado_id_users_id_fk" FOREIGN KEY ("asignado_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "casos" ADD CONSTRAINT "casos_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "caso_novedades_caso_idx" ON "caso_novedades" USING btree ("caso_id");--> statement-breakpoint
CREATE INDEX "casos_estado_idx" ON "casos" USING btree ("estado");--> statement-breakpoint
CREATE INDEX "casos_client_idx" ON "casos" USING btree ("client_id");--> statement-breakpoint
CREATE INDEX "casos_quote_idx" ON "casos" USING btree ("quote_id");--> statement-breakpoint
CREATE INDEX "casos_fecha_idx" ON "casos" USING btree ("fecha");