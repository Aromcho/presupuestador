# Panel admin · Gesetec Calderas

Panel de administración de Gesetec: presupuestos con la marca en minutos, catálogo, clientes y la sección de marketing y redes, desde la compu o el celular. Lo usan Leo (administrador) y administración (ventas). Va en `presupuestos.gesetecalderas.com`.

El repo (`Aromcho/presupuestador`), la carpeta del VPS (`/root/gesetec-presupuestador`) y el deploy del MCP (`presupuestador`) mantienen el nombre viejo: son nombres técnicos y cambiarlos rompería el deploy.

Sigue la misma línea que Farmacia Amancio Fernández y Brox Padel, con el diseño de gesetecalderas.com (Archivo variable, azul noche, la llama y el rojo para la acción principal).

```
apps/
  api/   NestJS 11 + Drizzle ORM (PostgreSQL) · exceljs · sharp · Swagger en /api/docs
    seed/   fotos de los equipos de los presupuestos reales de Leo
  web/   Next.js 16 (App Router) · Tailwind 4 · TanStack Query · el panel completo
deploy/  PM2, Nginx del subdominio y script para actualizar en el VPS
```

## Cómo levantarlo en Windows (o Mac / Linux)

Necesitás:
- **Node.js 20 o superior**: https://nodejs.org (versión LTS)
- **Docker Desktop**, solo para la base de datos. Si ya tenés PostgreSQL instalado, poné su URL en `DATABASE_URL` de `apps/api/.env`.

En PowerShell, dentro de esta carpeta:

```bash
npm install        # instala todo (la primera vez tarda unos minutos)
npm run setup      # crea los .env, levanta Postgres (puerto 5434), crea las tablas y carga los datos iniciales
npm run dev        # API en http://localhost:4000 y panel en http://localhost:3000
```

| Usuario | Email | Contraseña | Puede |
|---|---|---|---|
| Leo | `leo@gesetecalderas.com` | `Gesetec2026!` | todo: costos, márgenes, listas, dólar y usuarios |
| Administración | `administracion@gesetecalderas.com` | `Ventas2026!` | buscar precios y armar presupuestos (ve el precio final) |

Cambiá las contraseñas desde **Administración → Usuarios** apenas entres, o antes del setup en `apps/api/.env`.

Otros comandos: `npm run build` (compila API y panel), `npm run start` (corre lo compilado), `npm run seed:reset` (vuelve a cargar catálogo, plantillas y notas desde cero, sin tocar usuarios).

## Qué tiene (entrega 1)

**Precios**
- **Listas de precios por firma**: moneda (pesos o dólares), regla (*lista de costo + ganancia*, *lista al público − beneficio* o *precio fijo*) e IVA (incluido o "+ IVA").
- **Dólar oficial Banco Nación (venta)**: se consulta solo cada hora en dolarapi.com y se guarda. Si la fuente falla, queda el último valor. Se puede fijar a mano desde *Administración → Empresa y dólar*.
- **Cálculo del precio final**: equipos, repuestos y materiales salen con IVA incluido; la mano de obra y los servicios, sin IVA ("si requiere factura, se suma el IVA"). En dólares se pasa a pesos con el BNA venta y se redondea (a $1, $100 o $1.000).
- **Actualizar precios por %**: por marca, lista o tipo, con vista previa antes de aplicar.

**Excel**
- **Importar la lista de una firma** (.xlsx o .csv): busca solo las columnas de código, descripción, precio y tipo, muestra qué es nuevo, qué cambia de precio y qué queda igual, y recién ahí aplica. Actualiza por marca + código, así cada lista nueva solo cambia precios.
- **Exportar el catálogo** con la marca, formato de pesos y dólares, filtros y la primera fila fija. Hay una plantilla para descargar.

**Catálogo, plantillas y administración**
- Catálogo con buscador por código, nombre o marca (sin acentos: "peisa 24", "cp30", "r-ntc"), fotos de los equipos y edición para el administrador.
- Plantillas (caldera mural, comparativa, caldera de pie, climatizador de piscina, piso radiante, service y puesta en marcha) con lo que incluye cada venta, y notas con regla (IVA, instalación aparte, validez de 48 hs, forma de pago).
- Administración con la grilla de módulos (`apps/web/src/lib/modulos.ts`), los "Próximamente", usuarios, datos de la empresa y el registro de actividad.

## Marketing y redes

*Administración → Marketing y redes* (solo administradores) muestra el plan de redes y publicidad: el calendario de publicaciones con sus ganchos, guiones, recursos y texto del post; el plan; los pendientes; el inventario de fotos y videos de los álbumes; las series, el hilo y la rutina.

- **Cargar o actualizar el plan:** *Importar Excel del plan* con el .xlsx que tiene las hojas Calendario, Plan, Series, Hilo, Rutina, Recursos y Pendientes (solo Calendario es obligatoria). El contenido no va en el repo, que es público: vive en la base.
- **Estado de cada publicación** (idea, para producir, en edición, programado, publicado) y **nota**: se cambian en el panel. Al volver a importar se actualiza el contenido, pero el estado que se cambió en el panel no se pisa. Lo mismo con los pendientes (resuelto y respuesta).
- **Exportar a Excel:** calendario y pendientes con el estado y las notas del panel.
- Recursos: cada archivo tiene su ID (por ejemplo `A06-012`) y la ruta en la compu de Arom; el ícono copia la ruta.

## WhatsApp → Seguimiento de clientes (YCloud)

El WhatsApp de Gesetec está conectado a YCloud en coexistencia (sigue andando en la app de WhatsApp Business). Cada mensaje llega a `POST /api/webhooks/whatsapp`, se guarda en `whatsapp_mensajes` y mueve el Seguimiento solo:

- **Escribe un cliente** (se lo reconoce por los últimos 8 dígitos del teléfono): queda como novedad en su caso abierto. Si el caso estaba «Esperando respuesta», pasa a «Hay que hacer algo» para hoy. Si no tenía caso abierto, se abre uno («Consulta por WhatsApp»), salvo que se haya cerrado uno en las últimas 24 h.
- **Le responden desde el celular**: queda como novedad. Si el caso solo estaba para «Responder el WhatsApp», pasa a «Esperando respuesta» por 2 días. El saludo automático de WhatsApp Business ("Gracias por comunicarse con Gesetec…") no cuenta como respuesta; si Leo cambia ese texto, ajustar `SALUDO` en `whatsapp.module.ts`.
- Varios mensajes seguidos del mismo lado (30 min) se juntan en una sola novedad.
- **Escribe un número que no es cliente**: un minuto y medio después del último mensaje la IA lee la charla. Si es una consulta o un trabajo, lo carga en Clientes (nombre, teléfono y localidad si la dijo) y abre el caso ya completo. Proveedores, conocidos, saludos y publicidad quedan guardados sin caso, y se vuelven a leer si escriben de nuevo. Si había un cliente cargado sin teléfono con el mismo nombre y apellido, se le completa el teléfono y el mensaje va a su caso. Si la IA falla, el caso se abre igual. Con `WHATSAPP_CASOS_NUEVOS=todos` abre caso siempre y con `no` nunca.
- **Cargar lo que quedó afuera** (administrador): `GET /api/whatsapp/sin-caso?desde=AAAA-MM-DD` lista los números sin cliente que escribieron, y `POST /api/whatsapp/sin-caso` con `{telefono, abrir, clientId?}` los lee con la IA: `abrir:false` muestra qué haría y `abrir:true` abre el caso (con `clientId` lo une a un cliente cargado sin teléfono).
- El historial que manda WhatsApp al conectar (`whatsapp.smb.history`) se guarda sin tocar el Seguimiento.

Variables en `apps/api/.env`: `YCLOUD_WEBHOOK_SECRET` (sin esto el webhook no acepta nada), `YCLOUD_API_KEY` (para bajar audios y fotos), `WHATSAPP_CASOS_NUEVOS`.
En YCloud: Developer → Webhooks → `https://presupuestos.gesetecalderas.com/api/webhooks/whatsapp` con los eventos `whatsapp.inbound_message.received` y `whatsapp.smb.message.echoes` (y `whatsapp.smb.history` si se quiere guardar el historial).
Para el panel: `GET /api/whatsapp/mensajes?clientId=…|casoId=…` y `GET /api/whatsapp/mensajes/:id/adjunto`.

**Resumen y estado automáticos.** Los audios (del cliente y los que se mandan desde el celular) se pasan a texto con el Whisper del servidor (`TRANSCRIPTOR_URL` + `TRANSCRIPTOR_TOKEN`, el mismo `martino-transcriptor`; `GROQ_API_KEY` de respaldo) y entran a la novedad con lo que dicen. Un minuto y medio después del último mensaje, Claude (`ANTHROPIC_API_KEY`, `claude-haiku-5-5` salvo `WA_AI_MODEL`) relee la charla y deja en el caso qué pidió, qué equipo tiene, qué falta y el próximo paso (campo `resumen_ia`, se ve en la ficha). En los casos creados por WhatsApp también actualiza el estado, lo próximo y la fecha juntos cuando la charla da evidencia clara (lo próximo que escribió alguien a mano no se pisa); no cambia un caso cerrado ni marca «Resuelto» o «Se cayó» por falta de respuesta. Si el caso sigue con el asunto «Consulta por WhatsApp», también lo completa; un asunto cargado a mano no se toca. Sin estas claves todo lo demás anda igual y al arrancar queda un aviso en los logs.

## Facturación electrónica (ARCA) e IVA del mes

*Facturación* (menú) emite Factura A, B o C y notas de crédito con CAE de ARCA, desde cero, desde un cliente o desde un presupuesto (botón *Facturar* en el presupuesto). La letra sale sola según la condición del emisor y del cliente. Los precios con IVA incluido se respetan al centavo: el IVA se calcula hacia atrás. El PDF lleva la marca, el QR de ARCA y el CAE; en el celular *Compartir PDF* lo manda directo por WhatsApp. Una factura emitida no se toca: se anula con *Nota de crédito*.

*Facturación → IVA del mes* (administradores) arma la posición de IVA: débito de las ventas, crédito de las compras, percepciones, retenciones y saldo a favor que se arrastra del mes anterior. Las facturas que salen del panel entran solas; lo demás se sube con el Excel o CSV de *Mis Comprobantes* de ARCA (Emitidos para ventas, Recibidos para compras). Antes de guardar muestra qué es nuevo y qué cambia; el mismo archivo dos veces no duplica, y cada carga se puede deshacer. Una compra se puede pasar a otro mes. *Excel para el contador* exporta posición, libro de ventas y de compras. Es un cálculo para tener el número a mano: la declaración jurada la presenta el contador.

**Conectar con ARCA (una sola vez, *Administración → Facturación y ARCA*):**
1. Datos fiscales: CUIT, razón social, condición frente al IVA, ingresos brutos, inicio de actividades y domicilio.
2. *Generar pedido de certificado*: el servidor crea la clave privada (no sale nunca del servidor) y deja bajar el `.csr`.
3. En arca.gob.ar con clave fiscal: *Administración de Certificados Digitales* → alias nuevo → subir el `.csr` → bajar el `.crt` y subirlo en el panel.
4. *Administrador de Relaciones de Clave Fiscal* → nueva relación → *Facturación Electrónica* (WSFE) para ese alias.
5. *Administración de puntos de venta y domicilios*: punto de venta nuevo tipo *RECE para aplicativo y web services* (Monotributo: *Factura electrónica Monotributo Web Services*), y cargar su número en el panel.
6. *Probar la conexión*. Primero se puede hacer todo en **Pruebas (homologación)**, con un certificado de testing: esas facturas no tienen validez ni suman al IVA. Después se pasa a **Producción** y se repiten los pasos 2 a 4 con el certificado de producción.

Clave, certificado y ticket de acceso quedan en `ARCA_DIR` (por defecto `apps/api/arca`, fuera del repo, permisos 600). En el VPS: `/root/gesetec-presupuestador/apps/api/arca`. Hacer backup de esa carpeta junto con la base. `ARCA_WSAA_URL` y `ARCA_WSFE_URL` solo se usan para apuntar a un simulador en desarrollo.

## Lo que sigue

- **Entrega 2**: armado del presupuesto en 3 pasos (cliente → equipos y trabajos → revisar y enviar), comparativas, vista previa en vivo, PDF con la marca y envío por WhatsApp. Las tablas ya están en la base (`quotes`, `quote_groups`, `quote_items`, `share_links`).
- **Entrega 3**: clientes e historial, exportar presupuestos a Excel, copias de seguridad, deploy y capacitación.

## Para Leo: cómo cargar una lista

1. *Administración → Listas de precios → Nueva lista*: nombre (por ejemplo, "Peisa · dólares"), marca, moneda, si es de costo (con tu % de ganancia) o al público (con tu % de beneficio), y si trae IVA.
2. *Importar Excel* en esa lista: elegís el archivo tal cual lo manda la firma, revisás lo que cambia y aplicás.
3. Cuando la firma mande una lista nueva, repetís el paso 2: se actualizan los precios por código.

## Producción (VPS)

Está instalado en el VPS en **`/root/gesetec-presupuestador`** (la convención del servidor: código en `/root/<proyecto>`), clonado de `github.com/Aromcho/presupuestador`. Las fotos van en **`/var/www/presupuestos.gesetecalderas.com/uploads`**, porque Nginx no puede leer `/root` (`UPLOADS_DIR` en `apps/api/.env`).

**Actualizar** (lo de todos los días): `git push` desde la PC y después el deploy **`presupuestador`** del MCP del VPS (desde Claude), que hace `git pull --ff-only && bash deploy/update.sh`: compila al costado, migra y recarga sin cortar. También sirve **`Actualizar presupuestos.gesetecalderas.com.bat`**, que hace lo mismo por SSH.

**Instalar desde cero** (un servidor nuevo o una reinstalación): **`Subir a presupuestos.gesetecalderas.com.bat`**, con `root@IP-del-VPS`. Clona el repo en `/root/gesetec-presupuestador` (o lo actualiza si ya está) y corre `deploy/install.sh`, que:
- chequea Node, PM2, Nginx y Certbot, y que los puertos **4130** (API) y **3130** (panel) estén libres;
- crea la base `gesetec` en el PostgreSQL del servidor (o en Docker si no hay) y los `.env` con secretos y **contraseñas nuevas** (las muestra al final: anotalas);
- instala, compila, migra, carga los datos iniciales y arranca `gesetec-api` y `gesetec-web` con PM2;
- agrega **solo** su sitio a Nginx (`nginx -t` antes de recargar) y pide el certificado HTTPS.

Antes de correrlo, el subdominio **presupuestos.gesetecalderas.com** tiene que apuntar (registro A) a la IP del VPS. Si el certificado falla por el DNS, se vuelve a correr y listo: no pisa nada.

Backup: la base (`pg_dump gesetec`), la carpeta de fotos `/var/www/presupuestos.gesetecalderas.com/uploads` y la de ARCA `apps/api/arca`.

Acceso a GitHub desde el VPS: deploy key propia (`~/.ssh/gesetec_presupuestador`, con escritura) y el remote `git@github-presupuestador:Aromcho/presupuestador.git`, que usa el `Host github-presupuestador` de `~/.ssh/config`. Si se reinstala el servidor, hay que crear la clave de nuevo y cargarla en GitHub → Settings → Deploy keys.
