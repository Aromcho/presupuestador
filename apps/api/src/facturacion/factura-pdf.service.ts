import { Injectable, Logger } from '@nestjs/common';
import { existsSync } from 'fs';
import { resolve } from 'path';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import sharp from 'sharp';
import { CompanyService, Empresa } from '../company/company.service';
import { ALICUOTAS, CONCEPTOS, CONDICIONES_IVA, cuitConGuiones, DOC_TIPOS, numeroCbte } from './arca.tablas';
import type { AjustesFacturacion } from './facturacion.config';
import type { FacturacionService } from './facturacion.service';

type Factura = Awaited<ReturnType<FacturacionService['detail']>>;

const C = {
  marino: '#0B1A38',
  rojo: '#E3322A',
  azul: '#3371D1',
  celeste: '#B9C8F0',
  texto: '#0B1A38',
  gris: '#5A6A8E',
  linea: '#E1E7F2',
  fondo: '#F4F7FC',
};
const W = 595.28;
const H = 841.89;
const M = 36;
const CW = W - 2 * M;
const FONTS = { r: '400', s: '600', b: '700', x: '800' } as const;
type Font = keyof typeof FONTS;

const plata = (n: number) => new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);
const num = (n: number) => new Intl.NumberFormat('es-AR', { maximumFractionDigits: 3 }).format(n);
const fecha = (iso: string | null | undefined) => (iso ? iso.split('-').reverse().join('/') : '');

/**
 * PDF del comprobante electrónico: el formato de ARCA (letra en el recuadro del medio, datos del emisor y del
 * receptor, CAE y QR) con la marca de Gesetec. Se arma con pdfkit, igual que el presupuesto.
 */
@Injectable()
export class FacturaPdfService {
  private readonly logger = new Logger('PDF factura');
  private logo?: Promise<Buffer | null>;

  constructor(private readonly company: CompanyService) {}

  private logoPng() {
    this.logo ??= (async () => {
      const file = resolve(__dirname, '../../assets/gesetec-logo.svg');
      if (!existsSync(file)) return null;
      return sharp(file, { density: 300 }).resize({ height: 240 }).png().toBuffer();
    })().catch((e) => {
      this.logger.warn(`No se pudo preparar el logo: ${(e as Error).message}`);
      return null;
    });
    return this.logo;
  }

  /** URL del QR de ARCA (RG 4892): https://www.afip.gob.ar/fe/qr/?p=<JSON en base64> */
  static urlQr(f: Factura, cuit: string) {
    const datos: Record<string, string | number> = {
      ver: 1,
      fecha: f.fecha,
      cuit: Number(cuit),
      ptoVta: f.puntoVenta,
      tipoCmp: f.tipo,
      nroCmp: f.numero ?? 0,
      importe: f.total,
      moneda: 'PES',
      ctz: 1,
      tipoCodAut: 'E',
      codAut: Number(f.cae),
    };
    if (f.receptorDocTipo !== 99 && f.receptorDocNro !== '0') {
      datos.tipoDocRec = f.receptorDocTipo;
      datos.nroDocRec = Number(f.receptorDocNro);
    }
    return `https://www.afip.gob.ar/fe/qr/?p=${Buffer.from(JSON.stringify(datos)).toString('base64')}`;
  }

  async render(f: Factura, a: AjustesFacturacion): Promise<Buffer> {
    const [empresa, logo] = await Promise.all([this.company.empresa(), this.logoPng()]);
    const qr = f.estado === 'EMITIDA' && f.cae ? await QRCode.toBuffer(FacturaPdfService.urlQr(f, a.cuit), { margin: 0, width: 240, errorCorrectionLevel: 'M' }) : null;
    return this.draw(f, a, empresa, logo, qr);
  }

  private draw(f: Factura, a: AjustesFacturacion, empresa: Empresa, logo: Buffer | null, qr: Buffer | null): Promise<Buffer> {
    const doc = new PDFDocument({ size: 'A4', margins: { top: M, bottom: 20, left: M, right: M }, bufferPages: true, info: { Title: `${f.tipoNombre} ${f.numeroLabel} · ${empresa.nombre}`, Author: empresa.nombre } });
    for (const [k, w] of Object.entries(FONTS)) doc.registerFont(k, require.resolve(`@fontsource/archivo/files/archivo-latin-${w}-normal.woff`));
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    const done = new Promise<Buffer>((ok) => doc.on('end', () => ok(Buffer.concat(chunks))));
    const font = (ff: Font, size: number, color: string = C.texto) => doc.font(ff).fontSize(size).fillColor(color);
    const etiqueta = (t: string, x: number, y: number, color: string = C.gris, opts: PDFKit.Mixins.TextOptions = {}) => font('b', 7, color).text(t.toUpperCase(), x, y, { characterSpacing: 1.2, lineBreak: false, ...opts });

    const borrador = f.estado !== 'EMITIDA';
    const pruebas = f.entorno === 'homologacion';
    const discrimina = f.letra === 'A';

    // ---------------------------------------------------------- encabezado: emisor | letra | comprobante
    const top = M;
    const hHead = 128;
    doc.roundedRect(M, top, CW, hHead, 12).fill(C.marino);
    const g = doc.linearGradient(M, top + hHead - 4, M + CW, top + hHead - 4);
    g.stop(0, C.azul).stop(1, C.rojo);
    doc.save();
    doc.roundedRect(M, top, CW, hHead, 12).clip();
    doc.rect(M, top + hHead - 4, CW, 4).fill(g);
    doc.restore();

    const colW = (CW - 64) / 2;
    // Emisor
    let ex = M + 16;
    if (logo) doc.image(logo, ex, top + 14, { height: 38 });
    else font('x', 16, '#ffffff').text(empresa.nombre, ex, top + 20);
    let ey = top + 60;
    font('b', 9.5, '#ffffff').text(a.razonSocial || empresa.razonSocial || empresa.nombre, ex, ey, { width: colW - 20 });
    ey = doc.y + 1;
    font('r', 8, C.celeste).text(a.domicilio || [empresa.direccion, empresa.localidad].filter(Boolean).join(', '), ex, ey, { width: colW - 20 });
    ey = doc.y + 1;
    font('r', 8, C.celeste).text(a.condicion === 'RI' ? 'IVA Responsable Inscripto' : a.condicion === 'MONOTRIBUTO' ? 'Responsable Monotributo' : 'IVA Sujeto Exento', ex, ey, { width: colW - 20 });

    // Letra (recuadro blanco del medio, como pide ARCA)
    const lx = M + colW + 16;
    doc.roundedRect(lx, top + 14, 48, 52, 8).fill('#ffffff');
    font('x', 30, C.texto).text(f.letra, lx, top + 20, { width: 48, align: 'center', lineBreak: false });
    font('b', 6.5, C.gris).text(`COD. ${String(f.tipo).padStart(2, '0')}`, lx, top + 54, { width: 48, align: 'center', lineBreak: false });

    // Comprobante
    const rx = lx + 64;
    const rw = M + CW - 16 - rx;
    etiqueta(f.tipoNombre.replace(/ [ABC]$/, ''), rx, top + 16, C.celeste, { width: rw, align: 'right' });
    font('x', 17, '#ffffff').text(f.numeroLabel, rx, top + 28, { width: rw, align: 'right', lineBreak: false });
    font('s', 9.5, '#ffffff').text(`Fecha ${fecha(f.fecha)}`, rx, top + 52, { width: rw, align: 'right', lineBreak: false });
    const datosEmisor = [`CUIT ${cuitConGuiones(a.cuit)}`, a.ingresosBrutos ? `IIBB ${a.ingresosBrutos}` : '', a.inicioActividades ? `Inicio de actividades ${fecha(a.inicioActividades)}` : ''].filter(Boolean);
    let dy = top + 70;
    for (const t of datosEmisor) {
      font('r', 8, C.celeste).text(t, rx, dy, { width: rw, align: 'right', lineBreak: false });
      dy += 11;
    }
    let y = top + hHead + 14;

    // ---------------------------------------------------------- avisos
    if (borrador || pruebas) {
      const aviso = pruebas ? 'COMPROBANTE DE PRUEBA (HOMOLOGACIÓN) · SIN VALIDEZ FISCAL' : 'BORRADOR · TODAVÍA NO SE PIDIÓ EL CAE · SIN VALIDEZ FISCAL';
      doc.roundedRect(M, y, CW, 22, 8).fill('#FDECEB');
      font('b', 8.5, C.rojo).text(aviso, M, y + 7, { width: CW, align: 'center', characterSpacing: 0.6, lineBreak: false });
      y += 32;
    }

    // ---------------------------------------------------------- receptor y condiciones
    const boxH = 74;
    doc.roundedRect(M, y, CW, boxH, 10).fill(C.fondo);
    const half = CW / 2;
    etiqueta('Cliente', M + 14, y + 11);
    font('b', 11).text(f.receptorNombre, M + 14, y + 22, { width: half - 24, height: 28, ellipsis: true });
    const doc1 = f.receptorDocTipo === 99 ? 'Consumidor final sin identificar' : `${DOC_TIPOS[f.receptorDocTipo] ?? 'Doc.'} ${f.receptorDocTipo === 80 || f.receptorDocTipo === 86 ? cuitConGuiones(f.receptorDocNro) : f.receptorDocNro}`;
    font('r', 8.5, C.gris).text([doc1, CONDICIONES_IVA[f.receptorCondicionIva]?.nombre].filter(Boolean).join(' · '), M + 14, y + 40, { width: half - 24, lineBreak: false, ellipsis: true });
    if (f.receptorDomicilio) font('r', 8.5, C.gris).text(f.receptorDomicilio, M + 14, y + 52, { width: half - 24, lineBreak: false, ellipsis: true });

    const kx = M + half + 6;
    const filasCond: [string, string][] = [
      ['Condición de venta', f.condicionVenta || 'Contado'],
      ['Concepto', CONCEPTOS[f.concepto] ?? ''],
    ];
    if (f.concepto !== 1) {
      filasCond.push(['Período facturado', `${fecha(f.servDesde)} al ${fecha(f.servHasta)}`]);
      filasCond.push(['Vence el pago', fecha(f.vtoPago)]);
    }
    filasCond.forEach(([k, v], i) => {
      etiqueta(k, kx, y + 11 + i * 14.5);
      font('s', 8.5).text(v, kx + 112, y + 10 + i * 14.5, { width: half - 124, lineBreak: false, ellipsis: true });
    });
    y += boxH + 10;
    if (f.asociada) {
      font('r', 8.5, C.gris).text(`Comprobante asociado: ${f.asociada.tipoNombre} ${f.asociada.numeroLabel} del ${fecha(f.asociada.fecha)}`, M, y, { width: CW });
      y = doc.y + 6;
    }

    // ---------------------------------------------------------- renglones
    const cols = discrimina
      ? [
          { t: 'Descripción', w: CW - 324, a: 'left' as const },
          { t: 'Cant.', w: 44, a: 'right' as const },
          { t: 'Precio unit.', w: 78, a: 'right' as const },
          { t: 'Bonif.', w: 46, a: 'right' as const },
          { t: 'IVA', w: 40, a: 'right' as const },
          { t: 'Subtotal', w: 116, a: 'right' as const },
        ]
      : [
          { t: 'Descripción', w: CW - 282, a: 'left' as const },
          { t: 'Cant.', w: 44, a: 'right' as const },
          { t: 'Precio unit.', w: 88, a: 'right' as const },
          { t: 'Bonif.', w: 46, a: 'right' as const },
          { t: 'Subtotal', w: 104, a: 'right' as const },
        ];
    const cabecera = () => {
      doc.rect(M, y, CW, 20).fill(C.marino);
      let cx = M;
      for (const c of cols) {
        etiqueta(c.t, cx + 8, y + 7, C.celeste, { width: c.w - 16, align: c.a });
        cx += c.w;
      }
      y += 26;
    };
    cabecera();
    const pie = 230; // espacio para totales, CAE y QR
    for (const it of f.items) {
      // En la A se muestra el precio sin IVA; en la B y la C, el precio final
      const unit = discrimina ? (it.conIva ? it.precio / (1 + it.pct / 100) : it.precio) : f.letra === 'B' && !it.conIva ? it.precio * (1 + it.pct / 100) : it.precio;
      const sub = discrimina ? it.neto : it.total;
      const desc = it.codigo ? `${it.descripcion} (${it.codigo})` : it.descripcion;
      font('r', 9);
      const h = Math.max(doc.heightOfString(desc, { width: cols[0].w - 16 }), 11) + 9;
      if (y + h > H - 60) {
        doc.addPage();
        y = M;
        cabecera();
      }
      let cx = M;
      const vals = discrimina ? [desc, num(it.cantidad), plata(unit), it.bonificacionPct ? `${num(it.bonificacionPct)}%` : '', `${num(it.pct)}%`, plata(sub)] : [desc, num(it.cantidad), plata(unit), it.bonificacionPct ? `${num(it.bonificacionPct)}%` : '', plata(sub)];
      vals.forEach((v, i) => {
        font(i === vals.length - 1 ? 's' : 'r', 9).text(v, cx + 8, y, { width: cols[i].w - 16, align: cols[i].a, lineBreak: i === 0 });
        cx += cols[i].w;
      });
      y += h;
      doc.moveTo(M, y - 4).lineTo(M + CW, y - 4).lineWidth(0.5).strokeColor(C.linea).stroke();
    }
    if (f.observaciones) {
      y += 4;
      font('r', 8.5, C.gris).text(f.observaciones, M + 10, y, { width: CW - 20 });
      y = doc.y + 6;
    }

    // ---------------------------------------------------------- totales (al pie de la última página)
    if (y + pie > H - 40) {
      doc.addPage();
      y = M;
    }
    const ty = Math.max(y + 10, H - 40 - pie);
    const tw = 230;
    const tx = M + CW - tw;
    const lineas: [string, number][] = [];
    if (discrimina) {
      lineas.push(['Neto gravado', f.netoGravado]);
      for (const d of f.ivaDetalle) lineas.push([`IVA ${num(ALICUOTAS[d.id] ?? 0)}%`, d.importe]);
      if (f.noGravado) lineas.push(['No gravado', f.noGravado]);
      if (f.exento) lineas.push(['Exento', f.exento]);
    } else lineas.push(['Subtotal', f.total]);
    let ly = ty;
    for (const [k, v] of lineas) {
      font('r', 9.5, C.gris).text(k, tx, ly, { width: 120, lineBreak: false });
      font('s', 9.5).text(plata(v), tx + 110, ly, { width: tw - 110, align: 'right', lineBreak: false });
      ly += 15;
    }
    doc.roundedRect(tx, ly + 2, tw, 38, 10).fill(C.marino);
    etiqueta('Total', tx + 12, ly + 16, C.celeste);
    font('x', 16, '#ffffff').text(plata(f.total), tx + 50, ly + 12, { width: tw - 62, align: 'right', lineBreak: false });
    ly += 46;

    // Ley 27.743: en la factura B a consumidor final se informa el IVA contenido
    if (f.letra === 'B') {
      doc.roundedRect(M, ty, CW - tw - 16, 50, 10).fill(C.fondo);
      font('b', 8, C.texto).text('Régimen de Transparencia Fiscal al Consumidor (Ley 27.743)', M + 12, ty + 10, { width: CW - tw - 40 });
      font('r', 8.5, C.texto).text(`IVA contenido: ${plata(f.iva)}`, M + 12, ty + 24, { width: CW - tw - 40 });
      font('r', 8.5, C.texto).text('Otros impuestos nacionales indirectos: $ 0,00', M + 12, ty + 35, { width: CW - tw - 40 });
    }
    if (a.pie) {
      font('r', 8.5, C.gris).text(a.pie, M, f.letra === 'B' ? ty + 60 : ty, { width: CW - tw - 16 });
    }

    // ---------------------------------------------------------- CAE y QR
    const cy = Math.max(ly + 8, H - 40 - 96);
    doc.moveTo(M, cy).lineTo(M + CW, cy).lineWidth(0.6).strokeColor(C.linea).stroke();
    if (qr) doc.image(qr, M, cy + 10, { width: 76, height: 76 });
    const qx = M + (qr ? 90 : 0);
    if (f.cae) {
      font('x', 11, C.texto).text('ARCA', qx, cy + 14, { lineBreak: false });
      font('b', 8.5, C.gris).text('Comprobante autorizado', qx + 40, cy + 16, { lineBreak: false });
      font('r', 7.5, C.gris).text('Esta Agencia no se responsabiliza por los datos ingresados en el detalle de la operación.', qx, cy + 32, { width: 200 });
    } else font('b', 9.5, C.rojo).text('Sin CAE: este documento no es una factura válida.', qx, cy + 22, { width: 300 });
    const caeW = 200;
    const caeX = M + CW - caeW;
    doc.roundedRect(caeX, cy + 10, caeW, 50, 10).fill(C.fondo);
    etiqueta('CAE N°', caeX + 12, cy + 20, C.gris, { width: 60 });
    font('x', 11).text(f.cae ?? '—', caeX + 60, cy + 17, { width: caeW - 72, align: 'right', lineBreak: false });
    etiqueta('Vto. del CAE', caeX + 12, cy + 41, C.gris, { width: 90 });
    font('s', 10).text(fecha(f.caeVto) || '—', caeX + 90, cy + 39, { width: caeW - 102, align: 'right', lineBreak: false });

    // ---------------------------------------------------------- pie en todas las páginas
    const range = doc.bufferedPageRange();
    const contacto = [empresa.nombre, `WhatsApp ${empresa.telefono}`, empresa.web, empresa.instagram ? `@${empresa.instagram.replace(/^@/, '')}` : ''].filter(Boolean).join(' · ');
    for (let p = range.start; p < range.start + range.count; p++) {
      doc.switchToPage(p);
      const fy = H - 30;
      font('s', 7.5, C.gris).text(contacto, M, fy, { width: CW - 60, lineBreak: false, ellipsis: true });
      font('r', 7.5, C.gris).text(`Hoja ${p - range.start + 1} de ${range.count}`, M + CW - 60, fy, { width: 60, align: 'right', lineBreak: false });
    }
    doc.end();
    return done;
  }
}

export const nombreArchivo = (f: Factura) => `${f.tipoNombre.replace(/\s+/g, '-')}-${numeroCbte(f.puntoVenta, f.numero)}-${f.receptorNombre.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '')}.pdf`.replace(/·/g, 'X');
