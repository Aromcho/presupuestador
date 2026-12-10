-- Plantilla "Informes" (pedido de Leo, 10/12/2026): texto del informe técnico, sin precios.
-- Va en una migración aparte de 0006 porque un valor nuevo de enum no se puede usar en la misma transacción.
INSERT INTO "templates" ("name", "slug", "title", "icon", "mode", "se_incluye", "notes", "sort_order", "active")
SELECT 'Informes', 'informes', 'Informe técnico', 'doc', 'INFORME', '{}'::text[], '{}'::text[], 8, true
WHERE NOT EXISTS (SELECT 1 FROM "templates" WHERE "name" = 'Informes');
