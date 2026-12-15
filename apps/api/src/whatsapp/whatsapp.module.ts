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
import { and, desc, eq, sql } from 'drizzle-orm';
import type { Request, Response } from 'express';
import { ClientsModule, ClientsService } from '../clients/clients.module';
import { SessionGuard } from '../common/guards/session.guard';
import { Database, InjectDb } from '../db/db.module';
import { clients, whatsappMensajes } from '../db/schema';
import { SeguimientoModule, SeguimientoService } from '../seguimiento/seguimiento.module';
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

/** Texto corto del mensaje para la novedad del caso */
export const resumenMensaje = (m: Pick<MensajeEntrante, 'tipo' | 'texto'>) => {
  const etiqueta = m.tipo === 'text' ? '' : (ETIQUETA[m.tipo] ?? `(${m.tipo})`);
  return [etiqueta, m.texto?.trim()].filter(Boolean).join(' ').slice(0, 600) || '(mensaje)';
};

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

  constructor(
    @InjectDb() private readonly db: Database,
    private readonly clientsSvc: ClientsService,
    private readonly seguimiento: SeguimientoService,
    config: ConfigService,
  ) {
    this.ycloud = new YCloud(config.get<string>('YCLOUD_WEBHOOK_SECRET') || undefined, config.get<string>('YCLOUD_API_KEY') || undefined);
    this.abrirDesconocidos = (config.get<string>('WHATSAPP_CASOS_NUEVOS') ?? '').trim().toLowerCase() === 'todos';
    if (!this.ycloud.configurado) this.logger.warn('Falta YCLOUD_WEBHOOK_SECRET: el webhook de WhatsApp no acepta avisos');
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

    // El historial viejo queda guardado pero no mueve el seguimiento
    if (!cliente || m.historial) return;
    try {
      const casoId = await this.seguimiento.alRecibirWhatsapp({
        clientId: cliente.id,
        clientName: cliente.name,
        direccion: m.direccion,
        resumen: resumenMensaje(m),
        enviadoAt: m.enviadoAt,
      });
      if (casoId) await this.db.update(whatsappMensajes).set({ casoId }).where(eq(whatsappMensajes.id, guardado.id));
    } catch (err) {
      // El mensaje ya quedó guardado: un error del seguimiento no hace que YCloud lo reintente
      this.logger.error(`No se pudo actualizar el seguimiento: ${(err as Error).message}`);
    }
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
  constructor(private readonly svc: WhatsappService) {}

  @Post('whatsapp')
  @HttpCode(200)
  @ApiExcludeEndpoint()
  async webhook(@Req() req: RawBodyRequest<Request>) {
    const yc = this.svc.ycloud;
    if (!yc.configurado) throw new NotFoundException();
    if (!req.rawBody || !yc.verificarFirma(req.rawBody, req.headers)) throw new UnauthorizedException('Firma inválida');
    const m = yc.leer(req.body);
    if (m) await this.svc.recibir(m);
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
