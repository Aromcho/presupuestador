import type { IconoNombre } from '@/components/Icono';
import type { CasoEstado, CasoFila } from './types';

/** Estados de un caso: de quién depende lo que sigue */
export const ESTADOS_CASO: Record<CasoEstado, { texto: string; corto: string; ayuda: string; tono: 'rojo' | 'azul' | 'verde' | 'gris'; icono: IconoNombre; color: string }> = {
  HACER: { texto: 'Hay que hacer algo', corto: 'Hacer', ayuda: 'Nos toca a nosotros', tono: 'rojo', icono: 'campana', color: '#E3322A' },
  ESPERA: { texto: 'Esperando respuesta', corto: 'Esperando', ayuda: 'Le toca al cliente o al proveedor', tono: 'azul', icono: 'reloj', color: '#3371D1' },
  AGENDADO: { texto: 'Agendado', corto: 'Agendado', ayuda: 'Tiene día', tono: 'verde', icono: 'calendario', color: '#25D366' },
  LISTO: { texto: 'Resuelto', corto: 'Resuelto', ayuda: 'Terminado', tono: 'gris', icono: 'check', color: '#5A6A8E' },
  DESCARTADO: { texto: 'Se cayó', corto: 'Se cayó', ayuda: 'No siguió', tono: 'gris', icono: 'cerrar', color: '#5A6A8E' },
};
export const ABIERTOS: CasoEstado[] = ['HACER', 'ESPERA', 'AGENDADO'];

const TZ = 'America/Argentina/Buenos_Aires';
/** Hoy en Argentina, como YYYY-MM-DD */
export const hoy = () => new Date().toLocaleDateString('en-CA', { timeZone: TZ });
export const masDias = (iso: string, n: number) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const diaSemana = (iso: string) => new Date(`${iso}T12:00:00Z`).getUTCDay();
const diasEntre = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);
const DIAS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
const DIAS_LARGO = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

/** "Hoy", "Mañana", "Lun 14/12", "Atrasado 2 días" */
export function etiquetaFecha(iso: string | null, cerrado = false): { texto: string; tono: 'rojo' | 'azul' | 'verde' | 'gris' } | null {
  if (!iso) return null;
  const n = diasEntre(hoy(), iso);
  const dm = `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
  if (cerrado) return { texto: dm, tono: 'gris' };
  if (n < 0) return { texto: n === -1 ? 'Era ayer' : `Atrasado ${-n} días`, tono: 'rojo' };
  if (n === 0) return { texto: 'Hoy', tono: 'verde' };
  if (n === 1) return { texto: 'Mañana', tono: 'azul' };
  if (n < 7) return { texto: `${DIAS[diaSemana(iso)]} ${dm}`, tono: 'gris' };
  return { texto: dm, tono: 'gris' };
}

/** Atajos para poner fecha rápido */
export function atajosFecha(): { texto: string; valor: string }[] {
  const h = hoy();
  const dow = diaSemana(h);
  const lunes = masDias(h, ((8 - dow) % 7) || 7);
  return [
    { texto: 'Hoy', valor: h },
    { texto: 'Mañana', valor: masDias(h, 1) },
    { texto: 'En 3 días', valor: masDias(h, 3) },
    { texto: 'El lunes', valor: lunes },
    { texto: 'En una semana', valor: masDias(h, 7) },
  ];
}

export type GrupoAgenda = { id: string; titulo: string; ayuda?: string; tono: 'rojo' | 'azul' | 'verde' | 'gris'; casos: CasoFila[] };

/** Agenda: atrasados, hoy, mañana, próximos días y sin fecha */
export function agrupar(casos: CasoFila[]): GrupoAgenda[] {
  const h = hoy();
  const m = masDias(h, 1);
  const prioridad = (c: CasoFila) => (c.urgente ? 0 : 1) * 10 + (c.estado === 'HACER' ? 0 : c.estado === 'AGENDADO' ? 1 : 2);
  const porPrioridad = (a: CasoFila, b: CasoFila) => prioridad(a) - prioridad(b) || b.updatedAt.localeCompare(a.updatedAt);
  const porFecha = (a: CasoFila, b: CasoFila) => (a.fecha ?? '').localeCompare(b.fecha ?? '') || porPrioridad(a, b);
  const grupos: GrupoAgenda[] = [
    { id: 'atrasados', titulo: 'Atrasados', ayuda: 'Se pasó el día: resolverlos o moverlos', tono: 'rojo', casos: casos.filter((c) => c.fecha && c.fecha < h).sort(porFecha) },
    { id: 'hoy', titulo: 'Hoy', tono: 'verde', casos: casos.filter((c) => c.fecha === h).sort(porPrioridad) },
    { id: 'manana', titulo: 'Mañana', tono: 'azul', casos: casos.filter((c) => c.fecha === m).sort(porPrioridad) },
    { id: 'proximos', titulo: 'Próximos días', tono: 'gris', casos: casos.filter((c) => c.fecha && c.fecha > m).sort(porFecha) },
    { id: 'sin-fecha', titulo: 'Sin fecha', ayuda: 'Ponele un día a cada uno para que no se pierdan', tono: 'gris', casos: casos.filter((c) => !c.fecha).sort(porPrioridad) },
  ];
  return grupos.filter((g) => g.casos.length);
}

/** Texto del día para mandar al equipo por WhatsApp */
export function textoDelDia(casos: CasoFila[]): string {
  const h = hoy();
  const d = new Date(`${h}T12:00:00Z`);
  const linea = (c: CasoFila, conFecha = false) => {
    const quien = [c.client?.name ?? 'Sin cliente', c.client?.zone].filter(Boolean).join(' · ');
    const que = [c.asunto, c.proximo ? `→ ${c.proximo}` : null].filter(Boolean).join(' ');
    // Lo de hoy o vencido ya está en «Para hoy»: sin etiqueta, así el resumen no dice «Atrasado» (lo pidió Leo).
    const f = conFecha && c.fecha && c.fecha > h ? `[${etiquetaFecha(c.fecha)?.texto}] ` : '';
    return `• ${c.urgente ? '🔥 ' : ''}${f}*${quien}*: ${que}${c.asignado ? ` (${c.asignado.name.split(' ')[0]})` : ''}`;
  };
  const porFecha = (x: CasoFila, y: CasoFila) => (x.fecha ?? '9999').localeCompare(y.fecha ?? '9999');
  const bloque = (titulo: string, lista: CasoFila[], conFecha = false) =>
    [`*${titulo} (${lista.length})*`, ...(lista.length ? [...lista].sort(porFecha).map((c) => linea(c, conFecha)) : ['• Nada']), ''];
  // Cada caso sale una sola vez: lo vencido o de hoy va en «Para hoy», el resto en su estado.
  // En Seguimiento lo atrasado se sigue marcando en rojo; acá no.
  const paraHoy = casos.filter((c) => c.fecha && c.fecha <= h);
  const resto = casos.filter((c) => !(c.fecha && c.fecha <= h));
  return [
    `*Seguimiento · ${DIAS_LARGO[d.getUTCDay()]} ${h.slice(8, 10)}/${h.slice(5, 7)}*`,
    `${casos.length} casos abiertos`,
    '',
    ...bloque('📅 Para hoy', paraHoy, true),
    ...bloque('🔴 Hay que hacer', resto.filter((c) => c.estado === 'HACER'), true),
    ...bloque('⏳ Esperando', resto.filter((c) => c.estado === 'ESPERA'), true),
    ...bloque('🗓️ Agendados', resto.filter((c) => c.estado === 'AGENDADO'), true),
  ]
    .join('\n')
    .trim();
}
