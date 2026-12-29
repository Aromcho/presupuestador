'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { FilaPresupuesto } from '@/components/FilaPresupuesto';
import { FilaCaso } from '@/components/Seguimiento';
import { Icono } from '@/components/Icono';
import { FilaFactura } from '@/components/Facturacion';
import { Area, Boton, BotonLink, Cabecera, Campo, Cargando, Chip, Etiqueta, Selector, Tarjeta, Vacio } from '@/components/ui';
import { useAccion, useApi } from '@/lib/api';
import { CONDICIONES_IVA, cuitConGuiones, cuitValido, DOC_TIPOS } from '@/lib/facturacion';
import { waLink } from '@/lib/format';
import type { CasoFila, Client, FacturaFila, Paged, QuoteRow } from '@/lib/types';

export default function ClientePage() {
  const { id } = useParams<{ id: string }>();
  const qc = useQueryClient();
  const c = useApi<Client>(['client', id], `/clients/${id}`);
  const presupuestos = useApi<Paged<QuoteRow>>(['quotes', 'cliente', id], `/quotes?clientId=${id}&limit=50`);
  const casos = useApi<CasoFila[]>(['seguimiento', 'cliente', id], `/seguimiento?vista=todos&clientId=${id}`);
  const facturas = useApi<Paged<FacturaFila>>(['facturacion', 'cliente', id], `/facturacion?clientId=${id}&limit=20`);
  const [f, setF] = useState<Client | null>(null);
  useEffect(() => {
    if (c.data) setF(c.data);
  }, [c.data]);
  const guardar = useAccion<Client, Client>({
    method: 'PATCH',
    path: `/clients/${id}`,
    body: (v) => ({
      name: v.name,
      phone: v.phone ?? '',
      email: v.email ?? '',
      zone: v.zone ?? '',
      address: v.address ?? '',
      notes: v.notes ?? '',
      razonSocial: v.razonSocial ?? '',
      docTipo: v.docTipo && v.docTipo !== 99 ? v.docTipo : null,
      docNro: v.docTipo && v.docTipo !== 99 ? (v.docNro ?? '') : '',
      condicionIva: v.condicionIva ?? null,
    }),
    invalidate: [['clients'], ['quotes']],
    success: 'Datos guardados',
    onSuccess: (r) => qc.setQueryData(['client', id], r),
  });

  if (c.isError) return <Vacio titulo="No encontramos ese cliente" texto={(c.error as Error).message} />;
  if (!c.data || !f) return <Cargando />;
  const cambiar = (k: keyof Client) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  return (
    <>
      <Cabecera
        volver={{ href: '/clientes', texto: 'Clientes' }}
        etiqueta="Cliente"
        titulo={c.data.name}
        bajada={[c.data.phone, c.data.zone, c.data.address].filter(Boolean).join(' · ') || 'Sin datos de contacto'}
        acciones={
          <>
            {c.data.phone && (
              <a href={waLink(c.data.phone)} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center gap-2.5 rounded-full border border-whatsapp bg-whatsapp px-[1.1rem] font-bold text-[#03190b] hover:brightness-110">
                <Icono nombre="whatsapp" className="size-[1.1rem]" />
                WhatsApp
              </a>
            )}
            <BotonLink href={`/presupuestos/nuevo?cliente=${id}`} icono="mas">
              Nuevo presupuesto
            </BotonLink>
          </>
        }
      />
      <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
        <section className="flex min-w-0 flex-col gap-3">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <h2 className="titular-medio text-2xl">Seguimiento</h2>
            <BotonLink href={`/seguimiento?nuevo=1&cliente=${id}`} variante="contorno" icono="reloj">
              Nuevo caso
            </BotonLink>
          </div>
          {casos.data && casos.data.length > 0 ? (
            casos.data.map((k) => <FilaCaso key={k.id} c={k} />)
          ) : (
            casos.data && <p className="rounded-2xl border border-dashed border-linea-2 px-5 py-4 text-sm text-celeste">Sin casos en seguimiento. Si tiene algo pendiente, cargalo para que no se pierda.</p>
          )}
          {facturas.data && facturas.data.items.length > 0 && (
            <>
              <div className="mt-3 flex flex-wrap items-end justify-between gap-3">
                <h2 className="titular-medio text-2xl">Facturas</h2>
                <BotonLink href={`/facturacion/nueva?cliente=${id}`} variante="contorno" icono="recibo">
                  Nueva factura
                </BotonLink>
              </div>
              {facturas.data.items.map((x) => (
                <FilaFactura key={x.id} f={x} />
              ))}
            </>
          )}
          <h2 className="titular-medio mt-3 text-2xl">Presupuestos</h2>
          {!presupuestos.data ? (
            <Cargando />
          ) : presupuestos.data.items.length === 0 ? (
            <Vacio icono="doc" titulo="Sin presupuestos todavía" />
          ) : (
            presupuestos.data.items.map((r) => <FilaPresupuesto key={r.id} r={r} />)
          )}
        </section>
        <Tarjeta className="flex min-w-0 flex-col gap-3 lg:self-start">
          <p className="titular-medio text-xl">Datos</p>
          <Campo etiqueta="Nombre" value={f.name} onChange={cambiar('name')} />
          <Campo etiqueta="WhatsApp" type="tel" value={f.phone ?? ''} onChange={cambiar('phone')} />
          <Campo etiqueta="Zona" value={f.zone ?? ''} onChange={cambiar('zone')} />
          <Campo etiqueta="Dirección" value={f.address ?? ''} onChange={cambiar('address')} />
          <Campo etiqueta="Email" type="email" value={f.email ?? ''} onChange={cambiar('email')} />
          <Area etiqueta="Notas internas" value={f.notes ?? ''} onChange={cambiar('notes')} placeholder="Ej.: tiene caldera Peisa Diva de 2019" />
          <div className="flex flex-col gap-3 border-t border-linea pt-4">
            <p className="titular-medio text-lg">Para facturar</p>
            <Campo etiqueta="Razón social" value={f.razonSocial ?? ''} onChange={cambiar('razonSocial')} placeholder="Si no es el mismo nombre" />
            <Selector etiqueta="Condición frente al IVA" value={f.condicionIva ?? 5} onChange={(e) => setF({ ...f, condicionIva: Number(e.target.value) })}>
              {CONDICIONES_IVA.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.nombre}
                </option>
              ))}
            </Selector>
            <div className="flex flex-col gap-1.5">
              <Etiqueta className="text-humo">Documento</Etiqueta>
              <div className="flex flex-wrap gap-2">
                {DOC_TIPOS.map((d) => (
                  <Chip key={d.id} activo={(f.docTipo ?? 99) === d.id} onClick={() => setF({ ...f, docTipo: d.id })}>
                    {d.nombre}
                  </Chip>
                ))}
              </div>
            </div>
            {(f.docTipo ?? 99) !== 99 && (
              <Campo
                etiqueta="Número"
                inputMode="numeric"
                value={f.docTipo === 80 || f.docTipo === 86 ? cuitConGuiones(f.docNro) : (f.docNro ?? '')}
                onChange={(e) => setF({ ...f, docNro: e.target.value.replace(/\D/g, '') })}
                ayuda={(f.docTipo === 80 || f.docTipo === 86) && (f.docNro ?? '').length === 11 ? (cuitValido(f.docNro ?? '') ? '✓ CUIT válido' : 'El dígito verificador no coincide') : undefined}
              />
            )}
            <BotonLink href={`/facturacion/nueva?cliente=${id}`} variante="contorno" icono="recibo">
              Facturarle
            </BotonLink>
          </div>
          <Boton icono="check" cargando={guardar.isPending} onClick={() => guardar.mutate(f)} disabled={f.name.trim().length < 2}>
            Guardar
          </Boton>
        </Tarjeta>
      </div>
    </>
  );
}
