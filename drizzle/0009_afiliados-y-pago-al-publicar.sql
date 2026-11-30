CREATE TABLE "afiliados" (
	"id" varchar(24) PRIMARY KEY NOT NULL,
	"codigo" text NOT NULL,
	"nombre" text NOT NULL,
	"email" text,
	"telefono" text,
	"tipo" text DEFAULT 'PORCENTAJE' NOT NULL,
	"valor" integer NOT NULL,
	"meses" integer DEFAULT 0 NOT NULL,
	"activo" boolean DEFAULT true NOT NULL,
	"notas" text,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	"actualizado_en" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "comisiones" (
	"id" varchar(24) PRIMARY KEY NOT NULL,
	"afiliado_id" varchar(24) NOT NULL,
	"org_id" varchar(24),
	"cuenta" text NOT NULL,
	"factura_id" text NOT NULL,
	"base_centimos" integer NOT NULL,
	"comision_centimos" integer NOT NULL,
	"estado" text DEFAULT 'PENDIENTE' NOT NULL,
	"pagada_en" timestamp with time zone,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "prueba_usada_en" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "suscripcion_estado" text;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "afiliado_id" varchar(24);--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "afiliado_codigo" text;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "afiliado_desde" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "comisiones" ADD CONSTRAINT "comisiones_afiliado_id_afiliados_id_fk" FOREIGN KEY ("afiliado_id") REFERENCES "public"."afiliados"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comisiones" ADD CONSTRAINT "comisiones_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "afiliados_codigo_idx" ON "afiliados" USING btree ("codigo");--> statement-breakpoint
CREATE UNIQUE INDEX "comisiones_factura_idx" ON "comisiones" USING btree ("factura_id");--> statement-breakpoint
CREATE INDEX "comisiones_afiliado_idx" ON "comisiones" USING btree ("afiliado_id","estado");