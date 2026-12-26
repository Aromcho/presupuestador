import { createHmac, timingSafeEqual } from 'crypto';
import { Logger } from '@nestjs/common';
import type { WaDireccion } from '../db/schema';

type Json = Record<string, unknown>;
const obj = (v: unknown): Json | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : null);
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v : undefined);
const soloDigitos = (v: unknown) => String(v ?? '').replace(/\D/g, '');

/** Avisos con una firma más vieja que esto se rechazan (evita que alguien reenvíe uno viejo) */
const MAX_AGE_S = 10 * 60;
const MAX_ADJUNTO_BYTES = 25 * 1024 * 1024;
/** Tipos con adjunto: el link de YCloud viene dentro de m[tipo] */
const CON_ADJUNTO = ['image', 'audio', 'video', 'document', 'sticker'] as const;

export type Encabezados = Record<string, string | string[] | undefined>;

/** Un mensaje ya leído del aviso de YCloud */
export interface MensajeEntrante {
  wamid: string;
  direccion: WaDireccion;
  /** Teléfono del cliente, solo dígitos */
  telefono: string;
  nombreContacto?: string;
  tipo: string;
  texto?: string;
  adjuntoUrl?: string;
  adjuntoMime?: string;
  respondeA?: string;
  historial: boolean;
  enviadoAt: Date;
}

/**
 * Avisos de YCloud (proveedor oficial de Meta, con coexistencia: el número sigue andando en la app de WhatsApp Business).
 * Mismo formato y firma que en Mis clientes y Martino.
 * - whatsapp.inbound_message.received → lo que escribe el cliente (clave whatsappInboundMessage).
 * - whatsapp.smb.message.echoes → lo que se manda desde la app del celular (clave whatsappMessage).
 * - whatsapp.smb.history → el historial que manda WhatsApp al conectar el número si se eligió «Compartir chats».
 * - El resto (estados de entrega, plantillas, contactos) se ignora.
 * Firma: encabezado YCloud-Signature "t=<segundos>,s=<hex>" = HMAC-SHA256 de "<t>.<cuerpo tal cual>" con el secreto del webhook.
 */
export class YCloud {
  private readonly logger = new Logger('WhatsApp · YCloud');

  constructor(
    private readonly secreto: string | undefined,
    private readonly apiKey: string | undefined,
    private readonly ahora: () => number = Date.now,
  ) {}

  /** Sin secreto cargado no se acepta ningún aviso */
  get configurado() {
    return !!this.secreto;
  }

  verificarFirma(cuerpo: Buffer, encabezados: Encabezados): boolean {
    return this.motivoRechazo(cuerpo, encabezados) === null;
  }

  /** Por qué se rechaza la firma de un aviso (null si está bien). Nunca incluye el secreto, la firma ni el cuerpo. */
  motivoRechazo(cuerpo: Buffer | undefined, encabezados: Encabezados): string | null {
    if (!this.secreto) return 'falta YCLOUD_WEBHOOK_SECRET';
    if (!cuerpo) return 'no llegó el cuerpo crudo (rawBody)';
    const h = encabezados['ycloud-signature'];
    const valor = (Array.isArray(h) ? h[0] : h)?.trim();
    if (!valor) return 'falta el encabezado YCloud-Signature';
    const partes = new Map(valor.split(',').map((p) => p.trim().split('=', 2) as [string, string]));
    const t = partes.get('t');
    const s = partes.get('s');
    if (!t || !/^\d{9,11}$/.test(t) || !s || !/^[0-9a-f]{64}$/i.test(s)) return 'el encabezado YCloud-Signature no tiene el formato t=...,s=...';
    const dif = Math.round(this.ahora() / 1000 - Number(t));
    if (Math.abs(dif) > MAX_AGE_S) return `la hora de la firma está corrida ${dif} s (máximo ${MAX_AGE_S} s)`;
    const esperada = createHmac('sha256', this.secreto).update(`${t}.`).update(cuerpo).digest();
    const recibida = Buffer.from(s, 'hex');
    if (recibida.length !== esperada.length || !timingSafeEqual(recibida, esperada))
      return 'la firma no coincide (¿YCLOUD_WEBHOOK_SECRET distinto al del webhook en YCloud?)';
    return null;
  }

  /** El mensaje del aviso, o null si es un evento que no se guarda */
  leer(cuerpo: unknown): MensajeEntrante | null {
    const ev = obj(cuerpo);
    if (ev?.type === 'whatsapp.inbound_message.received') return this.mensaje(obj(ev.whatsappInboundMessage), 'IN', false);
    if (ev?.type === 'whatsapp.smb.message.echoes') return this.mensaje(obj(ev.whatsappMessage), 'OUT', false);
    if (ev?.type === 'whatsapp.smb.history') {
      // Los eventos que solo informan el avance no traen mensaje
      if (ev.whatsappInboundMessage) return this.mensaje(obj(ev.whatsappInboundMessage), 'IN', true);
      if (ev.whatsappMessage) return this.mensaje(obj(ev.whatsappMessage), 'OUT', true);
    }
    return null;
  }

  /** Por qué no se guardó un aviso (para los logs, sin el teléfono ni el texto) */
  motivoIgnorado(cuerpo: unknown): string {
    const ev = obj(cuerpo);
    const m = obj(ev?.whatsappInboundMessage) ?? obj(ev?.whatsappMessage);
    if (!m) return 'no trae mensaje';
    if (m.groupId) return 'es de un grupo';
    if (soloDigitos(ev?.whatsappInboundMessage ? m.from : m.to).length < 8) return 'no trae el teléfono';
    return `tipo ${(str(m.type) ?? '?').replace(/[^\w.-]/g, '').slice(0, 40)}`;
  }

  /** Baja un adjunto (audio, foto) con el link que vino en el aviso. Necesita YCLOUD_API_KEY. */
  async bajarAdjunto(link: string): Promise<{ data: Buffer; mime: string } | null> {
    if (!this.apiKey || !/^https:\/\/([a-z0-9-]+\.)*ycloud\.com\//i.test(link)) return null;
    try {
      const res = await fetch(link, { headers: { 'X-API-Key': this.apiKey }, signal: AbortSignal.timeout(60_000) });
      if (!res.ok) {
        this.logger.warn(`No se pudo bajar un adjunto: ${res.status}`);
        return null;
      }
      if (Number(res.headers.get('content-length') ?? 0) > MAX_ADJUNTO_BYTES) return null;
      const data = Buffer.from(await res.arrayBuffer());
      if (data.length > MAX_ADJUNTO_BYTES) return null;
      return { data, mime: res.headers.get('content-type') ?? 'application/octet-stream' };
    } catch (err) {
      this.logger.warn(`No se pudo bajar un adjunto: ${(err as Error).message}`);
      return null;
    }
  }

  private contenido(m: Json): Pick<MensajeEntrante, 'tipo' | 'texto' | 'adjuntoUrl' | 'adjuntoMime'> | null {
    const tipo = str(m.type);
    if (!tipo || tipo === 'reaction' || tipo === 'unsupported' || tipo === 'system' || tipo === 'revoke') return null;
    if (tipo === 'text') {
      const texto = str(obj(m.text)?.body);
      return texto ? { tipo, texto } : null;
    }
    if (tipo === 'button') return { tipo: 'text', texto: str(obj(m.button)?.text) };
    if (tipo === 'interactive') {
      const i = obj(m.interactive);
      return { tipo: 'text', texto: str(obj(i?.button_reply)?.title) ?? str(obj(i?.list_reply)?.title) };
    }
    if (tipo === 'location') {
      const l = obj(m.location);
      const texto = [str(l?.name), str(l?.address), l?.latitude != null && l?.longitude != null ? `${l.latitude},${l.longitude}` : undefined].filter(Boolean).join(' · ');
      return { tipo, texto: texto || undefined };
    }
    if ((CON_ADJUNTO as readonly string[]).includes(tipo)) {
      const media = obj(m[tipo]);
      // En el historial, los adjuntos de más de 14 días llegan sin link: igual queda que hubo una foto o un audio
      return { tipo, texto: str(media?.caption) ?? str(media?.filename), adjuntoUrl: str(media?.link), adjuntoMime: str(media?.mime_type) };
    }
    return { tipo };
  }

  private mensaje(m: Json | null, direccion: WaDireccion, historial: boolean): MensajeEntrante | null {
    if (!m || m.groupId) return null; // los grupos no se guardan
    const c = this.contenido(m);
    const wamid = str(m.wamid) ?? str(m.id);
    // En un eco, "from" es Gesetec y "to" el cliente
    const telefono = soloDigitos(direccion === 'IN' ? m.from : m.to);
    const enviadoAt = new Date(str(m.sendTime) ?? str(m.createTime) ?? '');
    if (!c || !wamid || telefono.length < 8 || Number.isNaN(enviadoAt.getTime())) return null;
    return {
      ...c,
      wamid,
      direccion,
      telefono,
      nombreContacto: direccion === 'IN' ? str(obj(m.customerProfile)?.name) : undefined,
      respondeA: str(obj(m.context)?.id),
      historial,
      enviadoAt,
    };
  }
}
