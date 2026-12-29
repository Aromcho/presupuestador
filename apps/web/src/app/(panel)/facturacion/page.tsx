'use client';

import { useState } from 'react';
import { AvisoArca, FilaFactura } from '@/components/Facturacion';
import { Icono } from '@/components/Icono';
import { BotonLink, Cabecera, Cargando, Chip, Etiqueta, IconoBoton, Vacio } from '@/components/ui';
import { useApi, useDebounce, useMe } from '@/lib/api';
import { hoyAr, mesLargo, mesMas, plata } from '@/lib/facturacion';
import type { EstadoFacturacion, FacturaFila, Paged, ResumenFacturacion } from '@/lib/types';

const FILTROS: { id: string; texto: string }[] = [
  { id: '', texto: 'Todas' },
  { id: 'EMITIDA', texto: 'Emitidas' },
  { id: 'BORRADOR', texto: 'Borradores' },
  { id: 'RECHAZADA', texto: 'Rechazadas' },
];

export default function FacturacionPage() {
  const me = useMe();
  const admin = me.data?.role === 'ADMIN';
  const [mes, setMes] = useState(hoyAr().slice(0, 7));
  const [q, setQ] = useState('');
  const [estado, setEstado] = useState('');
  const [limite, setLimite] = useState(40);
  const qd = useDebounce(q);
  const est = useApi<EstadoFacturacion>(['facturacion', 'estado'], '/facturacion/estado');
  const resumen = useApi<ResumenFacturacion>(['facturacion', 'resumen', mes], `/facturacion/resumen?mes=${mes}`);
  // Con búsqueda, y en borradores y rechazadas, se busca en todos los meses
  const porMes = !qd && (estado === '' || estado === 'EMITIDA');
  const query = new URLSearchParams({ limit: String(limite), ...(qd && { q: qd }), ...(porMes && { mes }), ...(estado && { estado }) });
  const lista = useApi<Paged<FacturaFila>>(['facturacion', 'lista', query.toString()], `/facturacion?${query}`);
  const esteMes = mes === hoyAr().slice(0, 7);

  return (
    <>
      <Cabecera
        etiqueta="Facturación"
        titulo="Facturación"
        bajada="Facturas A y B con CAE de ARCA, desde un presupuesto o desde cero. El PDF sale con la marca y el QR."
        acciones={
          <>
            {admin && (
              <BotonLink href="/facturacion/iva" variante="contorno" icono="porcentaje">
                IVA del mes
              </BotonLink>
            )}
            <BotonLink href="/facturacion/nueva" icono="mas">
              Nueva factura
            </BotonLink>
          </>
        }
      />
      {est.data && <AvisoArca estado={est.data} admin={admin} />}

      <section className="flex flex-col gap-3">
        <div className="flex items-center gap-1">
          <IconoBoton icono="atras" etiqueta="Mes anterior" onClick={() => setMes(mesMas(mes, -1))} />
          <h2 className="titular-medio min-w-0 text-2xl">{mesLargo(mes)}</h2>
          <IconoBoton icono="flecha" etiqueta="Mes siguiente" onClick={() => setMes(mesMas(mes, 1))} disabled={esteMes} className="disabled:opacity-30" />
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="flex flex-col gap-1 rounded-3xl bg-marino-2 px-5 py-4">
            <Etiqueta>Facturado</Etiqueta>
            <p className="titular tabular text-3xl">{resumen.data ? plata(resumen.data.total) : '…'}</p>
            <p className="text-sm text-humo">{resumen.data ? `${resumen.data.cantidad} comprobante${resumen.data.cantidad === 1 ? '' : 's'} emitido${resumen.data.cantidad === 1 ? '' : 's'}` : ''}</p>
          </div>
          <div className="flex flex-col gap-1 rounded-3xl border border-linea bg-marino px-5 py-4">
            <Etiqueta className="text-humo">IVA de las ventas</Etiqueta>
            <p className="titular tabular text-3xl">{resumen.data ? plata(resumen.data.iva) : '…'}</p>
            <p className="text-sm text-humo">Neto {resumen.data ? plata(resumen.data.neto) : '…'}</p>
          </div>
          <div className="flex flex-col gap-1 rounded-3xl border border-linea bg-marino px-5 py-4">
            <Etiqueta className="text-humo">Para revisar</Etiqueta>
            <p className="titular tabular text-3xl">{resumen.data ? resumen.data.borradores + resumen.data.rechazadas : '…'}</p>
            <p className="text-sm text-humo">
              {resumen.data ? `${resumen.data.borradores} borrador${resumen.data.borradores === 1 ? '' : 'es'}${resumen.data.rechazadas ? ` · ${resumen.data.rechazadas} rechazada${resumen.data.rechazadas === 1 ? '' : 's'}` : ''}` : ''}
            </p>
          </div>
        </div>
      </section>

      <div className="flex flex-col gap-3">
        <label className="flex min-h-13 items-center gap-3 rounded-2xl border border-linea bg-marino px-4 text-humo focus-within:border-azul">
          <Icono nombre="buscar" />
          <span className="sr-only">Buscar facturas</span>
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cliente, CUIT, DNI o número (busca en todos los meses)" className="min-w-0 flex-1 bg-transparent py-3 text-[1.05rem] text-white outline-none placeholder:text-humo focus-visible:outline-none" />
        </label>
        <div className="flex flex-wrap gap-2">
          {FILTROS.map((f) => (
            <Chip key={f.id} activo={estado === f.id} onClick={() => setEstado(f.id)}>
              {f.texto}
            </Chip>
          ))}
        </div>
      </div>

      {!lista.data ? (
        <Cargando />
      ) : lista.data.items.length === 0 ? (
        <Vacio
          icono="recibo"
          titulo={qd || estado ? 'No hay facturas con ese filtro' : `Sin facturas en ${mesLargo(mes)}`}
          texto={qd || estado ? 'Probá con otra búsqueda.' : 'Desde un presupuesto aceptado tocás «Facturar» y sale con los mismos ítems. También podés armar una desde cero.'}
          accion={!qd && !estado ? <BotonLink href="/facturacion/nueva" icono="mas">Nueva factura</BotonLink> : undefined}
        />
      ) : (
        <div className="flex flex-col gap-2.5">
          {lista.data.items.map((f) => (
            <FilaFactura key={f.id} f={f} />
          ))}
          {lista.data.total > lista.data.items.length && (
            <button type="button" onClick={() => setLimite((l) => l + 40)} className="self-center py-3 text-celeste hover:text-white">
              Ver más ({lista.data.total - lista.data.items.length})
            </button>
          )}
        </div>
      )}
    </>
  );
}
