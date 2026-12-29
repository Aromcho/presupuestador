import { BadRequestException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { execFileSync } from 'child_process';
import { createPrivateKey, generateKeyPairSync, X509Certificate } from 'crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'fs';
import { join, resolve } from 'path';

/**
 * Conexión con los web services de ARCA (ex AFIP):
 * - WSAA: autenticación con el certificado de Gesetec. Devuelve un ticket (token + sign) que dura 12 horas.
 * - WSFEv1: factura electrónica (CAE), último número autorizado, consulta de comprobantes y puntos de venta.
 *
 * La clave privada y el certificado viven en ARCA_DIR (fuera del repo, permisos 600). Nunca pasan por el navegador:
 * el panel solo baja el pedido de certificado (.csr) y sube el certificado (.crt) que entrega ARCA.
 */

export type Entorno = 'homologacion' | 'produccion';

const URLS: Record<Entorno, { wsaa: string; wsfe: string }> = {
  homologacion: { wsaa: 'https://wsaahomo.afip.gov.ar/ws/services/LoginCms', wsfe: 'https://wswhomo.afip.gov.ar/wsfev1/service.asmx' },
  produccion: { wsaa: 'https://wsaa.afip.gov.ar/ws/services/LoginCms', wsfe: 'https://servicios1.afip.gov.ar/wsfev1/service.asmx' },
};

const NS = 'http://ar.gov.afip.dif.FEV1/';
const TIMEOUT_MS = 45_000;

interface Ticket {
  token: string;
  sign: string;
  /** ISO */
  expira: string;
  cuit: string;
}

export interface EstadoCertificado {
  entorno: Entorno;
  tieneClave: boolean;
  tienePedido: boolean;
  tieneCertificado: boolean;
  /** Datos del certificado cargado */
  certificado: { sujeto: string; cuit: string | null; desde: string; hasta: string; vencido: boolean; coincideClave: boolean } | null;
  pedidoCreado: string | null;
}

export interface CaeRequest {
  tipo: number;
  puntoVenta: number;
  numero: number;
  concepto: number;
  docTipo: number;
  docNro: string;
  /** AAAA-MM-DD */
  fecha: string;
  servDesde?: string | null;
  servHasta?: string | null;
  vtoPago?: string | null;
  total: number;
  noGravado: number;
  neto: number;
  exento: number;
  tributos: number;
  iva: number;
  alicuotas: { id: number; base: number; importe: number }[];
  condicionIvaReceptor: number;
  asociado?: { tipo: number; puntoVenta: number; numero: number; cuit: string; fecha: string } | null;
}

export interface CaeRespuesta {
  resultado: 'A' | 'R' | 'P' | string;
  cae: string | null;
  caeVto: string | null;
  fchProceso: string | null;
  observaciones: { code: number; msg: string }[];
  errores: { code: number; msg: string }[];
}

/** Error de ARCA con el código y el mensaje tal cual (para guardarlo en la factura) */
export class ArcaError extends Error {
  constructor(
    message: string,
    public readonly errores: { code: number; msg: string }[] = [],
    /** true = no sabemos si ARCA llegó a procesar el pedido (se cortó la conexión) */
    public readonly incierto = false,
  ) {
    super(message);
  }
}

// ---------------------------------------------------------------- XML sin dependencias
const esc = (s: string | number) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const unesc = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
/** Contenido del primer <Nombre> (con o sin prefijo de namespace) */
export function tag(xml: string, name: string): string | null {
  const m = new RegExp(`<(?:[\\w-]+:)?${name}\\b[^>]*?(?:/>|>([\\s\\S]*?)</(?:[\\w-]+:)?${name}>)`).exec(xml);
  return m ? (m[1] ?? '').trim() : null;
}
export function tags(xml: string, name: string): string[] {
  const re = new RegExp(`<(?:[\\w-]+:)?${name}\\b[^>]*?(?:/>|>([\\s\\S]*?)</(?:[\\w-]+:)?${name}>)`, 'g');
  return [...xml.matchAll(re)].map((m) => (m[1] ?? '').trim());
}
const lista = (xml: string | null, item: string) => (xml ? tags(xml, item).map((x) => ({ code: Number(tag(x, 'Code')), msg: unesc(tag(x, 'Msg') ?? '') })) : []);

/** 20260131 → 2026-01-31 */
const aIso = (d: string | null) => (d && /^\d{8}$/.test(d) ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}` : null);
/** 2026-01-31 → 20260131 */
const aArca = (d: string) => d.replace(/-/g, '');
const imp = (n: number) => (Math.round(n * 100) / 100).toFixed(2);

/** Hora de Argentina en formato xs:dateTime (el WSAA la pide con huso -03:00) */
const horaAr = (t: number) => new Date(t - 3 * 3_600_000).toISOString().replace(/\.\d{3}Z$/, '-03:00');

@Injectable()
export class ArcaService {
  private readonly logger = new Logger('ARCA');
  private tickets = new Map<string, Promise<Ticket>>();

  constructor(private readonly config: ConfigService) {}

  /** Direcciones de ARCA. ARCA_WSAA_URL y ARCA_WSFE_URL solo sirven para probar contra un simulador. */
  private url(entorno: Entorno, ws: 'wsaa' | 'wsfe') {
    return this.config.get<string>(ws === 'wsaa' ? 'ARCA_WSAA_URL' : 'ARCA_WSFE_URL') || URLS[entorno][ws];
  }

  // ------------------------------------------------------------ archivos (clave, pedido, certificado, ticket)

  get dir() {
    const d = resolve(this.config.get<string>('ARCA_DIR') ?? './arca');
    if (!existsSync(d)) mkdirSync(d, { recursive: true, mode: 0o700 });
    return d;
  }
  private file(entorno: Entorno, ext: 'key' | 'csr' | 'crt' | 'ta.json') {
    return join(this.dir, `${entorno}.${ext}`);
  }
  private write(path: string, data: string) {
    const tmp = `${path}.tmp`;
    writeFileSync(tmp, data, { mode: 0o600 });
    renameSync(tmp, path);
    chmodSync(path, 0o600);
  }

  estado(entorno: Entorno): EstadoCertificado {
    const key = this.file(entorno, 'key');
    const csr = this.file(entorno, 'csr');
    const crt = this.file(entorno, 'crt');
    let certificado: EstadoCertificado['certificado'] = null;
    if (existsSync(crt)) {
      try {
        const x = new X509Certificate(readFileSync(crt));
        const cuit = /serialNumber=CUIT ?(\d{11})/i.exec(x.subject)?.[1] ?? null;
        let coincideClave = false;
        try {
          coincideClave = existsSync(key) && x.checkPrivateKey(createPrivateKey(readFileSync(key)));
        } catch {
          coincideClave = false;
        }
        certificado = {
          sujeto: x.subject.replace(/\n/g, ', '),
          cuit,
          desde: new Date(x.validFrom).toISOString(),
          hasta: new Date(x.validTo).toISOString(),
          vencido: new Date(x.validTo).getTime() < Date.now(),
          coincideClave,
        };
      } catch {
        certificado = null;
      }
    }
    let pedidoCreado: string | null = null;
    if (existsSync(csr)) {
      const m = /^# creado (.+)$/m.exec(readFileSync(csr, 'utf8'));
      pedidoCreado = m?.[1] ?? null;
    }
    return { entorno, tieneClave: existsSync(key), tienePedido: existsSync(csr), tieneCertificado: !!certificado, certificado, pedidoCreado };
  }

  /**
   * Crea la clave privada (RSA 2048) y el pedido de certificado (CSR) que se sube en ARCA → Administración de
   * Certificados Digitales. Si ya hay un certificado que funciona, no lo pisa salvo que se pida (forzar).
   */
  generarPedido(entorno: Entorno, datos: { cuit: string; razonSocial: string }, forzar = false) {
    const cuit = datos.cuit.replace(/\D/g, '');
    if (cuit.length !== 11) throw new BadRequestException('Cargá el CUIT de Gesetec (11 números) antes de generar el pedido.');
    const est = this.estado(entorno);
    if (est.certificado?.coincideClave && !est.certificado.vencido && !forzar)
      throw new BadRequestException('Ya hay un certificado vigente. Si generás un pedido nuevo, el actual deja de servir cuando subas el nuevo.');
    let keyPem: string;
    // Si ya había una clave sin certificado (pedido sin terminar), se reusa: el .csr que ya bajó Leo sigue sirviendo
    if (est.tieneClave && !est.tieneCertificado && !forzar) keyPem = readFileSync(this.file(entorno, 'key'), 'utf8');
    else {
      const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
      keyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    }
    const org = (datos.razonSocial || 'Gesetec Calderas').replace(/[\/=+,<>#;"\\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
    const subj = `/C=AR/O=${org}/CN=gesetec-panel/serialNumber=CUIT ${cuit}`;
    const tmpKey = join(this.dir, `.${entorno}.key.nuevo`);
    writeFileSync(tmpKey, keyPem, { mode: 0o600 });
    let csr: string;
    try {
      csr = execFileSync('openssl', ['req', '-new', '-key', tmpKey, '-subj', subj, '-sha256'], { encoding: 'utf8', timeout: 15_000 });
    } catch (e) {
      unlinkSync(tmpKey);
      this.logger.error(`openssl req: ${(e as Error).message}`);
      throw new ServiceUnavailableException('No se pudo generar el pedido de certificado en el servidor (falta openssl).');
    }
    // Recién ahora se reemplaza la clave: un certificado anterior queda guardado hasta que se suba el nuevo
    renameSync(tmpKey, this.file(entorno, 'key'));
    if (forzar && existsSync(this.file(entorno, 'crt'))) renameSync(this.file(entorno, 'crt'), this.file(entorno, 'crt') + '.anterior');
    this.write(this.file(entorno, 'csr'), `# creado ${new Date().toISOString()}\n${csr}`);
    this.borrarTicket(entorno);
    return { csr, archivo: `gesetec-${entorno}.csr` };
  }

  pedido(entorno: Entorno) {
    const f = this.file(entorno, 'csr');
    if (!existsSync(f)) throw new BadRequestException('Todavía no se generó el pedido de certificado.');
    return readFileSync(f, 'utf8').replace(/^# creado .*\n/m, '');
  }

  /** Guarda el certificado (.crt o .pem) que entrega ARCA, si corresponde a la clave que generó el panel */
  subirCertificado(entorno: Entorno, buf: Buffer, cuitEsperado: string) {
    if (!buf?.length) throw new BadRequestException('Elegí el archivo del certificado que te dio ARCA (.crt).');
    if (!existsSync(this.file(entorno, 'key'))) throw new BadRequestException('Primero generá el pedido de certificado desde el panel: el certificado tiene que corresponder a esa clave.');
    let x: X509Certificate;
    try {
      x = new X509Certificate(buf);
    } catch {
      throw new BadRequestException('El archivo no es un certificado válido. Bajalo de nuevo desde ARCA (botón «Ver» del alias) y subí el .crt.');
    }
    if (!x.checkPrivateKey(createPrivateKey(readFileSync(this.file(entorno, 'key')))))
      throw new BadRequestException('Este certificado es de otro pedido: no corresponde a la clave del panel. Subí en ARCA el último pedido que bajaste del panel y volvé a probar.');
    const cuit = /serialNumber=CUIT ?(\d{11})/i.exec(x.subject)?.[1];
    const esperado = cuitEsperado.replace(/\D/g, '');
    if (cuit && esperado && cuit !== esperado) throw new BadRequestException(`El certificado es del CUIT ${cuit}, no del CUIT cargado en Facturación (${esperado}).`);
    if (new Date(x.validTo).getTime() < Date.now()) throw new BadRequestException('Ese certificado está vencido. Generá un pedido nuevo.');
    this.write(this.file(entorno, 'crt'), x.toString());
    this.borrarTicket(entorno);
    return this.estado(entorno);
  }

  private borrarTicket(entorno: Entorno) {
    this.tickets.delete(entorno);
    const f = this.file(entorno, 'ta.json');
    if (existsSync(f)) unlinkSync(f);
  }

  // ------------------------------------------------------------ WSAA

  /** Ticket de acceso para wsfe: se reusa hasta 10 minutos antes de que venza (ARCA rechaza pedir otro si hay uno vigente) */
  private ticket(entorno: Entorno, cuit: string): Promise<Ticket> {
    const f = this.file(entorno, 'ta.json');
    if (existsSync(f)) {
      try {
        const t = JSON.parse(readFileSync(f, 'utf8')) as Ticket;
        if (t.cuit === cuit && new Date(t.expira).getTime() - Date.now() > 10 * 60_000) return Promise.resolve(t);
      } catch {
        /* se pide uno nuevo */
      }
    }
    const enCurso = this.tickets.get(entorno);
    if (enCurso) return enCurso;
    const p = this.login(entorno, cuit).finally(() => this.tickets.delete(entorno));
    this.tickets.set(entorno, p);
    return p;
  }

  private async login(entorno: Entorno, cuit: string): Promise<Ticket> {
    const est = this.estado(entorno);
    if (!est.certificado) throw new ArcaError('Falta el certificado de ARCA. Cargalo en Administración → Facturación y ARCA.');
    if (est.certificado.vencido) throw new ArcaError('El certificado de ARCA venció. Generá un pedido nuevo en Administración → Facturación y ARCA.');
    if (!est.certificado.coincideClave) throw new ArcaError('El certificado no corresponde a la clave guardada. Volvé a subirlo en Administración → Facturación y ARCA.');
    const ahora = Date.now();
    const tra = `<?xml version="1.0" encoding="UTF-8"?><loginTicketRequest version="1.0"><header><uniqueId>${Math.floor(ahora / 1000)}</uniqueId><generationTime>${horaAr(ahora - 10 * 60_000)}</generationTime><expirationTime>${horaAr(ahora + 10 * 60_000)}</expirationTime></header><service>wsfe</service></loginTicketRequest>`;
    let cms: string;
    try {
      cms = execFileSync('openssl', ['cms', '-sign', '-signer', this.file(entorno, 'crt'), '-inkey', this.file(entorno, 'key'), '-nodetach', '-outform', 'DER'], { input: tra, timeout: 15_000 }).toString('base64');
    } catch (e) {
      this.logger.error(`openssl cms: ${(e as Error).message}`);
      throw new ArcaError('No se pudo firmar el pedido a ARCA con el certificado.');
    }
    const body = `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:wsaa="http://wsaa.view.sua.dvadac.desein.afip.gov"><soapenv:Header/><soapenv:Body><wsaa:loginCms><wsaa:in0>${cms}</wsaa:in0></wsaa:loginCms></soapenv:Body></soapenv:Envelope>`;
    const xml = await this.post(this.url(entorno, 'wsaa'), body, 'urn:LoginCms');
    const fault = tag(xml, 'faultstring');
    if (fault) {
      const msg = unesc(fault);
      if (/alreadyAuthenticated|TA valido/i.test(msg)) throw new ArcaError('ARCA todavía tiene abierta una conexión anterior del panel. Esperá unos minutos y volvé a probar.');
      if (/no autorizado|not authorized|notAuthorized/i.test(msg))
        throw new ArcaError('ARCA no autoriza este certificado para facturar. Falta asociarlo al servicio «Facturación Electrónica» en el Administrador de Relaciones de Clave Fiscal.');
      if (/expired|vencid/i.test(msg)) throw new ArcaError('El certificado de ARCA venció. Generá un pedido nuevo.');
      throw new ArcaError(`ARCA rechazó el ingreso: ${msg}`);
    }
    const ret = tag(xml, 'loginCmsReturn');
    if (!ret) throw new ArcaError('ARCA contestó algo que no se pudo leer al ingresar.');
    const ta = unesc(ret);
    const t: Ticket = { token: tag(ta, 'token') ?? '', sign: tag(ta, 'sign') ?? '', expira: tag(ta, 'expirationTime') ?? new Date(ahora + 11 * 3_600_000).toISOString(), cuit };
    if (!t.token || !t.sign) throw new ArcaError('ARCA no devolvió el ticket de acceso.');
    this.write(this.file(entorno, 'ta.json'), JSON.stringify(t));
    this.logger.log(`Ticket de ARCA (${entorno}) hasta ${t.expira}`);
    return t;
  }

  // ------------------------------------------------------------ WSFEv1

  private async post(url: string, body: string, action: string) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/xml; charset=utf-8', SOAPAction: action ? `"${action}"` : '""' },
        body,
        signal: ctrl.signal,
      });
      const text = await res.text();
      if (!res.ok && !/faultstring/i.test(text)) throw new ArcaError(`ARCA respondió con un error (${res.status}). Probá de nuevo en unos minutos.`, [], true);
      return text;
    } catch (e) {
      if (e instanceof ArcaError) throw e;
      this.logger.warn(`Sin respuesta de ${url}: ${(e as Error).message}`);
      throw new ArcaError('ARCA no respondió. Probá de nuevo en unos minutos.', [], true);
    } finally {
      clearTimeout(timer);
    }
  }

  private async fe(entorno: Entorno, cuit: string, metodo: string, inner = '') {
    const t = await this.ticket(entorno, cuit);
    const body = `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ar="${NS}"><soapenv:Header/><soapenv:Body><ar:${metodo}><ar:Auth><ar:Token>${t.token}</ar:Token><ar:Sign>${t.sign}</ar:Sign><ar:Cuit>${cuit}</ar:Cuit></ar:Auth>${inner}</ar:${metodo}></soapenv:Body></soapenv:Envelope>`;
    const xml = await this.post(this.url(entorno, 'wsfe'), body, `${NS}${metodo}`);
    const fault = tag(xml, 'faultstring');
    if (fault) throw new ArcaError(`ARCA: ${unesc(fault)}`);
    const result = tag(xml, `${metodo}Result`) ?? '';
    const errores = lista(tag(result, 'Errors'), 'Err');
    // Ticket inválido (por ejemplo, porque se renovó desde otro lado): se descarta y se pide otro la próxima vez
    if (errores.some((e) => e.code === 600 || e.code === 601)) this.borrarTicket(entorno);
    return { result, errores };
  }

  /** Funciona sin certificado: dice si los servidores de ARCA están arriba */
  async dummy(entorno: Entorno) {
    const body = `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ar="${NS}"><soapenv:Header/><soapenv:Body><ar:FEDummy/></soapenv:Body></soapenv:Envelope>`;
    const xml = await this.post(this.url(entorno, 'wsfe'), body, `${NS}FEDummy`);
    return { app: tag(xml, 'AppServer'), db: tag(xml, 'DbServer'), auth: tag(xml, 'AuthServer') };
  }

  async ultimoAutorizado(entorno: Entorno, cuit: string, puntoVenta: number, tipo: number) {
    const { result, errores } = await this.fe(entorno, cuit, 'FECompUltimoAutorizado', `<ar:PtoVta>${puntoVenta}</ar:PtoVta><ar:CbteTipo>${tipo}</ar:CbteTipo>`);
    if (errores.length) throw new ArcaError(this.explicar(errores), errores);
    return Number(tag(result, 'CbteNro') ?? 0);
  }

  async puntosVenta(entorno: Entorno, cuit: string) {
    const { result, errores } = await this.fe(entorno, cuit, 'FEParamGetPtosVenta');
    // 602 = sin resultados (no hay puntos de venta de web service)
    if (errores.length && !errores.every((e) => e.code === 602)) throw new ArcaError(this.explicar(errores), errores);
    return tags(result, 'PtoVenta').map((p) => ({ numero: Number(tag(p, 'Nro')), tipo: tag(p, 'EmisionTipo'), bloqueado: tag(p, 'Bloqueado') === 'S', baja: tag(p, 'FchBaja') && tag(p, 'FchBaja') !== 'NULL' ? tag(p, 'FchBaja') : null }));
  }

  /** Busca un comprobante ya autorizado (para saber si un pedido que se cortó llegó a ARCA) */
  async consultar(entorno: Entorno, cuit: string, puntoVenta: number, tipo: number, numero: number) {
    const { result, errores } = await this.fe(entorno, cuit, 'FECompConsultar', `<ar:FeCompConsReq><ar:CbteTipo>${tipo}</ar:CbteTipo><ar:CbteNro>${numero}</ar:CbteNro><ar:PtoVta>${puntoVenta}</ar:PtoVta></ar:FeCompConsReq>`);
    if (errores.some((e) => e.code === 602)) return null; // no existe
    if (errores.length) throw new ArcaError(this.explicar(errores), errores);
    const g = tag(result, 'ResultGet');
    if (!g) return null;
    return {
      cae: tag(g, 'CodAutorizacion'),
      caeVto: aIso(tag(g, 'FchVto')),
      fecha: aIso(tag(g, 'CbteFch')),
      total: Number(tag(g, 'ImpTotal') ?? 0),
      docNro: tag(g, 'DocNro') ?? '',
      resultado: tag(g, 'Resultado'),
    };
  }

  async solicitarCae(entorno: Entorno, cuit: string, r: CaeRequest): Promise<CaeRespuesta> {
    const servicios = r.concepto === 2 || r.concepto === 3;
    const ivaXml = r.alicuotas.length
      ? `<ar:Iva>${r.alicuotas.map((a) => `<ar:AlicIva><ar:Id>${a.id}</ar:Id><ar:BaseImp>${imp(a.base)}</ar:BaseImp><ar:Importe>${imp(a.importe)}</ar:Importe></ar:AlicIva>`).join('')}</ar:Iva>`
      : '';
    const asocXml = r.asociado
      ? `<ar:CbtesAsoc><ar:CbteAsoc><ar:Tipo>${r.asociado.tipo}</ar:Tipo><ar:PtoVta>${r.asociado.puntoVenta}</ar:PtoVta><ar:Nro>${r.asociado.numero}</ar:Nro><ar:Cuit>${esc(r.asociado.cuit)}</ar:Cuit><ar:CbteFch>${aArca(r.asociado.fecha)}</ar:CbteFch></ar:CbteAsoc></ar:CbtesAsoc>`
      : '';
    const det = [
      `<ar:Concepto>${r.concepto}</ar:Concepto>`,
      `<ar:DocTipo>${r.docTipo}</ar:DocTipo>`,
      `<ar:DocNro>${esc(r.docNro.replace(/\D/g, '') || '0')}</ar:DocNro>`,
      `<ar:CbteDesde>${r.numero}</ar:CbteDesde>`,
      `<ar:CbteHasta>${r.numero}</ar:CbteHasta>`,
      `<ar:CbteFch>${aArca(r.fecha)}</ar:CbteFch>`,
      `<ar:ImpTotal>${imp(r.total)}</ar:ImpTotal>`,
      `<ar:ImpTotConc>${imp(r.noGravado)}</ar:ImpTotConc>`,
      `<ar:ImpNeto>${imp(r.neto)}</ar:ImpNeto>`,
      `<ar:ImpOpEx>${imp(r.exento)}</ar:ImpOpEx>`,
      `<ar:ImpTrib>${imp(r.tributos)}</ar:ImpTrib>`,
      `<ar:ImpIVA>${imp(r.iva)}</ar:ImpIVA>`,
      servicios ? `<ar:FchServDesde>${aArca(r.servDesde ?? r.fecha)}</ar:FchServDesde><ar:FchServHasta>${aArca(r.servHasta ?? r.fecha)}</ar:FchServHasta><ar:FchVtoPago>${aArca(r.vtoPago ?? r.fecha)}</ar:FchVtoPago>` : '',
      `<ar:MonId>PES</ar:MonId>`,
      `<ar:MonCotiz>1</ar:MonCotiz>`,
      `<ar:CondicionIVAReceptorId>${r.condicionIvaReceptor}</ar:CondicionIVAReceptorId>`,
      asocXml,
      ivaXml,
    ].join('');
    const inner = `<ar:FeCAEReq><ar:FeCabReq><ar:CantReg>1</ar:CantReg><ar:PtoVta>${r.puntoVenta}</ar:PtoVta><ar:CbteTipo>${r.tipo}</ar:CbteTipo></ar:FeCabReq><ar:FeDetReq><ar:FECAEDetRequest>${det}</ar:FECAEDetRequest></ar:FeDetReq></ar:FeCAEReq>`;
    const { result, errores } = await this.fe(entorno, cuit, 'FECAESolicitar', inner);
    const d = tag(result, 'FECAEDetResponse') ?? '';
    const resultado = tag(d, 'Resultado') ?? tag(tag(result, 'FeCabResp') ?? '', 'Resultado') ?? (errores.length ? 'R' : '');
    const cae = tag(d, 'CAE');
    return {
      resultado,
      cae: cae && /^\d{14}$/.test(cae) ? cae : null,
      caeVto: aIso(tag(d, 'CAEFchVto')),
      fchProceso: tag(tag(result, 'FeCabResp') ?? '', 'FchProceso'),
      observaciones: lista(tag(d, 'Observaciones'), 'Obs'),
      errores,
    };
  }

  /** Los errores más comunes de ARCA, dichos en criollo (el código va igual entre paréntesis) */
  explicar(errores: { code: number; msg: string }[]) {
    const x: Record<number, string> = {
      600: 'ARCA no aceptó el ticket de acceso. Probá de nuevo.',
      601: 'El CUIT cargado en Facturación no es el del certificado.',
      602: 'ARCA no encontró datos.',
      10000: 'ARCA no tiene a Gesetec habilitado para emitir con este CUIT (datos registrales o domicilio fiscal).',
      10004: 'El punto de venta tiene que ser un número entre 1 y 99998.',
      10005: 'El punto de venta no existe o no es de web service (tiene que ser «RECE para aplicativo y web services»).',
      10013: 'Para una factura A el cliente tiene que tener CUIT.',
      10015: 'El documento del cliente no sirve para esta factura B (por el monto hay que identificarlo, o el CUIT no figura en ARCA).',
      10016: 'El número o la fecha no siguen al último comprobante autorizado. Revisá la fecha.',
      10048: 'El total no coincide con la suma de neto, IVA y exento.',
      10069: 'El documento del cliente no puede ser el mismo CUIT de Gesetec.',
      10242: 'La condición frente al IVA del cliente no es válida para ARCA.',
      10243: 'La condición frente al IVA del cliente no corresponde a la letra de la factura.',
      10246: 'Falta la condición frente al IVA del cliente.',
    };
    return errores.map((e) => `${x[e.code] ?? e.msg} (${e.code})`).join(' · ');
  }
}
