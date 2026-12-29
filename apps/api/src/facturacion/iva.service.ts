import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import ExcelJS from 'exceljs';
import { ActivityService } from '../activity/activity.service';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { normalize } from '../common/utils/text';
import { Database, InjectDb } from '../db/db.module';
import { IvaLado, IvaPorAlicuota, ivaComprobantes, ivaImportaciones, ivaPeriodos } from '../db/schema';
import { parsePrice } from '../excel/excel.service';
import { NOTAS_CREDITO, r2, TIPOS_CBTE } from './arca.tablas';
import { IvaImportDto, IvaManualDto, IvaPeriodoDto } from './facturacion.dto';

const NOCHE = 'FF040B1D';

/** Columnas reconocidas en el Excel o CSV de «Mis Comprobantes» de ARCA (o en una planilla propia con títulos parecidos) */
interface Mapa {
  headerRow: number;
  fecha: number;
  tipo: number;
  puntoVenta: number;
  numero: number;
  cae: number;
  cuit: number;
  nombre: number;
  tipoCambio: number;
  moneda: number;
  neto: number;
  noGravado: number;
  exento: number;
  otros: number;
  iva: number;
  total: number;
  /** Neto e IVA de cada alícuota: "21" → columnas */
  alicuotas: Record<string, { neto?: number; iva?: number }>;
}

interface FilaIva {
  fila: number;
  fecha: string;
  periodo: string;
  tipo: number | null;
  tipoTexto: string;
  puntoVenta: number;
  numero: number;
  cuit: string;
  nombre: string;
  cae: string | null;
  clave: string;
  netoGravado: number;
  noGravado: number;
  exento: number;
  iva: number;
  otrosTributos: number;
  total: number;
  porAlicuota: IvaPorAlicuota;
}

interface Pendiente {
  id: string;
  lado: IvaLado;
  archivo: string;
  creado: number;
  nuevos: FilaIva[];
  cambian: FilaIva[];
}

const texto = (v: unknown): string => {
  if (v == null) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object') {
    const o = v as { text?: string; result?: unknown; richText?: { text: string }[] };
    if (o.richText) return o.richText.map((r) => r.text).join('');
    if (o.text) return String(o.text);
    if (o.result != null) return texto(o.result);
  }
  return String(v).trim();
};

/** Fechas de Excel: Date, número de serie, "29/12/2026" o "2026-12-29" → "2026-12-29" */
function fechaDe(v: unknown): string | null {
  if (v && typeof v === 'object' && 'result' in (v as object)) return fechaDe((v as { result: unknown }).result);
  if (v instanceof Date) {
    // exceljs da las fechas en UTC a las 00:00: se toma el día tal cual
    return v.toISOString().slice(0, 10);
  }
  if (typeof v === 'number' && v > 20000 && v < 80000) return new Date(Math.round((v - 25569) * 86_400_000)).toISOString().slice(0, 10);
  const s = texto(v);
  let m = /^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2,4})/.exec(s);
  if (m) {
    const y = m[3].length === 2 ? `20${m[3]}` : m[3];
    return `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }
  m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

/** Importe: si viene vacío es 0 */
const importe = (v: unknown) => parsePrice(typeof v === 'string' ? v.trim() : v) ?? 0;

/** "1 - Factura A", "Factura A", "1" o "6" → código de ARCA */
function tipoDe(v: unknown): { tipo: number | null; texto: string } {
  const s = texto(v);
  const n = /^(\d{1,3})\b/.exec(s);
  if (n) {
    const code = Number(n[1]);
    return { tipo: code, texto: TIPOS_CBTE[code]?.nombre ?? (s.replace(/^\d+\s*-\s*/, '') || `Comprobante ${code}`) };
  }
  const t = normalize(s);
  const letra = /\b([abcm])\b\s*$/.exec(t)?.[1]?.toUpperCase();
  const clase = /credito/.test(t) ? 'NOTA_CREDITO' : /debito/.test(t) ? 'NOTA_DEBITO' : /factura|fact\b/.test(t) ? 'FACTURA' : null;
  if (letra && clase && letra !== 'M') {
    const hit = Object.entries(TIPOS_CBTE).find(([, x]) => x.letra === letra && x.clase === clase);
    if (hit) return { tipo: Number(hit[0]), texto: hit[1].nombre };
  }
  return { tipo: null, texto: s || 'Comprobante' };
}

const esNotaCredito = (tipo: number | null, textoTipo: string) => (tipo != null ? NOTAS_CREDITO.has(tipo) : /credito/.test(normalize(textoTipo)));

/** Mes siguiente / anterior de "2026-12" */
export const mesMas = (p: string, n: number) => {
  const [y, m] = p.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};

@Injectable()
export class IvaService {
  private pendientes = new Map<string, Pendiente>();

  constructor(
    @InjectDb() private readonly db: Database,
    private readonly activity: ActivityService,
  ) {}

  // ------------------------------------------------------------ importar Excel

  private async leer(file: Express.Multer.File) {
    if (!file?.buffer?.length) throw new BadRequestException('Elegí el Excel (.xlsx) o CSV que bajaste de «Mis Comprobantes».');
    const wb = new ExcelJS.Workbook();
    const name = file.originalname.toLowerCase();
    try {
      if (name.endsWith('.csv') || name.endsWith('.txt')) {
        const { Readable } = await import('stream');
        let txt = file.buffer.toString('utf8');
        if (txt.includes('\uFFFD')) txt = file.buffer.toString('latin1'); // ARCA a veces baja el CSV en Latin-1
        const linea1 = txt.split(/\r?\n/).find((l) => l.trim()) ?? '';
        const delimiter = (linea1.match(/;/g) ?? []).length > (linea1.match(/,/g) ?? []).length ? ';' : ',';
        await wb.csv.read(Readable.from(txt.replace(/^\uFEFF/, '')), { parserOptions: { delimiter } });
      } else {
        await wb.xlsx.load(file.buffer as unknown as ArrayBuffer);
      }
    } catch {
      throw new BadRequestException('No pudimos leer el archivo. Bajalo de nuevo de «Mis Comprobantes» en Excel o CSV. Los .xls viejos no se pueden leer.');
    }
    const ws = wb.worksheets.find((w) => w.rowCount > 1) ?? wb.worksheets[0];
    if (!ws) throw new BadRequestException('El archivo no tiene datos.');
    return ws;
  }

  /** Encuentra la fila de títulos y qué hay en cada columna. Del lado de las ventas la otra parte es el receptor; en las compras, el emisor. */
  private detectar(ws: ExcelJS.Worksheet, lado: IvaLado): Mapa {
    const otro = lado === 'VENTA' ? 'receptor' : 'emisor';
    let mejor: Mapa | null = null;
    let puntaje = -1;
    for (let r = 1; r <= Math.min(ws.rowCount, 15); r++) {
      const vals = (ws.getRow(r).values as unknown[]).map((v) => normalize(texto(v)));
      const m: Mapa = { headerRow: r, fecha: 0, tipo: 0, puntoVenta: 0, numero: 0, cae: 0, cuit: 0, nombre: 0, tipoCambio: 0, moneda: 0, neto: 0, noGravado: 0, exento: 0, otros: 0, iva: 0, total: 0, alicuotas: {} };
      const cuits: number[] = [];
      const nombres: number[] = [];
      vals.forEach((v, c) => {
        if (!v) return;
        const pct = /(\d+(?:[.,]\d+)?)\s*%/.exec(v)?.[1]?.replace(',', '.');
        if (pct) {
          const k = String(Number(pct));
          m.alicuotas[k] ??= {};
          if (/neto|grav|base/.test(v)) m.alicuotas[k].neto = c;
          else if (/iva/.test(v)) m.alicuotas[k].iva = c;
          return;
        }
        if (!m.fecha && /^fecha/.test(v)) m.fecha = c;
        else if (/tipo (de )?cambio|cotiz/.test(v)) m.tipoCambio = c;
        else if (/^moneda/.test(v)) m.moneda = c;
        else if (/doc|cuit/.test(v) && /(nro|numero|n°|cuit)/.test(v)) cuits.push(c);
        else if (/denominacion|razon social|nombre|proveedor|cliente/.test(v)) nombres.push(c);
        else if (!m.tipo && /^tipo( de)?( comprobante)?$|^tipo comp|^comprobante$/.test(v)) m.tipo = c;
        else if (!m.puntoVenta && /punto de venta|pto\.? ?(de )?vta|^p\.? ?v/.test(v)) m.puntoVenta = c;
        else if (!m.numero && /(numero|nro|n°)( desde)?$|^numero desde|^nro\.? desde|^numero$/.test(v) && !/hasta/.test(v)) m.numero = c;
        else if (!m.cae && /autorizacion|cae\b/.test(v)) m.cae = c;
        else if (!m.noGravado && /no grav/.test(v)) m.noGravado = c;
        else if (!m.exento && /exent/.test(v)) m.exento = c;
        else if (!m.otros && /otros tributos|percep|tributo/.test(v)) m.otros = c;
        else if (!m.neto && /neto/.test(v) && /grav/.test(v)) m.neto = c;
        else if (!m.neto && /^(imp\.? )?neto$|^subtotal$/.test(v)) m.neto = c;
        else if (/total iva|^iva$|^imp\.? iva$|^importe iva$/.test(v)) m.iva = c;
        else if (!m.total && /(imp\.? )?total$|^importe total$|^total$/.test(v)) m.total = c;
        else if (!m.tipo && /^tipo/.test(v) && !/doc/.test(v)) m.tipo = c;
      });
      // CUIT y nombre de la otra parte (en «Mis Comprobantes» aparecen los dos lados)
      const elegir = (cols: number[]) => cols.find((c) => vals[c].includes(otro)) ?? cols.find((c) => !/(emisor|receptor)/.test(vals[c])) ?? cols[0] ?? 0;
      m.cuit = elegir(cuits);
      m.nombre = elegir(nombres);
      const p = (m.fecha ? 3 : 0) + (m.total ? 3 : 0) + (m.iva || Object.values(m.alicuotas).some((a) => a.iva) ? 2 : 0) + (m.tipo ? 1 : 0) + (m.numero ? 1 : 0) + (m.cuit ? 1 : 0);
      if (p > puntaje) {
        puntaje = p;
        mejor = m;
      }
    }
    return mejor!;
  }

  async preview(file: Express.Multer.File, dto: IvaImportDto) {
    const ws = await this.leer(file);
    const auto = this.detectar(ws, dto.lado);
    const map: Mapa = {
      ...auto,
      headerRow: dto.headerRow ?? auto.headerRow,
      fecha: dto.colFecha ?? auto.fecha,
      tipo: dto.colTipo ?? auto.tipo,
      numero: dto.colNumero ?? auto.numero,
      cuit: dto.colCuit ?? auto.cuit,
      nombre: dto.colNombre ?? auto.nombre,
      neto: dto.colNeto ?? auto.neto,
      iva: dto.colIva ?? auto.iva,
      total: dto.colTotal ?? auto.total,
    };
    const header = (ws.getRow(map.headerRow).values as unknown[]) ?? [];
    const columnas = Array.from({ length: Math.max(ws.columnCount, header.length - 1) }, (_, i) => ({ col: i + 1, titulo: texto(header[i + 1]) || `Columna ${i + 1}` }));
    const detectadas = { fecha: map.fecha, tipo: map.tipo, numero: map.numero, cuit: map.cuit, nombre: map.nombre, neto: map.neto, iva: map.iva, total: map.total };
    if (!map.fecha || !map.total) {
      return { id: null, archivo: file.originalname, columnas, detectadas, headerRow: map.headerRow, faltan: ['fecha', 'total'].filter((k) => !map[k as 'fecha' | 'total']), filas: 0, nuevos: 0, cambian: 0, iguales: 0, invalidas: 0, periodos: [], muestra: [], totales: null };
    }

    const filas: FilaIva[] = [];
    let invalidas = 0;
    const vistos = new Set<string>();
    ws.eachRow((row, r) => {
      if (r <= map.headerRow) return;
      const v = row.values as unknown[];
      const fecha = fechaDe(v[map.fecha]);
      const totalRaw = v[map.total];
      if (!fecha && !texto(totalRaw)) return; // fila vacía o de totales
      if (!fecha || texto(totalRaw) === '') {
        invalidas++;
        return;
      }
      const t = map.tipo ? tipoDe(v[map.tipo]) : { tipo: null, texto: 'Comprobante' };
      const nc = esNotaCredito(t.tipo, t.texto);
      const moneda = map.moneda ? texto(v[map.moneda]).toUpperCase() : '';
      const cambio = map.tipoCambio && moneda && !/^(PES|\$|ARS)$/.test(moneda) ? importe(v[map.tipoCambio]) || 1 : 1;
      // Las notas de crédito restan (en el Excel de ARCA vienen en positivo)
      const k = (x: unknown) => r2(Math.abs(importe(x)) * cambio * (nc ? -1 : 1));
      const porAlicuota: IvaPorAlicuota = {};
      let netoAli = 0;
      let ivaAli = 0;
      for (const [pct, cols] of Object.entries(map.alicuotas)) {
        const neto = cols.neto ? k(v[cols.neto]) : 0;
        const iva = cols.iva ? k(v[cols.iva]) : 0;
        if (neto || iva) {
          porAlicuota[pct] = { neto, iva };
          netoAli += neto;
          ivaAli += iva;
        }
      }
      const total = k(totalRaw);
      const iva = map.iva ? k(v[map.iva]) : r2(ivaAli);
      const netoGravado = map.neto ? k(v[map.neto]) : r2(netoAli);
      const pv = map.puntoVenta ? Number(texto(v[map.puntoVenta]).replace(/\D/g, '')) || 0 : 0;
      let numero = map.numero ? Number(texto(v[map.numero]).replace(/\D/g, '')) || 0 : 0;
      let puntoVenta = pv;
      // "00003-00000127" en una sola columna
      const nroTxt = map.numero ? texto(v[map.numero]) : '';
      const partes = /^(\d{1,5})\s*-\s*(\d{1,8})$/.exec(nroTxt);
      if (partes) {
        puntoVenta = Number(partes[1]);
        numero = Number(partes[2]);
      }
      const cuitTxt = map.cuit ? texto(v[map.cuit]) : '';
      // "80 - 20123456789" → 20123456789
      const cuit = (/(\d{7,11})\s*$/.exec(cuitTxt.replace(/[.\-\s](?=\d)/g, ''))?.[1] ?? cuitTxt.replace(/\D/g, '')).replace(/^0+$/, '');
      const clave = dto.lado === 'VENTA' ? `${t.tipo ?? normalize(t.texto)}-${puntoVenta}-${numero}` : `${t.tipo ?? normalize(t.texto)}-${puntoVenta}-${numero}-${cuit}`;
      const sinNumero = !numero;
      const claveFinal = sinNumero ? `${clave}-${fecha}-${total}-r${r}` : clave;
      if (vistos.has(claveFinal)) return;
      vistos.add(claveFinal);
      filas.push({
        fila: r,
        fecha,
        periodo: fecha.slice(0, 7),
        tipo: t.tipo,
        tipoTexto: t.texto.slice(0, 60),
        puntoVenta,
        numero,
        cuit,
        nombre: (map.nombre ? texto(v[map.nombre]) : '').slice(0, 160),
        cae: map.cae ? texto(v[map.cae]).replace(/\D/g, '') || null : null,
        clave: claveFinal,
        netoGravado,
        noGravado: map.noGravado ? k(v[map.noGravado]) : 0,
        exento: map.exento ? k(v[map.exento]) : 0,
        iva,
        otrosTributos: map.otros ? k(v[map.otros]) : 0,
        total,
        porAlicuota,
      });
    });
    if (!filas.length) throw new BadRequestException('No encontramos comprobantes en el archivo. Revisá que sea el Excel de «Mis Comprobantes» o elegí las columnas a mano.');

    const existentes = await this.db
      .select({ clave: ivaComprobantes.clave, total: ivaComprobantes.total, iva: ivaComprobantes.iva, periodo: ivaComprobantes.periodo, origen: ivaComprobantes.origen })
      .from(ivaComprobantes)
      .where(and(eq(ivaComprobantes.lado, dto.lado), inArray(ivaComprobantes.clave, filas.map((f) => f.clave))));
    const porClave = new Map(existentes.map((e) => [e.clave, e]));
    const pend: Pendiente = { id: randomUUID(), lado: dto.lado, archivo: file.originalname, creado: Date.now(), nuevos: [], cambian: [] };
    let iguales = 0;
    for (const f of filas) {
      const e = porClave.get(f.clave);
      if (!e) pend.nuevos.push(f);
      // Lo emitido desde el panel ya está bien: el Excel no lo pisa
      else if (e.origen === 'PANEL') iguales++;
      else if (Math.abs(e.total - f.total) > 0.009 || Math.abs(e.iva - f.iva) > 0.009) pend.cambian.push({ ...f, periodo: e.periodo });
      else iguales++;
    }
    this.limpiar();
    this.pendientes.set(pend.id, pend);
    const todos = [...pend.nuevos, ...pend.cambian];
    const periodos = [...new Set(filas.map((f) => f.periodo))].sort();
    return {
      id: pend.id,
      archivo: file.originalname,
      columnas,
      detectadas,
      headerRow: map.headerRow,
      faltan: [],
      filas: filas.length,
      nuevos: pend.nuevos.length,
      cambian: pend.cambian.length,
      iguales,
      invalidas,
      periodos,
      muestra: todos.slice(0, 12).map(({ fila, fecha, tipoTexto, puntoVenta, numero, nombre, cuit, netoGravado, iva, total }) => ({ fila, fecha, tipoTexto, puntoVenta, numero, nombre, cuit, netoGravado, iva, total })),
      totales: { neto: r2(todos.reduce((s, f) => s + f.netoGravado, 0)), iva: r2(todos.reduce((s, f) => s + f.iva, 0)), total: r2(todos.reduce((s, f) => s + f.total, 0)) },
    };
  }

  async confirmar(id: string, by: AuthUser) {
    const p = this.pendientes.get(id);
    if (!p) throw new NotFoundException('La vista previa venció. Volvé a subir el archivo.');
    this.pendientes.delete(id);
    const [imp] = await this.db
      .insert(ivaImportaciones)
      .values({ lado: p.lado, archivo: p.archivo, nuevos: p.nuevos.length, actualizados: p.cambian.length, periodos: [...new Set([...p.nuevos, ...p.cambian].map((f) => f.periodo))].sort(), userId: by.id })
      .returning();
    await this.db.transaction(async (tx) => {
      for (let i = 0; i < p.nuevos.length; i += 200) {
        const lote = p.nuevos.slice(i, i + 200).map(({ fila: _f, ...f }) => ({ ...f, lado: p.lado, origen: 'EXCEL', importacionId: imp.id }));
        await tx.insert(ivaComprobantes).values(lote).onConflictDoNothing();
      }
      for (const { fila: _f, periodo: _p, ...f } of p.cambian) {
        await tx
          .update(ivaComprobantes)
          .set({ ...f, importacionId: imp.id, updatedAt: new Date() })
          .where(and(eq(ivaComprobantes.lado, p.lado), eq(ivaComprobantes.clave, f.clave)));
      }
    });
    await this.activity.log({ userId: by.id, action: 'importar', entity: 'iva', entityId: imp.id, summary: `Cargó ${p.lado === 'VENTA' ? 'ventas' : 'compras'} de IVA desde ${p.archivo}: ${p.nuevos.length} nuevos, ${p.cambian.length} actualizados` });
    return { ok: true, nuevos: p.nuevos.length, actualizados: p.cambian.length, periodos: imp.periodos };
  }

  private limpiar() {
    const limite = Date.now() - 30 * 60_000;
    for (const [k, v] of this.pendientes) if (v.creado < limite) this.pendientes.delete(k);
  }

  async importaciones() {
    return this.db.select().from(ivaImportaciones).orderBy(desc(ivaImportaciones.createdAt)).limit(30);
  }

  /** Deshace una importación: borra los comprobantes nuevos que trajo ese archivo */
  async deshacer(id: string, by: AuthUser) {
    const imp = await this.db.query.ivaImportaciones.findFirst({ where: eq(ivaImportaciones.id, id) });
    if (!imp) throw new NotFoundException('No encontramos esa importación.');
    const borrados = await this.db.delete(ivaComprobantes).where(and(eq(ivaComprobantes.importacionId, id), eq(ivaComprobantes.origen, 'EXCEL'))).returning({ id: ivaComprobantes.id });
    await this.db.delete(ivaImportaciones).where(eq(ivaImportaciones.id, id));
    await this.activity.log({ userId: by.id, action: 'borrar', entity: 'iva', entityId: id, summary: `Deshizo la carga de ${imp.archivo} (${borrados.length} comprobantes)` });
    return { ok: true, borrados: borrados.length };
  }

  // ------------------------------------------------------------ posición del mes

  private async sumas(periodos: string[]) {
    if (!periodos.length) return new Map<string, { lado: IvaLado; cantidad: number; neto: number; iva: number; total: number; noGravado: number; exento: number; otros: number }[]>();
    const rows = await this.db
      .select({
        periodo: ivaComprobantes.periodo,
        lado: ivaComprobantes.lado,
        cantidad: sql<number>`count(*)::int`,
        neto: sql<number>`coalesce(sum(${ivaComprobantes.netoGravado}), 0)::float`,
        iva: sql<number>`coalesce(sum(${ivaComprobantes.iva}), 0)::float`,
        total: sql<number>`coalesce(sum(${ivaComprobantes.total}), 0)::float`,
        noGravado: sql<number>`coalesce(sum(${ivaComprobantes.noGravado}), 0)::float`,
        exento: sql<number>`coalesce(sum(${ivaComprobantes.exento}), 0)::float`,
        otros: sql<number>`coalesce(sum(${ivaComprobantes.otrosTributos}), 0)::float`,
      })
      .from(ivaComprobantes)
      .where(inArray(ivaComprobantes.periodo, periodos))
      .groupBy(ivaComprobantes.periodo, ivaComprobantes.lado);
    const out = new Map<string, typeof rows>();
    for (const r of rows) out.set(r.periodo, [...(out.get(r.periodo) ?? []), r]);
    return out;
  }

  /**
   * Posición de IVA de un mes: débito (ventas) − crédito (compras) − saldo a favor del mes anterior − percepciones
   * y retenciones. Si da negativo, es saldo a favor y pasa al mes siguiente. Es orientativo: la declaración jurada
   * (F. 2051) la presenta el contador.
   */
  async posicion(periodo: string) {
    // Se recorren los meses desde el primero con datos (hasta 24 atrás) para arrastrar el saldo a favor
    const desde = mesMas(periodo, -24);
    const [primero] = await this.db.select({ p: sql<string | null>`min(${ivaComprobantes.periodo})` }).from(ivaComprobantes).where(sql`${ivaComprobantes.periodo} >= ${desde}`);
    const inicio = primero?.p && primero.p < periodo ? primero.p : periodo;
    const meses: string[] = [];
    for (let p = inicio; p <= periodo; p = mesMas(p, 1)) meses.push(p);
    const [sumas, manuales] = await Promise.all([this.sumas(meses), this.db.select().from(ivaPeriodos).where(inArray(ivaPeriodos.periodo, meses))]);
    const man = new Map(manuales.map((m) => [m.periodo, m]));
    let arrastre = 0;
    let ultimo: ReturnType<typeof calc> | null = null;
    function calc(p: string) {
      const s = sumas.get(p) ?? [];
      const v = s.find((x) => x.lado === 'VENTA');
      const c = s.find((x) => x.lado === 'COMPRA');
      const m = man.get(p);
      const saldoAnterior = m?.saldoAnterior != null ? m.saldoAnterior : arrastre;
      const debito = r2(v?.iva ?? 0);
      const credito = r2(c?.iva ?? 0);
      const percepciones = m?.percepciones ?? 0;
      const retenciones = m?.retenciones ?? 0;
      const resultado = r2(debito - credito - saldoAnterior - percepciones - retenciones);
      return {
        periodo: p,
        ventas: { cantidad: v?.cantidad ?? 0, neto: r2(v?.neto ?? 0), iva: debito, total: r2(v?.total ?? 0), noGravado: r2(v?.noGravado ?? 0), exento: r2(v?.exento ?? 0) },
        compras: { cantidad: c?.cantidad ?? 0, neto: r2(c?.neto ?? 0), iva: credito, total: r2(c?.total ?? 0), noGravado: r2(c?.noGravado ?? 0), exento: r2(c?.exento ?? 0), otros: r2(c?.otros ?? 0) },
        debito,
        credito,
        saldoAnterior: r2(saldoAnterior),
        saldoAnteriorManual: m?.saldoAnterior != null,
        percepciones,
        retenciones,
        notas: m?.notas ?? null,
        aPagar: resultado > 0 ? resultado : 0,
        aFavor: resultado < 0 ? -resultado : 0,
      };
    }
    for (const p of meses) {
      ultimo = calc(p);
      arrastre = ultimo.aFavor;
    }
    const alicuotas = await this.porAlicuota(periodo);
    return { ...ultimo!, alicuotas };
  }

  /** Neto e IVA por alícuota del mes, de los dos lados */
  private async porAlicuota(periodo: string) {
    const rows = await this.db.select({ lado: ivaComprobantes.lado, porAlicuota: ivaComprobantes.porAlicuota, neto: ivaComprobantes.netoGravado, iva: ivaComprobantes.iva }).from(ivaComprobantes).where(eq(ivaComprobantes.periodo, periodo));
    const out: Record<IvaLado, Record<string, { neto: number; iva: number }>> = { VENTA: {}, COMPRA: {} };
    for (const r of rows) {
      const entries = Object.entries(r.porAlicuota ?? {});
      // Sin desglose (planillas propias): se toma como 21 % si el IVA da cerca de esa alícuota
      if (!entries.length && (r.iva || r.neto)) {
        const pct = r.neto ? Math.round((r.iva / r.neto) * 1000) / 10 : 21;
        const k = [21, 10.5, 27, 5, 2.5, 0].find((x) => Math.abs(x - pct) < 0.6)?.toString() ?? 'otras';
        entries.push([k, { neto: r.neto, iva: r.iva }]);
      }
      for (const [k, x] of entries) {
        const g = (out[r.lado][k] ??= { neto: 0, iva: 0 });
        g.neto = r2(g.neto + x.neto);
        g.iva = r2(g.iva + x.iva);
      }
    }
    return out;
  }

  /** Los últimos meses con su resultado, para el gráfico de la pantalla */
  async historial(hasta: string, meses = 6) {
    const lista: string[] = [];
    for (let i = meses - 1; i >= 0; i--) lista.push(mesMas(hasta, -i));
    const sumas = await this.sumas(lista);
    return lista.map((p) => {
      const s = sumas.get(p) ?? [];
      const debito = r2(s.find((x) => x.lado === 'VENTA')?.iva ?? 0);
      const credito = r2(s.find((x) => x.lado === 'COMPRA')?.iva ?? 0);
      return { periodo: p, debito, credito, neto: r2(debito - credito) };
    });
  }

  async guardarPeriodo(periodo: string, dto: IvaPeriodoDto, by: AuthUser) {
    const values = {
      periodo,
      ...(dto.percepciones !== undefined && { percepciones: dto.percepciones }),
      ...(dto.retenciones !== undefined && { retenciones: dto.retenciones }),
      ...(dto.saldoAnterior !== undefined && { saldoAnterior: dto.saldoAnterior }),
      ...(dto.notas !== undefined && { notas: dto.notas?.trim() || null }),
    };
    await this.db.insert(ivaPeriodos).values(values).onConflictDoUpdate({ target: ivaPeriodos.periodo, set: { ...values, updatedAt: new Date() } });
    await this.activity.log({ userId: by.id, action: 'editar', entity: 'iva', entityId: periodo, summary: `Editó percepciones, retenciones o saldo del IVA de ${periodo}` });
    return this.posicion(periodo);
  }

  // ------------------------------------------------------------ comprobantes del mes

  async comprobantes(periodo: string, lado?: IvaLado) {
    const rows = await this.db
      .select()
      .from(ivaComprobantes)
      .where(and(eq(ivaComprobantes.periodo, periodo), lado ? eq(ivaComprobantes.lado, lado) : undefined))
      .orderBy(asc(ivaComprobantes.fecha), asc(ivaComprobantes.puntoVenta), asc(ivaComprobantes.numero));
    return rows;
  }

  /** Una compra que llegó tarde se puede computar en otro mes (período de imputación) */
  async mover(id: string, periodo: string, by: AuthUser) {
    const c = await this.db.query.ivaComprobantes.findFirst({ where: eq(ivaComprobantes.id, id) });
    if (!c) throw new NotFoundException('No encontramos ese comprobante.');
    if (c.lado === 'VENTA') throw new BadRequestException('Las ventas van en el mes de su fecha.');
    if (periodo < c.fecha.slice(0, 7)) throw new BadRequestException('Una compra no se puede computar antes del mes de su fecha.');
    await this.db.update(ivaComprobantes).set({ periodo }).where(eq(ivaComprobantes.id, id));
    await this.activity.log({ userId: by.id, action: 'editar', entity: 'iva', entityId: id, summary: `Pasó la compra de ${c.nombre} al IVA de ${periodo}` });
    return { ok: true };
  }

  async manual(dto: IvaManualDto, by: AuthUser) {
    const nc = esNotaCredito(dto.tipo ?? null, dto.tipoTexto);
    const s = (n?: number) => r2(Math.abs(n ?? 0) * (nc ? -1 : 1));
    const cuit = (dto.cuit ?? '').replace(/\D/g, '');
    const fila = {
      lado: dto.lado,
      periodo: dto.periodo ?? dto.fecha.slice(0, 7),
      fecha: dto.fecha,
      tipo: dto.tipo ?? null,
      tipoTexto: dto.tipoTexto.trim(),
      puntoVenta: dto.puntoVenta ?? 0,
      numero: dto.numero ?? 0,
      cuit,
      nombre: dto.nombre.trim(),
      clave: `${dto.tipo ?? normalize(dto.tipoTexto)}-${dto.puntoVenta ?? 0}-${dto.numero ?? randomUUID().slice(0, 8)}${dto.lado === 'COMPRA' ? `-${cuit}` : ''}`,
      netoGravado: s(dto.netoGravado),
      noGravado: s(dto.noGravado),
      exento: s(dto.exento),
      iva: s(dto.iva),
      otrosTributos: s(dto.otrosTributos),
      total: s(dto.total),
      origen: 'MANUAL',
    };
    const [c] = await this.db.insert(ivaComprobantes).values(fila).onConflictDoNothing().returning();
    if (!c) throw new BadRequestException('Ese comprobante ya está cargado.');
    await this.activity.log({ userId: by.id, action: 'crear', entity: 'iva', entityId: c.id, summary: `Cargó a mano ${fila.tipoTexto} de ${fila.nombre} en el IVA de ${fila.periodo}` });
    return c;
  }

  async borrar(id: string, by: AuthUser) {
    const c = await this.db.query.ivaComprobantes.findFirst({ where: eq(ivaComprobantes.id, id) });
    if (!c) throw new NotFoundException('No encontramos ese comprobante.');
    if (c.origen === 'PANEL') throw new BadRequestException('Las facturas emitidas desde el panel no se borran del libro: para anularlas, hacé una nota de crédito.');
    await this.db.delete(ivaComprobantes).where(eq(ivaComprobantes.id, id));
    await this.activity.log({ userId: by.id, action: 'borrar', entity: 'iva', entityId: id, summary: `Sacó del IVA de ${c.periodo} ${c.tipoTexto} de ${c.nombre}` });
    return { ok: true };
  }

  // ------------------------------------------------------------ Excel para el contador

  async exportar(periodo: string) {
    const [pos, filas] = await Promise.all([this.posicion(periodo), this.comprobantes(periodo)]);
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Panel admin Gesetec';
    const moneyFmt = '"$" #,##0.00;[Red]-"$" #,##0.00';
    const titulo = (ws: ExcelJS.Worksheet, t: string) => {
      ws.mergeCells(1, 1, 1, 6);
      const c = ws.getCell(1, 1);
      c.value = t;
      c.font = { bold: true, size: 14, color: { argb: 'FFFFFFFF' } };
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: NOCHE } };
      ws.getRow(1).height = 26;
    };

    const r = wb.addWorksheet('Posición');
    titulo(r, `IVA ${periodo} · Gesetec Calderas`);
    r.columns = [{ width: 42 }, { width: 22 }];
    const lineas: [string, number | string][] = [
      ['Ventas (comprobantes)', pos.ventas.cantidad],
      ['Neto gravado de ventas', pos.ventas.neto],
      ['IVA débito fiscal', pos.debito],
      ['Compras (comprobantes)', pos.compras.cantidad],
      ['Neto gravado de compras', pos.compras.neto],
      ['IVA crédito fiscal', pos.credito],
      ['Saldo a favor del mes anterior', pos.saldoAnterior],
      ['Percepciones de IVA', pos.percepciones],
      ['Retenciones de IVA', pos.retenciones],
      ['A pagar', pos.aPagar],
      ['Saldo a favor (pasa al mes siguiente)', pos.aFavor],
    ];
    lineas.forEach(([k, v], i) => {
      const row = r.getRow(i + 3);
      row.getCell(1).value = k;
      row.getCell(2).value = v;
      if (typeof v === 'number' && !/comprobantes/.test(k)) row.getCell(2).numFmt = moneyFmt;
      if (/A pagar|Saldo a favor \(/.test(k)) row.font = { bold: true };
    });
    r.getRow(lineas.length + 4).getCell(1).value = 'Cálculo orientativo del Panel admin. La declaración jurada (F. 2051) la presenta el contador.';
    r.getRow(lineas.length + 4).getCell(1).font = { italic: true, color: { argb: 'FF5A6A8E' } };

    for (const lado of ['VENTA', 'COMPRA'] as const) {
      const ws = wb.addWorksheet(lado === 'VENTA' ? 'IVA Ventas' : 'IVA Compras', { views: [{ state: 'frozen', ySplit: 2 }] });
      titulo(ws, `Libro IVA ${lado === 'VENTA' ? 'Ventas' : 'Compras'} · ${periodo}`);
      const cols = ['Fecha', 'Comprobante', 'Pto. vta.', 'Número', lado === 'VENTA' ? 'Cliente' : 'Proveedor', 'CUIT / Doc.', 'Neto gravado', 'IVA 21 %', 'IVA 10,5 %', 'IVA 27 %', 'IVA otras', 'No gravado', 'Exento', 'Otros tributos', 'Total', 'Origen'];
      ws.getRow(2).values = cols;
      ws.getRow(2).font = { bold: true };
      ws.columns = [12, 22, 9, 11, 34, 15, 15, 14, 14, 14, 13, 13, 13, 14, 15, 10].map((w) => ({ width: w }));
      const lista = filas.filter((f) => f.lado === lado);
      const sumas = new Array<number>(17).fill(0);
      lista.forEach((f, i) => {
        const pa = f.porAlicuota ?? {};
        const conDesglose = Object.keys(pa).length > 0;
        const iva21 = conDesglose ? (pa['21']?.iva ?? 0) : f.iva;
        const otras = conDesglose ? Object.entries(pa).filter(([k]) => !['21', '10.5', '27'].includes(k)).reduce((s, [, x]) => s + x.iva, 0) : 0;
        const importes = [f.netoGravado, iva21, pa['10.5']?.iva ?? 0, pa['27']?.iva ?? 0, r2(otras), f.noGravado, f.exento, f.otrosTributos, f.total];
        importes.forEach((v, k) => (sumas[7 + k] = r2(sumas[7 + k] + v)));
        const row = ws.getRow(i + 3);
        row.values = [new Date(`${f.fecha}T12:00:00Z`), f.tipoTexto, f.puntoVenta || '', f.numero || '', f.nombre, f.cuit, ...importes, f.origen === 'PANEL' ? 'Panel' : f.origen === 'MANUAL' ? 'A mano' : 'Excel'];
        row.getCell(1).numFmt = 'dd/mm/yyyy';
        for (let c = 7; c <= 15; c++) row.getCell(c).numFmt = moneyFmt;
      });
      const tr = ws.getRow(lista.length + 3);
      tr.getCell(5).value = 'Totales';
      for (let c = 7; c <= 15; c++) {
        const L = ws.getColumn(c).letter;
        tr.getCell(c).value = lista.length ? { formula: `SUM(${L}3:${L}${lista.length + 2})`, result: sumas[c] } : 0;
        tr.getCell(c).numFmt = moneyFmt;
      }
      tr.font = { bold: true };
    }
    return wb.xlsx.writeBuffer();
  }
}
