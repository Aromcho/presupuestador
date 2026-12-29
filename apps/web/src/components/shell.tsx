'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';
import { useApi, useDolar, useMe } from '@/lib/api';
import { post } from '@/lib/client-api';
import { cn } from '@/lib/cn';
import { fechaHora, pesos } from '@/lib/format';
import { Icono, type IconoNombre } from './Icono';
import { Cargando, Hoja } from './ui';
import type { CasosResumen } from '@/lib/types';

type Nav = { href: string; texto: string; icono: IconoNombre; admin?: boolean };
const NAV: Nav[] = [
  { href: '/', texto: 'Inicio', icono: 'inicio' },
  { href: '/presupuestos', texto: 'Presupuestos', icono: 'doc' },
  { href: '/seguimiento', texto: 'Seguimiento', icono: 'reloj' },
  { href: '/clientes', texto: 'Clientes', icono: 'clientes' },
  { href: '/facturacion', texto: 'Facturación', icono: 'recibo' },
  { href: '/catalogo', texto: 'Catálogo', icono: 'etiqueta' },
  { href: '/marketing', texto: 'Marketing', icono: 'megafono', admin: true },
  { href: '/admin', texto: 'Administración', icono: 'ajustes', admin: true },
];

const activo = (pathname: string, href: string) =>
  href === '/' ? pathname === '/' : href === '/presupuestos' ? pathname.startsWith(href) && !pathname.startsWith('/presupuestos/nuevo') : pathname.startsWith(href);

/** Dólar BNA venta del momento, visible en todo el panel */
export function DolarChip({ className }: { className?: string }) {
  const { data } = useDolar();
  if (!data) return null;
  const sin = data.venta == null;
  return (
    <span
      className={cn('inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm', sin ? 'border-bordo/60 text-alerta' : 'border-linea text-celeste', className)}
      title={data.fecha ? `Actualizado ${fechaHora(data.fecha)}` : undefined}
    >
      <Icono nombre="dolar" className="size-4" />
      {sin ? 'Sin dólar cargado' : (
        <>
          <span className="tabular font-semibold text-white">{pesos(data.venta)}</span>
          <span className="hidden xl:inline">{data.modo === 'manual' ? 'a mano' : 'BNA venta'}</span>
        </>
      )}
    </span>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const qc = useQueryClient();
  const me = useMe();
  const [mas, setMas] = useState(false);
  // Lo atrasado y lo de hoy del seguimiento, para el aviso en el menú
  const resumen = useApi<CasosResumen>(['seguimiento', 'resumen'], '/seguimiento/resumen', { enabled: !!me.data });
  const paraHoy = (resumen.data?.atrasados ?? 0) + (resumen.data?.hoy ?? 0);
  useEffect(() => setMas(false), [pathname]);

  useEffect(() => {
    if (me.isError) router.replace(`/login?next=${encodeURIComponent(pathname)}`);
  }, [me.isError, pathname, router]);

  if (me.isLoading || !me.data) return <Cargando texto="Abriendo el panel…" />;
  const admin = me.data.role === 'ADMIN';
  const nav = NAV.filter((n) => !n.admin || admin);

  const salir = async () => {
    await post('/auth/logout').catch(() => undefined);
    qc.clear();
    router.replace('/login');
  };

  return (
    <div className="flex min-h-svh flex-wrap">
      {/* Menú lateral (compu): fijo y del alto de la pantalla, así el dólar y el usuario quedan siempre a la vista aunque la lista sea larga */}
      <aside className="sticky top-0 hidden h-dvh w-64 shrink-0 flex-col gap-7 overflow-y-auto border-r border-linea bg-marino px-4 py-6 lg:flex">
        <Link href="/" className="px-2" aria-label="Inicio">
          <img src="/brand/gesetec-logo.svg" alt="Gesetec Calderas" className="h-11 w-auto" />
        </Link>
        <Link href="/presupuestos/nuevo" className="inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-rojo px-4 font-bold transition hover:bg-rojo-hover">
          <Icono nombre="mas" className="size-[1.1rem]" />
          Nuevo presupuesto
        </Link>
        <nav aria-label="Principal" className="flex flex-col gap-1">
          {nav.map((n) => (
            <Link
              key={n.href}
              href={n.href}
              className={cn(
                'flex min-h-11 items-center gap-3 rounded-xl px-3.5 text-[0.95rem] transition',
                activo(pathname, n.href) ? 'bg-azul/20 font-bold text-white' : 'text-celeste hover:bg-white/5 hover:text-white',
              )}
            >
              <Icono nombre={n.icono} />
              {n.texto}
              {n.href === '/seguimiento' && paraHoy > 0 && (
                <span className="tabular ml-auto grid h-6 min-w-6 place-items-center rounded-full bg-rojo px-1.5 text-xs font-bold text-white" title={`${paraHoy} para hoy`}>
                  {paraHoy}
                </span>
              )}
            </Link>
          ))}
        </nav>
        <div className="mt-auto flex flex-col gap-3">
          <DolarChip className="self-start" />
          <div className="flex items-center gap-3 rounded-2xl border border-linea bg-marino-2 p-3">
            <Link href="/cuenta" title="Mi cuenta" className="flex min-w-0 flex-1 items-center gap-3">
              <span className="titular-medio grid size-10 shrink-0 place-items-center rounded-full bg-noche">{me.data.name.slice(0, 1)}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-bold">{me.data.name}</span>
                <span className="block text-xs text-humo">{admin ? 'Administrador' : 'Ventas'} · Mi cuenta</span>
              </span>
            </Link>
            <button type="button" onClick={salir} aria-label="Salir" title="Salir" className="grid size-10 place-items-center rounded-xl text-celeste hover:bg-white/5 hover:text-white">
              <Icono nombre="salir" className="size-[1.15rem]" />
            </button>
          </div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-[999_1_560px] flex-col">
        {/* Barra superior (celular) */}
        <header className="sticky top-0 z-40 flex items-center gap-3 border-b border-linea/70 bg-noche/85 px-4 py-3 backdrop-blur-xl lg:hidden">
          <Link href="/" aria-label="Inicio" className="mr-auto">
            <img src="/brand/gesetec-logo.svg" alt="Gesetec Calderas" className="h-9 w-auto" />
          </Link>
          <DolarChip />
          <Link href="/cuenta" aria-label="Mi cuenta" className="grid size-11 place-items-center rounded-full border border-linea text-celeste">
            <Icono nombre="usuario" className="size-[1.1rem]" />
          </Link>
          <button type="button" onClick={salir} aria-label="Salir" className="grid size-11 place-items-center rounded-full border border-linea text-celeste">
            <Icono nombre="salir" className="size-[1.1rem]" />
          </button>
        </header>
        <main id="contenido" className="flex-1 px-4 pb-32 pt-6 md:px-8 lg:px-10 lg:pb-14 lg:pt-8">
          <div className="mx-auto flex w-full max-w-6xl flex-col gap-7">{children}</div>
        </main>
      </div>

      {/* Barra inferior (celular): lo de todos los días + «Más» para el resto */}
      <nav aria-label="Principal" className="fixed inset-x-0 bottom-0 z-40 flex items-start border-t border-linea bg-marino px-2 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-2 lg:hidden">
        {[NAV[0], NAV[1]].map((n) => (
          <Link key={n.href} href={n.href} className={cn('flex min-h-14 flex-1 flex-col items-center justify-center gap-1 text-[0.7rem]', activo(pathname, n.href) ? 'font-bold text-white' : 'text-humo')}>
            <Icono nombre={n.icono} className="size-[1.4rem]" />
            {n.texto}
          </Link>
        ))}
        <Link href="/presupuestos/nuevo" aria-label="Nuevo presupuesto" className="flex flex-1 justify-center">
          <span className="-mt-7 grid size-[3.7rem] place-items-center rounded-full bg-rojo shadow-[0_10px_24px_rgba(227,50,42,.45),0_0_0_6px_var(--color-noche)]">
            <Icono nombre="mas" className="size-7" />
          </span>
        </Link>
        <Link href="/seguimiento" className={cn('relative flex min-h-14 flex-1 flex-col items-center justify-center gap-1 text-[0.7rem]', activo(pathname, '/seguimiento') ? 'font-bold text-white' : 'text-humo')}>
          <Icono nombre="reloj" className="size-[1.4rem]" />
          Seguimiento
          {paraHoy > 0 && <span className="tabular absolute right-[calc(50%-1.4rem)] top-0.5 grid h-5 min-w-5 place-items-center rounded-full bg-rojo px-1 text-[0.65rem] font-bold text-white">{paraHoy}</span>}
        </Link>
        <button
          type="button"
          onClick={() => setMas(true)}
          aria-label="Más secciones"
          className={cn('flex min-h-14 flex-1 flex-col items-center justify-center gap-1 text-[0.7rem]', nav.slice(3).some((n) => activo(pathname, n.href)) || pathname.startsWith('/cuenta') ? 'font-bold text-white' : 'text-humo')}
        >
          <Icono nombre="menu" className="size-[1.4rem]" />
          Más
        </button>
      </nav>

      <Hoja abierta={mas} onCerrar={() => setMas(false)} titulo="Más secciones" etiqueta={me.data.name}>
        <nav aria-label="Más secciones" className="flex flex-col gap-2">
          {[...nav.slice(3), { href: '/cuenta', texto: 'Mi cuenta', icono: 'usuario' as IconoNombre }].map((n) => (
            <Link
              key={n.href}
              href={n.href}
              className={cn('flex min-h-14 items-center gap-3.5 rounded-2xl border px-4 text-[1.02rem] transition', activo(pathname, n.href) ? 'border-azul bg-azul/15 font-bold text-white' : 'border-linea bg-marino-2/60 text-white hover:border-celeste/50')}
            >
              <span className="grid size-10 place-items-center rounded-xl bg-noche text-celeste">
                <Icono nombre={n.icono} className="size-5" />
              </span>
              {n.texto}
              <Icono nombre="flecha" className="ml-auto size-4 text-humo" />
            </Link>
          ))}
        </nav>
      </Hoja>
    </div>
  );
}
