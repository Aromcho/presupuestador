import { ALICUOTAS, r2 } from './arca.tablas';

/** Un renglón de la factura tal cual se carga en el panel */
export interface RenglonEntrada {
  precio: number;
  cantidad: number;
  bonificacionPct?: number;
  /** true = el precio ya trae el IVA (equipos y repuestos del catálogo); false = se le suma (mano de obra) */
  conIva: boolean;
  alicuotaId: number;
}

export interface RenglonCalculado {
  neto: number;
  iva: number;
  total: number;
}

export interface Totales {
  netoGravado: number;
  noGravado: number;
  exento: number;
  iva: number;
  tributos: number;
  total: number;
  alicuotas: { id: number; base: number; importe: number }[];
  renglones: RenglonCalculado[];
}

/**
 * Calcula los totales como los pide ARCA. Con letra A o B el IVA va discriminado por alícuota; con letra C
 * (monotributo) no hay IVA y el neto es el total.
 *
 * Para que el total quede exactamente igual al precio que se le pasó al cliente, la base de cada alícuota se saca del
 * total con IVA y el IVA es la diferencia (ARCA admite un centavo de diferencia entre base × alícuota e importe).
 */
export function calcular(renglones: RenglonEntrada[], letra: 'A' | 'B' | 'C'): Totales {
  const calc = renglones.map((r) => {
    const bruto = r.precio * r.cantidad * (1 - (r.bonificacionPct ?? 0) / 100);
    if (letra === 'C') {
      const t = r2(bruto);
      return { neto: t, iva: 0, total: t, exacto: { conIva: 0, sinIva: t } };
    }
    const a = (ALICUOTAS[r.alicuotaId] ?? 21) / 100;
    if (r.conIva) {
      const total = r2(bruto);
      const neto = r2(total / (1 + a));
      return { neto, iva: r2(total - neto), total, exacto: { conIva: total, sinIva: 0 } };
    }
    const neto = r2(bruto);
    const iva = r2(neto * a);
    return { neto, iva, total: r2(neto + iva), exacto: { conIva: 0, sinIva: neto } };
  });

  if (letra === 'C') {
    const total = r2(calc.reduce((s, c) => s + c.total, 0));
    return { netoGravado: total, noGravado: 0, exento: 0, iva: 0, tributos: 0, total, alicuotas: [], renglones: calc.map(({ neto, iva, total: t }) => ({ neto, iva, total: t })) };
  }

  const porAlicuota = new Map<number, { conIva: number; sinIva: number }>();
  renglones.forEach((r, i) => {
    const g = porAlicuota.get(r.alicuotaId) ?? { conIva: 0, sinIva: 0 };
    g.conIva += calc[i].exacto.conIva;
    g.sinIva += calc[i].exacto.sinIva;
    porAlicuota.set(r.alicuotaId, g);
  });
  const alicuotas = [...porAlicuota.entries()]
    .sort(([a], [b]) => (ALICUOTAS[b] ?? 0) - (ALICUOTAS[a] ?? 0))
    .map(([id, g]) => {
      const a = (ALICUOTAS[id] ?? 21) / 100;
      const base = r2(g.conIva / (1 + a) + g.sinIva);
      const total = r2(g.conIva + g.sinIva * (1 + a));
      return { id, base, importe: r2(total - base) };
    });
  const netoGravado = r2(alicuotas.reduce((s, a) => s + a.base, 0));
  const iva = r2(alicuotas.reduce((s, a) => s + a.importe, 0));
  return {
    netoGravado,
    noGravado: 0,
    exento: 0,
    iva,
    tributos: 0,
    total: r2(netoGravado + iva),
    alicuotas,
    renglones: calc.map(({ neto, iva: v, total }) => ({ neto, iva: v, total })),
  };
}
