'use client';

import { useParams } from 'next/navigation';
import { useMemo } from 'react';
import { FormFactura } from '@/components/FormFactura';
import { BotonLink, Cabecera, Cargando, Vacio } from '@/components/ui';
import { useApi } from '@/lib/api';
import type { BorradorFactura, EstadoFacturacion, Factura } from '@/lib/types';

export default function EditarFacturaPage() {
  const { id } = useParams<{ id: string }>();
  const q = useApi<Factura>(['factura', id], `/facturacion/${id}`);
  const est = useApi<EstadoFacturacion>(['facturacion', 'estado'], '/facturacion/estado');
  const inicial = useMemo<BorradorFactura | null>(() => {
    const f = q.data;
    if (!f) return null;
    return {
      receptor: { clientId: f.clientId, nombre: f.receptorNombre, docTipo: f.receptorDocTipo, docNro: f.receptorDocTipo === 99 ? '' : f.receptorDocNro, condicionIva: f.receptorCondicionIva, domicilio: f.receptorDomicilio ?? '' },
      quoteId: f.quoteId,
      asociadaId: f.asociadaId,
      fecha: f.fecha,
      concepto: f.concepto,
      servDesde: f.servDesde,
      servHasta: f.servHasta,
      vtoPago: f.vtoPago,
      condicionVenta: f.condicionVenta ?? 'Contado',
      observaciones: f.observaciones ?? '',
      renglones: f.items.map((i) => ({ codigo: i.codigo, descripcion: i.descripcion, cantidad: i.cantidad, unidad: i.unidad, precio: i.precio, conIva: i.conIva, bonificacionPct: i.bonificacionPct, alicuotaId: i.alicuotaId })),
    };
  }, [q.data]);

  if (q.isError) return <Vacio titulo="No encontramos esa factura" texto={(q.error as Error).message} accion={<BotonLink href="/facturacion">Ver facturas</BotonLink>} />;
  if (!q.data || !est.data || !inicial) return <Cargando />;
  if (q.data.estado === 'EMITIDA')
    return <Vacio icono="recibo" titulo="Esta factura ya está emitida" texto="Una factura emitida no se cambia. Si tiene un error, anulala con una nota de crédito." accion={<BotonLink href={`/facturacion/${id}`}>Volver a la factura</BotonLink>} />;
  const nota = q.data.clase !== 'FACTURA';
  return (
    <>
      <Cabecera
        volver={{ href: `/facturacion/${id}`, texto: q.data.tipoNombre }}
        etiqueta={nota ? q.data.tipoNombre : 'Borrador'}
        titulo={nota ? 'Revisá la nota de crédito' : 'Editar borrador'}
        bajada={nota ? `Corrige la ${q.data.asociada?.tipoNombre ?? 'factura'} ${q.data.asociada?.numeroLabel ?? ''}. Para una devolución parcial, cambiá las cantidades o los precios.` : 'Cuando esté bien, guardalo y emitilo con ARCA.'}
      />
      <FormFactura id={id} inicial={inicial} ajustes={est.data.ajustes} notaDe={nota ? { letra: q.data.letra, texto: q.data.tipoNombre } : undefined} />
    </>
  );
}
