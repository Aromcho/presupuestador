import { Body, Controller, Delete, ForbiddenException, Get, Injectable, Module, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength, ValidateIf, ValidateNested } from 'class-validator';
import { and, asc, desc, eq, inArray, isNull, or, sql, SQL } from 'drizzle-orm';
import { ActivityService } from '../activity/activity.service';
import { ClientsModule, ClientsService, digits } from '../clients/clients.module';
import { AuthUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { SessionGuard } from '../common/guards/session.guard';
import { tokens } from '../common/utils/text';
import { Database, InjectDb } from '../db/db.module';
import { CasoEstado, casoNovedades, casos, clients, quotes, type ResumenIa, users } from '../db/schema';

const ESTADOS = ['HACER', 'ESPERA', 'AGENDADO', 'LISTO', 'DESCARTADO'] as const;
const ABIERTOS: CasoEstado[] = ['HACER', 'ESPERA', 'AGENDADO'];
const NOMBRE_ESTADO: Record<CasoEstado, string> = {
  HACER: 'Hay que hacer algo',
  ESPERA: 'Esperando respuesta',
  AGENDADO: 'Agendado',
  LISTO: 'Resuelto',
  DESCARTADO: 'Se cayó',
};
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
/** Lo próximo que deja el sistema cuando escribe un cliente por WhatsApp */
const RESPONDER_WA = 'Responder el WhatsApp';
const ESPERAR_WA = 'Esperar la respuesta';
const PREFIJO_WA = { IN: 'WhatsApp del cliente: ', OUT: 'WhatsApp de Gesetec: ' } as const;
/** Asunto con el que se abre un caso por WhatsApp; la IA lo cambia solo si sigue así */
export const ASUNTO_WA = 'Consulta por WhatsApp';

/** Hoy en Argentina, como YYYY-MM-DD */
export const hoyAR = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' });
const masDias = (iso: string, n: number) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const corta = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const numero = (n: number) => String(n).padStart(4, '0');

// ------------------------------------------------------------------ DTOs

class CasoClienteDto {
  @IsOptional() @IsUUID() id?: string | null;
  @IsString() @MinLength(2, { message: 'Poné el nombre del cliente.' }) @MaxLength(120) name: string;
  @IsOptional() @IsString() @MaxLength(40) phone?: string | null;
  @IsOptional() @IsString() @MaxLength(80) zone?: string | null;
}

export class CasoDto {
  @ValidateNested() @Type(() => CasoClienteDto) client: CasoClienteDto;
  @IsString() @MinLength(2, { message: 'Contá de qué se trata.' }) @MaxLength(200) asunto: string;
  @IsOptional() @IsString() @MaxLength(300) proximo?: string | null;
  @IsOptional() @IsIn(ESTADOS) estado?: CasoEstado;
  @IsOptional() @ValidateIf((_, v) => v !== null) @Matches(FECHA) fecha?: string | null;
  @IsOptional() @IsBoolean() urgente?: boolean;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() asignadoId?: string | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() quoteId?: string | null;
  /** Primera novedad (opcional) */
  @IsOptional() @IsString() @MaxLength(2000) nota?: string | null;
}

export class CasoCambioDto {
  @IsOptional() @ValidateNested() @Type(() => CasoClienteDto) client?: CasoClienteDto;
  @IsOptional() @IsString() @MinLength(2) @MaxLength(200) asunto?: string;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(300) proximo?: string | null;
  @IsOptional() @IsIn(ESTADOS) estado?: CasoEstado;
  @IsOptional() @ValidateIf((_, v) => v !== null) @Matches(FECHA) fecha?: string | null;
  @IsOptional() @IsBoolean() urgente?: boolean;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() asignadoId?: string | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() quoteId?: string | null;
}

class NovedadDto {
  @IsString() @MinLength(1) @MaxLength(2000) texto: string;
}

class CasosQuery {
  /** abiertos (por defecto) · cerrados · todos */
  @IsOptional() @IsIn(['abiertos', 'cerrados', 'todos']) vista?: 'abiertos' | 'cerrados' | 'todos';
  @IsOptional() @IsString() @MaxLength(120) q?: string;
  @IsOptional() @IsString() @MaxLength(40) asignado?: string;
  @IsOptional() @IsUUID() clientId?: string;
  @IsOptional() @IsUUID() quoteId?: string;
}

// ------------------------------------------------------------------ servicio

@Injectable()
export class SeguimientoService {
  constructor(
    @InjectDb() private readonly db: Database,
    private readonly clientsSvc: ClientsService,
    private readonly activity: ActivityService,
  ) {}

  async list(q: CasosQuery, by: AuthUser) {
    const conds: (SQL | undefined)[] = [];
    const vista = q.vista ?? 'abiertos';
    if (vista === 'abiertos') conds.push(inArray(casos.estado, ABIERTOS));
    if (vista === 'cerrados') conds.push(inArray(casos.estado, ['LISTO', 'DESCARTADO']));
    if (q.clientId) conds.push(eq(casos.clientId, q.clientId));
    if (q.quoteId) conds.push(eq(casos.quoteId, q.quoteId));
    if (q.asignado === 'yo') conds.push(eq(casos.asignadoId, by.id));
    else if (q.asignado === 'nadie') conds.push(isNull(casos.asignadoId));
    else if (q.asignado && /^[0-9a-f-]{36}$/i.test(q.asignado)) conds.push(eq(casos.asignadoId, q.asignado));
    if (q.q) {
      for (const t of tokens(q.q)) {
        const d = digits(t);
        conds.push(
          or(
            sql`translate(lower(${clients.name}), 'áéíóúüñ', 'aeiouun') like ${'%' + t + '%'}`,
            sql`translate(lower(${casos.asunto}), 'áéíóúüñ', 'aeiouun') like ${'%' + t + '%'}`,
            sql`translate(lower(coalesce(${casos.proximo}, '')), 'áéíóúüñ', 'aeiouun') like ${'%' + t + '%'}`,
            sql`translate(lower(coalesce(${clients.zone}, '')), 'áéíóúüñ', 'aeiouun') like ${'%' + t + '%'}`,
            d.length >= 4 ? sql`regexp_replace(coalesce(${clients.phone}, ''), '\\D', '', 'g') like ${'%' + d + '%'}` : undefined,
          ),
        );
      }
    }
    const rows = await this.db
      .select({
        caso: casos,
        client: { id: clients.id, name: clients.name, phone: clients.phone, zone: clients.zone },
        quote: { id: quotes.id, number: quotes.number, title: quotes.title, status: quotes.status, mode: quotes.mode },
        asignado: { id: users.id, name: users.name },
        ultima: sql<{ texto: string; createdAt: string; manual: boolean } | null>`(
          select json_build_object('texto', n.texto, 'createdAt', n.created_at, 'manual', n.manual)
          from caso_novedades n where n.caso_id = ${casos.id} order by n.created_at desc limit 1)`,
        novedades: sql<number>`(select count(*)::int from caso_novedades n where n.caso_id = ${casos.id} and n.manual)`,
      })
      .from(casos)
      .leftJoin(clients, eq(casos.clientId, clients.id))
      .leftJoin(quotes, eq(casos.quoteId, quotes.id))
      .leftJoin(users, eq(casos.asignadoId, users.id))
      .where(and(...conds.filter(Boolean)))
      .orderBy(
        ...(vista === 'cerrados'
          ? [desc(casos.cerradoAt)]
          : [desc(casos.urgente), sql`${casos.fecha} asc nulls last`, sql`case ${casos.estado} when 'HACER' then 0 when 'AGENDADO' then 1 else 2 end`, desc(casos.updatedAt)]),
      )
      .limit(vista === 'abiertos' ? 500 : 150);
    return rows.map((r) => this.fila(r));
  }

  /** Para el inicio y el menú: qué hay para hoy */
  async resumen() {
    const hoy = hoyAR();
    const [r] = await this.db
      .select({
        abiertos: sql<number>`count(*)::int`,
        hacer: sql<number>`count(*) filter (where ${casos.estado} = 'HACER')::int`,
        espera: sql<number>`count(*) filter (where ${casos.estado} = 'ESPERA')::int`,
        agendado: sql<number>`count(*) filter (where ${casos.estado} = 'AGENDADO')::int`,
        atrasados: sql<number>`count(*) filter (where ${casos.fecha} < ${hoy})::int`,
        hoy: sql<number>`count(*) filter (where ${casos.fecha} = ${hoy})::int`,
        urgentes: sql<number>`count(*) filter (where ${casos.urgente})::int`,
      })
      .from(casos)
      .where(inArray(casos.estado, ABIERTOS));
    return { ...r, fecha: hoy };
  }

  async detail(id: string) {
    const c = await this.db.query.casos.findFirst({
      where: eq(casos.id, id),
      with: {
        client: true,
        quote: { columns: { id: true, number: true, title: true, status: true, mode: true, sentAt: true } },
        asignado: { columns: { id: true, name: true } },
        novedades: { orderBy: desc(casoNovedades.createdAt), with: { user: { columns: { id: true, name: true } } } },
      },
    });
    if (!c) throw new NotFoundException('No encontramos ese caso.');
    const creador = c.createdBy ? await this.db.query.users.findFirst({ where: eq(users.id, c.createdBy), columns: { name: true } }) : null;
    return {
      ...c,
      quote: c.quote ? { ...c.quote, numberLabel: numero(c.quote.number) } : null,
      creadoPor: creador?.name ?? null,
      novedades: c.novedades.map((n) => ({ id: n.id, texto: n.texto, manual: n.manual, createdAt: n.createdAt, user: n.user })),
    };
  }

  async equipo() {
    return this.db.select({ id: users.id, name: users.name }).from(users).where(eq(users.active, true)).orderBy(asc(users.name));
  }

  async create(dto: CasoDto, by: AuthUser, origen: 'MANUAL' | 'PRESUPUESTO' = 'MANUAL') {
    const client = await this.cliente(dto.client);
    const estado = dto.estado ?? 'HACER';
    const [c] = await this.db
      .insert(casos)
      .values({
        clientId: client.id,
        quoteId: dto.quoteId ?? null,
        asunto: dto.asunto.trim(),
        proximo: dto.proximo?.trim() || null,
        estado,
        fecha: dto.fecha ?? null,
        urgente: dto.urgente ?? false,
        asignadoId: dto.asignadoId ?? null,
        origen,
        createdBy: by.id,
        cerradoAt: ABIERTOS.includes(estado) ? null : new Date(),
      })
      .returning();
    const nota = dto.nota?.trim();
    if (nota) await this.db.insert(casoNovedades).values({ casoId: c.id, userId: by.id, texto: nota, manual: true });
    await this.activity.log({ userId: by.id, action: 'crear', entity: 'caso', entityId: c.id, summary: `Abrió el caso de ${client.name}: ${c.asunto}` });
    return this.detail(c.id);
  }

  async update(id: string, dto: CasoCambioDto, by: AuthUser) {
    const antes = await this.db.query.casos.findFirst({ where: eq(casos.id, id) });
    if (!antes) throw new NotFoundException('No encontramos ese caso.');
    const set: Partial<typeof casos.$inferInsert> = {};
    if (dto.client) set.clientId = (await this.cliente(dto.client)).id;
    if (dto.asunto !== undefined) set.asunto = dto.asunto.trim();
    if (dto.proximo !== undefined) set.proximo = dto.proximo?.trim() || null;
    if (dto.urgente !== undefined) set.urgente = dto.urgente;
    if (dto.asignadoId !== undefined) set.asignadoId = dto.asignadoId;
    if (dto.quoteId !== undefined) set.quoteId = dto.quoteId;
    if (dto.fecha !== undefined) set.fecha = dto.fecha;
    if (dto.estado !== undefined) {
      set.estado = dto.estado;
      const abierto = ABIERTOS.includes(dto.estado);
      if (!abierto && ABIERTOS.includes(antes.estado)) set.cerradoAt = new Date();
      if (abierto) set.cerradoAt = null;
    }
    if (!Object.keys(set).length) return this.detail(id);
    await this.db.update(casos).set(set).where(eq(casos.id, id));

    // Lo que cambió queda anotado, así se ve la historia del caso
    const notas: string[] = [];
    const cambiaEstado = dto.estado !== undefined && dto.estado !== antes.estado;
    const cambiaFecha = dto.fecha !== undefined && dto.fecha !== antes.fecha;
    if (cambiaEstado) notas.push(`Pasó a «${NOMBRE_ESTADO[dto.estado!]}»${dto.estado === 'AGENDADO' && (set.fecha ?? antes.fecha) ? ` para el ${corta((set.fecha ?? antes.fecha)!)}` : ''}.`);
    else if (cambiaFecha) notas.push(dto.fecha ? `Lo pasó para el ${corta(dto.fecha)}.` : 'Le sacó la fecha.');
    if (dto.asignadoId !== undefined && dto.asignadoId !== antes.asignadoId) {
      const u = dto.asignadoId ? await this.db.query.users.findFirst({ where: eq(users.id, dto.asignadoId), columns: { name: true } }) : null;
      notas.push(u ? `Se lo asignó a ${u.name}.` : 'Quedó sin asignar.');
    }
    if (dto.urgente !== undefined && dto.urgente !== antes.urgente) notas.push(dto.urgente ? 'Lo marcó como urgente.' : 'Ya no es urgente.');
    if (notas.length) await this.db.insert(casoNovedades).values({ casoId: id, userId: by.id, texto: notas.join(' '), manual: false });
    return this.detail(id);
  }

  async novedad(id: string, texto: string, by: AuthUser) {
    const c = await this.db.query.casos.findFirst({ where: eq(casos.id, id), columns: { id: true } });
    if (!c) throw new NotFoundException('No encontramos ese caso.');
    await this.db.insert(casoNovedades).values({ casoId: id, userId: by.id, texto: texto.trim(), manual: true });
    await this.db.update(casos).set({ updatedAt: new Date() }).where(eq(casos.id, id));
    return this.detail(id);
  }

  async remove(id: string, by: AuthUser) {
    const c = await this.db.query.casos.findFirst({ where: eq(casos.id, id) });
    if (!c) throw new NotFoundException('No encontramos ese caso.');
    if (by.role !== 'ADMIN' && c.createdBy !== by.id) throw new ForbiddenException('Solo el administrador o quien lo cargó puede borrarlo. Si ya está resuelto, marcalo como «Resuelto».');
    await this.db.delete(casos).where(eq(casos.id, id));
    await this.activity.log({ userId: by.id, action: 'borrar', entity: 'caso', entityId: id, summary: `Borró el caso «${c.asunto}»` });
    return { ok: true };
  }

  // ------------------------------------------------------------ conexión con los presupuestos

  /**
   * Al mandar un presupuesto, queda en seguimiento esperando la respuesta (para volver a escribirle en 2 días).
   * Si el cliente ya tenía un caso abierto, se le suma el presupuesto a ese caso.
   */
  async alEnviarPresupuesto(q: { id: string; number: number; title: string; clientId: string | null }, by: AuthUser) {
    if (!q.clientId) return;
    const nota = `Se mandó el presupuesto N° ${numero(q.number)} por WhatsApp.`;
    const fecha = masDias(hoyAR(), 2);
    const [delPresupuesto] = await this.db.select().from(casos).where(eq(casos.quoteId, q.id)).limit(1);
    if (delPresupuesto) {
      if (ABIERTOS.includes(delPresupuesto.estado)) {
        await this.db.update(casos).set({ estado: 'ESPERA', fecha, proximo: 'Preguntarle si lo vio' }).where(eq(casos.id, delPresupuesto.id));
        await this.db.insert(casoNovedades).values({ casoId: delPresupuesto.id, userId: by.id, texto: `Se reenvió el presupuesto N° ${numero(q.number)}.`, manual: false });
      }
      return;
    }
    const [abierto] = await this.db
      .select()
      .from(casos)
      .where(and(eq(casos.clientId, q.clientId), inArray(casos.estado, ABIERTOS), isNull(casos.quoteId)))
      .orderBy(desc(casos.updatedAt))
      .limit(1);
    if (abierto) {
      await this.db.update(casos).set({ quoteId: q.id, estado: 'ESPERA', fecha, proximo: 'Preguntarle si lo vio' }).where(eq(casos.id, abierto.id));
      await this.db.insert(casoNovedades).values({ casoId: abierto.id, userId: by.id, texto: nota, manual: false });
      return;
    }
    const [c] = await this.db
      .insert(casos)
      .values({ clientId: q.clientId, quoteId: q.id, asunto: q.title || 'Presupuesto', proximo: 'Preguntarle si lo vio', estado: 'ESPERA', fecha, origen: 'PRESUPUESTO', createdBy: by.id, asignadoId: by.id })
      .returning({ id: casos.id });
    await this.db.insert(casoNovedades).values({ casoId: c.id, userId: by.id, texto: nota, manual: false });
  }

  /** Cuando se marca la respuesta del presupuesto, el caso se acomoda solo */
  async alResponder(quote: { id: string; number: number }, status: string, by: AuthUser) {
    const [c] = await this.db
      .select()
      .from(casos)
      .where(and(eq(casos.quoteId, quote.id), inArray(casos.estado, ABIERTOS)))
      .limit(1);
    if (!c) return;
    if (status === 'ACEPTADO') {
      await this.db.update(casos).set({ estado: 'HACER', proximo: 'Coordinar el trabajo', fecha: hoyAR() }).where(eq(casos.id, c.id));
      await this.db.insert(casoNovedades).values({ casoId: c.id, userId: by.id, texto: `Aceptó el presupuesto N° ${numero(quote.number)}.`, manual: false });
    } else if (status === 'RECHAZADO') {
      await this.db.update(casos).set({ estado: 'DESCARTADO', cerradoAt: new Date() }).where(eq(casos.id, c.id));
      await this.db.insert(casoNovedades).values({ casoId: c.id, userId: by.id, texto: `No aceptó el presupuesto N° ${numero(quote.number)}.`, manual: false });
    }
  }

  // ------------------------------------------------------------ conexión con WhatsApp

  /**
   * Cada mensaje de WhatsApp (de un cliente conocido) queda como novedad en su caso abierto y lo acomoda:
   * - Escribe el cliente y el caso estaba «Esperando respuesta» → pasa a «Hay que hacer algo» para hoy.
   * - Escribe el cliente y no tiene caso abierto → se abre uno nuevo (salvo que se haya cerrado uno en las últimas 24 h).
   * - Le responden desde el celular y el caso estaba solo para «Responder el WhatsApp» → pasa a «Esperando respuesta».
   * Varios mensajes seguidos (30 min) del mismo lado se juntan en una sola novedad.
   * Devuelve el id del caso donde quedó, o null.
   */
  async alRecibirWhatsapp(m: { clientId: string; clientName: string; direccion: 'IN' | 'OUT'; resumen: string; enviadoAt: Date }): Promise<string | null> {
    const [abierto] = await this.db
      .select()
      .from(casos)
      .where(and(eq(casos.clientId, m.clientId), inArray(casos.estado, ABIERTOS)))
      .orderBy(desc(casos.updatedAt))
      .limit(1);

    if (!abierto) {
      if (m.direccion === 'OUT') return null; // escribirle a alguien no abre un caso
      const [reciente] = await this.db
        .select({ id: casos.id })
        .from(casos)
        .where(and(eq(casos.clientId, m.clientId), sql`${casos.cerradoAt} > now() - interval '24 hours'`))
        .limit(1);
      if (reciente) return null; // un «gracias» después de cerrar no abre otro caso
      const [c] = await this.db
        .insert(casos)
        .values({ clientId: m.clientId, asunto: ASUNTO_WA, proximo: RESPONDER_WA, estado: 'HACER', fecha: hoyAR(), origen: 'WHATSAPP' })
        .returning({ id: casos.id });
      await this.db.insert(casoNovedades).values({ casoId: c.id, texto: `${PREFIJO_WA.IN}${m.resumen}`, manual: false, createdAt: m.enviadoAt });
      await this.activity.log({ action: 'crear', entity: 'caso', entityId: c.id, summary: `Se abrió el caso de ${m.clientName} por un WhatsApp` });
      return c.id;
    }

    await this.notaWhatsapp(abierto.id, m.direccion, m.resumen, m.enviadoAt);
    const set: Partial<typeof casos.$inferInsert> = { updatedAt: new Date() };
    let cambio: string | null = null;
    if (m.direccion === 'IN' && abierto.estado === 'ESPERA') {
      Object.assign(set, { estado: 'HACER', proximo: RESPONDER_WA, fecha: hoyAR() });
      cambio = `Respondió por WhatsApp. Pasó a «${NOMBRE_ESTADO.HACER}».`;
    } else if (m.direccion === 'OUT' && abierto.estado === 'HACER' && abierto.proximo === RESPONDER_WA) {
      Object.assign(set, { estado: 'ESPERA', proximo: ESPERAR_WA, fecha: masDias(hoyAR(), 2) });
      cambio = `Le respondieron por WhatsApp. Pasó a «${NOMBRE_ESTADO.ESPERA}».`;
    }
    await this.db.update(casos).set(set).where(eq(casos.id, abierto.id));
    if (cambio) await this.db.insert(casoNovedades).values({ casoId: abierto.id, texto: cambio, manual: false });
    return abierto.id;
  }

  /**
   * Un número nuevo que la IA leyó como consulta: abre su caso con lo que surge de la charla.
   * Si el cliente ya tenía uno abierto (estaba cargado a mano, sin teléfono), el mensaje va ahí.
   */
  async abrirPorWhatsapp(m: {
    clientId: string;
    clientName: string;
    resumen: string;
    enviadoAt: Date;
    lectura: (ResumenIa & { asunto: string | null; estado: CasoEstado | null; fecha: string | null }) | null;
  }): Promise<string | null> {
    const [abierto] = await this.db
      .select({ id: casos.id })
      .from(casos)
      .where(and(eq(casos.clientId, m.clientId), inArray(casos.estado, ABIERTOS)))
      .limit(1);
    if (abierto) return this.alRecibirWhatsapp({ ...m, direccion: 'IN' });

    const l = m.lectura;
    const estado = l?.estado && ABIERTOS.includes(l.estado) && (l.estado !== 'AGENDADO' || l.fecha) ? l.estado : 'HACER';
    const [c] = await this.db
      .insert(casos)
      .values({
        clientId: m.clientId,
        asunto: l?.asunto ?? ASUNTO_WA,
        proximo: l?.proximo ?? (estado === 'ESPERA' ? ESPERAR_WA : RESPONDER_WA),
        estado,
        fecha: this.fechaPara(estado, l?.fecha ?? null),
        origen: 'WHATSAPP',
        ...(l ? { resumenIa: { pidio: l.pidio, equipo: l.equipo, falta: l.falta, proximo: l.proximo }, resumenIaAt: new Date() } : {}),
      })
      .returning({ id: casos.id });
    await this.db.insert(casoNovedades).values({ casoId: c.id, texto: `${PREFIJO_WA.IN}${m.resumen}`, manual: false, createdAt: m.enviadoAt });
    await this.activity.log({ action: 'crear', entity: 'caso', entityId: c.id, summary: `Se abrió el caso de ${m.clientName} por un WhatsApp` });
    return c.id;
  }

  /** Para cuándo queda un caso de WhatsApp según de quién depende */
  private fechaPara(estado: CasoEstado, acordada: string | null) {
    return estado === 'AGENDADO' ? acordada : estado === 'ESPERA' ? masDias(hoyAR(), 2) : hoyAR();
  }

  /**
   * La IA solo puede cambiar casos creados por WhatsApp y que sigan abiertos. El estado, lo próximo y la fecha van juntos,
   * así no queda «Esperando» con «Responder el WhatsApp» atrasado. Lo próximo que escribió alguien a mano no se pisa.
   */
  async alLeerWhatsapp(
    caso: { id: string; estado: CasoEstado; proximo: string | null; resumenIa: ResumenIa | null },
    lectura: { estado: CasoEstado | null; fecha: string | null; proximo: string | null },
  ) {
    if (!ABIERTOS.includes(caso.estado)) return false;
    const estadoNuevo = lectura.estado && (lectura.estado !== 'AGENDADO' || lectura.fecha) ? lectura.estado : caso.estado;
    const cambia = estadoNuevo !== caso.estado;
    const cerrado = !ABIERTOS.includes(estadoNuevo);
    const delSistema = !caso.proximo || [RESPONDER_WA, ESPERAR_WA].includes(caso.proximo) || caso.proximo === caso.resumenIa?.proximo;
    const porDefecto = estadoNuevo === 'HACER' ? RESPONDER_WA : estadoNuevo === 'ESPERA' ? ESPERAR_WA : null;
    const proximo = delSistema && !cerrado ? (lectura.proximo ?? (cambia ? porDefecto : null)) : null;
    if (!cambia && (!proximo || proximo === caso.proximo)) return false;
    const [actualizado] = await this.db
      .update(casos)
      .set({
        ...(proximo ? { proximo } : {}),
        ...(cambia ? { estado: estadoNuevo, cerradoAt: cerrado ? new Date() : null, updatedAt: new Date() } : {}),
        ...(cambia && !cerrado ? { fecha: this.fechaPara(estadoNuevo, lectura.fecha) } : {}),
      })
      .where(and(eq(casos.id, caso.id), eq(casos.origen, 'WHATSAPP'), eq(casos.estado, caso.estado)))
      .returning({ id: casos.id });
    if (!actualizado || !cambia) return false;
    await this.db.insert(casoNovedades).values({
      casoId: caso.id,
      texto: `La IA pasó el seguimiento a «${NOMBRE_ESTADO[estadoNuevo]}».`,
      manual: false,
    });
    return true;
  }

  /** Novedad con el mensaje; si la última es del mismo lado y de hace menos de 30 min, se suma ahí */
  private async notaWhatsapp(casoId: string, direccion: 'IN' | 'OUT', resumen: string, cuando: Date) {
    const prefijo = PREFIJO_WA[direccion];
    const [ultima] = await this.db.select().from(casoNovedades).where(eq(casoNovedades.casoId, casoId)).orderBy(desc(casoNovedades.createdAt)).limit(1);
    if (ultima && !ultima.manual && ultima.texto.startsWith(prefijo) && cuando.getTime() - ultima.createdAt.getTime() < 30 * 60_000 && ultima.texto.length + resumen.length < 1900) {
      await this.db.update(casoNovedades).set({ texto: `${ultima.texto}\n${resumen}` }).where(eq(casoNovedades.id, ultima.id));
      return;
    }
    await this.db.insert(casoNovedades).values({ casoId, texto: `${prefijo}${resumen}`, manual: false, createdAt: cuando });
  }

  // ------------------------------------------------------------ ayudas

  /** Cliente del caso: por id, por teléfono o por el mismo nombre; si no está, se crea */
  private async cliente(dto: CasoClienteDto) {
    if (!dto.id && digits(dto.phone).length < 6) {
      const [mismo] = await this.db
        .select({ id: clients.id })
        .from(clients)
        .where(sql`translate(lower(trim(${clients.name})), 'áéíóúüñ', 'aeiouun') = translate(lower(trim(${dto.name})), 'áéíóúüñ', 'aeiouun')`)
        .limit(1);
      if (mismo) return this.clientsSvc.upsert({ ...dto, id: mismo.id, phone: dto.phone || undefined, zone: dto.zone || undefined });
    }
    return this.clientsSvc.upsert({ ...dto, phone: dto.phone || undefined, zone: dto.zone || undefined });
  }

  private fila(r: {
    caso: typeof casos.$inferSelect;
    client: { id: string | null; name: string | null; phone: string | null; zone: string | null } | null;
    quote: { id: string | null; number: number | null; title: string | null; status: string | null; mode: string | null } | null;
    asignado: { id: string | null; name: string | null } | null;
    ultima: { texto: string; createdAt: string; manual: boolean } | null;
    novedades: number;
  }) {
    return {
      ...r.caso,
      client: r.client?.id ? r.client : null,
      quote: r.quote?.id ? { ...r.quote, numberLabel: numero(r.quote.number ?? 0) } : null,
      asignado: r.asignado?.id ? r.asignado : null,
      ultima: r.ultima,
      novedades: r.novedades,
    };
  }
}

// ------------------------------------------------------------------ rutas

@ApiTags('seguimiento')
@UseGuards(SessionGuard)
@Controller('seguimiento')
export class SeguimientoController {
  constructor(private readonly svc: SeguimientoService) {}

  @Get() list(@Query() q: CasosQuery, @CurrentUser() by: AuthUser) {
    return this.svc.list(q, by);
  }
  @Get('resumen') resumen() {
    return this.svc.resumen();
  }
  @Get('equipo') equipo() {
    return this.svc.equipo();
  }
  @Get(':id') get(@Param('id', ParseUUIDPipe) id: string) {
    return this.svc.detail(id);
  }
  @Post() create(@Body() dto: CasoDto, @CurrentUser() by: AuthUser) {
    return this.svc.create(dto, by);
  }
  @Patch(':id') update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: CasoCambioDto, @CurrentUser() by: AuthUser) {
    return this.svc.update(id, dto, by);
  }
  @Post(':id/novedades') novedad(@Param('id', ParseUUIDPipe) id: string, @Body() dto: NovedadDto, @CurrentUser() by: AuthUser) {
    return this.svc.novedad(id, dto.texto, by);
  }
  @Delete(':id') remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() by: AuthUser) {
    return this.svc.remove(id, by);
  }
}

@Module({
  imports: [ClientsModule],
  controllers: [SeguimientoController],
  providers: [SeguimientoService],
  exports: [SeguimientoService],
})
export class SeguimientoModule {}

