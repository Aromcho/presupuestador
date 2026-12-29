import type { CondicionEmisor, FacturaEstado, Renglon } from './types';

/** Tablas de ARCA (las mismas de apps/api/src/facturacion/arca.tablas.ts) */
export const CONDICIONES_IVA: { id: number; nombre: string; corto: string; letras: ('A' | 'B' | 'C')[] }[] = [
  { id: 5, nombre: 'Consumidor Final', corto: 'Consumidor final', letras: ['B', 'C'] },
  { id: 1, nombre: 'IVA Responsable Inscripto', corto: 'Responsable inscripto', letras: ['A', 'C'] },
  { id: 6, nombre: 'Responsable Monotributo', corto: 'Monotributo', letras: ['A', 'C'] },
  { id: 4, nombre: 'IVA Sujeto Exento', corto: 'Exento', letras: ['B', 'C'] },
  { id: 13, nombre: 'Monotributista Social', corto: 'Monotributo social', letras: ['A', 'C'] },
  { id: 16, nombre: 'Monotributo Trabajador Independiente Promovido', corto: 'Monotributo promovido', letras: ['A', 'C'] },
  { id: 15, nombre: 'IVA No Alcanzado', corto: 'No alcanzado', letras: ['B', 'C'] },
  { id: 7, nombre: 'Sujeto No Categorizado', corto: 'No categorizado', letras: ['B', 'C'] },
  { id: 9, nombre: 'Cliente del Exterior', corto: 'Del exterior', letras: ['B', 'C'] },
  { id: 10, nombre: 'IVA Liberado – Ley N° 19.640', corto: 'IVA liberado (Tierra del Fuego)', letras: ['B', 'C'] },
];
export const condicionNombre = (id: number | null | undefined) => CONDICIONES_IVA.find((c) => c.id === id)?.nombre ?? '—';

export const DOC_TIPOS: { id: number; nombre: string }[] = [
  { id: 99, nombre: 'Sin documento' },
  { id: 96, nombre: 'DNI' },
  { id: 80, nombre: 'CUIT' },
  { id: 86, nombre: 'CUIL' },
];
export const docNombre = (id: number) => DOC_TIPOS.find((d) => d.id === id)?.nombre ?? 'Doc.';

export const ALICUOTAS: { id: number; pct: number }[] = [
  { id: 5, pct: 21 },
  { id: 4, pct: 10.5 },
  { id: 6, pct: 27 },
  { id: 8, pct: 5 },
  { id: 9, pct: 2.5 },
  { id: 3, pct: 0 },
];
export const pctDe = (id: number) => ALICUOTAS.find((a) => a.id === id)?.pct ?? 21;

export const CONCEPTOS: Record<number, string> = { 1: 'Productos', 2: 'Servicios', 3: 'Productos y servicios' };

export const ESTADOS_FACTURA: Record<FacturaEstado, { texto: string; tono: 'gris' | 'azul' | 'verde' | 'rojo' }> = {
  BORRADOR: { texto: 'Borrador', tono: 'gris' },
  EMITIDA: { texto: 'Emitida', tono: 'verde' },
  RECHAZADA: { texto: 'Rechazada por ARCA', tono: 'rojo' },
};

export function letraPara(emisor: CondicionEmisor, receptor: number): 'A' | 'B' | 'C' {
  if (emisor !== 'RI') return 'C';
  return CONDICIONES_IVA.find((c) => c.id === receptor)?.letras.includes('A') ? 'A' : 'B';
}

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** El mismo cálculo que hace la API (apps/api/src/facturacion/calculo.ts), para ver los totales mientras se carga */
export function calcular(renglones: Renglon[], letra: 'A' | 'B' | 'C') {
  const lineas = renglones.map((r) => {
    const bruto = (Number(r.precio) || 0) * (Number(r.cantidad) || 0) * (1 - (Number(r.bonificacionPct) || 0) / 100);
    if (letra === 'C') return { neto: r2(bruto), iva: 0, total: r2(bruto), con: 0, sin: r2(bruto) };
    const a = pctDe(r.alicuotaId) / 100;
    if (r.conIva) {
      const total = r2(bruto);
      const neto = r2(total / (1 + a));
      return { neto, iva: r2(total - neto), total, con: total, sin: 0 };
    }
    const neto = r2(bruto);
    const iva = r2(neto * a);
    return { neto, iva, total: r2(neto + iva), con: 0, sin: neto };
  });
  if (letra === 'C') {
    const total = r2(lineas.reduce((s, l) => s + l.total, 0));
    return { neto: total, iva: 0, total, alicuotas: [] as { id: number; pct: number; base: number; importe: number }[], lineas };
  }
  const grupos = new Map<number, { con: number; sin: number }>();
  renglones.forEach((r, i) => {
    const g = grupos.get(r.alicuotaId) ?? { con: 0, sin: 0 };
    g.con += lineas[i].con;
    g.sin += lineas[i].sin;
    grupos.set(r.alicuotaId, g);
  });
  const alicuotas = [...grupos.entries()]
    .map(([id, g]) => {
      const a = pctDe(id) / 100;
      const base = r2(g.con / (1 + a) + g.sin);
      return { id, pct: pctDe(id), base, importe: r2(r2(g.con + g.sin * (1 + a)) - base) };
    })
    .sort((x, y) => y.pct - x.pct);
  const neto = r2(alicuotas.reduce((s, a) => s + a.base, 0));
  const iva = r2(alicuotas.reduce((s, a) => s + a.importe, 0));
  return { neto, iva, total: r2(neto + iva), alicuotas, lineas };
}

export function cuitValido(cuit: string) {
  const d = cuit.replace(/\D/g, '');
  if (d.length !== 11) return false;
  const p = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  let dv = 11 - (p.reduce((a, x, i) => a + x * Number(d[i]), 0) % 11);
  if (dv === 11) dv = 0;
  if (dv === 10) dv = 9;
  return dv === Number(d[10]);
}

export const cuitConGuiones = (c: string | null | undefined) => {
  const d = (c ?? '').replace(/\D/g, '');
  return d.length === 11 ? `${d.slice(0, 2)}-${d.slice(2, 10)}-${d.slice(10)}` : (c ?? '');
};

/** $ 1.234.567,89 (las facturas van con centavos) */
const ars2 = new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const plata = (n: number | null | undefined) => (n == null ? '—' : ars2.format(n));

/** "2026-12-29" → "29/12/2026" */
export const fechaCorta = (iso: string | null | undefined) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '—');

/** "2026-12" → "Diciembre 2026" */
export const mesLargo = (p: string) => {
  const [y, m] = p.split('-').map(Number);
  const nombre = new Date(Date.UTC(y, m - 1, 15)).toLocaleDateString('es-AR', { month: 'long', timeZone: 'UTC' });
  return `${nombre.charAt(0).toUpperCase()}${nombre.slice(1)} ${y}`;
};
export const mesCorto = (p: string) => {
  const [y, m] = p.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 15)).toLocaleDateString('es-AR', { month: 'short', timeZone: 'UTC' }).replace('.', '');
};
export const mesMas = (p: string, n: number) => {
  const [y, m] = p.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};

/** Hoy en Argentina: "2026-12-29" */
export const hoyAr = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).format(new Date());
