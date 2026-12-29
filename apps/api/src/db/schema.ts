/**
 * Modelo de datos — Panel admin Gesetec Calderas
 * PostgreSQL + Drizzle ORM. Los precios finales se guardan en pesos enteros (ARS);
 * los precios de lista de los proveedores, en su moneda (ARS o USD) con 2 decimales.
 */
import { relations, sql } from 'drizzle-orm';
import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

// ---------------------------------------------------------------- enums
export const roleEnum = pgEnum('role', ['ADMIN', 'VENTAS']);
export const itemTypeEnum = pgEnum('item_type', ['EQUIPO', 'REPUESTO', 'MATERIAL', 'MANO_DE_OBRA', 'SERVICIO']);
export const currencyEnum = pgEnum('currency', ['ARS', 'USD']);
/** COSTO_MAS_MARGEN: lista de costo + ganancia · LISTA_MENOS_DESCUENTO: lista al público − beneficio · PRECIO_FIJO: tal cual */
export const priceRuleEnum = pgEnum('price_rule', ['COSTO_MAS_MARGEN', 'LISTA_MENOS_DESCUENTO', 'PRECIO_FIJO']);
export const noteRuleEnum = pgEnum('note_rule', ['SIEMPRE', 'SI_PRODUCTOS', 'SI_MANO_DE_OBRA', 'SI_SIN_INSTALACION', 'SI_SERVICIO', 'MANUAL']);
export const quoteModeEnum = pgEnum('quote_mode', ['SUMA', 'COMPARATIVA', 'INFORME']);
export const quoteStatusEnum = pgEnum('quote_status', ['BORRADOR', 'ENVIADO', 'ACEPTADO', 'RECHAZADO', 'VENCIDO']);

export type Role = (typeof roleEnum.enumValues)[number];
export type ItemType = (typeof itemTypeEnum.enumValues)[number];
export type Currency = (typeof currencyEnum.enumValues)[number];
export type PriceRule = (typeof priceRuleEnum.enumValues)[number];
export type NoteRule = (typeof noteRuleEnum.enumValues)[number];
export type QuoteMode = (typeof quoteModeEnum.enumValues)[number];
export type QuoteStatus = (typeof quoteStatusEnum.enumValues)[number];

/** Tipos que se venden como producto (precio final con IVA incluido) */
export const PRODUCT_TYPES: ItemType[] = ['EQUIPO', 'REPUESTO', 'MATERIAL'];

// ---------------------------------------------------------------- helpers
const id = () => uuid('id').primaryKey().defaultRandom();
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const updatedAt = () =>
  timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());
const textArray = (name: string) =>
  text(name)
    .array()
    .notNull()
    .default(sql`'{}'::text[]`);
const money = (name: string) => numeric(name, { precision: 14, scale: 2, mode: 'number' });
const pct = (name: string) => numeric(name, { precision: 6, scale: 2, mode: 'number' });

export type MediaVariants = { sm: string; md: string };

// ---------------------------------------------------------------- usuarios y ajustes
export const users = pgTable('users', {
  id: id(),
  email: text('email').notNull().unique(),
  name: text('name').notNull(),
  passwordHash: text('password_hash').notNull(),
  role: roleEnum('role').notNull().default('VENTAS'),
  active: boolean('active').notNull().default(true),
  lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** Clave/valor: "empresa", "presupuestos" (numeración, validez, redondeo), "modulos" */
export const settings = pgTable('settings', {
  key: text('key').primaryKey(),
  value: jsonb('value').notNull(),
  updatedAt: updatedAt(),
});

export const media = pgTable('media', {
  id: id(),
  path: text('path').notNull(),
  variants: jsonb('variants').$type<MediaVariants>(),
  width: integer('width'),
  height: integer('height'),
  mime: text('mime'),
  sizeBytes: integer('size_bytes'),
  createdAt: createdAt(),
});

// ---------------------------------------------------------------- catálogo
export const brands = pgTable('brands', {
  id: id(),
  name: text('name').notNull().unique(),
  slug: text('slug').notNull().unique(),
  sortOrder: integer('sort_order').notNull().default(0),
  active: boolean('active').notNull().default(true),
  createdAt: createdAt(),
});

/** Lista de precios de un proveedor: define moneda, regla, porcentaje e IVA para sus ítems */
export const priceLists = pgTable('price_lists', {
  id: id(),
  name: text('name').notNull(),
  brandId: uuid('brand_id').references(() => brands.id, { onDelete: 'set null' }),
  currency: currencyEnum('currency').notNull().default('ARS'),
  rule: priceRuleEnum('rule').notNull().default('PRECIO_FIJO'),
  /** Ganancia (COSTO_MAS_MARGEN) o beneficio (LISTA_MENOS_DESCUENTO), en % */
  percent: pct('percent').notNull().default(0),
  /** ¿Los precios de la lista ya traen IVA? */
  ivaIncluded: boolean('iva_included').notNull().default(true),
  ivaRate: pct('iva_rate').notNull().default(21),
  validFrom: timestamp('valid_from', { withTimezone: true }),
  /** Prefijos de código que no se importan (separados por coma). Ej.: "PEI" para no traer Peisa desde Hydraulic */
  excludeCodes: text('exclude_codes'),
  notes: text('notes'),
  active: boolean('active').notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const items = pgTable(
  'items',
  {
    id: id(),
    type: itemTypeEnum('type').notNull().default('EQUIPO'),
    /** Código del proveedor (para buscar repuestos y actualizar listas) */
    code: text('code'),
    name: text('name').notNull(),
    description: text('description'),
    brandId: uuid('brand_id').references(() => brands.id, { onDelete: 'set null' }),
    priceListId: uuid('price_list_id').references(() => priceLists.id, { onDelete: 'set null' }),
    mediaId: uuid('media_id').references(() => media.id, { onDelete: 'set null' }),
    currency: currencyEnum('currency').notNull().default('ARS'),
    /** Precio tal cual figura en la lista (o el precio fijo propio) */
    listPrice: money('list_price').notNull().default(0),
    /** Si se completan, pisan la regla y el % de la lista */
    ruleOverride: priceRuleEnum('rule_override'),
    percentOverride: pct('percent_override'),
    ivaIncluded: boolean('iva_included').notNull().default(true),
    ivaRate: pct('iva_rate').notNull().default(21),
    unit: text('unit').notNull().default('u.'),
    /** Texto normalizado (sin acentos, minúsculas) con código, nombre y marca para buscar */
    searchText: text('search_text').notNull().default(''),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('items_brand_code_unique').on(t.brandId, t.code),
    index('items_type_idx').on(t.type),
    index('items_list_idx').on(t.priceListId),
    index('items_code_idx').on(t.code),
  ],
);

export const exchangeRates = pgTable('exchange_rates', {
  id: id(),
  /** "dolarapi:oficial" o "manual" */
  source: text('source').notNull(),
  buy: money('buy'),
  sell: money('sell').notNull(),
  /** Fecha de la cotización según la fuente */
  quotedAt: timestamp('quoted_at', { withTimezone: true }).notNull(),
  createdAt: createdAt(),
});

// ---------------------------------------------------------------- plantillas y notas
export const notes = pgTable('notes', {
  id: id(),
  text: text('text').notNull(),
  rule: noteRuleEnum('rule').notNull().default('SIEMPRE'),
  sortOrder: integer('sort_order').notNull().default(0),
  active: boolean('active').notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const templates = pgTable('templates', {
  id: id(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  /** Título que aparece en el presupuesto */
  title: text('title').notNull(),
  icon: text('icon').notNull().default('instalacion'),
  mode: quoteModeEnum('mode').notNull().default('SUMA'),
  seIncluye: textArray('se_incluye'),
  /** Aclaraciones propias de la plantilla (ej.: "Los inyectores los provee el cliente"); se suman al presupuesto */
  notes: textArray('notes'),
  sortOrder: integer('sort_order').notNull().default(0),
  active: boolean('active').notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const templateItems = pgTable('template_items', {
  id: id(),
  templateId: uuid('template_id')
    .notNull()
    .references(() => templates.id, { onDelete: 'cascade' }),
  itemId: uuid('item_id')
    .notNull()
    .references(() => items.id, { onDelete: 'cascade' }),
  qty: numeric('qty', { precision: 10, scale: 2, mode: 'number' }).notNull().default(1),
  sortOrder: integer('sort_order').notNull().default(0),
});

// ---------------------------------------------------------------- clientes y presupuestos (semana 2)
export const clients = pgTable(
  'clients',
  {
    id: id(),
    name: text('name').notNull(),
    phone: text('phone'),
    email: text('email'),
    zone: text('zone'),
    address: text('address'),
    notes: text('notes'),
    /** Datos para facturar: tipo de documento de ARCA (80 CUIT, 86 CUIL, 96 DNI), número y condición frente al IVA */
    docTipo: integer('doc_tipo'),
    docNro: text('doc_nro'),
    /** Id de ARCA: 1 Responsable Inscripto, 4 Exento, 5 Consumidor Final, 6 Monotributo… (FEParamGetCondicionIvaReceptor) */
    condicionIva: integer('condicion_iva'),
    /** Razón social para la factura, si no es el mismo nombre */
    razonSocial: text('razon_social'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('clients_name_idx').on(t.name)],
);

export const quotes = pgTable(
  'quotes',
  {
    id: id(),
    number: integer('number').notNull().unique(),
    clientId: uuid('client_id').references(() => clients.id, { onDelete: 'set null' }),
    templateId: uuid('template_id').references(() => templates.id, { onDelete: 'set null' }),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    title: text('title').notNull().default(''),
    mode: quoteModeEnum('mode').notNull().default('SUMA'),
    status: quoteStatusEnum('status').notNull().default('BORRADOR'),
    validityHours: integer('validity_hours').notNull().default(48),
    paymentTerms: text('payment_terms'),
    seIncluye: textArray('se_incluye'),
    notes: textArray('notes'),
    observations: text('observations'),
    /** Texto del informe técnico (mode INFORME): se pega tal cual, sin precios */
    body: text('body'),
    /** Dólar BNA venta usado para calcular los precios en pesos */
    dollarSell: money('dollar_sell'),
    dollarAt: timestamp('dollar_at', { withTimezone: true }),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('quotes_status_idx').on(t.status), index('quotes_client_idx').on(t.clientId)],
);

export const quoteGroups = pgTable('quote_groups', {
  id: id(),
  quoteId: uuid('quote_id')
    .notNull()
    .references(() => quotes.id, { onDelete: 'cascade' }),
  label: text('label').notNull().default('Opción A'),
  sortOrder: integer('sort_order').notNull().default(0),
});

/** Copia del ítem al momento de emitir: si el catálogo cambia, el presupuesto queda igual */
export const quoteItems = pgTable('quote_items', {
  id: id(),
  groupId: uuid('group_id')
    .notNull()
    .references(() => quoteGroups.id, { onDelete: 'cascade' }),
  itemId: uuid('item_id').references(() => items.id, { onDelete: 'set null' }),
  type: itemTypeEnum('type').notNull(),
  code: text('code'),
  name: text('name').notNull(),
  description: text('description'),
  photoPath: text('photo_path'),
  unitPrice: integer('unit_price').notNull(),
  qty: numeric('qty', { precision: 10, scale: 2, mode: 'number' }).notNull().default(1),
  discountPct: pct('discount_pct').notNull().default(0),
  ivaIncluded: boolean('iva_included').notNull().default(true),
  sortOrder: integer('sort_order').notNull().default(0),
});

export const shareLinks = pgTable('share_links', {
  id: id(),
  quoteId: uuid('quote_id')
    .notNull()
    .references(() => quotes.id, { onDelete: 'cascade' }),
  token: text('token').notNull().unique(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: createdAt(),
});

// ---------------------------------------------------------------- actividad
// ---------------------------------------------------------------- marketing (plan de redes y publicidad)
/** Calendario de publicaciones. Las columnas del Excel van en `data`; estado y nota se manejan desde el panel. */
export const marketingPosts = pgTable(
  'marketing_posts',
  {
    id: id(),
    code: text('code').notNull().unique(),
    date: text('date').notNull(),
    status: text('status').notNull().default('idea'),
    /** true = el estado se cambió en el panel y una nueva importación no lo pisa */
    statusFromPanel: boolean('status_from_panel').notNull().default(false),
    note: text('note'),
    sortOrder: integer('sort_order').notNull().default(0),
    data: jsonb('data').$type<Record<string, string>>().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('marketing_posts_date_idx').on(t.date)],
);

/** Inventario de fotos y videos (álbumes de Leo) */
export const marketingResources = pgTable('marketing_resources', {
  code: text('code').primaryKey(),
  sortOrder: integer('sort_order').notNull().default(0),
  data: jsonb('data').$type<Record<string, string>>().notNull(),
});

/** Pendientes del plan: supuestos, datos a confirmar con Leo, tomas a grabar */
export const marketingPending = pgTable('marketing_pending', {
  id: id(),
  key: text('key').notNull().unique(),
  status: text('status').notNull().default('Abierto'),
  answer: text('answer'),
  fromPanel: boolean('from_panel').notNull().default(false),
  sortOrder: integer('sort_order').notNull().default(0),
  data: jsonb('data').$type<Record<string, string>>().notNull(),
  updatedAt: updatedAt(),
});

export const activity = pgTable(
  'activity',
  {
    id: id(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    action: text('action').notNull(),
    entity: text('entity').notNull(),
    entityId: text('entity_id'),
    summary: text('summary'),
    before: jsonb('before'),
    after: jsonb('after'),
    createdAt: createdAt(),
  },
  (t) => [index('activity_created_idx').on(t.createdAt)],
);

// ---------------------------------------------------------------- relaciones
// ------------------------------------------------------------------ seguimiento de clientes

/**
 * Estado de un caso: qué falta y de quién depende.
 * HACER = nos toca a nosotros · ESPERA = esperamos al cliente (o a un proveedor) · AGENDADO = tiene día ·
 * LISTO = resuelto · DESCARTADO = se cayó
 */
export const casoEstadoEnum = pgEnum('caso_estado', ['HACER', 'ESPERA', 'AGENDADO', 'LISTO', 'DESCARTADO']);
/** De dónde salió: cargado a mano, de un presupuesto enviado, de un mensaje de WhatsApp o (más adelante) de la IA que lee WhatsApp */
export const casoOrigenEnum = pgEnum('caso_origen', ['MANUAL', 'PRESUPUESTO', 'IA', 'WHATSAPP']);
export type CasoEstado = (typeof casoEstadoEnum.enumValues)[number];

/** Resumen de la charla de WhatsApp que arma la IA (no pisa nada cargado a mano) */
export interface ResumenIa {
  pidio: string | null;
  equipo: string | null;
  falta: string | null;
  proximo: string | null;
}

/** Seguimiento de clientes: cada caso abierto con lo que falta hacer (reemplaza la hoja a mano) */
export const casos = pgTable(
  'casos',
  {
    id: id(),
    clientId: uuid('client_id').references(() => clients.id, { onDelete: 'set null' }),
    quoteId: uuid('quote_id').references(() => quotes.id, { onDelete: 'set null' }),
    /** De qué se trata: "Instalación caldera Peisa", "Repuestos Tameco" */
    asunto: text('asunto').notNull(),
    /** Lo próximo que hay que hacer: "Mandar el presupuesto", "Coordinar el día" */
    proximo: text('proximo'),
    estado: casoEstadoEnum('estado').notNull().default('HACER'),
    /** Para cuándo: el día de la visita o el día para volver a escribirle (fecha de Argentina) */
    fecha: date('fecha', { mode: 'string' }),
    urgente: boolean('urgente').notNull().default(false),
    asignadoId: uuid('asignado_id').references(() => users.id, { onDelete: 'set null' }),
    origen: casoOrigenEnum('origen').notNull().default('MANUAL'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    cerradoAt: timestamp('cerrado_at', { withTimezone: true }),
    /** Lo que la IA saca de la charla de WhatsApp: qué pidió, qué equipo tiene, qué falta y el próximo paso */
    resumenIa: jsonb('resumen_ia').$type<ResumenIa>(),
    resumenIaAt: timestamp('resumen_ia_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('casos_estado_idx').on(t.estado), index('casos_client_idx').on(t.clientId), index('casos_quote_idx').on(t.quoteId), index('casos_fecha_idx').on(t.fecha)],
);

/** Novedades de un caso: lo que fue pasando (las escribe el equipo o las deja el sistema) */
export const casoNovedades = pgTable(
  'caso_novedades',
  {
    id: id(),
    casoId: uuid('caso_id')
      .notNull()
      .references(() => casos.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    texto: text('texto').notNull(),
    /** false = la dejó el sistema (cambio de estado, presupuesto enviado) */
    manual: boolean('manual').notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [index('caso_novedades_caso_idx').on(t.casoId)],
);

// ------------------------------------------------------------------ WhatsApp (YCloud)

/** IN = lo escribió el cliente · OUT = lo mandaron desde el celular de Gesetec (eco de la app de WhatsApp Business) */
export const waDireccionEnum = pgEnum('wa_direccion', ['IN', 'OUT']);
export type WaDireccion = (typeof waDireccionEnum.enumValues)[number];

/** Mensajes del WhatsApp de Gesetec que llegan por el webhook de YCloud */
export const whatsappMensajes = pgTable(
  'whatsapp_mensajes',
  {
    id: id(),
    /** Id del mensaje en WhatsApp: evita guardar dos veces el mismo aviso */
    wamid: text('wamid').notNull(),
    direccion: waDireccionEnum('direccion').notNull(),
    /** Teléfono del cliente, solo dígitos (en los ecos, el destinatario) */
    telefono: text('telefono').notNull(),
    /** Nombre del perfil de WhatsApp del cliente (solo en los entrantes) */
    nombreContacto: text('nombre_contacto'),
    clientId: uuid('client_id').references(() => clients.id, { onDelete: 'set null' }),
    casoId: uuid('caso_id').references(() => casos.id, { onDelete: 'set null' }),
    /** text, image, audio, video, document, sticker, location… */
    tipo: text('tipo').notNull(),
    texto: text('texto'),
    /** Audio pasado a texto ('' = no se entendía nada) */
    transcripcion: text('transcripcion'),
    /** Link del adjunto en YCloud (se baja con YCLOUD_API_KEY, dura 30 días) */
    adjuntoUrl: text('adjunto_url'),
    adjuntoMime: text('adjunto_mime'),
    /** Mensaje al que responde (wamid) */
    respondeA: text('responde_a'),
    /** Llegó con el historial que manda WhatsApp al conectar el número */
    historial: boolean('historial').notNull().default(false),
    enviadoAt: timestamp('enviado_at', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('whatsapp_mensajes_wamid_idx').on(t.wamid),
    index('whatsapp_mensajes_client_idx').on(t.clientId),
    index('whatsapp_mensajes_telefono_idx').on(t.telefono),
    index('whatsapp_mensajes_enviado_idx').on(t.enviadoAt),
  ],
);

// ------------------------------------------------------------------ facturación (ARCA) e IVA

/** BORRADOR = todavía no se pidió el CAE · EMITIDA = ARCA la autorizó (tiene CAE) · RECHAZADA = ARCA la rechazó (se corrige y se vuelve a pedir) */
export const facturaEstadoEnum = pgEnum('factura_estado', ['BORRADOR', 'EMITIDA', 'RECHAZADA']);
export type FacturaEstado = (typeof facturaEstadoEnum.enumValues)[number];

/** Alícuota de IVA de ARCA: 3 = 0 %, 4 = 10,5 %, 5 = 21 %, 6 = 27 %, 8 = 5 %, 9 = 2,5 % */
export interface IvaAlicuota {
  id: number;
  base: number;
  importe: number;
}

/** Lo que contestó ARCA: observaciones (se emitió igual) y errores (no se emitió) */
export interface ArcaRespuesta {
  resultado: string | null;
  observaciones: { code: number; msg: string }[];
  errores: { code: number; msg: string }[];
  fchProceso?: string | null;
}

/**
 * Comprobantes electrónicos de Gesetec (facturas, notas de crédito y de débito). Guardan una copia de los datos
 * del cliente y de los ítems: una factura emitida no cambia aunque cambie el cliente o el catálogo.
 */
export const facturas = pgTable(
  'facturas',
  {
    id: id(),
    /** Código de ARCA: 1 Factura A, 6 Factura B, 11 Factura C, 3/8/13 Nota de crédito, 2/7/12 Nota de débito */
    tipo: integer('tipo').notNull(),
    puntoVenta: integer('punto_venta').notNull(),
    /** Lo da ARCA al emitir (el próximo al último autorizado) */
    numero: integer('numero'),
    /** Fecha del comprobante (Argentina) */
    fecha: date('fecha', { mode: 'string' }).notNull(),
    /** 1 Productos · 2 Servicios · 3 Productos y servicios */
    concepto: integer('concepto').notNull().default(1),
    servDesde: date('serv_desde', { mode: 'string' }),
    servHasta: date('serv_hasta', { mode: 'string' }),
    vtoPago: date('vto_pago', { mode: 'string' }),
    clientId: uuid('client_id').references(() => clients.id, { onDelete: 'set null' }),
    quoteId: uuid('quote_id').references(() => quotes.id, { onDelete: 'set null' }),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    receptorNombre: text('receptor_nombre').notNull(),
    /** 80 CUIT · 86 CUIL · 96 DNI · 99 Sin identificar (consumidor final) */
    receptorDocTipo: integer('receptor_doc_tipo').notNull().default(99),
    receptorDocNro: text('receptor_doc_nro').notNull().default('0'),
    receptorCondicionIva: integer('receptor_condicion_iva').notNull().default(5),
    receptorDomicilio: text('receptor_domicilio'),
    condicionVenta: text('condicion_venta'),
    observaciones: text('observaciones'),
    netoGravado: money('neto_gravado').notNull().default(0),
    noGravado: money('no_gravado').notNull().default(0),
    exento: money('exento').notNull().default(0),
    iva: money('iva').notNull().default(0),
    tributos: money('tributos').notNull().default(0),
    total: money('total').notNull().default(0),
    ivaDetalle: jsonb('iva_detalle').$type<IvaAlicuota[]>().notNull().default(sql`'[]'::jsonb`),
    moneda: text('moneda').notNull().default('PES'),
    cotizacion: numeric('cotizacion', { precision: 14, scale: 6, mode: 'number' }).notNull().default(1),
    /** Nota de crédito o débito: el comprobante al que corrige */
    asociadaId: uuid('asociada_id'),
    estado: facturaEstadoEnum('estado').notNull().default('BORRADOR'),
    cae: text('cae'),
    caeVto: date('cae_vto', { mode: 'string' }),
    arca: jsonb('arca').$type<ArcaRespuesta>(),
    /** homologacion (pruebas) o produccion: una factura de prueba no vale y no suma al IVA */
    entorno: text('entorno').notNull().default('produccion'),
    emitidaAt: timestamp('emitida_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('facturas_fecha_idx').on(t.fecha),
    index('facturas_estado_idx').on(t.estado),
    index('facturas_client_idx').on(t.clientId),
    index('facturas_quote_idx').on(t.quoteId),
    uniqueIndex('facturas_numero_unique').on(t.entorno, t.tipo, t.puntoVenta, t.numero),
  ],
);

export const facturaItems = pgTable('factura_items', {
  id: id(),
  facturaId: uuid('factura_id')
    .notNull()
    .references(() => facturas.id, { onDelete: 'cascade' }),
  codigo: text('codigo'),
  descripcion: text('descripcion').notNull(),
  cantidad: numeric('cantidad', { precision: 12, scale: 3, mode: 'number' }).notNull().default(1),
  unidad: text('unidad').notNull().default('u.'),
  /** Precio unitario tal cual se cargó (con o sin IVA según conIva) */
  precio: money('precio').notNull(),
  conIva: boolean('con_iva').notNull().default(true),
  bonificacionPct: pct('bonificacion_pct').notNull().default(0),
  /** Id de alícuota de ARCA (5 = 21 %) */
  alicuotaId: integer('alicuota_id').notNull().default(5),
  neto: money('neto').notNull(),
  iva: money('iva').notNull(),
  total: money('total').notNull(),
  sortOrder: integer('sort_order').notNull().default(0),
});

/** VENTA = comprobantes emitidos (IVA débito) · COMPRA = comprobantes recibidos (IVA crédito) */
export const ivaLadoEnum = pgEnum('iva_lado', ['VENTA', 'COMPRA']);
export type IvaLado = (typeof ivaLadoEnum.enumValues)[number];

/** Neto e IVA de cada alícuota: { "21": { neto, iva }, "10.5": { … } } */
export type IvaPorAlicuota = Record<string, { neto: number; iva: number }>;

/**
 * Libro de IVA: cada comprobante emitido o recibido del mes. Entran del Excel de «Mis Comprobantes» de ARCA o
 * solas al emitir una factura desde el panel. Las notas de crédito van con los importes en negativo.
 */
export const ivaComprobantes = pgTable(
  'iva_comprobantes',
  {
    id: id(),
    lado: ivaLadoEnum('lado').notNull(),
    /** Mes de la declaración: "2026-12" */
    periodo: text('periodo').notNull(),
    fecha: date('fecha', { mode: 'string' }).notNull(),
    tipo: integer('tipo'),
    tipoTexto: text('tipo_texto').notNull(),
    puntoVenta: integer('punto_venta').notNull().default(0),
    numero: integer('numero').notNull().default(0),
    /** CUIT o documento de la otra parte (el cliente en las ventas, el proveedor en las compras), solo dígitos */
    cuit: text('cuit').notNull().default(''),
    nombre: text('nombre').notNull().default(''),
    cae: text('cae'),
    /** Identifica el comprobante para no cargarlo dos veces: tipo-puntoDeVenta-número-cuit */
    clave: text('clave').notNull(),
    netoGravado: money('neto_gravado').notNull().default(0),
    noGravado: money('no_gravado').notNull().default(0),
    exento: money('exento').notNull().default(0),
    iva: money('iva').notNull().default(0),
    otrosTributos: money('otros_tributos').notNull().default(0),
    total: money('total').notNull().default(0),
    porAlicuota: jsonb('por_alicuota').$type<IvaPorAlicuota>().notNull().default(sql`'{}'::jsonb`),
    /** EXCEL (importado) · PANEL (factura emitida desde el panel) · MANUAL */
    origen: text('origen').notNull().default('EXCEL'),
    importacionId: uuid('importacion_id'),
    facturaId: uuid('factura_id').references(() => facturas.id, { onDelete: 'cascade' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('iva_comprobantes_periodo_idx').on(t.periodo, t.lado),
    uniqueIndex('iva_comprobantes_unique').on(t.lado, t.clave),
  ],
);

/** Cada Excel que se subió, para saber qué se cargó y poder deshacerlo */
export const ivaImportaciones = pgTable('iva_importaciones', {
  id: id(),
  lado: ivaLadoEnum('lado').notNull(),
  archivo: text('archivo').notNull(),
  nuevos: integer('nuevos').notNull().default(0),
  actualizados: integer('actualizados').notNull().default(0),
  periodos: textArray('periodos'),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: createdAt(),
});

/** Lo que se carga a mano en cada mes: percepciones y retenciones de IVA sufridas, y el saldo a favor que venía */
export const ivaPeriodos = pgTable('iva_periodos', {
  periodo: text('periodo').primaryKey(),
  percepciones: money('percepciones').notNull().default(0),
  retenciones: money('retenciones').notNull().default(0),
  /** Si se completa, pisa el saldo a favor calculado del mes anterior (por ejemplo, el primer mes que se usa el panel) */
  saldoAnterior: money('saldo_anterior'),
  notas: text('notas'),
  updatedAt: updatedAt(),
});

export const itemsRelations = relations(items, ({ one }) => ({
  brand: one(brands, { fields: [items.brandId], references: [brands.id] }),
  priceList: one(priceLists, { fields: [items.priceListId], references: [priceLists.id] }),
  media: one(media, { fields: [items.mediaId], references: [media.id] }),
}));

export const priceListsRelations = relations(priceLists, ({ one, many }) => ({
  brand: one(brands, { fields: [priceLists.brandId], references: [brands.id] }),
  items: many(items),
}));

export const templatesRelations = relations(templates, ({ many }) => ({
  items: many(templateItems),
}));

export const templateItemsRelations = relations(templateItems, ({ one }) => ({
  template: one(templates, { fields: [templateItems.templateId], references: [templates.id] }),
  item: one(items, { fields: [templateItems.itemId], references: [items.id] }),
}));

export const quotesRelations = relations(quotes, ({ one, many }) => ({
  client: one(clients, { fields: [quotes.clientId], references: [clients.id] }),
  user: one(users, { fields: [quotes.userId], references: [users.id] }),
  template: one(templates, { fields: [quotes.templateId], references: [templates.id] }),
  groups: many(quoteGroups),
  shareLinks: many(shareLinks),
}));

export const clientsRelations = relations(clients, ({ many }) => ({
  quotes: many(quotes),
}));

export const shareLinksRelations = relations(shareLinks, ({ one }) => ({
  quote: one(quotes, { fields: [shareLinks.quoteId], references: [quotes.id] }),
}));

export const quoteGroupsRelations = relations(quoteGroups, ({ one, many }) => ({
  quote: one(quotes, { fields: [quoteGroups.quoteId], references: [quotes.id] }),
  items: many(quoteItems),
}));

export const quoteItemsRelations = relations(quoteItems, ({ one }) => ({
  group: one(quoteGroups, { fields: [quoteItems.groupId], references: [quoteGroups.id] }),
}));

export const casosRelations = relations(casos, ({ one, many }) => ({
  client: one(clients, { fields: [casos.clientId], references: [clients.id] }),
  quote: one(quotes, { fields: [casos.quoteId], references: [quotes.id] }),
  asignado: one(users, { fields: [casos.asignadoId], references: [users.id] }),
  novedades: many(casoNovedades),
}));

export const facturasRelations = relations(facturas, ({ one, many }) => ({
  client: one(clients, { fields: [facturas.clientId], references: [clients.id] }),
  quote: one(quotes, { fields: [facturas.quoteId], references: [quotes.id] }),
  user: one(users, { fields: [facturas.userId], references: [users.id] }),
  items: many(facturaItems),
}));

export const facturaItemsRelations = relations(facturaItems, ({ one }) => ({
  factura: one(facturas, { fields: [facturaItems.facturaId], references: [facturas.id] }),
}));

export const casoNovedadesRelations = relations(casoNovedades, ({ one }) => ({
  caso: one(casos, { fields: [casoNovedades.casoId], references: [casos.id] }),
  user: one(users, { fields: [casoNovedades.userId], references: [users.id] }),
}));
