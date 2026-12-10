'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Icono } from '@/components/Icono';
import { Area, Boton, Campo, Chip, Hoja, Interruptor, Pastilla, Selector } from '@/components/ui';
import { useApi, useDebounce } from '@/lib/api';
import { post } from '@/lib/client-api';
import { cn } from '@/lib/cn';
import { waLink } from '@/lib/format';
import { ABIERTOS, atajosFecha, ESTADOS_CASO, etiquetaFecha } from '@/lib/seguimiento';
import type { Caso, CasoEstado, CasoFila, Client } from '@/lib/types';
import { useQueryClient } from '@tanstack/react-query';

const hace = (iso: string) => {
  const min = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (min < 2) return 'recién';
  if (min < 60) return `hace ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `hace ${h} h`;
  const d = Math.round(h / 24);
  return d === 1 ? 'ayer' : `hace ${d} días`;
};
export { hace };

/** Un caso en la lista: quién, de qué se trata, qué sigue y para cuándo */
export function FilaCaso({ c, compacta }: { c: CasoFila; compacta?: boolean }) {
  const est = ESTADOS_CASO[c.estado];
  const cerrado = !ABIERTOS.includes(c.estado);
  const f = etiquetaFecha(c.fecha, cerrado);
  return (
    <div className={cn('group relative flex items-stretch overflow-hidden rounded-2xl border border-linea bg-marino transition hover:border-celeste/40', cerrado && 'opacity-75')}>
      <span aria-hidden className="w-1.5 shrink-0" style={{ background: est.color }} />
      <Link href={`/seguimiento/${c.id}`} className="flex min-w-0 flex-1 flex-col gap-1 px-4 py-3">
        <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          {c.urgente && <Icono nombre="llama" className="size-4 shrink-0 text-rojo" aria-label="Urgente" />}
          <span className="min-w-0 truncate font-semibold">{c.client?.name ?? 'Sin cliente'}</span>
          {c.client?.zone && <span className="truncate text-sm text-humo">{c.client.zone}</span>}
          {f && (
            <span className="ml-auto">
              <Pastilla tono={f.tono}>
                <Icono nombre="calendario" className="size-3.5" />
                {f.texto}
              </Pastilla>
            </span>
          )}
        </span>
        <span className="text-[0.95rem] text-celeste">{c.asunto}</span>
        {c.proximo && !compacta && (
          <span className="flex items-start gap-1.5 text-[0.95rem] text-white">
            <Icono nombre="flecha" className="mt-1 size-3.5 shrink-0 text-humo" />
            {c.proximo}
          </span>
        )}
        <span className="flex flex-wrap items-center gap-2 text-xs text-humo">
          <Pastilla tono={est.tono}>{est.corto}</Pastilla>
          {c.quote && <Pastilla tono="gris">{c.quote.mode === 'INFORME' ? 'Informe' : 'Presupuesto'} N° {c.quote.numberLabel}</Pastilla>}
          {c.asignado && (
            <span className="inline-flex items-center gap-1">
              <Icono nombre="usuario" className="size-3.5" />
              {c.asignado.name.split(' ')[0]}
            </span>
          )}
          {c.ultima && !compacta && <span className="min-w-0 truncate">· {c.ultima.manual ? `«${c.ultima.texto}»` : c.ultima.texto} {hace(c.ultima.createdAt)}</span>}
        </span>
      </Link>
      {c.client?.phone && !compacta && (
        <a
          href={waLink(c.client.phone)}
          target="_blank"
          rel="noreferrer"
          aria-label={`WhatsApp a ${c.client.name}`}
          className="grid w-14 shrink-0 place-items-center border-l border-linea text-whatsapp transition hover:bg-whatsapp/10"
        >
          <Icono nombre="whatsapp" className="size-5" />
        </a>
      )}
    </div>
  );
}

/** Estado del caso como chips (para el alta y la ficha) */
export function ChipsEstado({ valor, cambiar, deshabilitado, conCerrados }: { valor: CasoEstado; cambiar: (e: CasoEstado) => void; deshabilitado?: boolean; conCerrados?: boolean }) {
  const lista: CasoEstado[] = conCerrados ? ['HACER', 'ESPERA', 'AGENDADO', 'LISTO', 'DESCARTADO'] : ['HACER', 'ESPERA', 'AGENDADO'];
  return (
    <div className="flex flex-wrap gap-2">
      {lista.map((e) => (
        <Chip key={e} activo={valor === e} icono={ESTADOS_CASO[e].icono} onClick={() => valor !== e && cambiar(e)} disabled={deshabilitado}>
          {ESTADOS_CASO[e].texto}
        </Chip>
      ))}
    </div>
  );
}

/** Fecha con atajos: hoy, mañana, en 3 días, el lunes… */
export function CampoFecha({ valor, cambiar, etiqueta = '¿Para cuándo?' }: { valor: string | null; cambiar: (v: string | null) => void; etiqueta?: string }) {
  const atajos = atajosFecha();
  return (
    <div className="flex flex-col gap-2">
      <span className="etiqueta text-humo">{etiqueta}</span>
      <div className="flex flex-wrap gap-2">
        {atajos.map((a) => (
          <Chip key={a.texto} activo={valor === a.valor} onClick={() => cambiar(a.valor)}>
            {a.texto}
          </Chip>
        ))}
        <Chip activo={!valor} onClick={() => cambiar(null)}>
          Sin fecha
        </Chip>
      </div>
      <input
        type="date"
        aria-label="Elegir otra fecha"
        value={valor ?? ''}
        onChange={(e) => cambiar(e.target.value || null)}
        className="min-h-11 w-full max-w-56 rounded-xl border border-linea bg-noche px-3.5 text-[0.95rem] text-white outline-none [color-scheme:dark] focus:border-azul"
      />
    </div>
  );
}

type Equipo = { id: string; name: string }[];

/** Hoja para cargar un caso nuevo */
export function NuevoCaso({ abierta, onCerrar, clienteInicial, quoteInicial }: { abierta: boolean; onCerrar: () => void; clienteInicial?: Client | null; quoteInicial?: { id: string; title: string } | null }) {
  const qc = useQueryClient();
  const router = useRouter();
  const equipo = useApi<Equipo>(['seguimiento', 'equipo'], '/seguimiento/equipo', { enabled: abierta });
  const [cliente, setCliente] = useState<{ id?: string; name: string; phone: string; zone: string }>({ name: '', phone: '', zone: '' });
  const [asunto, setAsunto] = useState('');
  const [proximo, setProximo] = useState('');
  const [estado, setEstado] = useState<CasoEstado>('HACER');
  const [fecha, setFecha] = useState<string | null>(null);
  const [urgente, setUrgente] = useState(false);
  const [asignado, setAsignado] = useState('');
  const [nota, setNota] = useState('');
  const [guardando, setGuardando] = useState(false);
  const [busca, setBusca] = useState('');
  const q = useDebounce(busca);
  const sugeridos = useApi<Client[]>(['clients', q], `/clients?q=${encodeURIComponent(q)}`, { enabled: abierta && !cliente.id && q.trim().length >= 2 });

  useEffect(() => {
    if (!abierta) return;
    setCliente(clienteInicial ? { id: clienteInicial.id, name: clienteInicial.name, phone: clienteInicial.phone ?? '', zone: clienteInicial.zone ?? '' } : { name: '', phone: '', zone: '' });
    setBusca('');
    setAsunto(quoteInicial?.title ?? '');
    setProximo('');
    setEstado('HACER');
    setFecha(null);
    setUrgente(false);
    setAsignado('');
    setNota('');
  }, [abierta, clienteInicial, quoteInicial]);

  async function guardar() {
    const name = (cliente.id ? cliente.name : cliente.name || busca).trim();
    if (name.length < 2) return toast.error('Poné el nombre del cliente.');
    if (asunto.trim().length < 2) return toast.error('Contá de qué se trata.');
    if (estado === 'AGENDADO' && !fecha) return toast.error('Si está agendado, poné el día.');
    setGuardando(true);
    try {
      const c = await post<Caso>('/seguimiento', {
        client: { id: cliente.id, name, phone: cliente.phone.trim() || null, zone: cliente.zone.trim() || null },
        asunto: asunto.trim(),
        proximo: proximo.trim() || null,
        estado,
        fecha,
        urgente,
        asignadoId: asignado || null,
        quoteId: quoteInicial?.id ?? null,
        nota: nota.trim() || null,
      });
      qc.invalidateQueries({ queryKey: ['seguimiento'] });
      toast.success(`Caso de ${c.client?.name ?? name} en seguimiento`);
      onCerrar();
      if (clienteInicial || quoteInicial) router.push(`/seguimiento/${c.id}`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setGuardando(false);
    }
  }

  return (
    <Hoja
      abierta={abierta}
      onCerrar={onCerrar}
      etiqueta="Seguimiento"
      titulo="Nuevo caso"
      ancha
      pie={
        <>
          <Boton variante="contorno" onClick={onCerrar}>
            Cancelar
          </Boton>
          <Boton icono="check" cargando={guardando} onClick={guardar}>
            Guardar caso
          </Boton>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        {/* Cliente: buscar uno que ya está o cargar uno nuevo */}
        <div className="flex flex-col gap-2.5">
          <span className="etiqueta text-humo">Cliente</span>
          {cliente.id ? (
            <div className="flex items-center gap-3 rounded-2xl border border-linea bg-noche/50 px-4 py-3">
              <Icono nombre="usuario" className="size-5 text-celeste" />
              <span className="min-w-0 flex-1">
                <span className="block font-semibold">{cliente.name}</span>
                <span className="block truncate text-sm text-humo">{[cliente.phone, cliente.zone].filter(Boolean).join(' · ') || 'Sin datos de contacto'}</span>
              </span>
              {!clienteInicial && (
                <Boton variante="texto" onClick={() => setCliente({ name: '', phone: '', zone: '' })}>
                  Cambiar
                </Boton>
              )}
            </div>
          ) : (
            <>
              <div className="relative">
                <label className="flex min-h-12 items-center gap-3 rounded-xl border border-linea bg-noche px-3.5 text-humo focus-within:border-azul">
                  <Icono nombre="buscar" className="size-[1.1rem]" />
                  <input
                    value={busca}
                    onChange={(e) => {
                      setBusca(e.target.value);
                      setCliente((p) => ({ ...p, name: e.target.value }));
                    }}
                    placeholder="Nombre, teléfono o zona"
                    aria-label="Cliente"
                    className="min-w-0 flex-1 bg-transparent py-2 text-[0.95rem] text-white outline-none placeholder:text-humo"
                  />
                </label>
                {(sugeridos.data?.length ?? 0) > 0 && busca.trim().length >= 2 && (
                  <ul className="mt-2 flex flex-col gap-1.5">
                    {sugeridos.data!.slice(0, 5).map((s) => (
                      <li key={s.id}>
                        <button
                          type="button"
                          onClick={() => setCliente({ id: s.id, name: s.name, phone: s.phone ?? '', zone: s.zone ?? '' })}
                          className="flex w-full items-center gap-3 rounded-xl border border-linea bg-marino-2/60 px-3.5 py-2.5 text-left hover:border-celeste/50"
                        >
                          <span className="min-w-0 flex-1">
                            <span className="block font-semibold">{s.name}</span>
                            <span className="block truncate text-xs text-humo">{[s.phone, s.zone].filter(Boolean).join(' · ') || 'Sin datos'}</span>
                          </span>
                          <span className="text-sm text-celeste">Elegir</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              {busca.trim().length >= 2 && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <Campo etiqueta="WhatsApp (opcional)" inputMode="tel" value={cliente.phone} onChange={(e) => setCliente((p) => ({ ...p, phone: e.target.value }))} placeholder="2255 15-123456" />
                  <Campo etiqueta="Zona (opcional)" value={cliente.zone} onChange={(e) => setCliente((p) => ({ ...p, zone: e.target.value }))} placeholder="Pinamar" />
                </div>
              )}
            </>
          )}
        </div>

        <Campo etiqueta="¿De qué se trata?" value={asunto} onChange={(e) => setAsunto(e.target.value)} placeholder="Instalación caldera Peisa · Repuestos Tameco · Bomba Rowa" maxLength={200} />
        <Campo etiqueta="¿Qué hay que hacer?" value={proximo} onChange={(e) => setProximo(e.target.value)} placeholder="Mandar el presupuesto · Coordinar el día · Insistir" maxLength={300} />

        <div className="flex flex-col gap-2">
          <span className="etiqueta text-humo">¿En qué está?</span>
          <ChipsEstado valor={estado} cambiar={setEstado} />
          <p className="text-xs text-humo">{ESTADOS_CASO[estado].ayuda}.</p>
        </div>

        <CampoFecha valor={fecha} cambiar={setFecha} etiqueta={estado === 'AGENDADO' ? '¿Qué día?' : '¿Para cuándo?'} />

        <div className="grid gap-4 sm:grid-cols-2">
          <Selector etiqueta="¿Quién lo sigue?" value={asignado} onChange={(e) => setAsignado(e.target.value)}>
            <option value="">Cualquiera del equipo</option>
            {(equipo.data ?? []).map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </Selector>
          <div className="flex items-end">
            <Interruptor activo={urgente} onCambio={setUrgente} etiqueta="Urgente" ayuda="Va primero en la lista" />
          </div>
        </div>

        <Area etiqueta="Nota (opcional)" value={nota} onChange={(e) => setNota(e.target.value)} placeholder="Lo que conviene saber: qué equipo tiene, qué se habló…" maxLength={2000} />
      </div>
    </Hoja>
  );
}
