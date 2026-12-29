'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { useApi, useDebounce } from '@/lib/api';
import { post, put } from '@/lib/client-api';
import { cn } from '@/lib/cn';
import { ALICUOTAS, calcular, CONCEPTOS, CONDICIONES_IVA, cuitConGuiones, cuitValido, DOC_TIPOS, letraPara, plata } from '@/lib/facturacion';
import type { AjustesFacturacion, BorradorFactura, Factura, Renglon } from '@/lib/types';
import { Icono } from './Icono';
import { Area, Boton, Campo, Chip, Etiqueta, IconoBoton, Interruptor, Selector, Tarjeta } from './ui';

type ClienteFiscal = { id: string; name: string; razonSocial: string | null; docTipo: number | null; docNro: string | null; condicionIva: number | null; address: string | null; zone: string | null; phone: string | null };

const CONDICIONES_VENTA = ['Contado', 'Transferencia', 'Tarjeta de débito', 'Tarjeta de crédito', 'Cuenta corriente'];

const vacio = (alicuotaId: number): Renglon => ({ descripcion: '', cantidad: 1, precio: 0, conIva: true, bonificacionPct: 0, alicuotaId });

/** Formulario de la factura (nueva, desde un presupuesto o editar un borrador). Los totales salen igual que en ARCA. */
export function FormFactura({ inicial, id, ajustes, notaDe }: { inicial: BorradorFactura; id?: string; ajustes: AjustesFacturacion; notaDe?: { letra: 'A' | 'B' | 'C'; texto: string } }) {
  const router = useRouter();
  const qc = useQueryClient();
  const [f, setF] = useState<BorradorFactura>(inicial);
  const [buscar, setBuscar] = useState('');
  const [abierto, setAbierto] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const bd = useDebounce(buscar);
  const clientes = useApi<ClienteFiscal[]>(['facturacion', 'clientes', bd], `/facturacion/clientes?q=${encodeURIComponent(bd)}`, { enabled: abierto });
  const r = f.receptor;
  const letra = notaDe?.letra ?? letraPara(ajustes.condicion, r.condicionIva);
  const totales = useMemo(() => calcular(f.renglones, letra), [f.renglones, letra]);
  const servicios = f.concepto === 2 || f.concepto === 3;
  const bloqueado = !!notaDe;

  useEffect(() => setF(inicial), [inicial]);

  const setR = (patch: Partial<BorradorFactura['receptor']>) => setF((x) => ({ ...x, receptor: { ...x.receptor, ...patch } }));
  const setRenglon = (i: number, patch: Partial<Renglon>) => setF((x) => ({ ...x, renglones: x.renglones.map((l, k) => (k === i ? { ...l, ...patch } : l)) }));

  const elegir = (c: ClienteFiscal) => {
    setR({
      clientId: c.id,
      nombre: c.razonSocial || c.name,
      docTipo: c.docTipo ?? 99,
      docNro: c.docNro ?? '',
      condicionIva: c.condicionIva ?? 5,
      domicilio: [c.address, c.zone].filter(Boolean).join(', '),
    });
    setAbierto(false);
    setBuscar('');
  };

  // Avisos antes de guardar (la API controla lo mismo)
  const doc = r.docNro.replace(/\D/g, '');
  const problemas: string[] = [];
  if (r.nombre.trim().length < 2) problemas.push('Falta el nombre del cliente.');
  if (letra === 'A' && (r.docTipo !== 80 || !cuitValido(doc))) problemas.push('Para una factura A el cliente necesita un CUIT válido.');
  if ((r.docTipo === 80 || r.docTipo === 86) && doc && !cuitValido(doc)) problemas.push('El CUIT no es válido: revisá los números.');
  if (r.docTipo === 96 && (doc.length < 7 || doc.length > 8)) problemas.push('El DNI tiene 7 u 8 números.');
  if (r.docTipo === 99 && letra === 'B' && totales.total >= ajustes.limiteConsumidorFinal) problemas.push(`Desde ${plata(ajustes.limiteConsumidorFinal)} hay que poner el DNI o CUIT del cliente.`);
  if (f.renglones.some((l) => !l.descripcion.trim())) problemas.push('Hay un renglón sin descripción.');
  if (totales.total <= 0) problemas.push('El total tiene que ser mayor a cero.');

  async function guardar() {
    if (problemas.length) return toast.error(problemas[0]);
    setGuardando(true);
    try {
      const body = { ...f, receptor: { ...r, docNro: r.docTipo === 99 ? '' : doc }, servDesde: servicios ? f.servDesde || f.fecha : null, servHasta: servicios ? f.servHasta || f.fecha : null, vtoPago: servicios ? f.vtoPago || f.fecha : null };
      const res = id ? await put<Factura>(`/facturacion/${id}`, body) : await post<Factura>('/facturacion', body);
      qc.invalidateQueries({ queryKey: ['facturacion'] });
      qc.setQueryData(['factura', res.id], res);
      toast.success(id ? 'Borrador guardado' : 'Borrador listo: revisalo y emitilo');
      router.push(`/facturacion/${res.id}`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setGuardando(false);
    }
  }

  return (
    <div className="grid gap-5 lg:grid-cols-[1.6fr_1fr]">
      <div className="flex min-w-0 flex-col gap-5">
        {/* ------------------------------------------------ cliente */}
        <Tarjeta className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="titular-medio text-2xl">Cliente</h2>
            {!bloqueado && (
              <Boton variante="suave" icono="buscar" onClick={() => setAbierto((v) => !v)}>
                {abierto ? 'Cerrar' : 'Buscar cliente'}
              </Boton>
            )}
          </div>
          {abierto && (
            <div className="flex flex-col gap-2 rounded-2xl border border-linea bg-noche/50 p-3">
              <label className="flex min-h-11 items-center gap-3 rounded-xl border border-linea bg-noche px-3.5 text-humo focus-within:border-azul">
                <Icono nombre="buscar" className="size-[1.1rem]" />
                <input autoFocus value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder="Nombre, razón social o CUIT" className="min-w-0 flex-1 bg-transparent text-white outline-none placeholder:text-humo" />
              </label>
              {clientes.data?.length === 0 && <p className="px-1 py-2 text-sm text-humo">No encontré clientes con eso. Cargá los datos a mano abajo.</p>}
              {clientes.data?.map((c) => (
                <button key={c.id} type="button" onClick={() => elegir(c)} className="flex items-center gap-3 rounded-xl px-2.5 py-2 text-left hover:bg-white/5">
                  <span className="titular-medio grid size-9 shrink-0 place-items-center rounded-full bg-marino-2">{c.name.slice(0, 1).toUpperCase()}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">{c.razonSocial || c.name}</span>
                    <span className="block truncate text-xs text-humo">{[c.docNro ? cuitConGuiones(c.docNro) : 'Sin CUIT cargado', c.zone].filter(Boolean).join(' · ')}</span>
                  </span>
                </button>
              ))}
            </div>
          )}
          <Campo etiqueta="Nombre o razón social" value={r.nombre} onChange={(e) => setR({ nombre: e.target.value })} disabled={bloqueado} placeholder="Como figura en ARCA" />
          <Selector etiqueta="Condición frente al IVA" value={r.condicionIva} onChange={(e) => setR({ condicionIva: Number(e.target.value), ...(Number(e.target.value) === 1 && r.docTipo !== 80 ? { docTipo: 80 } : {}) })} disabled={bloqueado}>
            {CONDICIONES_IVA.map((c) => (
              <option key={c.id} value={c.id}>
                {c.nombre}
              </option>
            ))}
          </Selector>
          <div className="flex flex-col gap-1.5">
            <Etiqueta className="text-humo">Documento</Etiqueta>
            <div className="flex flex-wrap gap-2">
              {DOC_TIPOS.map((d) => (
                <Chip key={d.id} activo={r.docTipo === d.id} onClick={() => !bloqueado && setR({ docTipo: d.id })} disabled={bloqueado || (letra === 'A' && d.id !== 80)}>
                  {d.nombre}
                </Chip>
              ))}
            </div>
          </div>
          {r.docTipo !== 99 && (
            <Campo
              etiqueta={`Número de ${DOC_TIPOS.find((d) => d.id === r.docTipo)?.nombre}`}
              inputMode="numeric"
              value={r.docTipo === 80 || r.docTipo === 86 ? cuitConGuiones(r.docNro) : r.docNro}
              onChange={(e) => setR({ docNro: e.target.value.replace(/[^\d-]/g, '') })}
              disabled={bloqueado}
              ayuda={r.docTipo === 80 || r.docTipo === 86 ? (doc.length === 11 ? (cuitValido(doc) ? '✓ CUIT válido' : 'El dígito verificador no coincide') : '11 números') : undefined}
            />
          )}
          <Campo etiqueta="Domicilio" value={r.domicilio} onChange={(e) => setR({ domicilio: e.target.value })} disabled={bloqueado} placeholder="Calle, número y localidad (opcional)" />
          {r.clientId && !bloqueado && <Interruptor activo={r.guardarEnCliente !== false} onCambio={(v) => setR({ guardarEnCliente: v })} etiqueta="Guardar estos datos en la ficha del cliente" ayuda="Así la próxima factura sale sola." />}
        </Tarjeta>

        {/* ------------------------------------------------ renglones */}
        <Tarjeta className="flex flex-col gap-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <h2 className="titular-medio text-2xl">Detalle</h2>
            {letra !== 'C' && <p className="text-sm text-humo">Equipos y repuestos van con el IVA incluido; la mano de obra, más IVA.</p>}
          </div>
          <div className="flex flex-col gap-3">
            {f.renglones.map((l, i) => {
              const calc = totales.lineas[i];
              return (
                <div key={i} className="flex flex-col gap-3 rounded-2xl border border-linea bg-noche/40 p-3.5">
                  <div className="flex items-start gap-2">
                    <Campo etiqueta={`Renglón ${i + 1}`} value={l.descripcion} onChange={(e) => setRenglon(i, { descripcion: e.target.value })} className="flex-1" placeholder="Qué se vende o qué trabajo se hizo" />
                    <IconoBoton icono="basura" etiqueta="Sacar renglón" className="mt-6 text-alerta" onClick={() => setF((x) => ({ ...x, renglones: x.renglones.filter((_, k) => k !== i) }))} disabled={f.renglones.length === 1} />
                  </div>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <Campo etiqueta="Cantidad" type="number" min={0.001} step="any" value={l.cantidad} onChange={(e) => setRenglon(i, { cantidad: Number(e.target.value) })} />
                    <Campo etiqueta={letra === 'C' ? 'Precio' : l.conIva ? 'Precio con IVA' : 'Precio sin IVA'} type="number" min={0} step="0.01" value={l.precio} onChange={(e) => setRenglon(i, { precio: Number(e.target.value) })} />
                    <Campo etiqueta="Bonif. %" type="number" min={0} max={100} step="any" value={l.bonificacionPct ?? 0} onChange={(e) => setRenglon(i, { bonificacionPct: Number(e.target.value) })} />
                    {letra !== 'C' ? (
                      <Selector etiqueta="IVA" value={l.alicuotaId} onChange={(e) => setRenglon(i, { alicuotaId: Number(e.target.value) })}>
                        {ALICUOTAS.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.pct.toLocaleString('es-AR')} %
                          </option>
                        ))}
                      </Selector>
                    ) : (
                      <div />
                    )}
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    {letra !== 'C' ? (
                      <div className="flex gap-2">
                        <Chip activo={l.conIva} onClick={() => setRenglon(i, { conIva: true })}>
                          IVA incluido
                        </Chip>
                        <Chip activo={!l.conIva} onClick={() => setRenglon(i, { conIva: false })}>
                          Más IVA
                        </Chip>
                      </div>
                    ) : (
                      <span />
                    )}
                    <p className="tabular text-right">
                      {letra !== 'C' && <span className="mr-2 text-sm text-humo">neto {plata(calc?.neto)} + IVA {plata(calc?.iva)} =</span>}
                      <span className="font-bold">{plata(calc?.total)}</span>
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
          <Boton variante="contorno" icono="mas" onClick={() => setF((x) => ({ ...x, renglones: [...x.renglones, vacio(ajustes.alicuotaDefault)] }))} className="self-start">
            Agregar renglón
          </Boton>
        </Tarjeta>

        {/* ------------------------------------------------ fecha y condiciones */}
        <Tarjeta className="flex flex-col gap-4">
          <h2 className="titular-medio text-2xl">Fecha y condiciones</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <Campo etiqueta="Fecha de la factura" type="date" value={f.fecha} onChange={(e) => setF({ ...f, fecha: e.target.value })} ayuda={f.concepto === 1 ? 'Con productos: de este mes, hasta 5 días antes o después de hoy.' : 'Hasta 10 días antes o después de hoy.'} />
            <div className="flex flex-col gap-1.5">
              <Etiqueta className="text-humo">Qué se factura</Etiqueta>
              <div className="flex flex-wrap gap-2">
                {[1, 2, 3].map((c) => (
                  <Chip key={c} activo={f.concepto === c} onClick={() => setF({ ...f, concepto: c })}>
                    {CONCEPTOS[c]}
                  </Chip>
                ))}
              </div>
            </div>
          </div>
          {servicios && (
            <div className="grid gap-4 sm:grid-cols-3">
              <Campo etiqueta="Servicio desde" type="date" value={f.servDesde ?? f.fecha} onChange={(e) => setF({ ...f, servDesde: e.target.value })} />
              <Campo etiqueta="Servicio hasta" type="date" value={f.servHasta ?? f.fecha} onChange={(e) => setF({ ...f, servHasta: e.target.value })} />
              <Campo etiqueta="Vence el pago" type="date" value={f.vtoPago ?? f.fecha} onChange={(e) => setF({ ...f, vtoPago: e.target.value })} />
            </div>
          )}
          <div className="flex flex-col gap-1.5">
            <Etiqueta className="text-humo">Condición de venta</Etiqueta>
            <div className="flex flex-wrap gap-2">
              {CONDICIONES_VENTA.map((c) => (
                <Chip key={c} activo={f.condicionVenta === c} onClick={() => setF({ ...f, condicionVenta: c })}>
                  {c}
                </Chip>
              ))}
            </div>
          </div>
          <Area etiqueta="Observaciones (salen en la factura)" value={f.observaciones} onChange={(e) => setF({ ...f, observaciones: e.target.value })} placeholder="Ej.: Presupuesto N° 0012 · Garantía de 2 años" />
        </Tarjeta>
      </div>

      {/* ------------------------------------------------ resumen */}
      <aside className="flex min-w-0 flex-col gap-4 lg:sticky lg:top-6 lg:self-start">
        <Tarjeta className="flex flex-col gap-4">
          <div className="flex items-center gap-3.5">
            <span className="titular grid size-14 shrink-0 place-items-center rounded-2xl bg-white text-3xl text-noche">{letra}</span>
            <div className="min-w-0">
              <p className="titular-medio text-xl">{notaDe ? notaDe.texto : `Factura ${letra}`}</p>
              <p className="text-sm text-humo">
                {letra === 'A' ? 'IVA discriminado: el cliente lo puede computar.' : letra === 'B' ? 'Precio final con IVA incluido (y el IVA contenido al pie).' : 'Sin IVA discriminado.'}
              </p>
            </div>
          </div>
          <dl className="flex flex-col gap-2 text-[0.95rem]">
            {letra !== 'C' && (
              <>
                <div className="flex justify-between gap-3">
                  <dt className="text-celeste">Neto gravado</dt>
                  <dd className="tabular">{plata(totales.neto)}</dd>
                </div>
                {totales.alicuotas.map((a) => (
                  <div key={a.id} className="flex justify-between gap-3">
                    <dt className="text-celeste">IVA {a.pct.toLocaleString('es-AR')} %</dt>
                    <dd className="tabular">{plata(a.importe)}</dd>
                  </div>
                ))}
              </>
            )}
          </dl>
          <div className="flex items-center justify-between gap-3 rounded-2xl bg-marino-2 px-4 py-3.5">
            <Etiqueta>Total</Etiqueta>
            <p className="titular tabular text-2xl xl:text-[1.7rem] break-all">{plata(totales.total)}</p>
          </div>
          {problemas.length > 0 && (
            <ul className="flex flex-col gap-1 text-sm text-alerta">
              {problemas.map((p) => (
                <li key={p} className="flex gap-2">
                  <Icono nombre="cerrar" className="mt-0.5 size-4 shrink-0" />
                  {p}
                </li>
              ))}
            </ul>
          )}
          <Boton grande icono="check" cargando={guardando} onClick={guardar} disabled={problemas.length > 0}>
            {id ? 'Guardar borrador' : 'Guardar y revisar'}
          </Boton>
          <p className={cn('text-xs text-humo')}>Se guarda como borrador. El CAE de ARCA se pide en el paso siguiente, con un último vistazo.</p>
        </Tarjeta>
      </aside>
    </div>
  );
}
