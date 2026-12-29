'use client';

import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { FilaFactura } from '@/components/Facturacion';
import { Icono } from '@/components/Icono';
import { Boton, BotonLink, Cabecera, Cargando, Etiqueta, Hoja, Pastilla, Tarjeta, Vacio } from '@/components/ui';
import { useApi } from '@/lib/api';
import { del, post } from '@/lib/client-api';
import { CONCEPTOS, cuitConGuiones, docNombre, ESTADOS_FACTURA, fechaCorta, plata } from '@/lib/facturacion';
import { fechaHora } from '@/lib/format';
import type { Factura } from '@/lib/types';

export default function FacturaPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const qc = useQueryClient();
  const q = useApi<Factura>(['factura', id], `/facturacion/${id}`);
  const [confirmar, setConfirmar] = useState(false);
  const [emitiendo, setEmitiendo] = useState(false);
  const [borrar, setBorrar] = useState(false);
  const [nota, setNota] = useState(false);
  const [compartiendo, setCompartiendo] = useState(false);

  if (q.isError) return <Vacio titulo="No encontramos esa factura" texto={(q.error as Error).message} accion={<BotonLink href="/facturacion">Ver facturas</BotonLink>} />;
  if (!q.data) return <Cargando />;
  const f = q.data;
  const emitida = f.estado === 'EMITIDA';
  const est = ESTADOS_FACTURA[f.estado];
  const discrimina = f.letra === 'A';
  const docTexto = f.receptorDocTipo === 99 ? 'Consumidor final sin identificar' : `${docNombre(f.receptorDocTipo)} ${f.receptorDocTipo === 80 || f.receptorDocTipo === 86 ? cuitConGuiones(f.receptorDocNro) : f.receptorDocNro}`;
  const acreditado = f.notas.filter((n) => n.estado === 'EMITIDA' && n.clase === 'NOTA_CREDITO').reduce((s, n) => s + n.total, 0);

  const refrescar = (r: Factura) => {
    qc.setQueryData(['factura', id], r);
    qc.invalidateQueries({ queryKey: ['facturacion'] });
  };

  async function emitir() {
    setEmitiendo(true);
    try {
      const r = await post<Factura>(`/facturacion/${id}/emitir`);
      refrescar(r);
      setConfirmar(false);
      toast.success(`Listo: ${r.tipoNombre} ${r.numeroLabel} con CAE ${r.cae}`);
    } catch (e) {
      toast.error((e as Error).message, { duration: 12_000 });
      qc.invalidateQueries({ queryKey: ['factura', id] });
      setConfirmar(false);
    } finally {
      setEmitiendo(false);
    }
  }

  async function eliminar() {
    if (!borrar) {
      setBorrar(true);
      setTimeout(() => setBorrar(false), 4000);
      return;
    }
    try {
      await del(`/facturacion/${id}`);
      qc.invalidateQueries({ queryKey: ['facturacion'] });
      toast.success('Borrador borrado');
      router.replace('/facturacion');
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  async function notaCredito() {
    setNota(true);
    try {
      const r = await post<Factura>(`/facturacion/${id}/nota-credito`);
      qc.invalidateQueries({ queryKey: ['facturacion'] });
      qc.invalidateQueries({ queryKey: ['factura', id] });
      router.push(`/facturacion/${r.id}/editar`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setNota(false);
    }
  }

  /** En el celular abre el menú de compartir con el PDF (WhatsApp, mail); en la compu lo baja */
  async function compartir() {
    setCompartiendo(true);
    try {
      const res = await fetch(`/api/facturacion/${id}/pdf`, { credentials: 'include' });
      if (!res.ok) throw new Error('No se pudo armar el PDF');
      const nombre = decodeURIComponent(res.url.split('/').pop() ?? 'Factura.pdf');
      const file = new File([await res.blob()], nombre, { type: 'application/pdf' });
      if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title: `${f.tipoNombre} ${f.numeroLabel}` });
      else {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(file);
        a.download = nombre;
        a.click();
        URL.revokeObjectURL(a.href);
      }
    } catch (e) {
      if ((e as Error).name !== 'AbortError') toast.error((e as Error).message);
    } finally {
      setCompartiendo(false);
    }
  }

  return (
    <>
      <Cabecera
        volver={{ href: '/facturacion', texto: 'Facturación' }}
        etiqueta={`${f.tipoNombre} · ${fechaCorta(f.fecha)}`}
        titulo={f.receptorNombre}
        bajada={
          <span className="flex flex-wrap items-center gap-2">
            <Pastilla tono={est.tono}>{est.texto}</Pastilla>
            <span className="tabular">{emitida ? `N° ${f.numeroLabel}` : 'Sin número todavía'}</span>
            {f.entorno === 'homologacion' && <Pastilla tono="azul">Prueba</Pastilla>}
          </span>
        }
      />

      {(f.error || f.arca?.errores.length) && !emitida ? (
        <div className="flex items-start gap-3 rounded-2xl border border-bordo/60 bg-bordo/15 px-4 py-3.5 text-[0.95rem]">
          <Icono nombre="cerrar" className="mt-0.5 size-5 shrink-0 text-alerta" />
          <div>
            <p className="font-bold">ARCA no la autorizó</p>
            <p className="text-celeste">{f.error}</p>
            <p className="mt-1 text-sm text-humo">Corregí el borrador y volvé a emitirla. No se usó ningún número.</p>
          </div>
        </div>
      ) : null}

      <div className="grid gap-5 lg:grid-cols-[1.5fr_1fr]">
        <div className="flex min-w-0 flex-col gap-5">
          <Tarjeta className="flex flex-col gap-4">
            <div className="flex items-start gap-4">
              <span className="titular grid size-14 shrink-0 place-items-center rounded-2xl bg-white text-3xl text-noche">{f.letra}</span>
              <div className="min-w-0 flex-1">
                <p className="titular-medio text-xl">{f.receptorNombre}</p>
                <p className="text-sm text-celeste">{[docTexto, f.receptorCondicionNombre].join(' · ')}</p>
                {f.receptorDomicilio && <p className="text-sm text-humo">{f.receptorDomicilio}</p>}
              </div>
            </div>
            <dl className="grid gap-3 text-sm sm:grid-cols-2">
              <div>
                <dt className="etiqueta text-humo">Concepto</dt>
                <dd className="mt-1">{CONCEPTOS[f.concepto]}</dd>
              </div>
              <div>
                <dt className="etiqueta text-humo">Condición de venta</dt>
                <dd className="mt-1">{f.condicionVenta || 'Contado'}</dd>
              </div>
              {f.concepto !== 1 && (
                <>
                  <div>
                    <dt className="etiqueta text-humo">Período del servicio</dt>
                    <dd className="mt-1">
                      {fechaCorta(f.servDesde)} al {fechaCorta(f.servHasta)}
                    </dd>
                  </div>
                  <div>
                    <dt className="etiqueta text-humo">Vence el pago</dt>
                    <dd className="mt-1">{fechaCorta(f.vtoPago)}</dd>
                  </div>
                </>
              )}
            </dl>
          </Tarjeta>

          <Tarjeta className="flex flex-col gap-3">
            <p className="titular-medio text-xl">Detalle</p>
            <ul className="flex flex-col divide-y divide-linea">
              {f.items.map((i) => (
                <li key={i.id} className="flex items-start gap-3 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold leading-snug">{i.descripcion}</p>
                    <p className="text-xs text-humo">
                      {[i.codigo, i.cantidad !== 1 ? `${i.cantidad.toLocaleString('es-AR')} × ${plata(i.precio)}` : null, i.bonificacionPct ? `− ${i.bonificacionPct}%` : null, f.letra !== 'C' ? `IVA ${i.pct.toLocaleString('es-AR')} % ${i.conIva ? 'incluido' : 'sumado'}` : null].filter(Boolean).join(' · ')}
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="tabular font-bold">{plata(discrimina ? i.neto : i.total)}</p>
                    {discrimina && <p className="tabular text-xs text-humo">+ IVA {plata(i.iva)}</p>}
                  </div>
                </li>
              ))}
            </ul>
            <dl className="flex flex-col gap-1.5 border-t border-linea pt-3 text-[0.95rem]">
              {f.letra !== 'C' && (
                <>
                  <div className="flex justify-between">
                    <dt className="text-celeste">Neto gravado</dt>
                    <dd className="tabular">{plata(f.netoGravado)}</dd>
                  </div>
                  {f.ivaDetalle.map((d) => (
                    <div key={d.id} className="flex justify-between">
                      <dt className="text-celeste">IVA {d.pct.toLocaleString('es-AR')} %</dt>
                      <dd className="tabular">{plata(d.importe)}</dd>
                    </div>
                  ))}
                </>
              )}
            </dl>
            <div className="flex items-center justify-between gap-3 rounded-2xl bg-marino-2 px-5 py-4">
              <Etiqueta>Total</Etiqueta>
              <p className="titular tabular text-2xl sm:text-3xl">{plata(f.total)}</p>
            </div>
            {f.observaciones && <p className="whitespace-pre-line text-sm text-celeste">{f.observaciones}</p>}
          </Tarjeta>

          {(f.asociada || f.notas.length > 0) && (
            <section className="flex flex-col gap-2.5">
              <h2 className="titular-medio text-xl">{f.asociada ? 'Corrige a' : 'Notas de crédito'}</h2>
              {f.asociada && <FilaFactura f={f.asociada} />}
              {f.notas.map((n) => (
                <FilaFactura key={n.id} f={n} />
              ))}
            </section>
          )}
        </div>

        <aside className="order-first flex min-w-0 flex-col gap-4 lg:order-none lg:sticky lg:top-6 lg:self-start">
          {emitida ? (
            <Tarjeta className="flex flex-col gap-3">
              <div className="flex items-center gap-3 rounded-2xl border border-whatsapp/40 bg-whatsapp/10 px-4 py-3">
                <Icono nombre="check" className="size-5 shrink-0 text-ok" />
                <div className="min-w-0">
                  <p className="font-bold">Autorizada por ARCA</p>
                  <p className="tabular text-sm text-celeste">
                    CAE {f.cae} · vence {fechaCorta(f.caeVto)}
                  </p>
                </div>
              </div>
              <Boton grande icono="subir" cargando={compartiendo} onClick={compartir}>
                Compartir PDF
              </Boton>
              <div className="grid grid-cols-2 gap-2">
                <a href={`/api/facturacion/${id}/pdf`} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center justify-center gap-2 rounded-full border border-linea px-4 font-bold transition hover:border-celeste/50 hover:bg-white/5">
                  <Icono nombre="ojo" className="size-[1.1rem]" />
                  Ver PDF
                </a>
                <a href={`/api/facturacion/${id}/pdf?descargar=1`} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-full border border-linea px-4 font-bold transition hover:border-celeste/50 hover:bg-white/5">
                  <Icono nombre="bajar" className="size-[1.1rem]" />
                  Bajar PDF
                </a>
              </div>
              {f.client?.phone && <p className="text-xs text-humo">En el celular, «Compartir PDF» te deja mandarla directo por WhatsApp.</p>}
              {f.arca?.observaciones.length ? <p className="text-xs text-humo">ARCA observó: {f.arca.observaciones.map((o) => `${o.msg} (${o.code})`).join(' · ')}</p> : null}
              <p className="text-xs text-humo">Emitida {fechaHora(f.emitidaAt)}{f.userName ? ` · la armó ${f.userName}` : ''}</p>
            </Tarjeta>
          ) : (
            <Tarjeta className="flex flex-col gap-3">
              <p className="titular-medio text-xl">{f.estado === 'RECHAZADA' ? 'Volver a emitir' : 'Listo para emitir'}</p>
              <p className="text-sm text-celeste">Al emitirla, ARCA le da el número y el CAE. Desde ese momento no se puede cambiar ni borrar.</p>
              <Boton grande icono="recibo" onClick={() => setConfirmar(true)}>
                Emitir con ARCA
              </Boton>
              <a href={`/api/facturacion/${id}/pdf`} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center justify-center gap-2 rounded-full border border-linea px-4 font-bold transition hover:border-celeste/50 hover:bg-white/5">
                <Icono nombre="ojo" className="size-[1.1rem]" />
                Ver cómo queda
              </a>
            </Tarjeta>
          )}

          <Tarjeta className="flex flex-col gap-2">
            {!emitida && (
              <BotonLink href={`/facturacion/${id}/editar`} variante="contorno" icono="lapiz">
                Editar borrador
              </BotonLink>
            )}
            {emitida && f.clase === 'FACTURA' && acreditado < f.total - 0.01 && (
              <Boton variante="contorno" icono="recargar" cargando={nota} onClick={notaCredito}>
                Anular con nota de crédito
              </Boton>
            )}
            {f.quote && (
              <BotonLink href={`/presupuestos/${f.quote.id}`} variante="contorno" icono="doc">
                Presupuesto N° {String(f.quote.number).padStart(4, '0')}
              </BotonLink>
            )}
            {f.client && (
              <BotonLink href={`/clientes/${f.client.id}`} variante="contorno" icono="clientes">
                Ficha de {f.client.name.split(' ')[0]}
              </BotonLink>
            )}
            {!emitida && (
              <Boton variante="texto" icono="basura" onClick={eliminar} className="text-alerta">
                {borrar ? 'Tocá de nuevo para borrarlo' : 'Borrar borrador'}
              </Boton>
            )}
          </Tarjeta>
        </aside>
      </div>

      <Hoja
        abierta={confirmar}
        onCerrar={() => !emitiendo && setConfirmar(false)}
        titulo={`Emitir ${f.tipoNombre}`}
        etiqueta={f.entorno === 'homologacion' ? 'Prueba en homologación' : 'Factura real en ARCA'}
        pie={
          <>
            <Boton variante="contorno" onClick={() => setConfirmar(false)} disabled={emitiendo}>
              Revisar de nuevo
            </Boton>
            <Boton icono="check" cargando={emitiendo} onClick={emitir}>
              Emitir
            </Boton>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <div className="flex items-center gap-3.5 rounded-2xl bg-noche/60 p-4">
            <span className="titular grid size-12 shrink-0 place-items-center rounded-xl bg-white text-2xl text-noche">{f.letra}</span>
            <div className="min-w-0">
              <p className="truncate font-bold">{f.receptorNombre}</p>
              <p className="truncate text-sm text-celeste">{[docTexto, f.receptorCondicionNombre].join(' · ')}</p>
            </div>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-celeste">Total</span>
            <span className="titular tabular text-2xl sm:text-3xl">{plata(f.total)}</span>
          </div>
          <p className="text-sm text-celeste">Fecha {fechaCorta(f.fecha)} · {CONCEPTOS[f.concepto]}</p>
          <p className="rounded-2xl border border-bordo/50 bg-bordo/15 px-4 py-3 text-sm">
            Una vez emitida queda registrada en ARCA. Si hay un error, se corrige con una nota de crédito.
          </p>
        </div>
      </Hoja>
    </>
  );
}
