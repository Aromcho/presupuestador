export type Role = 'ADMIN' | 'VENTAS';
export type ItemType = 'EQUIPO' | 'REPUESTO' | 'MATERIAL' | 'MANO_DE_OBRA' | 'SERVICIO';
export type Currency = 'ARS' | 'USD';
export type PriceRule = 'COSTO_MAS_MARGEN' | 'LISTA_MENOS_DESCUENTO' | 'PRECIO_FIJO';
export type NoteRule = 'SIEMPRE' | 'SI_PRODUCTOS' | 'SI_MANO_DE_OBRA' | 'SI_SIN_INSTALACION' | 'SI_SERVICIO' | 'MANUAL';

export interface User {
  id: string;
  email: string;
  name: string;
  role: Role;
  active?: boolean;
  lastLoginAt?: string | null;
}

export interface Dolar {
  venta: number | null;
  compra: number | null;
  fecha: string | null;
  fuente: 'BNA oficial' | 'manual' | 'sin datos';
  modo: 'auto' | 'manual';
}

export interface Brand {
  id: string;
  name: string;
  slug: string;
}

export interface Item {
  id: string;
  type: ItemType;
  code: string | null;
  name: string;
  description: string | null;
  brand: { id: string; name: string } | null;
  priceList: { id: string; name: string } | null;
  photo: { sm: string; md: string } | null;
  currency: Currency;
  unit: string;
  active: boolean;
  price: { ars: number; withIva: boolean; needsDollar: boolean; net?: number; quoted?: number };
  // Solo administrador
  listPrice?: number;
  rule?: PriceRule;
  percent?: number;
  ruleOverride?: PriceRule | null;
  percentOverride?: number | null;
  ivaIncluded?: boolean;
  ivaRate?: number;
}

export interface Paged<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
}

export interface PriceList {
  id: string;
  name: string;
  brandId: string | null;
  brandName: string | null;
  currency: Currency;
  rule: PriceRule;
  percent: number;
  ivaIncluded: boolean;
  ivaRate: number;
  validFrom: string | null;
  notes: string | null;
  excludeCodes: string | null;
  active: boolean;
  itemCount: number;
}

export interface Template {
  id: string;
  name: string;
  slug: string;
  title: string;
  icon: string;
  mode: QuoteMode;
  seIncluye: string[];
  notes: string[];
  sortOrder: number;
  active: boolean;
  items: { id: string; qty: number; item: { id: string; name: string; code: string | null; type: ItemType } }[];
}

export interface Note {
  id: string;
  text: string;
  rule: NoteRule;
  sortOrder: number;
  active: boolean;
}

export interface Empresa {
  nombre: string;
  razonSocial: string;
  cuit: string;
  condicionIva: string;
  direccion: string;
  localidad: string;
  telefono: string;
  whatsapp: string;
  email: string;
  web: string;
  instagram: string;
  zonas: string[];
  marcas: string[];
}

export interface AjustesPresupuestos {
  proximoNumero: number;
  validezHoras: number;
  formaPago: string;
  redondeo: number;
  pie: string;
}

export interface Activity {
  id: string;
  action: string;
  entity: string;
  summary: string | null;
  createdAt: string;
}

export type QuoteMode = 'SUMA' | 'COMPARATIVA' | 'INFORME';
export type QuoteStatus = 'BORRADOR' | 'ENVIADO' | 'ACEPTADO' | 'RECHAZADO' | 'VENCIDO';

export interface Client {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  zone: string | null;
  address: string | null;
  notes?: string | null;
  quoteCount?: number;
  lastQuoteAt?: string | null;
  /** Datos para facturar */
  docTipo?: number | null;
  docNro?: string | null;
  condicionIva?: number | null;
  razonSocial?: string | null;
}

export interface QuoteLine {
  id: string;
  itemId: string | null;
  type: ItemType;
  code: string | null;
  name: string;
  description: string | null;
  photo: string | null;
  unitPrice: number;
  qty: number;
  discountPct: number;
  ivaIncluded: boolean;
  total: number;
  usd: boolean;
}

export interface QuoteGroup {
  id: string;
  label: string;
  items: QuoteLine[];
  total: number;
}

export interface Quote {
  id: string;
  number: number;
  numberLabel: string;
  title: string;
  mode: QuoteMode;
  status: QuoteStatus;
  rawStatus: QuoteStatus;
  templateId: string | null;
  template: { id: string; name: string; slug: string } | null;
  client: Client | null;
  user: { id: string; name: string } | null;
  validityHours: number;
  paymentTerms: string | null;
  seIncluye: string[];
  notes: string[];
  observations: string | null;
  /** Texto del informe técnico (mode INFORME) */
  body: string | null;
  dollarSell: number | null;
  dollarAt: string | null;
  sentAt: string | null;
  expiresAt: string | null;
  createdAt: string;
  updatedAt: string;
  groups: QuoteGroup[];
  total: number | null;
  usesDollar: boolean;
  share: { token: string; url: string; expiresAt: string } | null;
}

export interface QuoteRow {
  id: string;
  number: number;
  numberLabel: string;
  title: string;
  mode: QuoteMode;
  status: QuoteStatus;
  createdAt: string;
  sentAt: string | null;
  client: { id: string; name: string; phone: string | null; zone: string | null } | null;
  userName: string | null;
  groups: { label: string; total: number; count: number }[];
  total: number | null;
}

export interface QuoteStats {
  creados: number;
  enviados: number;
  aceptados: number;
  seguir: number;
  borradores: number;
}

export interface SendResult {
  url: string;
  text: string;
  phone: string;
  whatsappUrl: string;
}

// ---------------------------------------------------------------- marketing y redes
export type EstadoPieza = 'idea' | 'para producir' | 'en edición' | 'programado' | 'publicado';
export type EstadoPendiente = 'Abierto' | 'Resuelto';

/** Una publicación del calendario (las claves salen de las columnas del Excel del plan) */
export interface Pieza {
  id: string;
  code: string;
  date: string;
  status: EstadoPieza;
  note: string;
  day?: string;
  time?: string;
  format?: string;
  series?: string;
  chapter?: string;
  arc?: string;
  goal?: string;
  formula?: string;
  hookVoice?: string;
  hookScreen?: string;
  score?: string;
  optionB?: string;
  optionC?: string;
  script?: string;
  echo?: string;
  resources?: string;
  toProduce?: string;
  product?: string;
  zone?: string;
  cta?: string;
  caption?: string;
  ai?: string;
  base?: string;
  recycle?: string;
  prev?: string;
  next?: string;
}

export interface PendienteMkt {
  id: string;
  status: EstadoPendiente;
  answer: string;
  kind?: string;
  topic?: string;
  detail?: string;
  affects?: string;
  owner?: string;
}

export interface TablaMkt {
  headers: string[];
  rows: string[][];
}

export interface MarketingData {
  importedAt: string | null;
  importedBy: string | null;
  fileName: string | null;
  plan: { titulo: string; md: string }[];
  series: TablaMkt | null;
  hilo: TablaMkt | null;
  rutina: TablaMkt | null;
  resourcesCount: number;
  posts: Pieza[];
  pending: PendienteMkt[];
}

export interface RecursoMkt {
  code: string;
  album?: string;
  file?: string;
  path?: string;
  type?: string;
  category?: string;
  desc?: string;
  brand?: string;
  model?: string;
  zone?: string;
  orientation?: string;
  duration?: string;
  resolution?: string;
  quality?: string;
  people?: string;
  plate?: string;
  facade?: string;
  usable?: string;
  condition?: string;
  value?: string;
  alsoIn?: string;
  edited?: string;
  fileDate?: string;
  usedIn?: string;
}

// ------------------------------------------------------------------ seguimiento de clientes

export type CasoEstado = 'HACER' | 'ESPERA' | 'AGENDADO' | 'LISTO' | 'DESCARTADO';

export interface CasoFila {
  id: string;
  clientId: string | null;
  quoteId: string | null;
  asunto: string;
  proximo: string | null;
  estado: CasoEstado;
  /** YYYY-MM-DD (fecha de Argentina) */
  fecha: string | null;
  urgente: boolean;
  asignadoId: string | null;
  origen: 'MANUAL' | 'PRESUPUESTO' | 'IA' | 'WHATSAPP';
  createdBy: string | null;
  cerradoAt: string | null;
  createdAt: string;
  updatedAt: string;
  client: { id: string; name: string; phone: string | null; zone: string | null } | null;
  quote: { id: string; number: number; numberLabel: string; title: string; status: QuoteStatus; mode: QuoteMode } | null;
  asignado: { id: string; name: string } | null;
  ultima: { texto: string; createdAt: string; manual: boolean } | null;
  novedades: number;
}

export interface CasoNovedad {
  id: string;
  texto: string;
  manual: boolean;
  createdAt: string;
  user: { id: string; name: string } | null;
}

export interface Caso extends Omit<CasoFila, 'client' | 'quote' | 'ultima' | 'novedades'> {
  client: Client | null;
  quote: { id: string; number: number; numberLabel: string; title: string; status: QuoteStatus; mode: QuoteMode; sentAt: string | null } | null;
  creadoPor: string | null;
  novedades: CasoNovedad[];
  /** Lo que la IA saca de la charla de WhatsApp */
  resumenIa: { pidio: string | null; equipo: string | null; falta: string | null; proximo: string | null } | null;
  resumenIaAt: string | null;
}

export interface CasosResumen {
  abiertos: number;
  hacer: number;
  espera: number;
  agendado: number;
  atrasados: number;
  hoy: number;
  urgentes: number;
  fecha: string;
}

// ---------------------------------------------------------------- facturación (ARCA) e IVA

export type FacturaEstado = 'BORRADOR' | 'EMITIDA' | 'RECHAZADA';
export type Entorno = 'homologacion' | 'produccion';
export type CondicionEmisor = 'RI' | 'MONOTRIBUTO' | 'EXENTO';

export interface FacturaFila {
  id: string;
  tipo: number;
  tipoNombre: string;
  letra: 'A' | 'B' | 'C';
  clase: 'FACTURA' | 'NOTA_CREDITO' | 'NOTA_DEBITO';
  puntoVenta: number;
  numero: number | null;
  numeroLabel: string;
  fecha: string;
  estado: FacturaEstado;
  receptorNombre: string;
  receptorDocTipo: number;
  receptorDocNro: string;
  receptorCondicionIva: number;
  receptorCondicionNombre: string;
  netoGravado: number;
  iva: number;
  total: number;
  cae: string | null;
  caeVto: string | null;
  entorno: Entorno;
  clientId: string | null;
  quoteId: string | null;
  asociadaId: string | null;
  error: string | null;
  emitidaAt: string | null;
  createdAt: string;
}

export interface FacturaItem {
  id: string;
  codigo: string | null;
  descripcion: string;
  cantidad: number;
  unidad: string;
  precio: number;
  conIva: boolean;
  bonificacionPct: number;
  alicuotaId: number;
  pct: number;
  neto: number;
  iva: number;
  total: number;
}

export interface Factura extends FacturaFila {
  concepto: number;
  servDesde: string | null;
  servHasta: string | null;
  vtoPago: string | null;
  receptorDomicilio: string | null;
  condicionVenta: string | null;
  observaciones: string | null;
  noGravado: number;
  exento: number;
  tributos: number;
  ivaDetalle: { id: number; base: number; importe: number; pct: number }[];
  arca: { resultado: string | null; observaciones: { code: number; msg: string }[]; errores: { code: number; msg: string }[] } | null;
  items: FacturaItem[];
  client: { id: string; name: string; phone: string | null } | null;
  quote: { id: string; number: number; title: string } | null;
  userName: string | null;
  asociada: FacturaFila | null;
  notas: FacturaFila[];
}

export interface Renglon {
  codigo?: string | null;
  descripcion: string;
  cantidad: number;
  unidad?: string;
  precio: number;
  conIva: boolean;
  bonificacionPct?: number;
  alicuotaId: number;
}

export interface Receptor {
  clientId?: string | null;
  nombre: string;
  docTipo: number;
  docNro: string;
  condicionIva: number;
  domicilio: string;
  guardarEnCliente?: boolean;
}

export interface BorradorFactura {
  receptor: Receptor;
  quoteId?: string | null;
  asociadaId?: string | null;
  fecha: string;
  concepto: number;
  servDesde?: string | null;
  servHasta?: string | null;
  vtoPago?: string | null;
  condicionVenta: string;
  observaciones: string;
  renglones: Renglon[];
}

export interface AjustesFacturacion {
  cuit: string;
  razonSocial: string;
  condicion: CondicionEmisor;
  puntoVenta: number;
  ingresosBrutos: string;
  inicioActividades: string;
  domicilio: string;
  entorno: Entorno;
  conceptoDefault: number;
  alicuotaDefault: number;
  condicionVentaDefault: string;
  limiteConsumidorFinal: number;
  pie: string;
}

export interface EstadoFacturacion {
  ajustes: AjustesFacturacion;
  certificado: {
    entorno: Entorno;
    tieneClave: boolean;
    tienePedido: boolean;
    tieneCertificado: boolean;
    certificado: { sujeto: string; cuit: string | null; desde: string; hasta: string; vencido: boolean; coincideClave: boolean } | null;
    pedidoCreado: string | null;
  };
  pasos: { id: string; texto: string; listo: boolean }[];
  listo: boolean;
}

export interface ResumenFacturacion {
  mes: string;
  cantidad: number;
  total: number;
  neto: number;
  iva: number;
  borradores: number;
  rechazadas: number;
  entorno: Entorno;
}

export interface PosicionIva {
  periodo: string;
  ventas: { cantidad: number; neto: number; iva: number; total: number; noGravado: number; exento: number };
  compras: { cantidad: number; neto: number; iva: number; total: number; noGravado: number; exento: number; otros: number };
  debito: number;
  credito: number;
  saldoAnterior: number;
  saldoAnteriorManual: boolean;
  percepciones: number;
  retenciones: number;
  notas: string | null;
  aPagar: number;
  aFavor: number;
  alicuotas: Record<'VENTA' | 'COMPRA', Record<string, { neto: number; iva: number }>>;
}

export interface ComprobanteIva {
  id: string;
  lado: 'VENTA' | 'COMPRA';
  periodo: string;
  fecha: string;
  tipo: number | null;
  tipoTexto: string;
  puntoVenta: number;
  numero: number;
  cuit: string;
  nombre: string;
  netoGravado: number;
  iva: number;
  noGravado: number;
  exento: number;
  otrosTributos: number;
  total: number;
  origen: 'EXCEL' | 'PANEL' | 'MANUAL';
  facturaId: string | null;
}

export interface PreviewIva {
  id: string | null;
  archivo: string;
  columnas: { col: number; titulo: string }[];
  detectadas: Record<'fecha' | 'tipo' | 'numero' | 'cuit' | 'nombre' | 'neto' | 'iva' | 'total', number>;
  headerRow: number;
  faltan: string[];
  filas: number;
  nuevos: number;
  cambian: number;
  iguales: number;
  invalidas: number;
  periodos: string[];
  muestra: { fila: number; fecha: string; tipoTexto: string; puntoVenta: number; numero: number; nombre: string; cuit: string; netoGravado: number; iva: number; total: number }[];
  totales: { neto: number; iva: number; total: number } | null;
}

export interface ImportacionIva {
  id: string;
  lado: 'VENTA' | 'COMPRA';
  archivo: string;
  nuevos: number;
  actualizados: number;
  periodos: string[];
  createdAt: string;
}
