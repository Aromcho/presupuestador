import { Logger } from '@nestjs/common';

/** Vocabulario del rubro: ayuda a que la transcripción escriba bien las palabras de calefacción */
const CONTEXTO =
  'Mensaje de un cliente a Gesetec, una empresa de calefacción en Argentina: caldera, termotanque, calefactor, radiadores, piso radiante, losa radiante, Peisa, Baxi, Orbis, Caldaia, Tameco, service, presupuesto, instalación, repuestos.';
const GROQ_URL = 'https://api.groq.com/openai/v1/audio/transcriptions';

export type Transcripcion = { ok: true; texto: string } | { ok: false; motivo: 'ilegible' | 'sin_servicio' };

/**
 * Pasa un audio a texto, igual que en Martino: primero el Whisper del propio servidor
 * (martino-transcriptor, TRANSCRIPTOR_URL + TRANSCRIPTOR_TOKEN) y, si no responde, Groq (GROQ_API_KEY) si está.
 */
export class Transcriptor {
  private readonly logger = new Logger('WhatsApp · audios');
  private readonly local?: { url: string; token: string };
  private readonly groqKey?: string;

  constructor(env: { url?: string; token?: string; groqKey?: string }) {
    const url = env.url?.trim().replace(/\/+$/, '');
    const token = env.token?.trim();
    if (url && token) this.local = { url, token };
    this.groqKey = env.groqKey?.trim() || undefined;
  }

  get configurado() {
    return !!this.local || !!this.groqKey;
  }

  async transcribir(audio: Buffer, mime = 'application/octet-stream'): Promise<Transcripcion> {
    if (this.local) {
      try {
        const res = await fetch(`${this.local.url}/transcribir?idioma=es`, {
          method: 'POST',
          headers: { authorization: `Bearer ${this.local.token}`, 'content-type': mime || 'application/octet-stream' },
          body: new Uint8Array(audio),
          signal: AbortSignal.timeout(180_000),
        });
        if (res.ok) return { ok: true, texto: String(((await res.json()) as { text?: unknown }).text ?? '').trim() };
        if (res.status === 422 || res.status === 413) return { ok: false, motivo: 'ilegible' };
        this.logger.warn(`El transcriptor del servidor respondió ${res.status}`);
      } catch (err) {
        this.logger.warn(`El transcriptor del servidor no respondió: ${(err as Error).message}`);
      }
    }
    if (this.groqKey) {
      try {
        const form = new FormData();
        form.append('file', new Blob([new Uint8Array(audio)], { type: mime }), 'audio.ogg');
        form.append('model', 'whisper-large-v3-turbo');
        form.append('language', 'es');
        form.append('response_format', 'json');
        form.append('prompt', CONTEXTO);
        const res = await fetch(GROQ_URL, { method: 'POST', headers: { authorization: `Bearer ${this.groqKey}` }, body: form, signal: AbortSignal.timeout(90_000) });
        if (res.ok) return { ok: true, texto: String(((await res.json()) as { text?: unknown }).text ?? '').trim() };
        if (res.status === 400 || res.status === 413) return { ok: false, motivo: 'ilegible' };
        this.logger.warn(`Groq respondió ${res.status}`);
      } catch (err) {
        this.logger.warn(`Groq no respondió: ${(err as Error).message}`);
      }
    }
    return { ok: false, motivo: 'sin_servicio' };
  }
}
