import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { and, asc, count, desc, eq, ilike, inArray, ne, or, sql, SQL } from 'drizzle-orm';
import { ActivityService } from '../activity/activity.service';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { tokens } from '../common/utils/text';
import { CompanyService } from '../company/company.service';
import { Database, InjectDb } from '../db/db.module';
import { ArcaRespuesta, clients, facturaItems, facturas, ivaComprobantes, PRODUCT_TYPES, quoteGroups, quoteItems, quotes } from '../db/schema';
import { ArcaError, ArcaService, Entorno } from './arca.service';
import { ALICUOTAS, CONDICIONES_IVA, cuitValido, DOC_TIPOS, letraPara, numeroCbte, r2, TIPOS_CBTE, tipoPara } from './arca.tablas';
import { calcular } from './calculo';
import { AjustesFacturacion, FACTURACION_DEFAULT } from './facturacion.config';
import { FacturasQuery, GuardarFacturaDto } from './facturacion.dto';

type FacturaRow = typeof facturas.$inferSelect;

/** Fecha de hoy en Argentina: "2026-12-29" */
export const hoyAr = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).format(new Date());
const dias = (a: string, b: string) => Math.round((Date.parse(`${a}T12:00:00Z`) - Date.parse(`${b}T12:00:00Z`)) / 86_400_000);

@Injectable()
export class FacturacionService {
  private readonly logger = new Logger('Facturación');

  constructor(
    @InjectDb() private readonly db: Database,
    private readonly arca: ArcaService,
    private readonly company: CompanyService,
    private readonly activity: ActivityService,
  ) {}

  // ------------------------------------------------------------ ajustes

  async ajustes(): Promise<AjustesFacturacion> {
    const a = await this.company.get<AjustesFacturacion>('facturacion', FACTURACION_DEFAULT);
    // La primera vez toma la razón social y el CUIT cargados en Empresa
    if (!a.cuit || !a.razonSocial || !a.domicilio) {
      const e = await this.company.empresa();
      return {
        ...a,
        cuit: a.cuit || e.cuit.replace(/\D/g, ''),
        razonSocial: a.razonSocial || e.razonSocial,
        domicilio: a.domicilio || [e.direccion, e.localidad].filter(Boolean).join(', '),
      };
    }
    return a;
  }

  async guardarAjustes(dto: Partial<AjustesFacturacion>, by: AuthUser) {
    if (dto.cuit !== undefined) {
      dto.cuit = dto.cuit.replace(/\D/g, '');
      if (dto.cuit && !cuitValido(dto.cuit)) throw new BadRequestException('El CUIT no es válido: revisá los números.');
    }
    const next = await this.company.set<AjustesFacturacion>('facturacion', { ...(await this.ajustes()), ...dto }, FACTURACION_DEFAULT);
    await this.activity.log({ userId: by.id, action: 'editar', entity: 'facturacion', summary: 'Editó los datos de facturación' });
    return next;
  }

  /** Qué falta para poder facturar, en orden */
  async estado() {
    const a = await this.ajustes();
    const cert = this.arca.estado(a.entorno);
    const pasos = [
      { id: 'datos', texto: 'CUIT, razón social y condición frente al IVA', listo: cuitValido(a.cuit) && !!a.razonSocial },
      { id: 'pedido', texto: 'Pedido de certificado generado', listo: cert.tieneClave && (cert.tienePedido || cert.tieneCertificado) },
      { id: 'certificado', texto: 'Certificado de ARCA cargado', listo: !!cert.certificado?.coincideClave && !cert.certificado.vencido },
      { id: 'puntoVenta', texto: 'Punto de venta de web service', listo: a.puntoVenta > 0 },
    ];
    return { ajustes: a, certificado: cert, pasos, listo: pasos.every((p) => p.listo) };
  }

  /** Prueba la conexión completa: servidores de ARCA, ingreso con el certificado y puntos de venta habilitados */
  async probar() {
    const a = await this.ajustes();
    const out: { servidores: Record<string, string | null> | null; ingreso: boolean; puntosVenta: { numero: number; tipo: string | null; bloqueado: boolean; baja: string | null }[]; ultimo: { tipo: string; numero: number }[]; error: string | null } = {
      servidores: null,
      ingreso: false,
      puntosVenta: [],
      ultimo: [],
      error: null,
    };
    try {
      out.servidores = await this.arca.dummy(a.entorno);
      out.puntosVenta = await this.arca.puntosVenta(a.entorno, a.cuit);
      out.ingreso = true;
      if (a.puntoVenta > 0) {
        for (const clase of ['FACTURA', 'NOTA_CREDITO'] as const) {
          const letras = a.condicion === 'RI' ? (['A', 'B'] as const) : (['C'] as const);
          for (const l of letras) {
            const tipo = tipoPara(l, clase);
            out.ultimo.push({ tipo: TIPOS_CBTE[tipo].nombre, numero: await this.arca.ultimoAutorizado(a.entorno, a.cuit, a.puntoVenta, tipo) });
          }
        }
      }
    } catch (e) {
      out.error = (e as Error).message;
    }
    return out;
  }

  // ------------------------------------------------------------ lectura

  async list(q: FacturasQuery) {
    const a = await this.ajustes();
    const limit = Math.min(Number(q.limit) || 40, 100);
    const page = Math.max(Number(q.page) || 1, 1);
    const conds: (SQL | undefined)[] = [eq(facturas.entorno, a.entorno)];
    if (q.estado) conds.push(eq(facturas.estado, q.estado as FacturaRow['estado']));
    if (q.mes) conds.push(sql`to_char(${facturas.fecha}, 'YYYY-MM') = ${q.mes}`);
    if (q.clientId) conds.push(eq(facturas.clientId, q.clientId));
    if (q.quoteId) conds.push(eq(facturas.quoteId, q.quoteId));
    if (q.q) {
      for (const t of tokens(q.q)) {
        const d = t.replace(/\D/g, '');
        conds.push(
          or(
            sql`translate(lower(${facturas.receptorNombre}), 'áéíóúüñ', 'aeiouun') like ${'%' + t + '%'}`,
            d.length >= 3 ? sql`${facturas.receptorDocNro} like ${'%' + d + '%'}` : undefined,
            d && /^\d+$/.test(t) ? eq(facturas.numero, Number(d)) : undefined,
          ),
        );
      }
    }
    const where = and(...conds.filter(Boolean));
    const [rows, [{ total }]] = await Promise.all([
      this.db.select().from(facturas).where(where).orderBy(desc(facturas.fecha), desc(facturas.numero), desc(facturas.createdAt)).limit(limit).offset((page - 1) * limit),
      this.db.select({ total: count() }).from(facturas).where(where),
    ]);
    return { items: rows.map((f) => this.fila(f)), total, page, limit };
  }

  /** Lo facturado en el mes (las notas de crédito restan) */
  async resumen(mes?: string) {
    const a = await this.ajustes();
    const m = mes ?? hoyAr().slice(0, 7);
    const signo = sql`case when ${facturas.tipo} in (3, 8, 13) then -1 else 1 end`;
    const [[r], [b]] = await Promise.all([
      this.db
        .select({
          cantidad: sql<number>`count(*)::int`,
          total: sql<number>`coalesce(sum(${facturas.total} * ${signo}), 0)::float`,
          neto: sql<number>`coalesce(sum(${facturas.netoGravado} * ${signo}), 0)::float`,
          iva: sql<number>`coalesce(sum(${facturas.iva} * ${signo}), 0)::float`,
        })
        .from(facturas)
        .where(and(eq(facturas.entorno, a.entorno), eq(facturas.estado, 'EMITIDA'), sql`to_char(${facturas.fecha}, 'YYYY-MM') = ${m}`)),
      this.db
        .select({ borradores: sql<number>`count(*) filter (where ${facturas.estado} = 'BORRADOR')::int`, rechazadas: sql<number>`count(*) filter (where ${facturas.estado} = 'RECHAZADA')::int` })
        .from(facturas)
        .where(eq(facturas.entorno, a.entorno)),
    ]);
    return { mes: m, ...r, ...b, entorno: a.entorno };
  }

  async detail(id: string) {
    const f = await this.db.query.facturas.findFirst({
      where: eq(facturas.id, id),
      with: { items: { orderBy: asc(facturaItems.sortOrder) }, client: { columns: { id: true, name: true, phone: true } }, quote: { columns: { id: true, number: true, title: true } }, user: { columns: { name: true } } },
    });
    if (!f) throw new NotFoundException('No encontramos esa factura.');
    const [asociada, notas] = await Promise.all([
      f.asociadaId ? this.db.query.facturas.findFirst({ where: eq(facturas.id, f.asociadaId) }) : undefined,
      this.db.query.facturas.findMany({ where: eq(facturas.asociadaId, id), orderBy: asc(facturas.createdAt) }),
    ]);
    return {
      ...this.fila(f),
      concepto: f.concepto,
      servDesde: f.servDesde,
      servHasta: f.servHasta,
      vtoPago: f.vtoPago,
      receptorDomicilio: f.receptorDomicilio,
      condicionVenta: f.condicionVenta,
      observaciones: f.observaciones,
      noGravado: f.noGravado,
      exento: f.exento,
      tributos: f.tributos,
      ivaDetalle: f.ivaDetalle.map((d) => ({ ...d, pct: ALICUOTAS[d.id] ?? 0 })),
      arca: f.arca,
      items: f.items.map((i) => ({ ...i, cantidad: Number(i.cantidad), precio: Number(i.precio), bonificacionPct: Number(i.bonificacionPct), neto: Number(i.neto), iva: Number(i.iva), total: Number(i.total), pct: ALICUOTAS[i.alicuotaId] ?? 0 })),
      client: f.client,
      quote: f.quote,
      userName: f.user?.name ?? null,
      asociada: asociada ? this.fila(asociada) : null,
      notas: notas.map((n) => this.fila(n)),
    };
  }

  private fila(f: FacturaRow) {
    const t = TIPOS_CBTE[f.tipo];
    return {
      id: f.id,
      tipo: f.tipo,
      tipoNombre: t?.nombre ?? `Comprobante ${f.tipo}`,
      letra: t?.letra ?? 'C',
      clase: t?.clase ?? 'FACTURA',
      puntoVenta: f.puntoVenta,
      numero: f.estado === 'EMITIDA' ? f.numero : null,
      numeroLabel: numeroCbte(f.puntoVenta, f.estado === 'EMITIDA' ? f.numero : null),
      fecha: f.fecha,
      estado: f.estado,
      receptorNombre: f.receptorNombre,
      receptorDocTipo: f.receptorDocTipo,
      receptorDocNro: f.receptorDocNro,
      receptorCondicionIva: f.receptorCondicionIva,
      receptorCondicionNombre: CONDICIONES_IVA[f.receptorCondicionIva]?.nombre ?? '',
      netoGravado: f.netoGravado,
      iva: f.iva,
      total: f.total,
      cae: f.cae,
      caeVto: f.caeVto,
      entorno: f.entorno,
      clientId: f.clientId,
      quoteId: f.quoteId,
      asociadaId: f.asociadaId,
      error: f.estado === 'RECHAZADA' || (f.estado === 'BORRADOR' && f.arca?.errores.length) ? this.arca.explicar(f.arca?.errores ?? []) : null,
      emitidaAt: f.emitidaAt,
      createdAt: f.createdAt,
    };
  }

  // ------------------------------------------------------------ armar el borrador

  /**
   * Arma una factura a partir de un presupuesto (no la guarda: se abre en el formulario para revisarla).
   * Los equipos y repuestos ya traen el IVA; la mano de obra y los servicios van sin IVA (como en el presupuesto:
   * «si requiere factura, se suma el IVA»).
   */
  async desdePresupuesto(quoteId: string, grupo = 0) {
    const q = await this.db.query.quotes.findFirst({
      where: eq(quotes.id, quoteId),
      with: { client: true, groups: { orderBy: asc(quoteGroups.sortOrder), with: { items: { orderBy: asc(quoteItems.sortOrder) } } } },
    });
    if (!q) throw new NotFoundException('No encontramos ese presupuesto.');
    if (q.mode === 'INFORME') throw new BadRequestException('Un informe técnico no lleva precios: no se puede facturar.');
    const g = q.groups[Math.min(grupo, q.groups.length - 1)];
    if (!g?.items.length) throw new BadRequestException('El presupuesto no tiene ítems para facturar.');
    const a = await this.ajustes();
    const hayProductos = g.items.some((i) => PRODUCT_TYPES.includes(i.type));
    const hayServicios = g.items.some((i) => !PRODUCT_TYPES.includes(i.type));
    const c = q.client;
    const yaFacturado = await this.db.select({ id: facturas.id }).from(facturas).where(and(eq(facturas.quoteId, quoteId), ne(facturas.estado, 'RECHAZADA'), eq(facturas.entorno, a.entorno))).limit(1);
    return {
      quoteId,
      quoteNumber: q.number,
      grupo: g.label,
      grupos: q.groups.map((x) => x.label),
      yaFacturado: yaFacturado.length > 0,
      receptor: {
        clientId: c?.id ?? null,
        nombre: c?.razonSocial || c?.name || '',
        docTipo: c?.docTipo ?? (c?.docNro ? (c.docNro.length === 11 ? 80 : 96) : 99),
        docNro: c?.docNro ?? '',
        condicionIva: c?.condicionIva ?? 5,
        domicilio: c?.address ? [c.address, c.zone].filter(Boolean).join(', ') : (c?.zone ?? ''),
      },
      concepto: hayProductos && hayServicios ? 3 : hayServicios ? 2 : 1,
      condicionVenta: a.condicionVentaDefault,
      observaciones: `Presupuesto N° ${String(q.number).padStart(4, '0')}${q.groups.length > 1 ? ` · ${g.label}` : ''}`,
      renglones: g.items.map((i) => ({
        codigo: i.code,
        descripcion: [i.name, i.description].filter(Boolean).join(' · ').slice(0, 400),
        cantidad: Number(i.qty),
        unidad: 'u.',
        precio: i.unitPrice,
        conIva: i.ivaIncluded,
        bonificacionPct: Number(i.discountPct),
        alicuotaId: a.alicuotaDefault,
      })),
    };
  }

  /** Nota de crédito por el total de una factura emitida (se puede editar antes de emitirla, para una devolución parcial) */
  async notaCredito(id: string, by: AuthUser) {
    const f = await this.detail(id);
    if (f.estado !== 'EMITIDA' || f.clase !== 'FACTURA') throw new BadRequestException('Solo se hace una nota de crédito de una factura ya emitida.');
    const abierta = f.notas.find((n) => n.estado !== 'EMITIDA' && n.clase === 'NOTA_CREDITO');
    if (abierta) return this.detail(abierta.id);
    return this.create(
      {
        receptor: { clientId: f.clientId, nombre: f.receptorNombre, docTipo: f.receptorDocTipo, docNro: f.receptorDocNro, condicionIva: f.receptorCondicionIva, domicilio: f.receptorDomicilio },
        quoteId: f.quoteId,
        asociadaId: f.id,
        clase: 'NOTA_CREDITO',
        fecha: hoyAr(),
        concepto: f.concepto,
        servDesde: f.servDesde,
        servHasta: f.servHasta,
        vtoPago: f.concepto === 1 ? null : hoyAr(),
        condicionVenta: f.condicionVenta,
        observaciones: `Anula la ${f.tipoNombre} ${f.numeroLabel}`,
        renglones: f.items.map((i) => ({ codigo: i.codigo, descripcion: i.descripcion, cantidad: i.cantidad, unidad: i.unidad, precio: i.precio, conIva: i.conIva, bonificacionPct: i.bonificacionPct, alicuotaId: i.alicuotaId })),
      },
      by,
    );
  }

  // ------------------------------------------------------------ guardar

  async create(dto: GuardarFacturaDto, by: AuthUser) {
    const a = await this.ajustes();
    const datos = await this.armar(dto, a);
    const id = await this.db.transaction(async (tx) => {
      const [f] = await tx.insert(facturas).values({ ...datos.cabecera, userId: by.id, entorno: a.entorno }).returning({ id: facturas.id });
      await tx.insert(facturaItems).values(datos.items.map((i) => ({ ...i, facturaId: f.id })));
      return f.id;
    });
    await this.recordarCliente(dto);
    await this.activity.log({ userId: by.id, action: 'crear', entity: 'factura', entityId: id, summary: `Armó un borrador de ${TIPOS_CBTE[datos.cabecera.tipo].nombre} para ${dto.receptor.nombre}` });
    return this.detail(id);
  }

  async update(id: string, dto: GuardarFacturaDto, by: AuthUser) {
    const f = await this.db.query.facturas.findFirst({ where: eq(facturas.id, id) });
    if (!f) throw new NotFoundException('No encontramos esa factura.');
    if (f.estado === 'EMITIDA') throw new BadRequestException('Una factura emitida no se puede cambiar. Para corregirla, hacé una nota de crédito.');
    if (f.numero != null && f.arca?.resultado == null) throw new ConflictException('Esta factura quedó esperando la respuesta de ARCA. Tocá «Emitir» de nuevo para confirmar si salió antes de cambiarla.');
    const a = await this.ajustes();
    const datos = await this.armar({ ...dto, asociadaId: f.asociadaId, clase: TIPOS_CBTE[f.tipo]?.clase }, a);
    await this.db.transaction(async (tx) => {
      await tx.update(facturas).set({ ...datos.cabecera, estado: 'BORRADOR', numero: null }).where(eq(facturas.id, id));
      await tx.delete(facturaItems).where(eq(facturaItems.facturaId, id));
      await tx.insert(facturaItems).values(datos.items.map((i) => ({ ...i, facturaId: id })));
    });
    await this.recordarCliente(dto);
    await this.activity.log({ userId: by.id, action: 'editar', entity: 'factura', entityId: id, summary: `Editó el borrador de ${TIPOS_CBTE[datos.cabecera.tipo].nombre} de ${dto.receptor.nombre}` });
    return this.detail(id);
  }

  async remove(id: string, by: AuthUser) {
    const f = await this.db.query.facturas.findFirst({ where: eq(facturas.id, id) });
    if (!f) throw new NotFoundException('No encontramos esa factura.');
    if (f.estado === 'EMITIDA') throw new BadRequestException('Una factura emitida no se borra: queda registrada en ARCA. Para anularla, hacé una nota de crédito.');
    if (f.numero != null && f.arca?.resultado == null) throw new ConflictException('Esta factura quedó esperando la respuesta de ARCA. Tocá «Emitir» de nuevo para confirmar si salió antes de borrarla.');
    await this.db.delete(facturas).where(eq(facturas.id, id));
    await this.activity.log({ userId: by.id, action: 'borrar', entity: 'factura', entityId: id, summary: `Borró el borrador de ${TIPOS_CBTE[f.tipo]?.nombre ?? 'factura'} de ${f.receptorNombre}` });
    return { ok: true };
  }

  /** Valida y calcula todo lo que va en la factura. Los errores salen acá, antes de llegar a ARCA. */
  private async armar(dto: GuardarFacturaDto, a: AjustesFacturacion) {
    if (!a.puntoVenta) throw new BadRequestException('Falta el punto de venta en Administración → Facturación y ARCA.');
    const r = dto.receptor;
    const docNro = (r.docNro ?? '').replace(/\D/g, '');
    let asociada: FacturaRow | undefined;
    if (dto.asociadaId) {
      asociada = await this.db.query.facturas.findFirst({ where: eq(facturas.id, dto.asociadaId) });
      if (!asociada || asociada.estado !== 'EMITIDA') throw new BadRequestException('La factura que se corrige tiene que estar emitida.');
    }
    const clase = dto.clase ?? (asociada ? 'NOTA_CREDITO' : 'FACTURA');
    if (clase !== 'FACTURA' && !asociada) throw new BadRequestException('Una nota de crédito o débito tiene que corregir una factura emitida.');
    // La nota va con la misma letra que la factura que corrige
    const letra = asociada ? TIPOS_CBTE[asociada.tipo].letra : letraPara(a.condicion, r.condicionIva);
    const tipo = tipoPara(letra, clase);
    const calc = calcular(dto.renglones, letra);

    // Documento del cliente
    if (letra === 'A') {
      if (r.docTipo !== 80 || !cuitValido(docNro)) throw new BadRequestException('Para una factura A el cliente tiene que tener un CUIT válido.');
    } else if (r.docTipo === 80 || r.docTipo === 86) {
      if (!cuitValido(docNro)) throw new BadRequestException(`El ${DOC_TIPOS[r.docTipo]} del cliente no es válido: revisá los números.`);
    } else if (r.docTipo === 96) {
      if (docNro.length < 7 || docNro.length > 8) throw new BadRequestException('El DNI tiene 7 u 8 números.');
    }
    if (r.docTipo === 99 && letra !== 'C' && calc.total >= a.limiteConsumidorFinal)
      throw new BadRequestException(`Desde ${new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 0 }).format(a.limiteConsumidorFinal)} hay que poner el DNI o CUIT del cliente.`);
    if (docNro && docNro === a.cuit) throw new BadRequestException('El documento del cliente no puede ser el CUIT de Gesetec.');
    if (letra !== 'C' && !CONDICIONES_IVA[r.condicionIva]?.letras.includes(letra))
      throw new BadRequestException(`Un cliente «${CONDICIONES_IVA[r.condicionIva]?.nombre}» no puede recibir una factura ${letra}.`);
    if (calc.total <= 0) throw new BadRequestException('El total tiene que ser mayor a cero.');
    if (asociada && clase === 'NOTA_CREDITO') {
      const yaAcreditado = await this.db
        .select({ t: sql<number>`coalesce(sum(${facturas.total}), 0)::float` })
        .from(facturas)
        .where(and(eq(facturas.asociadaId, asociada.id), eq(facturas.estado, 'EMITIDA'), inArray(facturas.tipo, [3, 8, 13])));
      if (calc.total > r2(asociada.total - (yaAcreditado[0]?.t ?? 0)) + 0.01) throw new BadRequestException('La nota de crédito no puede ser mayor a lo que queda de la factura.');
    }

    // Fechas: la de servicios y el vencimiento solo van con servicios
    const servicios = dto.concepto === 2 || dto.concepto === 3;
    const servDesde = servicios ? (dto.servDesde ?? dto.fecha) : null;
    const servHasta = servicios ? (dto.servHasta ?? dto.fecha) : null;
    const vtoPago = servicios ? (dto.vtoPago ?? dto.fecha) : null;
    if (servicios && servHasta! < servDesde!) throw new BadRequestException('El período del servicio termina antes de empezar.');
    if (servicios && vtoPago! < dto.fecha) throw new BadRequestException('El vencimiento del pago no puede ser anterior a la fecha de la factura.');

    return {
      cabecera: {
        tipo,
        puntoVenta: a.puntoVenta,
        fecha: dto.fecha,
        concepto: dto.concepto,
        servDesde,
        servHasta,
        vtoPago,
        clientId: r.clientId ?? null,
        quoteId: dto.quoteId ?? asociada?.quoteId ?? null,
        receptorNombre: r.nombre.trim(),
        receptorDocTipo: r.docTipo,
        receptorDocNro: r.docTipo === 99 ? '0' : docNro,
        receptorCondicionIva: r.condicionIva,
        receptorDomicilio: r.domicilio?.trim() || null,
        condicionVenta: dto.condicionVenta?.trim() || null,
        observaciones: dto.observaciones?.trim() || null,
        netoGravado: calc.netoGravado,
        noGravado: calc.noGravado,
        exento: calc.exento,
        iva: calc.iva,
        tributos: calc.tributos,
        total: calc.total,
        ivaDetalle: calc.alicuotas,
        asociadaId: asociada?.id ?? null,
        arca: null,
      },
      items: dto.renglones.map((x, i) => ({
        codigo: x.codigo?.trim() || null,
        descripcion: x.descripcion.trim(),
        cantidad: x.cantidad,
        unidad: x.unidad?.trim() || 'u.',
        precio: x.precio,
        conIva: letra === 'C' ? true : x.conIva,
        bonificacionPct: x.bonificacionPct ?? 0,
        alicuotaId: x.alicuotaId,
        neto: calc.renglones[i].neto,
        iva: calc.renglones[i].iva,
        total: calc.renglones[i].total,
        sortOrder: i,
      })),
    };
  }

  /** Guarda el CUIT y la condición frente al IVA en la ficha del cliente, así la próxima factura sale sola */
  private async recordarCliente(dto: GuardarFacturaDto) {
    const r = dto.receptor;
    if (!r.clientId || r.guardarEnCliente === false) return;
    const c = await this.db.query.clients.findFirst({ where: eq(clients.id, r.clientId) });
    if (!c) return;
    await this.db
      .update(clients)
      .set({
        docTipo: r.docTipo === 99 ? null : r.docTipo,
        docNro: r.docTipo === 99 ? null : (r.docNro ?? '').replace(/\D/g, '') || null,
        condicionIva: r.condicionIva,
        razonSocial: r.nombre.trim() !== c.name ? r.nombre.trim() : c.razonSocial,
      })
      .where(eq(clients.id, c.id));
  }

  // ------------------------------------------------------------ emitir (pedir el CAE)

  async emitir(id: string, by: AuthUser) {
    const a = await this.ajustes();
    const f0 = await this.db.query.facturas.findFirst({ where: eq(facturas.id, id) });
    if (!f0) throw new NotFoundException('No encontramos esa factura.');
    if (f0.estado === 'EMITIDA') return this.detail(id);
    if (f0.entorno !== a.entorno) throw new BadRequestException(`Este borrador es de ${f0.entorno === 'homologacion' ? 'pruebas' : 'producción'} y la facturación está en ${a.entorno === 'homologacion' ? 'pruebas' : 'producción'}.`);
    const est = await this.estado();
    if (!est.listo) throw new BadRequestException(`Falta configurar la facturación: ${est.pasos.filter((p) => !p.listo).map((p) => p.texto.toLowerCase()).join(', ')}.`);
    const entorno = a.entorno;

    // Un comprobante por vez para cada punto de venta y tipo (la numeración la da ARCA y tiene que ser correlativa)
    return this.conCandado(f0.puntoVenta * 1000 + f0.tipo, async () => {
      const f = (await this.db.query.facturas.findFirst({ where: eq(facturas.id, id), with: { items: true } }))!;
      if (f.estado === 'EMITIDA') return this.detail(id);
      const hoy = hoyAr();
      const margen = f.concepto === 1 ? 5 : 10;
      if (Math.abs(dias(f.fecha, hoy)) > margen) throw new BadRequestException(`ARCA solo acepta facturas con fecha de hasta ${margen} días antes o después de hoy. Cambiá la fecha.`);
      if (f.concepto === 1 && f.fecha.slice(0, 7) !== hoy.slice(0, 7)) throw new BadRequestException('Con productos, la fecha tiene que ser de este mes.');

      // Si el intento anterior se cortó sin respuesta, primero se mira si ARCA llegó a autorizarlo
      if (f.numero != null && f.arca?.resultado == null) {
        const prev = await this.arca.consultar(entorno, a.cuit, f.puntoVenta, f.tipo, f.numero).catch((e: Error) => {
          throw new BadRequestException(`No pudimos confirmar con ARCA si la factura anterior salió: ${e.message}`);
        });
        if (prev?.cae && Math.abs(prev.total - f.total) < 0.02 && prev.docNro.replace(/^0+/, '') === f.receptorDocNro.replace(/^0+/, '')) {
          await this.marcarEmitida(f, { resultado: 'A', cae: prev.cae, caeVto: prev.caeVto, fchProceso: null, observaciones: [], errores: [] }, f.numero, by);
          return this.detail(id);
        }
      }

      const ultimo = await this.arca.ultimoAutorizado(entorno, a.cuit, f.puntoVenta, f.tipo).catch((e) => this.arcaError(e));
      const numero = ultimo + 1;
      // Otro borrador que se había quedado con este número no llegó a salir (ARCA no lo tiene): se le saca
      await this.db
        .update(facturas)
        .set({ numero: null })
        .where(and(eq(facturas.entorno, entorno), eq(facturas.tipo, f.tipo), eq(facturas.puntoVenta, f.puntoVenta), eq(facturas.numero, numero), ne(facturas.id, f.id), ne(facturas.estado, 'EMITIDA')));
      await this.db.update(facturas).set({ numero, arca: null }).where(eq(facturas.id, f.id));

      let asociado: { tipo: number; puntoVenta: number; numero: number; cuit: string; fecha: string } | null = null;
      if (f.asociadaId) {
        const as = await this.db.query.facturas.findFirst({ where: eq(facturas.id, f.asociadaId) });
        if (as?.numero) asociado = { tipo: as.tipo, puntoVenta: as.puntoVenta, numero: as.numero, cuit: a.cuit, fecha: as.fecha };
      }
      const letra = TIPOS_CBTE[f.tipo].letra;
      let res;
      try {
        res = await this.arca.solicitarCae(entorno, a.cuit, {
          tipo: f.tipo,
          puntoVenta: f.puntoVenta,
          numero,
          concepto: f.concepto,
          docTipo: f.receptorDocTipo,
          docNro: f.receptorDocNro,
          fecha: f.fecha,
          servDesde: f.servDesde,
          servHasta: f.servHasta,
          vtoPago: f.vtoPago,
          total: f.total,
          noGravado: f.noGravado,
          neto: f.netoGravado,
          exento: f.exento,
          tributos: f.tributos,
          iva: letra === 'C' ? 0 : f.iva,
          alicuotas: letra === 'C' ? [] : f.ivaDetalle,
          condicionIvaReceptor: f.receptorCondicionIva,
          asociado,
        });
      } catch (e) {
        if (e instanceof ArcaError && e.incierto) {
          // Queda con el número reservado: al volver a tocar «Emitir» se consulta si salió
          throw new BadRequestException(`${e.message} Si volvés a tocar «Emitir», primero revisamos si la factura llegó a salir.`);
        }
        await this.db.update(facturas).set({ numero: null }).where(eq(facturas.id, f.id));
        return this.arcaError(e);
      }

      if (res.resultado === 'A' && res.cae) {
        await this.marcarEmitida(f, res, numero, by);
        return this.detail(id);
      }
      const arca: ArcaRespuesta = { resultado: res.resultado || 'R', observaciones: res.observaciones, errores: res.errores.length ? res.errores : res.observaciones, fchProceso: res.fchProceso };
      await this.db.update(facturas).set({ estado: 'RECHAZADA', numero: null, arca }).where(eq(facturas.id, f.id));
      await this.activity.log({ userId: by.id, action: 'enviar', entity: 'factura', entityId: f.id, summary: `ARCA rechazó la ${TIPOS_CBTE[f.tipo].nombre} de ${f.receptorNombre}` });
      throw new BadRequestException(`ARCA la rechazó: ${this.arca.explicar(arca.errores)}`);
    });
  }

  private arcaError(e: unknown): never {
    if (e instanceof ArcaError) throw new BadRequestException(e.message);
    throw e;
  }

  private async marcarEmitida(f: FacturaRow, res: { resultado: string; cae: string | null; caeVto: string | null; fchProceso: string | null; observaciones: { code: number; msg: string }[]; errores: { code: number; msg: string }[] }, numero: number, by: AuthUser) {
    await this.db
      .update(facturas)
      .set({ estado: 'EMITIDA', numero, cae: res.cae, caeVto: res.caeVto, emitidaAt: new Date(), arca: { resultado: 'A', observaciones: res.observaciones, errores: [], fchProceso: res.fchProceso } })
      .where(eq(facturas.id, f.id));
    const t = TIPOS_CBTE[f.tipo];
    await this.activity.log({ userId: by.id, action: 'enviar', entity: 'factura', entityId: f.id, summary: `Emitió la ${t.nombre} ${numeroCbte(f.puntoVenta, numero)} a ${f.receptorNombre} (CAE ${res.cae})` });
    // Al libro de IVA ventas (las de pruebas no cuentan)
    if (f.entorno === 'produccion') {
      const signo = t.clase === 'NOTA_CREDITO' ? -1 : 1;
      const porAlicuota: Record<string, { neto: number; iva: number }> = {};
      for (const d of f.ivaDetalle) porAlicuota[String(ALICUOTAS[d.id] ?? 0)] = { neto: signo * d.base, iva: signo * d.importe };
      const fila = {
        lado: 'VENTA' as const,
        periodo: f.fecha.slice(0, 7),
        fecha: f.fecha,
        tipo: f.tipo,
        tipoTexto: t.nombre,
        puntoVenta: f.puntoVenta,
        numero,
        cuit: f.receptorDocNro === '0' ? '' : f.receptorDocNro,
        nombre: f.receptorNombre,
        cae: res.cae,
        clave: `${f.tipo}-${f.puntoVenta}-${numero}`,
        netoGravado: signo * f.netoGravado,
        noGravado: signo * f.noGravado,
        exento: signo * f.exento,
        iva: signo * (t.letra === 'C' ? 0 : f.iva),
        otrosTributos: signo * f.tributos,
        total: signo * f.total,
        porAlicuota,
        origen: 'PANEL',
        facturaId: f.id,
      };
      await this.db.insert(ivaComprobantes).values(fila).onConflictDoUpdate({ target: [ivaComprobantes.lado, ivaComprobantes.clave], set: { ...fila, updatedAt: new Date() } });
    }
  }

  private async conCandado<T>(clave: number, fn: () => Promise<T>): Promise<T> {
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(7342100, ${clave})`);
      return fn();
    });
  }

  // ------------------------------------------------------------ ayudas para el panel

  /** Clientes con sus datos fiscales, para elegir a quién facturar */
  async clientes(q?: string) {
    const conds: (SQL | undefined)[] = [];
    if (q) for (const t of tokens(q)) conds.push(or(sql`translate(lower(${clients.name}), 'áéíóúüñ', 'aeiouun') like ${'%' + t + '%'}`, ilike(clients.razonSocial, `%${t}%`), sql`coalesce(${clients.docNro}, '') like ${'%' + t.replace(/\D/g, '') + '%'}` ));
    return this.db
      .select({ id: clients.id, name: clients.name, razonSocial: clients.razonSocial, docTipo: clients.docTipo, docNro: clients.docNro, condicionIva: clients.condicionIva, address: clients.address, zone: clients.zone, phone: clients.phone })
      .from(clients)
      .where(and(...conds.filter(Boolean)))
      .orderBy(desc(clients.updatedAt))
      .limit(12);
  }

  /** Para la ficha del presupuesto: si ya tiene factura */
  async dePresupuesto(quoteId: string) {
    const a = await this.ajustes();
    const rows = await this.db.select().from(facturas).where(and(eq(facturas.quoteId, quoteId), eq(facturas.entorno, a.entorno))).orderBy(asc(facturas.createdAt));
    return rows.map((f) => this.fila(f));
  }

}
