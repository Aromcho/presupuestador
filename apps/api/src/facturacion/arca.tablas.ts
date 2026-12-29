/**
 * Tablas de ARCA (ex AFIP) para la factura electrónica (WSFEv1).
 * Fuente: Manual para el desarrollador de WSFEv1 (v4.8) y FEParamGet* del propio servicio.
 */

/** Condición frente al IVA de quien emite (Gesetec) */
export type CondicionEmisor = 'RI' | 'MONOTRIBUTO' | 'EXENTO';

export const TIPOS_CBTE: Record<number, { nombre: string; letra: 'A' | 'B' | 'C'; clase: 'FACTURA' | 'NOTA_DEBITO' | 'NOTA_CREDITO' }> = {
  1: { nombre: 'Factura A', letra: 'A', clase: 'FACTURA' },
  2: { nombre: 'Nota de débito A', letra: 'A', clase: 'NOTA_DEBITO' },
  3: { nombre: 'Nota de crédito A', letra: 'A', clase: 'NOTA_CREDITO' },
  6: { nombre: 'Factura B', letra: 'B', clase: 'FACTURA' },
  7: { nombre: 'Nota de débito B', letra: 'B', clase: 'NOTA_DEBITO' },
  8: { nombre: 'Nota de crédito B', letra: 'B', clase: 'NOTA_CREDITO' },
  11: { nombre: 'Factura C', letra: 'C', clase: 'FACTURA' },
  12: { nombre: 'Nota de débito C', letra: 'C', clase: 'NOTA_DEBITO' },
  13: { nombre: 'Nota de crédito C', letra: 'C', clase: 'NOTA_CREDITO' },
};

/** Códigos de las notas de crédito (en el libro de IVA restan), incluidas las de crédito electrónica MiPyME */
export const NOTAS_CREDITO = new Set([3, 8, 13, 53, 203, 208, 213]);

/** Tipo de comprobante según la letra y la clase: factura B → 6, nota de crédito B → 8 */
export function tipoPara(letra: 'A' | 'B' | 'C', clase: 'FACTURA' | 'NOTA_DEBITO' | 'NOTA_CREDITO') {
  const hit = Object.entries(TIPOS_CBTE).find(([, t]) => t.letra === letra && t.clase === clase);
  return Number(hit![0]);
}

export const DOC_TIPOS: Record<number, string> = {
  80: 'CUIT',
  86: 'CUIL',
  96: 'DNI',
  99: 'Sin identificar',
};

/**
 * Condición frente al IVA del receptor (FEParamGetCondicionIvaReceptor). Obligatoria desde el 1/12/2026:
 * sin ella ARCA rechaza el CAE (error 10246).
 */
export const CONDICIONES_IVA: Record<number, { nombre: string; letras: ('A' | 'B' | 'C')[] }> = {
  1: { nombre: 'IVA Responsable Inscripto', letras: ['A', 'C'] },
  4: { nombre: 'IVA Sujeto Exento', letras: ['B', 'C'] },
  5: { nombre: 'Consumidor Final', letras: ['B', 'C'] },
  6: { nombre: 'Responsable Monotributo', letras: ['A', 'C'] },
  7: { nombre: 'Sujeto No Categorizado', letras: ['B', 'C'] },
  8: { nombre: 'Proveedor del Exterior', letras: ['B', 'C'] },
  9: { nombre: 'Cliente del Exterior', letras: ['B', 'C'] },
  10: { nombre: 'IVA Liberado – Ley N° 19.640', letras: ['B', 'C'] },
  13: { nombre: 'Monotributista Social', letras: ['A', 'C'] },
  15: { nombre: 'IVA No Alcanzado', letras: ['B', 'C'] },
  16: { nombre: 'Monotributo Trabajador Independiente Promovido', letras: ['A', 'C'] },
};

/** Alícuotas de IVA: id de ARCA → porcentaje */
export const ALICUOTAS: Record<number, number> = { 3: 0, 9: 2.5, 8: 5, 4: 10.5, 5: 21, 6: 27 };

export const CONCEPTOS: Record<number, string> = { 1: 'Productos', 2: 'Servicios', 3: 'Productos y servicios' };

/** Letra de la factura según quién emite y a quién: RI → A a inscriptos y monotributistas, B al resto; monotributo y exento → C */
export function letraPara(emisor: CondicionEmisor, receptorCondicion: number): 'A' | 'B' | 'C' {
  if (emisor !== 'RI') return 'C';
  return CONDICIONES_IVA[receptorCondicion]?.letras.includes('A') ? 'A' : 'B';
}

/** Redondeo a centavos sin errores de coma flotante */
export const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** Valida el dígito verificador de un CUIT o CUIL */
export function cuitValido(cuit: string) {
  const d = cuit.replace(/\D/g, '');
  if (d.length !== 11) return false;
  const pesos = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  const suma = pesos.reduce((a, p, i) => a + p * Number(d[i]), 0);
  let dv = 11 - (suma % 11);
  if (dv === 11) dv = 0;
  if (dv === 10) dv = 9;
  return dv === Number(d[10]);
}

/** "20123456789" → "20-12345678-9" */
export const cuitConGuiones = (c: string) => {
  const d = c.replace(/\D/g, '');
  return d.length === 11 ? `${d.slice(0, 2)}-${d.slice(2, 10)}-${d.slice(10)}` : c;
};

/** Número de comprobante como en el papel: 00003-00000127 */
export const numeroCbte = (pv: number, n: number | null | undefined) => `${String(pv).padStart(5, '0')}-${n == null ? '········' : String(n).padStart(8, '0')}`;
