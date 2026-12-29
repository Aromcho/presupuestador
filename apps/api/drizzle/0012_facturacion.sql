CREATE TYPE "public"."factura_estado" AS ENUM('BORRADOR', 'EMITIDA', 'RECHAZADA');--> statement-breakpoint
CREATE TYPE "public"."iva_lado" AS ENUM('VENTA', 'COMPRA');--> statement-breakpoint
CREATE TABLE "factura_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"factura_id" uuid NOT NULL,
	"codigo" text,
	"descripcion" text NOT NULL,
	"cantidad" numeric(12, 3) DEFAULT 1 NOT NULL,
	"unidad" text DEFAULT 'u.' NOT NULL,
	"precio" numeric(14, 2) NOT NULL,
	"con_iva" boolean DEFAULT true NOT NULL,
	"bonificacion_pct" numeric(6, 2) DEFAULT 0 NOT NULL,
	"alicuota_id" integer DEFAULT 5 NOT NULL,
	"neto" numeric(14, 2) NOT NULL,
	"iva" numeric(14, 2) NOT NULL,
	"total" numeric(14, 2) NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "facturas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tipo" integer NOT NULL,
	"punto_venta" integer NOT NULL,
	"numero" integer,
	"fecha" date NOT NULL,
	"concepto" integer DEFAULT 1 NOT NULL,
	"serv_desde" date,
	"serv_hasta" date,
	"vto_pago" date,
	"client_id" uuid,
	"quote_id" uuid,
	"user_id" uuid,
	"receptor_nombre" text NOT NULL,
	"receptor_doc_tipo" integer DEFAULT 99 NOT NULL,
	"receptor_doc_nro" text DEFAULT '0' NOT NULL,
	"receptor_condicion_iva" integer DEFAULT 5 NOT NULL,
	"receptor_domicilio" text,
	"condicion_venta" text,
	"observaciones" text,
	"neto_gravado" numeric(14, 2) DEFAULT 0 NOT NULL,
	"no_gravado" numeric(14, 2) DEFAULT 0 NOT NULL,
	"exento" numeric(14, 2) DEFAULT 0 NOT NULL,
	"iva" numeric(14, 2) DEFAULT 0 NOT NULL,
	"tributos" numeric(14, 2) DEFAULT 0 NOT NULL,
	"total" numeric(14, 2) DEFAULT 0 NOT NULL,
	"iva_detalle" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"moneda" text DEFAULT 'PES' NOT NULL,
	"cotizacion" numeric(14, 6) DEFAULT 1 NOT NULL,
	"asociada_id" uuid,
	"estado" "factura_estado" DEFAULT 'BORRADOR' NOT NULL,
	"cae" text,
	"cae_vto" date,
	"arca" jsonb,
	"entorno" text DEFAULT 'produccion' NOT NULL,
	"emitida_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "iva_comprobantes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"lado" "iva_lado" NOT NULL,
	"periodo" text NOT NULL,
	"fecha" date NOT NULL,
	"tipo" integer,
	"tipo_texto" text NOT NULL,
	"punto_venta" integer DEFAULT 0 NOT NULL,
	"numero" integer DEFAULT 0 NOT NULL,
	"cuit" text DEFAULT '' NOT NULL,
	"nombre" text DEFAULT '' NOT NULL,
	"cae" text,
	"clave" text NOT NULL,
	"neto_gravado" numeric(14, 2) DEFAULT 0 NOT NULL,
	"no_gravado" numeric(14, 2) DEFAULT 0 NOT NULL,
	"exento" numeric(14, 2) DEFAULT 0 NOT NULL,
	"iva" numeric(14, 2) DEFAULT 0 NOT NULL,
	"otros_tributos" numeric(14, 2) DEFAULT 0 NOT NULL,
	"total" numeric(14, 2) DEFAULT 0 NOT NULL,
	"por_alicuota" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"origen" text DEFAULT 'EXCEL' NOT NULL,
	"importacion_id" uuid,
	"factura_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "iva_importaciones" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"lado" "iva_lado" NOT NULL,
	"archivo" text NOT NULL,
	"nuevos" integer DEFAULT 0 NOT NULL,
	"actualizados" integer DEFAULT 0 NOT NULL,
	"periodos" text[] DEFAULT '{}'::text[] NOT NULL,
	"user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "iva_periodos" (
	"periodo" text PRIMARY KEY NOT NULL,
	"percepciones" numeric(14, 2) DEFAULT 0 NOT NULL,
	"retenciones" numeric(14, 2) DEFAULT 0 NOT NULL,
	"saldo_anterior" numeric(14, 2),
	"notas" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN "doc_tipo" integer;--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN "doc_nro" text;--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN "condicion_iva" integer;--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN "razon_social" text;--> statement-breakpoint
ALTER TABLE "factura_items" ADD CONSTRAINT "factura_items_factura_id_facturas_id_fk" FOREIGN KEY ("factura_id") REFERENCES "public"."facturas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "facturas" ADD CONSTRAINT "facturas_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "facturas" ADD CONSTRAINT "facturas_quote_id_quotes_id_fk" FOREIGN KEY ("quote_id") REFERENCES "public"."quotes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "facturas" ADD CONSTRAINT "facturas_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "iva_comprobantes" ADD CONSTRAINT "iva_comprobantes_factura_id_facturas_id_fk" FOREIGN KEY ("factura_id") REFERENCES "public"."facturas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "iva_importaciones" ADD CONSTRAINT "iva_importaciones_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "facturas_fecha_idx" ON "facturas" USING btree ("fecha");--> statement-breakpoint
CREATE INDEX "facturas_estado_idx" ON "facturas" USING btree ("estado");--> statement-breakpoint
CREATE INDEX "facturas_client_idx" ON "facturas" USING btree ("client_id");--> statement-breakpoint
CREATE INDEX "facturas_quote_idx" ON "facturas" USING btree ("quote_id");--> statement-breakpoint
CREATE UNIQUE INDEX "facturas_numero_unique" ON "facturas" USING btree ("entorno","tipo","punto_venta","numero");--> statement-breakpoint
CREATE INDEX "iva_comprobantes_periodo_idx" ON "iva_comprobantes" USING btree ("periodo","lado");--> statement-breakpoint
CREATE UNIQUE INDEX "iva_comprobantes_unique" ON "iva_comprobantes" USING btree ("lado","clave");