'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { FilaCaso, NuevoCaso } from '@/components/Seguimiento';
import { Icono, type IconoNombre } from '@/components/Icono';
import { Boton, Cabecera, Cargando, Chip, Hoja, Selector, Vacio } from '@/components/ui';
import { useApi, useMe } from '@/lib/api';
import { cn } from '@/lib/cn';
import { agrupar, ESTADOS_CASO, hoy, textoDelDia } from '@/lib/seguimiento';
import type { CasoEstado, CasoFila, Client } from '@/lib/types';

type Vista = 'agenda' | 'estado' | 'resueltos';

const normal = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();

function Seguimiento() {
  const params = useSearchParams();
  const router = useRouter();
  const me = useMe();
  const [vista, setVista] = useState<Vista>('agenda');
  const [busca, setBusca] = useState('');
  const [quien, setQuien] = useState('');
  const [filtro, setFiltro] = useState<'hoy' | CasoEstado | null>(null);
  const [compartir, setCompartir] = useState(false);
  const nuevo = params.get('nuevo') === '1';
  const clienteId = params.get('cliente');
  const cliente = useApi<Client>(['client', clienteId], `/clients/${clienteId}`, { enabled: !!clienteId });
  const equipo = useApi<{ id: string; name: string }[]>(['seguimiento', 'equipo'], '/seguimiento/equipo');
  const abiertos = useApi<CasoFila[]>(['seguimiento', 'abiertos', quien], `/seguimiento?vista=abiertos${quien ? `&asignado=${quien}` : ''}`);
  const cerrados = useApi<CasoFila[]>(['seguimiento', 'cerrados', quien], `/seguimiento?vista=cerrados${quien ? `&asignado=${quien}` : ''}`, { enabled: vista === 'resueltos' });

  const cerrarNuevo = () => router.replace('/seguimiento', { scroll: false });
  const abrirNuevo = () => router.replace('/seguimiento?nuevo=1', { scroll: false });

  // Búsqueda en el momento sobre lo que ya está cargado
  const buscar = useMemo(() => {
    const ts = normal(busca).split(/\s+/).filter(Boolean);
    return (c: CasoFila) => {
      if (!ts.length) return true;
      const t = normal([c.client?.name, c.client?.zone, c.client?.phone?.replace(/\D/g, ''), c.asunto, c.proximo, c.quote?.numberLabel].filter(Boolean).join(' '));
      return ts.every((x) => t.includes(x));
    };
  }, [busca]);

  const lista = useMemo(() => (abiertos.data ?? []).filter(buscar), [abiertos.data, buscar]);
  const h = hoy();
  const cuenta = useMemo(() => {
    const all = abiertos.data ?? [];
    return {
      hoy: all.filter((c) => c.fecha && c.fecha <= h).length,
      atrasados: all.filter((c) => c.fecha && c.fecha < h).length,
      HACER: all.filter((c) => c.estado === 'HACER').length,
      ESPERA: all.filter((c) => c.estado === 'ESPERA').length,
      AGENDADO: all.filter((c) => c.estado === 'AGENDADO').length,
    };
  }, [abiertos.data, h]);

  const filtrada = filtro === 'hoy' ? lista.filter((c) => c.fecha && c.fecha <= h) : filtro ? lista.filter((c) => c.estado === filtro) : lista;
  const grupos = agrupar(filtrada);
  const texto = textoDelDia(abiertos.data ?? []);

  async function copiar() {
    try {
      await navigator.clipboard.writeText(texto);
      toast.success('Copiado: pegalo en el grupo del equipo');
    } catch {
      toast.error('No pude copiar. Mantené apretado el texto para copiarlo.');
    }
  }

  const tiles: { id: 'hoy' | CasoEstado; titulo: string; n: number; icono: IconoNombre; color: string; ayuda: string }[] = [
    { id: 'hoy', titulo: 'Para hoy', n: cuenta.hoy, icono: 'calendario', color: cuenta.atrasados ? '#E3322A' : '#25D366', ayuda: cuenta.atrasados ? `${cuenta.atrasados} atrasado${cuenta.atrasados === 1 ? '' : 's'}` : 'Al día' },
    { id: 'HACER', titulo: 'Hay que hacer', n: cuenta.HACER, icono: ESTADOS_CASO.HACER.icono, color: ESTADOS_CASO.HACER.color, ayuda: ESTADOS_CASO.HACER.ayuda },
    { id: 'ESPERA', titulo: 'Esperando', n: cuenta.ESPERA, icono: ESTADOS_CASO.ESPERA.icono, color: ESTADOS_CASO.ESPERA.color, ayuda: ESTADOS_CASO.ESPERA.ayuda },
    { id: 'AGENDADO', titulo: 'Agendados', n: cuenta.AGENDADO, icono: ESTADOS_CASO.AGENDADO.icono, color: ESTADOS_CASO.AGENDADO.color, ayuda: ESTADOS_CASO.AGENDADO.ayuda },
  ];

  return (
    <>
      <Cabecera
        etiqueta="Seguimiento"
        titulo="Seguimiento de clientes"
        bajada="Cada caso con lo que falta hacer, quién lo sigue y para cuándo. Las consultas de WhatsApp y los presupuestos que mandan entran solos."
        acciones={
          <>
            <Boton variante="contorno" icono="whatsapp" onClick={() => setCompartir(true)} disabled={!abiertos.data?.length}>
              Pasar el resumen al equipo
            </Boton>
            <Boton icono="mas" onClick={abrirNuevo}>
              Nuevo caso
            </Boton>
          </>
        }
      />

      {/* Resumen: tocás uno y la lista muestra solo eso */}
      <div className="grid grid-cols-2 gap-2.5 md:grid-cols-4">
        {tiles.map((t) => {
          const on = filtro === t.id && vista !== 'resueltos';
          return (
            <button
              key={t.id}
              type="button"
              aria-pressed={on}
              onClick={() => {
                setVista('agenda');
                setFiltro(on ? null : t.id);
              }}
              className={cn(
                'flex flex-col gap-1.5 rounded-2xl border bg-marino px-4 py-3.5 text-left transition',
                on ? 'border-rojo shadow-[0_0_0_1px_var(--color-rojo)]' : 'border-linea hover:border-celeste/40',
              )}
            >
              <span className="flex items-center gap-2 text-sm text-celeste">
                <span className="grid size-7 place-items-center rounded-lg" style={{ background: `${t.color}26`, color: t.color }}>
                  <Icono nombre={t.icono} className="size-4" />
                </span>
                {t.titulo}
              </span>
              <span className="titular tabular text-3xl">{abiertos.data ? t.n : '–'}</span>
              <span className={cn('text-xs', t.id === 'hoy' && cuenta.atrasados ? 'font-semibold text-alerta' : 'text-humo')}>{t.ayuda}</span>
            </button>
          );
        })}
      </div>

      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex min-h-12 min-w-0 flex-[1_1_260px] items-center gap-3 rounded-xl border border-linea bg-noche px-3.5 text-humo focus-within:border-azul">
            <Icono nombre="buscar" className="size-[1.1rem]" />
            <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Cliente, zona, teléfono o qué falta" aria-label="Buscar" className="min-w-0 flex-1 bg-transparent py-2 text-[0.95rem] text-white outline-none placeholder:text-humo" />
          </label>
          <Selector etiqueta="Quién lo sigue" value={quien} onChange={(e) => setQuien(e.target.value)} className="w-full sm:w-56">
            <option value="">Todo el equipo</option>
            {me.data && <option value="yo">Los míos</option>}
            <option value="nadie">Sin asignar</option>
            {(equipo.data ?? [])
              .filter((u) => u.id !== me.data?.id)
              .map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
          </Selector>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Chip activo={vista === 'agenda'} icono="calendario" onClick={() => setVista('agenda')}>
            Agenda
          </Chip>
          <Chip activo={vista === 'estado'} icono="columnas" onClick={() => setVista('estado')}>
            Por estado
          </Chip>
          <Chip activo={vista === 'resueltos'} icono="check" onClick={() => setVista('resueltos')}>
            Resueltos
          </Chip>
          {filtro && vista === 'agenda' && (
            <button type="button" onClick={() => setFiltro(null)} className="ml-1 inline-flex min-h-11 items-center gap-1.5 text-sm text-celeste hover:text-white">
              <Icono nombre="cerrar" className="size-4" />
              Ver todos
            </button>
          )}
        </div>
      </div>

      {vista !== 'resueltos' && !abiertos.data && <Cargando texto="Trayendo los casos…" />}

      {vista === 'agenda' && abiertos.data && (
        <div className="flex flex-col gap-7">
          {grupos.map((g) => (
            <section key={g.id} aria-labelledby={`g-${g.id}`} className="flex flex-col gap-2.5">
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <h2 id={`g-${g.id}`} className={cn('titular-medio text-2xl', g.tono === 'rojo' && 'text-alerta')}>
                  {g.titulo}
                </h2>
                <span className="tabular text-sm text-humo">{g.casos.length}</span>
                {g.ayuda && <span className="text-sm text-humo">· {g.ayuda}</span>}
              </div>
              <div className="grid gap-2.5 xl:grid-cols-2">
                {g.casos.map((c) => (
                  <FilaCaso key={c.id} c={c} />
                ))}
              </div>
            </section>
          ))}
          {!grupos.length && (
            <Vacio
              icono="check"
              titulo={busca || filtro ? 'No hay casos con ese filtro' : 'No hay casos abiertos'}
              texto={busca || filtro ? 'Probá con otra búsqueda o tocá «Ver todos».' : 'Cargá cada cliente que tenga algo pendiente: así no se escapa ninguno. Los presupuestos que mandan por WhatsApp entran solos.'}
              accion={
                !busca && !filtro ? (
                  <Boton icono="mas" onClick={abrirNuevo}>
                    Nuevo caso
                  </Boton>
                ) : undefined
              }
            />
          )}
        </div>
      )}

      {vista === 'estado' && abiertos.data && (
        <div className="grid items-start gap-5 lg:grid-cols-3">
          {(['HACER', 'ESPERA', 'AGENDADO'] as CasoEstado[]).map((e) => {
            const casos = filtrada.filter((c) => c.estado === e);
            const est = ESTADOS_CASO[e];
            return (
              <section key={e} className="flex min-w-0 flex-col gap-2.5 rounded-3xl border border-linea bg-noche/40 p-3">
                <div className="flex items-center gap-2.5 px-1.5 pt-1">
                  <span className="grid size-8 place-items-center rounded-lg" style={{ background: `${est.color}26`, color: est.color }}>
                    <Icono nombre={est.icono} className="size-[1.05rem]" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <h2 className="font-bold leading-tight">{est.texto}</h2>
                    <p className="text-xs text-humo">{est.ayuda}</p>
                  </div>
                  <span className="tabular text-sm text-celeste">{casos.length}</span>
                </div>
                {casos.map((c) => (
                  <FilaCaso key={c.id} c={c} />
                ))}
                {!casos.length && <p className="px-2 pb-2 text-sm text-humo">Ninguno.</p>}
              </section>
            );
          })}
        </div>
      )}

      {vista === 'resueltos' &&
        (!cerrados.data ? (
          <Cargando />
        ) : cerrados.data.filter(buscar).length ? (
          <div className="flex flex-col gap-2.5">
            {cerrados.data.filter(buscar).map((c) => (
              <FilaCaso key={c.id} c={c} />
            ))}
          </div>
        ) : (
          <Vacio icono="check" titulo="Todavía no hay casos resueltos" texto="Cuando un caso termina, marcalo como «Resuelto» y queda guardado acá." />
        ))}

      <NuevoCaso abierta={nuevo} onCerrar={cerrarNuevo} clienteInicial={clienteId ? (cliente.data ?? null) : null} />

      <Hoja
        abierta={compartir}
        onCerrar={() => setCompartir(false)}
        etiqueta="Seguimiento"
        titulo="Pasar el resumen al equipo"
        pie={
          <>
            <Boton variante="contorno" icono="copiar" onClick={copiar}>
              Copiar
            </Boton>
            <a
              href={`https://wa.me/?text=${encodeURIComponent(texto)}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-11 items-center gap-2.5 rounded-full border border-whatsapp bg-whatsapp px-[1.1rem] font-bold text-[#03190b] hover:brightness-110"
            >
              <Icono nombre="whatsapp" className="size-[1.1rem]" />
              Mandar por WhatsApp
            </a>
          </>
        }
      >
        <p className="mb-3 text-sm text-celeste">Lo atrasado, lo de hoy, lo de mañana y lo que hay que hacer sin fecha. Lo mandás al grupo y cada uno sabe qué le toca.</p>
        <pre className="whitespace-pre-wrap rounded-2xl border border-linea bg-noche/60 p-4 font-sans text-[0.92rem] leading-relaxed text-white">{texto}</pre>
      </Hoja>
    </>
  );
}

export default function SeguimientoPage() {
  return (
    <Suspense>
      <Seguimiento />
    </Suspense>
  );
}
