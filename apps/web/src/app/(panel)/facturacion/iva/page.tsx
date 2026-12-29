'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Icono } from '@/components/Icono';
import { Boton, BotonLink, Cabecera, Campo, Cargando, Chip, Etiqueta, Hoja, IconoBoton, Pastilla, Selector, Tarjeta, Vacio } from '@/components/ui';
import { useAccion, useApi, useMe } from '@/lib/api';
import { del, patch, upload } from '@/lib/client-api';
import { cn } from '@/lib/cn';
import { cuitConGuiones, fechaCorta, hoyAr, mesCorto, mesLargo, mesMas, plata } from '@/lib/facturacion';
import { fechaHora } from '@/lib/format';
import type { ComprobanteIva, ImportacionIva, PosicionIva, PreviewIva } from '@/lib/types';

type Lado = 'VENTA' | 'COMPRA';

export default function IvaPage() {
  const me = useMe();
  const qc = useQueryClient();
  // Por defecto el mes pasado: el IVA de un mes se declara en el siguiente
  const [mes, setMes] = useState(mesMas(hoyAr().slice(0, 7), -1));
  const [lado, setLado] = useState<Lado>('VENTA');
  const [subir, setSubir] = useState<Lado | null>(null);
  const [editar, setEditar] = useState(false);
  const pos = useApi<PosicionIva>(['iva', 'posicion', mes], `/iva/posicion/${mes}`);
  const hist = useApi<{ periodo: string; debito: number; credito: number; neto: number }[]>(['iva', 'historial', mes], `/iva/historial?hasta=${mes}`);
  const lista = useApi<ComprobanteIva[]>(['iva', 'comprobantes', mes, lado], `/iva/comprobantes?periodo=${mes}&lado=${lado}`);
  const imps = useApi<ImportacionIva[]>(['iva', 'importaciones'], '/iva/importaciones');
  const refrescar = () => qc.invalidateQueries({ queryKey: ['iva'] });

  if (me.data && me.data.role !== 'ADMIN') return <Vacio icono="escudo" titulo="Solo para administradores" texto="El IVA del mes lo ve el administrador." />;
  const p = pos.data;
  const maxBarra = Math.max(1, ...(hist.data ?? []).flatMap((h) => [h.debito, h.credito]));

  async function borrar(c: ComprobanteIva) {
    try {
      await del(`/iva/comprobantes/${c.id}`);
      toast.success('Lo saqué del libro');
      refrescar();
    } catch (e) {
      toast.error((e as Error).message);
    }
  }
  async function mover(c: ComprobanteIva, periodo: string) {
    try {
      await patch(`/iva/comprobantes/${c.id}/periodo`, { periodo });
      toast.success(`Pasó al IVA de ${mesLargo(periodo)}`);
      refrescar();
    } catch (e) {
      toast.error((e as Error).message);
    }
  }
  async function deshacer(i: ImportacionIva) {
    try {
      const r = await del<{ borrados: number }>(`/iva/importaciones/${i.id}`);
      toast.success(`Deshice la carga (${r.borrados} comprobantes)`);
      refrescar();
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  return (
    <>
      <Cabecera
        volver={{ href: '/facturacion', texto: 'Facturación' }}
        etiqueta="IVA del mes"
        titulo="IVA del mes"
        bajada="Subí los Excel de «Mis Comprobantes» de ARCA y el panel calcula el débito, el crédito y lo que queda para pagar. Las facturas que salen desde el panel ya están cargadas."
        acciones={
          <BotonLink href={`/api/iva/exportar/${mes}.xlsx`} variante="contorno" icono="excel">
            Excel para el contador
          </BotonLink>
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1">
          <IconoBoton icono="atras" etiqueta="Mes anterior" onClick={() => setMes(mesMas(mes, -1))} />
          <h2 className="titular-medio text-2xl">{mesLargo(mes)}</h2>
          <IconoBoton icono="flecha" etiqueta="Mes siguiente" onClick={() => setMes(mesMas(mes, 1))} disabled={mes >= hoyAr().slice(0, 7)} className="disabled:opacity-30" />
        </div>
        <div className="flex flex-wrap gap-2">
          <Boton icono="subir" onClick={() => setSubir('VENTA')}>
            Subir ventas
          </Boton>
          <Boton variante="suave" icono="subir" onClick={() => setSubir('COMPRA')}>
            Subir compras
          </Boton>
        </div>
      </div>

      {!p ? (
        <Cargando />
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
          {/* ------------------------------------------------ resultado */}
          <Tarjeta className="flex flex-col gap-5">
            <div className={cn('flex flex-col gap-1 rounded-2xl px-5 py-5', p.aPagar > 0 ? 'bg-bordo/25' : 'bg-whatsapp/10')}>
              <Etiqueta className={p.aPagar > 0 ? 'text-alerta' : 'text-ok'}>{p.aPagar > 0 ? 'Saldo a pagar' : 'Saldo a favor'}</Etiqueta>
              <p className="titular tabular text-[2.05rem] leading-tight sm:text-[2.6rem]">{plata(p.aPagar > 0 ? p.aPagar : p.aFavor)}</p>
              <p className="text-sm text-celeste">{p.aPagar > 0 ? `Se declara y se paga en ${mesLargo(mesMas(mes, 1))}.` : p.aFavor > 0 ? `Pasa como saldo a favor a ${mesLargo(mesMas(mes, 1))}.` : 'Sin movimientos de IVA todavía.'}</p>
            </div>
            <dl className="flex flex-col divide-y divide-linea text-[0.98rem]">
              <Linea texto="IVA de las ventas (débito)" ayuda={`${p.ventas.cantidad} comprobante${p.ventas.cantidad === 1 ? '' : 's'} · neto ${plata(p.ventas.neto)}`} valor={p.debito} />
              <Linea texto="IVA de las compras (crédito)" ayuda={`${p.compras.cantidad} comprobante${p.compras.cantidad === 1 ? '' : 's'} · neto ${plata(p.compras.neto)}`} valor={-p.credito} />
              <Linea texto="Saldo a favor del mes anterior" ayuda={p.saldoAnteriorManual ? 'Cargado a mano' : 'Calculado'} valor={-p.saldoAnterior} />
              <Linea texto="Percepciones de IVA" valor={-p.percepciones} />
              <Linea texto="Retenciones de IVA" valor={-p.retenciones} />
            </dl>
            <div className="flex flex-wrap items-center gap-2">
              <Boton variante="contorno" icono="lapiz" onClick={() => setEditar(true)}>
                Percepciones, retenciones y saldo
              </Boton>
            </div>
            {p.notas && <p className="whitespace-pre-line rounded-2xl bg-noche/50 px-4 py-3 text-sm text-celeste">{p.notas}</p>}
            <p className="text-xs text-humo">Es un cálculo para tener el número a mano. La declaración jurada (F. 2051) la presenta el contador.</p>
          </Tarjeta>

          <div className="flex min-w-0 flex-col gap-5">
            {/* ------------------------------------------------ últimos meses */}
            <Tarjeta className="flex flex-col gap-4">
              <div className="flex items-center justify-between gap-3">
                <p className="titular-medio text-xl">Últimos 6 meses</p>
                <span className="flex gap-3 text-xs text-humo">
                  <span className="flex items-center gap-1.5">
                    <span className="size-2.5 rounded-full bg-rojo" />
                    Débito
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="size-2.5 rounded-full bg-azul" />
                    Crédito
                  </span>
                </span>
              </div>
              <div className="flex h-36 items-end gap-2">
                {(hist.data ?? []).map((h) => (
                  <button key={h.periodo} type="button" onClick={() => setMes(h.periodo)} title={`${mesLargo(h.periodo)}: débito ${plata(h.debito)} · crédito ${plata(h.credito)}`} className={cn('flex h-full flex-1 flex-col items-center justify-end gap-1.5 rounded-xl px-1 pb-1 pt-2 transition', h.periodo === mes ? 'bg-white/5' : 'hover:bg-white/5')}>
                    <span className="flex w-full flex-1 items-end justify-center gap-1">
                      <span className="w-1/3 max-w-3 rounded-t bg-rojo" style={{ height: `${(h.debito / maxBarra) * 100}%`, minHeight: h.debito ? 3 : 0 }} />
                      <span className="w-1/3 max-w-3 rounded-t bg-azul" style={{ height: `${(h.credito / maxBarra) * 100}%`, minHeight: h.credito ? 3 : 0 }} />
                    </span>
                    <span className={cn('text-xs capitalize', h.periodo === mes ? 'font-bold text-white' : 'text-humo')}>{mesCorto(h.periodo)}</span>
                  </button>
                ))}
              </div>
            </Tarjeta>

            {/* ------------------------------------------------ por alícuota */}
            <Tarjeta className="flex flex-col gap-3">
              <p className="titular-medio text-xl">Por alícuota</p>
              {(['VENTA', 'COMPRA'] as Lado[]).map((l) => {
                const filas = Object.entries(p.alicuotas[l]).sort(([a], [b]) => Number(b) - Number(a));
                return (
                  <div key={l} className="flex flex-col gap-1.5">
                    <Etiqueta className="text-humo">{l === 'VENTA' ? 'Ventas' : 'Compras'}</Etiqueta>
                    {filas.length ? (
                      filas.map(([k, v]) => (
                        <div key={k} className="flex justify-between gap-3 text-sm">
                          <span className="text-celeste">{k === 'otras' ? 'Otras' : `${Number(k).toLocaleString('es-AR')} %`} · neto {plata(v.neto)}</span>
                          <span className="tabular">{plata(v.iva)}</span>
                        </div>
                      ))
                    ) : (
                      <p className="text-sm text-humo">Sin comprobantes.</p>
                    )}
                  </div>
                );
              })}
            </Tarjeta>
          </div>
        </div>
      )}

      {/* ------------------------------------------------ libro del mes */}
      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 className="titular-medio text-2xl">Comprobantes de {mesLargo(mes)}</h2>
          <div className="flex gap-2">
            <Chip activo={lado === 'VENTA'} onClick={() => setLado('VENTA')}>
              Ventas
            </Chip>
            <Chip activo={lado === 'COMPRA'} onClick={() => setLado('COMPRA')}>
              Compras
            </Chip>
          </div>
        </div>
        {!lista.data ? (
          <Cargando />
        ) : lista.data.length === 0 ? (
          <Vacio
            icono="excel"
            titulo={lado === 'VENTA' ? 'Sin ventas cargadas en este mes' : 'Sin compras cargadas en este mes'}
            texto={lado === 'VENTA' ? 'Las facturas que salen del panel entran solas. Las que hiciste por otro lado se suben con el Excel de «Mis Comprobantes Emitidos».' : 'Subí el Excel de «Mis Comprobantes Recibidos»: son las facturas de los proveedores.'}
            accion={<Boton icono="subir" onClick={() => setSubir(lado)}>{lado === 'VENTA' ? 'Subir ventas' : 'Subir compras'}</Boton>}
          />
        ) : (
          <>
          <ul className="flex flex-col gap-2.5 sm:hidden">
            {lista.data.map((c) => (
              <li key={c.id} className={cn('flex flex-col gap-2 rounded-2xl border border-linea bg-marino px-4 py-3.5', c.total < 0 && 'text-alerta')}>
                <div className="flex items-start justify-between gap-3">
                  <span className="min-w-0">
                    <span className="block truncate font-semibold">{c.nombre || 'Consumidor final'}</span>
                    <span className="block text-xs text-humo">
                      {c.tipoTexto} {c.numero ? `${c.puntoVenta}-${c.numero}` : ''} · {fechaCorta(c.fecha)}
                    </span>
                  </span>
                  <span className="shrink-0 text-right">
                    <span className="tabular block font-semibold">{plata(c.total)}</span>
                    <span className="tabular block text-xs text-humo">IVA {plata(c.iva)}</span>
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <Pastilla tono={c.origen === 'PANEL' ? 'verde' : 'gris'}>{c.origen === 'PANEL' ? 'Panel' : c.origen === 'MANUAL' ? 'A mano' : 'Excel'}</Pastilla>
                  <span className="flex-1" />
                  {c.lado === 'COMPRA' && (
                    <select aria-label="Mes en que se computa" value={c.periodo} onChange={(e) => mover(c, e.target.value)} className="h-9 rounded-lg border border-linea bg-noche px-2 text-xs text-celeste">
                      {[0, 1, 2, 3].map((n) => {
                        const m = mesMas(c.fecha.slice(0, 7), n);
                        return (
                          <option key={m} value={m}>
                            Va en {mesCorto(m)} {m.slice(2, 4)}
                          </option>
                        );
                      })}
                    </select>
                  )}
                  {c.origen !== 'PANEL' && <IconoBoton icono="basura" etiqueta="Sacar del libro" className="text-alerta" onClick={() => borrar(c)} />}
                </div>
              </li>
            ))}
          </ul>
          <div className="hidden overflow-x-auto rounded-3xl border border-linea bg-marino sm:block">
            <table className="w-full min-w-[46rem] text-sm">
              <thead>
                <tr className="border-b border-linea text-left">
                  {['Fecha', 'Comprobante', lado === 'VENTA' ? 'Cliente' : 'Proveedor', 'Neto', 'IVA', 'Total', ''].map((h, i) => (
                    <th key={h + i} className={cn('etiqueta px-4 py-3 text-humo', i >= 3 && i <= 5 && 'text-right')}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-linea">
                {lista.data.map((c) => (
                  <tr key={c.id} className={cn(c.total < 0 && 'text-alerta')}>
                    <td className="tabular whitespace-nowrap px-4 py-3">{fechaCorta(c.fecha)}</td>
                    <td className="px-4 py-3">
                      <span className="block whitespace-nowrap">{c.tipoTexto}</span>
                      <span className="tabular block text-xs text-humo">{c.numero ? `${String(c.puntoVenta).padStart(5, '0')}-${String(c.numero).padStart(8, '0')}` : '—'}</span>
                    </td>
                    <td className="max-w-64 px-4 py-3">
                      <span className="block truncate">{c.nombre || '—'}</span>
                      <span className="block text-xs text-humo">{c.cuit ? cuitConGuiones(c.cuit) : 'Consumidor final'}</span>
                    </td>
                    <td className="tabular whitespace-nowrap px-4 py-3 text-right">{plata(c.netoGravado)}</td>
                    <td className="tabular whitespace-nowrap px-4 py-3 text-right font-semibold">{plata(c.iva)}</td>
                    <td className="tabular whitespace-nowrap px-4 py-3 text-right">{plata(c.total)}</td>
                    <td className="whitespace-nowrap px-2 py-2 text-right">
                      <span className="inline-flex items-center gap-1">
                        <Pastilla tono={c.origen === 'PANEL' ? 'verde' : 'gris'}>{c.origen === 'PANEL' ? 'Panel' : c.origen === 'MANUAL' ? 'A mano' : 'Excel'}</Pastilla>
                        {c.lado === 'COMPRA' && (
                          <select aria-label="Mes en que se computa" value={c.periodo} onChange={(e) => mover(c, e.target.value)} className="h-9 rounded-lg border border-linea bg-noche px-2 text-xs text-celeste" title="Computar en otro mes">
                            {[0, 1, 2, 3].map((n) => {
                              const m = mesMas(c.fecha.slice(0, 7), n);
                              return (
                                <option key={m} value={m}>
                                  {mesCorto(m)} {m.slice(2, 4)}
                                </option>
                              );
                            })}
                          </select>
                        )}
                        {c.origen !== 'PANEL' && <IconoBoton icono="basura" etiqueta="Sacar del libro" className="text-alerta" onClick={() => borrar(c)} />}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>
        )}
      </section>

      {/* ------------------------------------------------ cómo bajar el Excel y cargas */}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <Tarjeta className="flex flex-col gap-3">
          <p className="titular-medio text-xl">Cómo bajar el Excel de ARCA</p>
          <ol className="flex flex-col gap-2 text-[0.95rem] text-celeste">
            {[
              'Entrá a arca.gob.ar con tu clave fiscal y abrí «Mis Comprobantes».',
              'Elegí «Emitidos» para las ventas o «Recibidos» para las compras.',
              'En «Fecha del Comprobante» marcá del 1 al último día del mes, tocá «Aplicar» y después «Buscar».',
              'Bajá el resultado con el botón Excel o CSV y subilo acá con «Subir ventas» o «Subir compras».',
            ].map((t, i) => (
              <li key={t} className="flex gap-3">
                <span className="tabular grid size-6 shrink-0 place-items-center rounded-full bg-rojo text-xs font-bold text-white">{i + 1}</span>
                {t}
              </li>
            ))}
          </ol>
          <p className="text-sm text-humo">Si subís el mismo Excel dos veces no se duplica: los comprobantes que ya estaban se reconocen por su número.</p>
        </Tarjeta>
        <Tarjeta className="flex flex-col gap-3">
          <p className="titular-medio text-xl">Últimas cargas</p>
          {!imps.data?.length ? (
            <p className="text-sm text-humo">Todavía no se subió ningún Excel.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-linea">
              {imps.data.slice(0, 6).map((i) => (
                <li key={i.id} className="flex items-center gap-3 py-2.5">
                  <Icono nombre="excel" className="size-5 shrink-0 text-celeste" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold">{i.archivo}</span>
                    <span className="block text-xs text-humo">
                      {i.lado === 'VENTA' ? 'Ventas' : 'Compras'} · {i.nuevos} nuevos{i.actualizados ? ` · ${i.actualizados} actualizados` : ''} · {fechaHora(i.createdAt)}
                    </span>
                  </span>
                  <Boton variante="texto" onClick={() => deshacer(i)} className="text-alerta">
                    Deshacer
                  </Boton>
                </li>
              ))}
            </ul>
          )}
        </Tarjeta>
      </div>

      <SubirExcel lado={subir} onCerrar={() => setSubir(null)} onListo={(periodos) => {
        refrescar();
        if (periodos.length && !periodos.includes(mes)) setMes(periodos[periodos.length - 1]);
      }} />
      {p && <EditarPeriodo abierta={editar} onCerrar={() => setEditar(false)} periodo={mes} pos={p} onListo={(r) => qc.setQueryData(['iva', 'posicion', mes], r)} />}
    </>
  );
}

function Linea({ texto, ayuda, valor }: { texto: string; ayuda?: string; valor: number }) {
  return (
    <div className="flex items-center justify-between gap-3 py-3">
      <dt className="min-w-0">
        <span className="block">{texto}</span>
        {ayuda && <span className="block text-xs text-humo">{ayuda}</span>}
      </dt>
      <dd className={cn('tabular shrink-0 font-semibold', valor < -0.004 && 'text-info')}>{valor < -0.004 ? `− ${plata(-valor)}` : plata(Math.abs(valor) < 0.005 ? 0 : valor)}</dd>
    </div>
  );
}

const CAMPOS_MAPA: [keyof PreviewIva['detectadas'], string, string][] = [
  ['fecha', 'Fecha', 'colFecha'],
  ['tipo', 'Tipo de comprobante', 'colTipo'],
  ['numero', 'Número', 'colNumero'],
  ['nombre', 'Nombre', 'colNombre'],
  ['cuit', 'CUIT', 'colCuit'],
  ['neto', 'Neto gravado', 'colNeto'],
  ['iva', 'IVA', 'colIva'],
  ['total', 'Total', 'colTotal'],
];

/** Subir el Excel de Mis Comprobantes: vista previa (qué entra, qué cambia) y recién ahí se carga */
function SubirExcel({ lado, onCerrar, onListo }: { lado: Lado | null; onCerrar: () => void; onListo: (periodos: string[]) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [archivo, setArchivo] = useState<File | null>(null);
  const [prev, setPrev] = useState<PreviewIva | null>(null);
  const [mapa, setMapa] = useState<Record<string, number>>({});
  const [cargando, setCargando] = useState(false);
  const cerrar = () => {
    setArchivo(null);
    setPrev(null);
    setMapa({});
    onCerrar();
  };
  async function leer(file: File, m: Record<string, number> = {}) {
    if (!lado) return;
    setCargando(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('lado', lado);
      for (const [k, v] of Object.entries(m)) fd.append(k, String(v));
      const r = await upload<PreviewIva>('/iva/importar/preview', fd);
      setPrev(r);
      setArchivo(file);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setCargando(false);
    }
  }
  const confirmar = useAccion<void, { nuevos: number; actualizados: number; periodos: string[] }>({
    method: 'POST',
    path: () => `/iva/importar/${prev?.id}/confirmar`,
    body: () => ({}),
    success: (r) => `Listo: ${r.nuevos} nuevos${r.actualizados ? ` y ${r.actualizados} actualizados` : ''}`,
    onSuccess: (r) => {
      onListo(r.periodos);
      cerrar();
    },
  });
  const nombreLado = lado === 'VENTA' ? 'ventas' : 'compras';
  return (
    <Hoja
      abierta={!!lado}
      onCerrar={cerrar}
      ancha
      titulo={`Subir ${nombreLado}`}
      etiqueta={lado === 'VENTA' ? 'Mis Comprobantes · Emitidos' : 'Mis Comprobantes · Recibidos'}
      pie={
        prev?.id ? (
          <>
            <Boton variante="contorno" onClick={() => input.current?.click()}>
              Elegir otro archivo
            </Boton>
            <Boton icono="check" cargando={confirmar.isPending} onClick={() => confirmar.mutate()} disabled={!prev.nuevos && !prev.cambian}>
              {prev.nuevos + prev.cambian ? `Cargar ${prev.nuevos + prev.cambian} comprobante${prev.nuevos + prev.cambian === 1 ? '' : 's'}` : 'No hay nada nuevo'}
            </Boton>
          </>
        ) : undefined
      }
    >
      <input
        ref={input}
        type="file"
        accept=".xlsx,.csv,.txt"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) leer(f);
          e.target.value = '';
        }}
      />
      {!prev ? (
        <button type="button" onClick={() => input.current?.click()} disabled={cargando} className="flex w-full flex-col items-center gap-3 rounded-3xl border border-dashed border-linea-2 px-6 py-12 text-center transition hover:border-celeste/50 hover:bg-white/5">
          <span className="grid size-12 place-items-center rounded-2xl bg-marino-2 text-celeste">
            {cargando ? <span className="size-5 animate-spin rounded-full border-2 border-current border-t-transparent" /> : <Icono nombre="excel" className="size-6" />}
          </span>
          <span className="titular-medio text-xl">{cargando ? 'Leyendo el archivo…' : 'Elegí el Excel o CSV'}</span>
          <span className="max-w-sm text-sm text-celeste">El que bajás de «Mis Comprobantes {lado === 'VENTA' ? 'Emitidos' : 'Recibidos'}». También sirve una planilla propia con columnas de fecha, comprobante, neto, IVA y total.</span>
        </button>
      ) : (
        <div className="flex flex-col gap-4">
          <p className="flex items-center gap-2 text-sm text-celeste">
            <Icono nombre="excel" className="size-4" />
            {prev.archivo}
          </p>
          {prev.faltan.length > 0 && (
            <p className="rounded-2xl border border-bordo/50 bg-bordo/15 px-4 py-3 text-sm">No encontré la columna de {prev.faltan.join(' y ')}. Elegila abajo.</p>
          )}
          {prev.id && (
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <Dato titulo="Nuevos" valor={prev.nuevos} />
              <Dato titulo="Cambian" valor={prev.cambian} />
              <Dato titulo="Ya estaban" valor={prev.iguales} />
              <Dato titulo="Meses" valor={prev.periodos.map((x) => mesCorto(x)).join(', ') || '—'} />
            </div>
          )}
          {prev.totales && (
            <p className="text-sm text-celeste">
              Lo que se carga suma neto {plata(prev.totales.neto)} · IVA <b className="text-white">{plata(prev.totales.iva)}</b> · total {plata(prev.totales.total)}.
            </p>
          )}
          {prev.muestra.length > 0 && (
            <ul className="flex flex-col divide-y divide-linea rounded-2xl border border-linea sm:hidden">
              {prev.muestra.map((m) => (
                <li key={m.fila} className={cn('flex items-start justify-between gap-3 px-3.5 py-2.5 text-sm', m.total < 0 && 'text-alerta')}>
                  <span className="min-w-0">
                    <span className="block truncate font-semibold">{m.nombre || 'Consumidor final'}</span>
                    <span className="block text-xs text-humo">
                      {m.tipoTexto} {m.numero ? `${m.puntoVenta}-${m.numero}` : ''} · {fechaCorta(m.fecha)}
                    </span>
                  </span>
                  <span className="shrink-0 text-right">
                    <span className="tabular block font-semibold">{plata(m.total)}</span>
                    <span className="tabular block text-xs text-humo">IVA {plata(m.iva)}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
          {prev.muestra.length > 0 && (
            <div className="hidden overflow-x-auto rounded-2xl border border-linea sm:block">
              <table className="w-full min-w-[38rem] text-xs">
                <thead>
                  <tr className="border-b border-linea text-left text-humo">
                    {['Fecha', 'Comprobante', 'Nombre', 'IVA', 'Total'].map((h, i) => (
                      <th key={h} className={cn('px-3 py-2 font-semibold', i >= 3 && 'text-right')}>
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-linea">
                  {prev.muestra.map((m) => (
                    <tr key={m.fila} className={cn(m.total < 0 && 'text-alerta')}>
                      <td className="tabular px-3 py-2">{fechaCorta(m.fecha)}</td>
                      <td className="px-3 py-2">
                        {m.tipoTexto} <span className="text-humo">{m.numero ? `${m.puntoVenta}-${m.numero}` : ''}</span>
                      </td>
                      <td className="max-w-48 truncate px-3 py-2">{m.nombre || '—'}</td>
                      <td className="tabular px-3 py-2 text-right">{plata(m.iva)}</td>
                      <td className="tabular px-3 py-2 text-right">{plata(m.total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {prev.invalidas > 0 && <p className="text-xs text-humo">{prev.invalidas} fila{prev.invalidas === 1 ? '' : 's'} sin fecha o sin total no se toman.</p>}
          <details className="rounded-2xl border border-linea px-4 py-3" open={prev.faltan.length > 0}>
            <summary className="cursor-pointer text-sm font-semibold text-celeste">Columnas que tomé del archivo</summary>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {CAMPOS_MAPA.map(([k, t, param]) => (
                <Selector
                  key={k}
                  etiqueta={t}
                  value={mapa[param] ?? prev.detectadas[k] ?? 0}
                  onChange={(e) => {
                    const m = { ...mapa, [param]: Number(e.target.value), headerRow: prev.headerRow };
                    setMapa(m);
                    if (archivo) leer(archivo, m);
                  }}
                >
                  <option value={0}>No hay</option>
                  {prev.columnas.map((c) => (
                    <option key={c.col} value={c.col}>
                      {c.titulo}
                    </option>
                  ))}
                </Selector>
              ))}
            </div>
          </details>
        </div>
      )}
    </Hoja>
  );
}

function Dato({ titulo, valor }: { titulo: string; valor: number | string }) {
  return (
    <div className="flex flex-col gap-1 rounded-2xl bg-noche/60 px-3.5 py-3">
      <span className="etiqueta text-humo">{titulo}</span>
      <span className="titular-medio tabular text-xl capitalize">{valor}</span>
    </div>
  );
}

/** Percepciones, retenciones y saldo a favor del mes anterior (lo que no viene en los Excel) */
function EditarPeriodo({ abierta, onCerrar, periodo, pos, onListo }: { abierta: boolean; onCerrar: () => void; periodo: string; pos: PosicionIva; onListo: (p: PosicionIva) => void }) {
  const [v, setV] = useState({ percepciones: '', retenciones: '', saldo: '', manual: false, notas: '' });
  const [guardando, setGuardando] = useState(false);
  useEffect(() => {
    if (abierta) setV({ percepciones: pos.percepciones ? String(pos.percepciones) : '', retenciones: pos.retenciones ? String(pos.retenciones) : '', saldo: pos.saldoAnterior ? String(pos.saldoAnterior) : '', manual: pos.saldoAnteriorManual, notas: pos.notas ?? '' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abierta]);
  /** "15.000,50" o "15000.50" → 15000.5 */
  const n = (s: string) => Math.max(0, Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s) || 0);
  async function guardar() {
    setGuardando(true);
    try {
      const r = await patch<PosicionIva>(`/iva/periodo/${periodo}`, { percepciones: n(v.percepciones), retenciones: n(v.retenciones), saldoAnterior: v.manual ? n(v.saldo) : null, notas: v.notas });
      onListo(r);
      toast.success('Guardado');
      cerrar();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setGuardando(false);
    }
  }
  const cerrar = () => onCerrar();
  return (
    <Hoja
      abierta={abierta}
      onCerrar={cerrar}
      titulo="Lo que no viene en el Excel"
      etiqueta={mesLargo(periodo)}
      pie={
        <Boton icono="check" cargando={guardando} onClick={guardar}>
          Guardar
        </Boton>
      }
    >
      <div className="flex flex-col gap-4">
        <Campo etiqueta="Percepciones de IVA sufridas" inputMode="decimal" value={v.percepciones} onChange={(e) => setV({ ...v, percepciones: e.target.value })} ayuda="Las que te cobraron los proveedores en sus facturas (están en «Mis Retenciones»)." />
        <Campo etiqueta="Retenciones de IVA sufridas" inputMode="decimal" value={v.retenciones} onChange={(e) => setV({ ...v, retenciones: e.target.value })} />
        <div className="flex flex-col gap-2">
          <Etiqueta className="text-humo">Saldo a favor del mes anterior</Etiqueta>
          <div className="flex gap-2">
            <Chip activo={!v.manual} onClick={() => setV({ ...v, manual: false })}>
              Calcularlo
            </Chip>
            <Chip activo={v.manual} onClick={() => setV({ ...v, manual: true })}>
              Cargarlo a mano
            </Chip>
          </div>
          {v.manual && <Campo etiqueta="Saldo a favor que venía" inputMode="decimal" value={v.saldo} onChange={(e) => setV({ ...v, saldo: e.target.value })} ayuda="Por ejemplo, el primer mes que usás el panel: el que figura en la última declaración." />}
        </div>
        <Campo etiqueta="Notas del mes" value={v.notas} onChange={(e) => setV({ ...v, notas: e.target.value })} placeholder="Ej.: falta la factura de luz" />
      </div>
    </Hoja>
  );
}
