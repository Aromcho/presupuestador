-- Casos de WhatsApp que la IA pasó a «Esperando» pero quedaron con «Responder el WhatsApp» como próximo paso
UPDATE "casos" SET "proximo" = left(coalesce("resumen_ia"->>'proximo', 'Esperar la respuesta'), 300)
WHERE "origen" = 'WHATSAPP' AND "estado" = 'ESPERA' AND "proximo" = 'Responder el WhatsApp';
