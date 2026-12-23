import {
  Controller,
  Get,
  HttpCode,
  Injectable,
  Logger,
  Module,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
  type RawBodyRequest,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiExcludeEndpoint, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { IsOptional, IsUUID } from 'class-validator';
import { and, desc, eq, gt, sql } from 'drizzle-orm';
import type { Request, Response } from 'express';
import { ClientsModule, ClientsService } from '../clients/clients.module';
import { SessionGuard } from '../common/guards/session.guard';
import { Database, InjectDb } from '../db/db.module';
import { casos, clients, whatsappMensajes } from '../db/schema';
import { ASUNTO_WA, hoyAR, SeguimientoModule, SeguimientoService } from '../seguimiento/seguimiento.module';
import { Resumidor } from './resumidor';
import { Transcriptor } from './transcriptor';
import { type MensajeEntrante, YCloud } from './ycloud';

const ETIQUETA: Record<string, string> = {
  image: '(foto)',
  audio: '(audio)',
  video: '(video)',
  document: '(archivo)',
  sticker: '(sticker)',
  location: '(ubicación)',
  contacts: '(contacto)',
};

/** Texto corto del mensaje para la novedad del caso (un audio va con lo que dijo, si se pudo pasar a texto) */
export const resumenMensaje = (m: { tipo: string; texto?: string | null; transcripcion?: string | null }, max = 600) => {
  const etiqueta = m.tipo === 'text' ? '' : (ETIQUETA[m.tipo] ?? `(${m.tipo})`);
  const audio = m.tipo === 'audio' ? (m.transcripcion ? m.transcripcion.trim() : m.transcripcion === '' ? 'sin voz' : '') : '';
  return [etiqueta, m.texto?.trim(), audio].filter(Boolean).join(' ').replace(/\s+/g, ' ').slice(0, max) || '(mensaje)';
};

/** Cuánto esperar después del último mensaje para releer la charla (varios mensajes seguidos = una sola lectura) */
const ESPERA_RESUMEN_S = 90;
/** Cuántos mensajes de la charla lee la IA (los más nuevos) */
const MENSAJES_RESUMEN = 80;

class MensajesQuery {
  @IsOptional() @IsUUID() clientId?: string;
  @IsOptional() @IsUUID() casoId?: string;
}

@Injectable()
export class WhatsappService {
  private readonly logger = new Logger('WhatsApp');
  readonly ycloud: YCloud;
  /** WHATSAPP_CASOS_NUEVOS=todos: un número que no es cliente también se carga como cliente y abre caso */
  private readonly abrirDesconocidos: boolean;
  private readonly transcriptor: Transcriptor;
  private readonly resumidor: Resumidor;
  private readonly esperaResumenMs: number;
  /** Mensajes de un mismo número se procesan en orden, de a uno */
  private readonly colas = new Map<string, Promise<void>>();
  /** Lectura pendiente de cada caso (se corre la hora con cada mensaje nuevo) */
  private readonly pendientes = new Map<string, NodeJS.Timeout>();

  constructor(
    @InjectDb() private readonly db: Database,
    private readonly clientsSvc: ClientsService,
    private readonly seguimiento: SeguimientoService,
    config: ConfigService,
  ) {
    this.ycloud = new YCloud(config.get<string>('YCLOUD_WEBHOOK_SECRET') || undefined, config.get<string>('YCLOUD_API_KEY') || undefined);
    this.abrirDesconocidos = (config.get<string>('WHATSAPP_CASOS_NUEVOS') ?? '').trim().toLowerCase() === 'todos';
    this.transcriptor = new Transcriptor({ url: config.get<string>('TRANSCRIPTOR_URL'), token: config.get<string>('TRANSCRIPTOR_TOKEN'), groqKey: config.get<string>('GROQ_API_KEY') });
    this.resumidor = new Resumidor(config.get<string>('ANTHROPIC_API_KEY') || undefined, config.get<string>('WA_AI_MODEL') || undefined, config.get<string>('ANTHROPIC_BASE_URL') || undefined);
    const espera = Number(config.get<string>('WA_RESUMEN_ESPERA_S'));
    this.esperaResumenMs = (Number.isFinite(espera) && espera >= 0 ? espera : ESPERA_RESUMEN_S) * 1000;
    if (!this.ycloud.configurado) this.logger.warn('Falta YCLOUD_WEBHOOK_SECRET: el webhook de WhatsApp no acepta avisos');
    if (!this.transcriptor.configurado) this.logger.warn('Falta TRANSCRIPTOR_URL y TRANSCRIPTOR_TOKEN (o GROQ_API_KEY): los audios de WhatsApp no se pasan a texto');
    if (!this.resumidor.configurado) this.logger.warn('Falta ANTHROPIC_API_KEY: la IA no completa el resumen de los casos de WhatsApp');
  }

  /** Guarda el mensaje (una sola vez por wamid) y actualiza el seguimiento del cliente */
  async recibir(m: MensajeEntrante) {
    let cliente = await this.clientePorTelefono(m.telefono);
    if (!cliente && m.direccion === 'IN' && !m.historial && this.abrirDesconocidos) {
      cliente = await this.clientsSvc.upsert({ name: m.nombreContacto?.trim() || `+${m.telefono}`, phone: `+${m.telefono}` });
    }

    const [guardado] = await this.db
      .insert(whatsappMensajes)
      .values({
        wamid: m.wamid,
        direccion: m.direccion,
        telefono: m.telefono,
        nombreContacto: m.nombreContacto ?? null,
        clientId: cliente?.id ?? null,
        tipo: m.tipo,
        texto: m.texto ?? null,
        adjuntoUrl: m.adjuntoUrl ?? null,
        adjuntoMime: m.adjuntoMime ?? null,
        respondeA: m.respondeA ?? null,
        historial: m.historial,
        enviadoAt: m.enviadoAt,
      })
      .onConflictDoNothing({ target: whatsappMensajes.wamid })
      .returning({ id: whatsappMensajes.id });
    if (!guardado) return; // aviso repetido: ya estaba
    this.logger.log(`Mensaje ${m.direccion === 'IN' ? 'del cliente' : 'de Gesetec'} (${m.tipo})${m.historial ? ' del historial' : ''}${cliente ? '' : ' de un número que no es cliente'}`);

    // El historial viejo queda guardado pero no mueve el seguimiento
    if (m.historial) return;
    // YCloud recibe el OK enseguida; el audio a texto, el seguimiento y la IA siguen aparte, en orden por número
    const previo = this.colas.get(m.telefono) ?? Promise.resolve();
    const siguiente = previo.then(() => this.procesar(guardado.id, m, cliente)).catch((err) => this.logger.error(`No se pudo procesar el mensaje: ${(err as Error).message}`));
    this.colas.set(m.telefono, siguiente);
    void siguiente.finally(() => {
      if (this.colas.get(m.telefono) === siguiente) this.colas.delete(m.telefono);
    });
  }

  /** Espera a que se termine lo pendiente (para las pruebas y al apagar) */
  async terminarPendientes() {
    await Promise.all([...this.colas.values()]);
  }

  private async procesar(id: string, m: MensajeEntrante, cliente: { id: string; name: string } | null) {
    let transcripcion: string | null = null;
    if (m.tipo === 'audio' && m.adjuntoUrl && this.transcriptor.configurado) {
      const archivo = await this.ycloud.bajarAdjunto(m.adjuntoUrl);
      if (archivo) {
        const t = await this.transcriptor.transcribir(archivo.data, m.adjuntoMime ?? archivo.mime);
        transcripcion = t.ok ? t.texto.slice(0, 8000) : t.motivo === 'ilegible' ? '' : null;
        if (transcripcion !== null) await this.db.update(whatsappMensajes).set({ transcripcion }).where(eq(whatsappMensajes.id, id));
      }
    }
    if (!cliente) return;

    let casoId: string | null = null;
    try {
      casoId = await this.seguimiento.alRecibirWhatsapp({
        clientId: cliente.id,
        clientName: cliente.name,
        direccion: m.direccion,
        resumen: resumenMensaje({ ...m, transcripcion }),
        enviadoAt: m.enviadoAt,
      });
      if (casoId) await this.db.update(whatsappMensajes).set({ casoId }).where(eq(whatsappMensajes.id, id));
    } catch (err) {
      // El mensaje ya quedó guardado: un error del seguimiento no hace que YCloud lo reintente
      this.logger.error(`No se pudo actualizar el seguimiento: ${(err as Error).message}`);
    }
    if (casoId) this.programarResumen(casoId);
  }

  /** La IA relee la charla un rato después del último mensaje */
  private programarResumen(casoId: string) {
    if (!this.resumidor.configurado) return;
    clearTimeout(this.pendientes.get(casoId));
    const t = setTimeout(() => {
      this.pendientes.delete(casoId);
      this.resumir(casoId).catch((err) => this.logger.error(`No se pudo resumir el caso: ${(err as Error).message}`));
    }, this.esperaResumenMs);
    t.unref();
    this.pendientes.set(casoId, t);
  }

  /** Lee la charla del cliente y deja el resumen en el caso; el asunto solo cambia si sigue el que puso el sistema */
  async resumir(casoId: string) {
    const caso = await this.db.query.casos.findFirst({ where: eq(casos.id, casoId), with: { client: { columns: { name: true } } } });
    if (!caso?.clientId) return;
    const desde = new Date(Date.now() - 60 * 24 * 3600_000);
    const mensajes = await this.db
      .select()
      .from(whatsappMensajes)
      .where(and(eq(whatsappMensajes.clientId, caso.clientId), gt(whatsappMensajes.enviadoAt, desde)))
      .orderBy(desc(whatsappMensajes.enviadoAt))
      .limit(MENSAJES_RESUMEN);
    if (!mensajes.length) return;
    const formatearFecha = (d: Date) => d.toLocaleString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
    const charla = mensajes
      .reverse()
      .map((x) => `[${formatearFecha(x.enviadoAt)}] ${x.direccion === 'IN' ? 'Cliente' : 'Gesetec'}: ${resumenMensaje(x, 2000)}`)
      .join('\n');
    const ficha = [
      `Cliente: ${caso.client?.name ?? 'sin nombre'}`,
      `Asunto: ${caso.asunto}`,
      `Estado actual: ${caso.estado}`,
      caso.fecha ? `Fecha actual: ${caso.fecha}` : null,
      caso.proximo ? `Lo próximo: ${caso.proximo}` : null,
    ].filter(Boolean).join('\n');
    const r = await this.resumidor.leer(charla, ficha, hoyAR());
    if (!r) return;
    const { asunto, ...resumenIa } = r;
    const { estado, fecha, ...datosResumen } = resumenIa;
    await this.db.update(casos).set({ resumenIa: datosResumen, resumenIaAt: new Date() }).where(eq(casos.id, casoId));
    if (estado) await this.seguimiento.alLeerWhatsapp(casoId, caso.estado, estado, fecha);
    // El asunto solo se completa si sigue el que puso el sistema: lo que cargó alguien a mano no se pisa
    if (asunto) await this.db.update(casos).set({ asunto }).where(and(eq(casos.id, casoId), eq(casos.asunto, ASUNTO_WA)));
    this.logger.log(`Resumen del caso actualizado con ${mensajes.length} mensajes`);
  }

  async lista(q: MensajesQuery) {
    const conds = [q.clientId ? eq(whatsappMensajes.clientId, q.clientId) : undefined, q.casoId ? eq(whatsappMensajes.casoId, q.casoId) : undefined];
    return this.db
      .select()
      .from(whatsappMensajes)
      .where(and(...conds.filter(Boolean)))
      .orderBy(desc(whatsappMensajes.enviadoAt))
      .limit(200);
  }

  async adjunto(id: string) {
    const m = await this.db.query.whatsappMensajes.findFirst({ where: eq(whatsappMensajes.id, id) });
    if (!m?.adjuntoUrl) throw new NotFoundException('Ese mensaje no tiene adjunto.');
    const archivo = await this.ycloud.bajarAdjunto(m.adjuntoUrl);
    if (!archivo) throw new NotFoundException('El adjunto ya no está disponible (YCloud lo guarda 30 días).');
    return archivo;
  }

  /** Mismo criterio que el resto del panel: coinciden los últimos 8 dígitos del teléfono */
  private async clientePorTelefono(telefono: string) {
    if (telefono.length < 8) return null;
    const [c] = await this.db
      .select({ id: clients.id, name: clients.name })
      .from(clients)
      .where(sql`right(regexp_replace(coalesce(${clients.phone}, ''), '\\D', '', 'g'), 8) = ${telefono.slice(-8)}`)
      .orderBy(desc(clients.updatedAt))
      .limit(1);
    return c ?? null;
  }
}

/** Entrada de los avisos de YCloud: sin sesión, pero solo acepta lo que viene firmado con YCLOUD_WEBHOOK_SECRET */
@Controller('webhooks')
@SkipThrottle()
class WhatsappWebhookController {
  private readonly logger = new Logger('WhatsApp · webhook');

  constructor(private readonly svc: WhatsappService) {}

  @Post('whatsapp')
  @HttpCode(200)
  @ApiExcludeEndpoint()
  async webhook(@Req() req: RawBodyRequest<Request>) {
    const yc = this.svc.ycloud;
    const crudo = (req.body as { type?: unknown } | undefined)?.type;
    const tipo = typeof crudo === 'string' ? crudo.replace(/[^\w.-]/g, '').slice(0, 80) || '?' : 'sin tipo';
    this.logger.log(`Llegó un aviso (${tipo})`);
    if (!yc.configurado) {
      this.logger.warn(`Aviso rechazado (${tipo}): falta YCLOUD_WEBHOOK_SECRET`);
      throw new NotFoundException();
    }
    const motivo = yc.motivoRechazo(req.rawBody, req.headers);
    if (motivo) {
      this.logger.warn(`Aviso rechazado (${tipo}): ${motivo}`);
      throw new UnauthorizedException('Firma inválida');
    }
    const m = yc.leer(req.body);
    if (m) await this.svc.recibir(m);
    else if (['whatsapp.inbound_message.received', 'whatsapp.smb.message.echoes', 'whatsapp.smb.history'].includes(tipo)) {
      this.logger.warn(`Aviso ${tipo} recibido sin un mensaje procesable`);
    }
    return { ok: true };
  }
}

@ApiTags('whatsapp')
@Controller('whatsapp')
@UseGuards(SessionGuard)
class WhatsappController {
  constructor(private readonly svc: WhatsappService) {}

  /** Mensajes guardados, del más nuevo al más viejo (por cliente o por caso) */
  @Get('mensajes') lista(@Query() q: MensajesQuery) {
    return this.svc.lista(q);
  }

  /** Audio, foto o archivo de un mensaje (se baja de YCloud en el momento) */
  @Get('mensajes/:id/adjunto')
  async adjunto(@Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const a = await this.svc.adjunto(id);
    res.setHeader('Content-Type', a.mime);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.send(a.data);
  }
}

@Module({
  imports: [ClientsModule, SeguimientoModule],
  controllers: [WhatsappWebhookController, WhatsappController],
  providers: [WhatsappService],
})
export class WhatsappModule {}
