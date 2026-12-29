'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useMemo } from 'react';
import { AvisoArca } from '@/components/Facturacion';
import { FormFactura } from '@/components/FormFactura';
import { Icono } from '@/components/Icono';
import { BotonLink, Cabecera, Cargando, Chip, Vacio } from '@/components/ui';
import { useApi, useMe } from '@/lib/api';
import { hoyAr } from '@/lib/facturacion';
import type { BorradorFactura, Client, EstadoFacturacion } from '@/lib/types';

type DesdePresupuesto = Omit<BorradorFactura, 'fecha'> & { quoteNumber: number; grupo: string; grupos: string[]; yaFacturado: boolean };

function Nueva() {
  const params = useSearchParams();
  const router = useRouter();
  const me = useMe();
  const presupuesto = params.get('presupuesto');
  const grupo = Number(params.get('grupo') ?? 0);
  const clienteId = params.get('cliente');
  const est = useApi<EstadoFacturacion>(['facturacion', 'estado'], '/facturacion/estado');
  const desde = useApi<DesdePresupuesto>(['facturacion', 'desde', presupuesto, grupo], `/facturacion/desde-presupuesto?quoteId=${presupuesto}&grupo=${grupo}`, { enabled: !!presupuesto });
  const cliente = useApi<Client>(['client', clienteId], `/clients/${clienteId}`, { enabled: !!clienteId && !presupuesto });

  const inicial = useMemo<BorradorFactura | null>(() => {
    if (!est.data) return null;
    const a = est.data.ajustes;
    const hoy = hoyAr();
    if (presupuesto) {
      if (!desde.data) return null;
      const { quoteNumber: _n, grupo: _g, grupos: _gs, yaFacturado: _y, ...d } = desde.data;
      return { ...d, fecha: hoy, servDesde: hoy, servHasta: hoy, vtoPago: hoy, receptor: { ...d.receptor, domicilio: d.receptor.domicilio ?? '' }, observaciones: d.observaciones ?? '' };
    }
    if (clienteId && !cliente.data) return null;
    const c = cliente.data;
    return {
      receptor: c
        ? { clientId: c.id, nombre: c.razonSocial || c.name, docTipo: c.docTipo ?? 99, docNro: c.docNro ?? '', condicionIva: c.condicionIva ?? 5, domicilio: [c.address, c.zone].filter(Boolean).join(', ') }
        : { nombre: '', docTipo: 99, docNro: '', condicionIva: 5, domicilio: '' },
      fecha: hoy,
      concepto: a.conceptoDefault,
      servDesde: hoy,
      servHasta: hoy,
      vtoPago: hoy,
      condicionVenta: a.condicionVentaDefault,
      observaciones: '',
      renglones: [{ descripcion: '', cantidad: 1, precio: 0, conIva: true, bonificacionPct: 0, alicuotaId: a.alicuotaDefault }],
    };
  }, [est.data, desde.data, cliente.data, presupuesto, clienteId]);

  if (desde.isError) return <Vacio titulo="No pude armar la factura" texto={(desde.error as Error).message} accion={<BotonLink href={`/presupuestos/${presupuesto}`}>Volver al presupuesto</BotonLink>} />;
  if (!est.data || !inicial) return <Cargando texto="Armando la factura…" />;

  return (
    <>
      <Cabecera
        volver={presupuesto ? { href: `/presupuestos/${presupuesto}`, texto: `Presupuesto N° ${String(desde.data?.quoteNumber ?? '').padStart(4, '0')}` } : { href: '/facturacion', texto: 'Facturación' }}
        etiqueta="Nueva factura"
        titulo={presupuesto ? 'Facturar el presupuesto' : 'Nueva factura'}
        bajada={presupuesto ? 'Revisá los datos fiscales del cliente: el resto viene del presupuesto.' : 'Cargá el cliente y lo que se vende. La letra sale sola según la condición frente al IVA.'}
      />
      <AvisoArca estado={est.data} admin={me.data?.role === 'ADMIN'} />
      {desde.data?.yaFacturado && (
        <div className="flex items-center gap-3 rounded-2xl border border-bordo/60 bg-bordo/15 px-4 py-3 text-[0.95rem]">
          <Icono nombre="recibo" className="size-5 shrink-0 text-alerta" />
          Este presupuesto ya tiene una factura. Fijate que no sea una factura repetida.
        </div>
      )}
      {desde.data && desde.data.grupos.length > 1 && (
        <div className="flex flex-col gap-2">
          <p className="text-sm text-celeste">Es una comparativa: elegí qué opción se factura.</p>
          <div className="flex flex-wrap gap-2">
            {desde.data.grupos.map((g, i) => (
              <Chip key={g} activo={i === grupo} onClick={() => router.replace(`/facturacion/nueva?presupuesto=${presupuesto}&grupo=${i}`)}>
                {g}
              </Chip>
            ))}
          </div>
        </div>
      )}
      <FormFactura inicial={inicial} ajustes={est.data.ajustes} />
    </>
  );
}

export default function NuevaFacturaPage() {
  return (
    <Suspense>
      <Nueva />
    </Suspense>
  );
}
