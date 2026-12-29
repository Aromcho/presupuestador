'use client';

import Link from 'next/link';
import { cn } from '@/lib/cn';
import { cuitConGuiones, docNombre, ESTADOS_FACTURA, fechaCorta, plata } from '@/lib/facturacion';
import type { EstadoFacturacion, FacturaFila } from '@/lib/types';
import { Icono } from './Icono';
import { BotonLink, Pastilla } from './ui';

/** Una factura en la lista: letra grande, cliente, número, estado y total */
export function FilaFactura({ f }: { f: FacturaFila }) {
  const est = ESTADOS_FACTURA[f.estado];
  const nc = f.clase === 'NOTA_CREDITO';
  return (
    <Link href={`/facturacion/${f.id}`} className="flex min-w-0 items-center gap-3.5 rounded-2xl border border-linea bg-marino px-4 py-3.5 transition hover:border-celeste/40">
      <span className={cn('titular grid size-12 shrink-0 place-items-center rounded-xl border text-2xl', f.estado === 'EMITIDA' ? 'border-linea-2 bg-noche text-white' : 'border-dashed border-linea-2 text-humo')}>{f.letra}</span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate font-semibold">{f.receptorNombre}</span>
          {f.estado !== 'EMITIDA' && <Pastilla tono={est.tono}>{est.texto}</Pastilla>}
        </span>
        <span className="text-sm text-humo sm:truncate">
          {[`${f.tipoNombre} ${f.estado === 'EMITIDA' ? f.numeroLabel : ''}`.trim(), fechaCorta(f.fecha), f.receptorDocTipo !== 99 ? `${docNombre(f.receptorDocTipo)} ${f.receptorDocTipo === 80 || f.receptorDocTipo === 86 ? cuitConGuiones(f.receptorDocNro) : f.receptorDocNro}` : 'Consumidor final'].join(' · ')}
        </span>
      </span>
      <span className={cn('tabular shrink-0 text-right text-[1.05rem] font-bold', nc && 'text-alerta')}>{nc ? `− ${plata(f.total)}` : plata(f.total)}</span>
    </Link>
  );
}

/** Aviso cuando falta configurar ARCA (o cuando se está en modo de pruebas) */
export function AvisoArca({ estado, admin }: { estado: EstadoFacturacion; admin: boolean }) {
  if (!estado.listo) {
    const faltan = estado.pasos.filter((p) => !p.listo);
    return (
      <div className="flex flex-col gap-3 rounded-3xl border border-bordo/60 bg-bordo/15 p-5 sm:flex-row sm:items-center">
        <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-bordo/40 text-alerta">
          <Icono nombre="escudo" className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-bold">Falta conectar el panel con ARCA para emitir</p>
          <p className="text-sm text-celeste">
            Podés armar borradores igual. Falta: {faltan.map((p) => p.texto.toLowerCase()).join(', ')}.
          </p>
        </div>
        {admin && (
          <BotonLink href="/admin/facturacion" icono="flecha" variante="contorno">
            Configurar ARCA
          </BotonLink>
        )}
      </div>
    );
  }
  if (estado.ajustes.entorno === 'homologacion')
    return (
      <div className="flex items-center gap-3 rounded-2xl border border-azul/50 bg-azul/10 px-4 py-3 text-[0.95rem]">
        <Icono nombre="ojo" className="size-5 shrink-0 text-info" />
        Modo de pruebas (homologación): las facturas no tienen validez y no suman al IVA.
        {admin && (
          <Link href="/admin/facturacion" className="ml-auto shrink-0 font-semibold text-info hover:text-white">
            Pasar a producción
          </Link>
        )}
      </div>
    );
  return null;
}
