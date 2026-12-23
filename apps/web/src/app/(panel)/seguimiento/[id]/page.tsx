'use client';

import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { CampoFecha, ChipsEstado, hace } from '@/components/Seguimiento';
import { Icono } from '@/components/Icono';
import { Area, Boton, BotonLink, Cabecera, Campo, Cargando, Etiqueta, Interruptor, Pastilla, Selector, Tarjeta, Vacio } from '@/components/ui';
import { useApi, useMe } from '@/lib/api';
import { del, patch, post } from '@/lib/client-api';
import { ESTADOS, waLink } from '@/lib/format';
import { ABIERTOS, ESTADOS_CASO, etiquetaFecha } from '@/lib/seguimiento';
import type { Caso, CasoEstado } from '@/lib/types';

export default function CasoPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const qc = useQueryClient();
  const me = useMe();
  const c = useApi<Caso>(['seguimiento', 'caso', id], `/seguimiento/${id}`);
  const equipo = useApi<{ id: string; name: string }[]>(['seguimiento', 'equipo'], '/seguimiento/equipo');
  const [asunto, setAsunto] = useState('');
  const [proximo, setProximo] = useState('');
  const [nota, setNota] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [borrar, setBorrar] = useState(false);

  // Solo cuando cambian de verdad (así no se pierde lo que estás escribiendo al tocar otra cosa)
  useEffect(() => {
    if (c.data) setAsunto(c.data.asunto);
  }, [c.data?.asunto]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (c.data) setProximo(c.data.proximo ?? '');
  }, [c.data?.proximo]); // eslint-disable-line react-hooks/exhaustive-deps

  if (c.isError) return <Vacio titulo="No encontramos ese caso" texto={(c.error as Error).message} accion={<BotonLink href="/seguimiento">Ver seguimiento</BotonLink>} />;
  if (!c.data) return <Cargando />;
  const k = c.data;
  const est = ESTADOS_CASO[k.estado];
  const abierto = ABIERTOS.includes(k.estado);
  const f = etiquetaFecha(k.fecha, !abierto);
  const cambiosTexto = asunto.trim() !== k.asunto || (proximo.trim() || null) !== (k.proximo ?? null);

  async function cambiar(body: Record<string, unknown>, aviso?: string) {
    setOcupado(true);
    try {
      const r = await patch<Caso>(`/seguimiento/${id}`, body);
      qc.setQueryData(['seguimiento', 'caso', id], r);
      qc.invalidateQueries({ queryKey: ['seguimiento'], exact: false, predicate: (q) => q.queryKey[1] !== 'caso' });
      if (aviso) toast.success(aviso);
      return r;
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setOcupado(false);
    }
  }

  async function cambiarEstado(e: CasoEstado) {
    if (e === 'AGENDADO' && !k.fecha) toast('Elegí el día abajo, en «¿Qué día?».');
    await cambiar({ estado: e }, ABIERTOS.includes(e) ? `Pasó a «${ESTADOS_CASO[e].texto}»` : e === 'LISTO' ? 'Caso resuelto' : 'Caso cerrado');
  }

  async function agregarNota() {
    if (!nota.trim()) return;
    setOcupado(true);
    try {
      const r = await post<Caso>(`/seguimiento/${id}/novedades`, { texto: nota.trim() });
      qc.setQueryData(['seguimiento', 'caso', id], r);
      qc.invalidateQueries({ queryKey: ['seguimiento'], exact: false, predicate: (q) => q.queryKey[1] !== 'caso' });
      setNota('');
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setOcupado(false);
    }
  }

  async function eliminar() {
    if (!borrar) {
      setBorrar(true);
      setTimeout(() => setBorrar(false), 4000);
      return;
    }
    try {
      await del(`/seguimiento/${id}`);
      qc.invalidateQueries({ queryKey: ['seguimiento'] });
      toast.success('Caso borrado');
      router.replace('/seguimiento');
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  const puedeBorrar = me.data?.role === 'ADMIN' || me.data?.id === k.createdBy;

  return (
    <>
      <Cabecera
        volver={{ href: '/seguimiento', texto: 'Seguimiento' }}
        etiqueta={`Caso · ${k.client?.zone ?? 'Seguimiento'}`}
        titulo={k.client?.name ?? 'Sin cliente'}
        bajada={
          <span className="flex flex-wrap items-center gap-2">
            <Pastilla tono={est.tono}>
              <Icono nombre={est.icono} className="size-3.5" />
              {est.texto}
            </Pastilla>
            {f && (
              <Pastilla tono={f.tono}>
                <Icono nombre="calendario" className="size-3.5" />
                {f.texto}
              </Pastilla>
            )}
            {k.urgente && (
              <Pastilla tono="rojo">
                <Icono nombre="llama" className="size-3.5" />
                Urgente
              </Pastilla>
            )}
            <span>{k.asunto}</span>
          </span>
        }
      />

      <div className="grid gap-5 lg:grid-cols-[1.5fr_1fr]">
        <div className="flex min-w-0 flex-col gap-5">
          <Tarjeta className="flex flex-col gap-4">
            <div>
              <p className="titular-medio text-xl">¿En qué está?</p>
              <p className="text-sm text-celeste">Tocá el estado y queda anotado en las novedades.</p>
            </div>
            <ChipsEstado valor={k.estado} cambiar={cambiarEstado} deshabilitado={ocupado} conCerrados />
            {abierto && <CampoFecha valor={k.fecha} cambiar={(v) => cambiar({ fecha: v }, v ? undefined : 'Sin fecha')} etiqueta={k.estado === 'AGENDADO' ? '¿Qué día?' : '¿Para cuándo?'} />}
          </Tarjeta>

          <Tarjeta className="flex flex-col gap-4">
            <p className="titular-medio text-xl">Qué falta</p>
            <Campo etiqueta="¿De qué se trata?" value={asunto} onChange={(e) => setAsunto(e.target.value)} maxLength={200} />
            <Campo etiqueta="¿Qué hay que hacer?" value={proximo} onChange={(e) => setProximo(e.target.value)} placeholder="Mandar el presupuesto · Coordinar el día · Insistir" maxLength={300} />
            {cambiosTexto && (
              <div className="flex justify-end gap-2">
                <Boton
                  variante="texto"
                  onClick={() => {
                    setAsunto(k.asunto);
                    setProximo(k.proximo ?? '');
                  }}
                >
                  Deshacer
                </Boton>
                <Boton icono="check" cargando={ocupado} disabled={asunto.trim().length < 2} onClick={() => cambiar({ asunto: asunto.trim(), proximo: proximo.trim() || null }, 'Guardado')}>
                  Guardar
                </Boton>
              </div>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              <Selector etiqueta="¿Quién lo sigue?" value={k.asignadoId ?? ''} onChange={(e) => cambiar({ asignadoId: e.target.value || null })} disabled={ocupado}>
                <option value="">Cualquiera del equipo</option>
                {(equipo.data ?? []).map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </Selector>
              <div className="flex items-end">
                <Interruptor activo={k.urgente} onCambio={(v) => cambiar({ urgente: v })} etiqueta="Urgente" ayuda="Va primero en la lista" />
              </div>
            </div>
          </Tarjeta>

          {k.resumenIa && (
            <Tarjeta className="flex flex-col gap-3">
              <div>
                <p className="titular-medio text-xl">Lo que surge del WhatsApp</p>
                <p className="text-sm text-celeste">La IA lee la charla y los audios; en casos creados por WhatsApp también actualiza el estado cuando hay evidencia clara{k.resumenIaAt ? ` · ${hace(k.resumenIaAt)}` : ''}.</p>
              </div>
              <dl className="grid gap-3 sm:grid-cols-2">
                {(
                  [
                    ['Qué pidió', k.resumenIa.pidio],
                    ['Equipo', k.resumenIa.equipo],
                    ['Qué falta', k.resumenIa.falta],
                    ['Próximo paso', k.resumenIa.proximo],
                  ] as const
                ).map(([t, v]) => (
                  <div key={t} className="min-w-0">
                    <dt className="text-xs text-humo">{t}</dt>
                    <dd className={v ? 'text-[0.95rem] text-white' : 'text-sm text-humo'}>{v ?? 'No se dijo todavía'}</dd>
                  </div>
                ))}
              </dl>
            </Tarjeta>
          )}

          <Tarjeta className="flex flex-col gap-4">
            <div>
              <p className="titular-medio text-xl">Novedades</p>
              <p className="text-sm text-celeste">Lo que va pasando con este cliente: llamadas, mensajes, lo que se habló.</p>
            </div>
            <div className="flex flex-col gap-2">
              <Area etiqueta="Nueva novedad" value={nota} onChange={(e) => setNota(e.target.value)} placeholder="Ej.: Le escribí, dice que lo charla con la familia y avisa el lunes." maxLength={2000} />
              <div className="flex justify-end">
                <Boton icono="mas" variante="suave" cargando={ocupado} disabled={!nota.trim()} onClick={agregarNota}>
                  Agregar
                </Boton>
              </div>
            </div>
            <ol className="flex flex-col">
              {k.novedades.map((n, i) => (
                <li key={n.id} className="relative flex gap-3 pb-4 pl-1 last:pb-0">
                  {i < k.novedades.length - 1 && <span aria-hidden className="absolute left-[0.9rem] top-7 h-[calc(100%-1.5rem)] w-px bg-linea" />}
                  <span className={`grid size-7 shrink-0 place-items-center rounded-full ${n.manual ? 'bg-azul/25 text-info' : 'bg-marino-2 text-humo'}`}>
                    <Icono nombre={n.manual ? 'notas' : 'historial'} className="size-3.5" />
                  </span>
                  <div className="min-w-0 flex-1 pt-0.5">
                    <p className={n.manual ? 'whitespace-pre-line text-[0.95rem] text-white' : 'whitespace-pre-line text-sm text-celeste'}>{n.texto}</p>
                    <p className="mt-0.5 text-xs text-humo">
                      {n.user?.name ?? 'Sistema'} · {hace(n.createdAt)}
                    </p>
                  </div>
                </li>
              ))}
              {!k.novedades.length && <li className="text-sm text-humo">Todavía no hay novedades.</li>}
            </ol>
          </Tarjeta>
        </div>

        <aside className="order-first flex min-w-0 flex-col gap-4 lg:order-none lg:sticky lg:top-6 lg:self-start">
          {k.client && (
            <Tarjeta className="flex flex-col gap-3">
              <Etiqueta className="text-humo">Cliente</Etiqueta>
              <Link href={`/clientes/${k.client.id}`} className="titular-medio text-xl hover:underline">
                {k.client.name}
              </Link>
              <p className="text-sm text-celeste">{[k.client.phone, k.client.zone, k.client.address].filter(Boolean).join(' · ') || 'Sin datos de contacto'}</p>
              <div className="grid grid-cols-2 gap-2">
                {k.client.phone ? (
                  <>
                    <a href={waLink(k.client.phone)} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center justify-center gap-2 rounded-full border border-whatsapp bg-whatsapp px-4 font-bold text-[#03190b] hover:brightness-110">
                      <Icono nombre="whatsapp" className="size-[1.1rem]" />
                      WhatsApp
                    </a>
                    <a href={`tel:${k.client.phone.replace(/[^\d+]/g, '')}`} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-full border border-linea px-4 font-bold hover:border-celeste/50 hover:bg-white/5">
                      <Icono nombre="telefono" className="size-[1.1rem]" />
                      Llamar
                    </a>
                  </>
                ) : (
                  <BotonLink href={`/clientes/${k.client.id}`} variante="contorno" icono="lapiz" className="col-span-2">
                    Cargar su WhatsApp
                  </BotonLink>
                )}
              </div>
            </Tarjeta>
          )}

          <Tarjeta className="flex flex-col gap-3">
            <Etiqueta className="text-humo">Presupuesto</Etiqueta>
            {k.quote ? (
              <Link href={`/presupuestos/${k.quote.id}`} className="flex items-center gap-3 rounded-2xl border border-linea bg-noche/40 px-4 py-3 hover:border-celeste/40">
                <span className="tabular grid h-11 min-w-14 place-items-center rounded-xl bg-noche px-2 font-bold text-celeste">{k.quote.numberLabel}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{k.quote.title}</span>
                  <span className="text-xs text-humo">{k.quote.mode === 'INFORME' ? 'Informe' : ESTADOS[k.quote.status].texto}</span>
                </span>
                <Icono nombre="flecha" className="size-4 text-humo" />
              </Link>
            ) : (
              <>
                <p className="text-sm text-celeste">Este caso no tiene presupuesto. Si lo armás para este cliente y lo mandás por WhatsApp, se suma solo acá.</p>
                {k.client && (
                  <BotonLink href={`/presupuestos/nuevo?cliente=${k.client.id}`} variante="contorno" icono="doc">
                    Armar presupuesto
                  </BotonLink>
                )}
              </>
            )}
          </Tarjeta>

          <Tarjeta className="flex flex-col gap-2">
            <p className="text-sm text-humo">
              {k.origen === 'PRESUPUESTO' ? 'Entró solo al mandar el presupuesto' : k.origen === 'WHATSAPP' ? 'Entró solo con un mensaje de WhatsApp' : `Lo cargó ${k.creadoPor ?? 'alguien del equipo'}`} · {hace(k.createdAt)}
            </p>
            {puedeBorrar && (
              <Boton variante="texto" icono="basura" onClick={eliminar} className="justify-start px-0 text-alerta">
                {borrar ? 'Tocá de nuevo para borrarlo' : 'Borrar caso'}
              </Boton>
            )}
          </Tarjeta>
        </aside>
      </div>
    </>
  );
}
