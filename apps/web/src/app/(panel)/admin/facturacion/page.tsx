'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Icono } from '@/components/Icono';
import { Boton, BotonLink, Cabecera, Campo, Cargando, Chip, Etiqueta, Pastilla, Selector, Tarjeta } from '@/components/ui';
import { useAccion, useApi } from '@/lib/api';
import { post, upload } from '@/lib/client-api';
import { cn } from '@/lib/cn';
import { ALICUOTAS, CONCEPTOS, cuitConGuiones, cuitValido, fechaCorta, plata } from '@/lib/facturacion';
import type { AjustesFacturacion, Entorno, EstadoFacturacion } from '@/lib/types';

type Prueba = { servidores: Record<string, string | null> | null; ingreso: boolean; puntosVenta: { numero: number; tipo: string | null; bloqueado: boolean; baja: string | null }[]; ultimo: { tipo: string; numero: number }[]; error: string | null };

export default function FacturacionAdminPage() {
  const qc = useQueryClient();
  const est = useApi<EstadoFacturacion>(['facturacion', 'estado'], '/facturacion/estado');
  const [a, setA] = useState<AjustesFacturacion | null>(null);
  const [prueba, setPrueba] = useState<Prueba | null>(null);
  const [probando, setProbando] = useState(false);
  const [generando, setGenerando] = useState(false);
  const [subiendo, setSubiendo] = useState(false);
  const archivo = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (est.data) setA(est.data.ajustes);
  }, [est.data]);
  const guardar = useAccion<void>({ method: 'PATCH', path: '/facturacion/ajustes', body: () => a, invalidate: [['facturacion']], success: 'Datos de facturación guardados' });

  if (!est.data || !a) return <Cargando />;
  const e = est.data;
  const cert = e.certificado;
  const cambiado = JSON.stringify(a) !== JSON.stringify(e.ajustes);
  const entornoGuardado = e.ajustes.entorno;
  const cuitOk = cuitValido(a.cuit);
  const set = (patch: Partial<AjustesFacturacion>) => setA({ ...a, ...patch });

  async function generar(forzar = false) {
    if (cambiado) return toast.error('Primero guardá los datos de arriba.');
    setGenerando(true);
    try {
      await post('/facturacion/certificado/pedido', { entorno: entornoGuardado, forzar });
      qc.invalidateQueries({ queryKey: ['facturacion', 'estado'] });
      // Se baja el archivo .csr para subirlo en ARCA
      window.location.href = `/api/facturacion/certificado/pedido.csr?entorno=${entornoGuardado}`;
      toast.success('Pedido listo: subilo en ARCA');
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setGenerando(false);
    }
  }
  async function subirCrt(file: File) {
    setSubiendo(true);
    try {
      const fd = new FormData();
      fd.append('entorno', entornoGuardado);
      fd.append('file', file);
      await upload('/facturacion/certificado', fd);
      qc.invalidateQueries({ queryKey: ['facturacion', 'estado'] });
      toast.success('Certificado cargado. Probá la conexión.');
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSubiendo(false);
    }
  }
  async function probar() {
    setProbando(true);
    try {
      const r = await post<Prueba>('/facturacion/probar');
      setPrueba(r);
      if (r.error) toast.error(r.error, { duration: 10_000 });
      else toast.success('ARCA respondió bien');
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setProbando(false);
    }
  }

  const pasoCert = cert.certificado?.coincideClave && !cert.certificado.vencido;
  const entornoTexto = (x: Entorno) => (x === 'produccion' ? 'producción' : 'pruebas (homologación)');

  return (
    <>
      <Cabecera
        volver={{ href: '/admin', texto: 'Administración' }}
        etiqueta="Facturación y ARCA"
        titulo="Conectar con ARCA"
        bajada="Se hace una sola vez: datos fiscales, certificado y punto de venta. Después cada factura sale con su CAE desde el panel."
        acciones={
          <Boton icono="check" onClick={() => guardar.mutate()} cargando={guardar.isPending} disabled={!cambiado}>
            Guardar cambios
          </Boton>
        }
      />

      {/* ------------------------------------------------ pasos */}
      <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
        {e.pasos.map((p, i) => (
          <div key={p.id} className={cn('flex items-center gap-3 rounded-2xl border px-4 py-3.5', p.listo ? 'border-whatsapp/40 bg-whatsapp/10' : 'border-linea bg-marino')}>
            <span className={cn('tabular grid size-8 shrink-0 place-items-center rounded-full text-sm font-bold', p.listo ? 'bg-whatsapp/25 text-ok' : 'bg-noche text-celeste')}>{p.listo ? <Icono nombre="check" className="size-4" /> : i + 1}</span>
            <span className="text-sm leading-snug">{p.texto}</span>
          </div>
        ))}
      </div>

      {/* ------------------------------------------------ datos fiscales */}
      <Tarjeta className="flex flex-col gap-4">
        <h2 className="titular-medio text-2xl">1 · Datos fiscales de Gesetec</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <Campo etiqueta="CUIT" inputMode="numeric" value={cuitConGuiones(a.cuit)} onChange={(ev) => set({ cuit: ev.target.value.replace(/\D/g, '').slice(0, 11) })} ayuda={a.cuit.length === 11 ? (cuitOk ? '✓ CUIT válido' : 'El dígito verificador no coincide') : '11 números'} />
          <Campo etiqueta="Razón social" value={a.razonSocial} onChange={(ev) => set({ razonSocial: ev.target.value })} placeholder="Como figura en ARCA" />
          <div className="flex flex-col gap-1.5 sm:col-span-2">
            <Etiqueta className="text-humo">Condición frente al IVA</Etiqueta>
            <div className="flex flex-wrap gap-2">
              {(
                [
                  ['RI', 'Responsable Inscripto (factura A y B)'],
                  ['MONOTRIBUTO', 'Monotributo (factura C)'],
                  ['EXENTO', 'Exento (factura C)'],
                ] as const
              ).map(([k, t]) => (
                <Chip key={k} activo={a.condicion === k} onClick={() => set({ condicion: k })}>
                  {t}
                </Chip>
              ))}
            </div>
          </div>
          <Campo etiqueta="Ingresos brutos" value={a.ingresosBrutos} onChange={(ev) => set({ ingresosBrutos: ev.target.value })} placeholder="Número o «Convenio multilateral»" />
          <Campo etiqueta="Inicio de actividades" type="date" value={a.inicioActividades} onChange={(ev) => set({ inicioActividades: ev.target.value })} />
          <Campo etiqueta="Domicilio comercial" value={a.domicilio} onChange={(ev) => set({ domicilio: ev.target.value })} className="sm:col-span-2" />
        </div>
      </Tarjeta>

      {/* ------------------------------------------------ certificado */}
      <Tarjeta className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="titular-medio text-2xl">2 · Certificado de ARCA</h2>
          <div className="flex flex-wrap gap-2">
            {(['produccion', 'homologacion'] as Entorno[]).map((x) => (
              <Chip key={x} activo={a.entorno === x} onClick={() => set({ entorno: x })}>
                {x === 'produccion' ? 'Producción (facturas reales)' : 'Pruebas (homologación)'}
              </Chip>
            ))}
          </div>
        </div>
        {a.entorno !== entornoGuardado && <p className="rounded-2xl border border-azul/50 bg-azul/10 px-4 py-3 text-sm">Guardá los cambios para trabajar en {entornoTexto(a.entorno)}. Cada modo tiene su propio certificado.</p>}
        <p className="text-sm text-celeste">
          Estás en <b className="text-white">{entornoTexto(entornoGuardado)}</b>. La clave privada se genera y queda guardada en el servidor: nunca sale del panel ni se manda por chat.
        </p>

        <ol className="flex flex-col gap-3">
          <Paso n={1} listo={cert.tieneClave && (cert.tienePedido || cert.tieneCertificado)} titulo="Generar el pedido de certificado">
            <p>El panel arma el archivo <b>.csr</b> con el CUIT y la razón social y lo baja a tu compu.</p>
            <div className="flex flex-wrap gap-2">
              <Boton variante={cert.tienePedido ? 'contorno' : 'rojo'} icono="bajar" cargando={generando} onClick={() => generar(false)} disabled={!cuitOk || !a.razonSocial || (pasoCert ?? false)}>
                {cert.tienePedido ? 'Bajar el pedido de nuevo' : 'Generar y bajar el pedido'}
              </Boton>
              {pasoCert && (
                <Boton variante="texto" onClick={() => confirm('El certificado actual deja de servir cuando subas el nuevo. ¿Generar un pedido nuevo?') && generar(true)}>
                  Renovar el certificado
                </Boton>
              )}
            </div>
            {cert.pedidoCreado && <p className="text-xs text-humo">Pedido generado el {fechaCorta(cert.pedidoCreado.slice(0, 10))}.</p>}
          </Paso>
          <Paso n={2} listo={!!pasoCert} titulo="Subir el pedido en ARCA y bajar el certificado">
            <ol className="list-decimal space-y-1 pl-5">
              <li>
                Entrá a arca.gob.ar con la clave fiscal de Gesetec y abrí <b>«Administración de Certificados Digitales»</b>
                {entornoGuardado === 'homologacion' ? <> (para pruebas: <b>«WSASS – Autogestión Certificados Homologación»</b>)</> : null}. Si no aparece, sumalo en «Administrador de Relaciones de Clave Fiscal».
              </li>
              <li>Tocá <b>«Agregar alias»</b>, poné un nombre (por ejemplo «panel-gesetec») y subí el .csr.</li>
              <li>
                En el alias tocá <b>«Ver»</b> y bajá el certificado (.crt).
              </li>
            </ol>
            <input ref={archivo} type="file" accept=".crt,.pem,.cer" className="hidden" onChange={(ev) => ev.target.files?.[0] && subirCrt(ev.target.files[0])} />
            <Boton variante={pasoCert ? 'contorno' : 'rojo'} icono="subir" cargando={subiendo} onClick={() => archivo.current?.click()} disabled={!cert.tieneClave} className="self-start">
              {pasoCert ? 'Subir otro certificado' : 'Subir el certificado (.crt)'}
            </Boton>
            {cert.certificado && (
              <p className={cn('text-xs', cert.certificado.vencido || !cert.certificado.coincideClave ? 'text-alerta' : 'text-humo')}>
                {cert.certificado.vencido ? 'Vencido' : !cert.certificado.coincideClave ? 'No corresponde a la clave del panel' : 'Vigente'} · CUIT {cuitConGuiones(cert.certificado.cuit ?? '')} · vence el {fechaCorta(cert.certificado.hasta.slice(0, 10))}
              </p>
            )}
          </Paso>
          <Paso n={3} listo={!!prueba?.ingreso} titulo="Autorizar el certificado para facturar">
            <p>
              En <b>«Administrador de Relaciones de Clave Fiscal»</b> → <b>«Nueva relación»</b> → elegí ARCA → WebServices → <b>«Facturación Electrónica»</b>, y como representante el alias del certificado.
            </p>
            <p className="text-sm text-humo">Se confirma con «Probar la conexión», abajo.</p>
          </Paso>
          <Paso n={4} listo={a.puntoVenta > 0} titulo="Punto de venta para web service">
            <p>
              En <b>«Administración de puntos de venta y domicilios»</b> creá uno nuevo de tipo{' '}
              <b>{a.condicion === 'MONOTRIBUTO' ? '«Factura Electrónica – Monotributo – Web Services»' : '«RECE para aplicativo y web services»'}</b>. Es distinto del que se usa en «Comprobantes en línea».
            </p>
            <Campo etiqueta="Número del punto de venta" type="number" min={1} max={99998} value={a.puntoVenta || ''} onChange={(ev) => set({ puntoVenta: Number(ev.target.value) || 0 })} className="max-w-56" />
          </Paso>
        </ol>

        <div className="flex flex-col gap-3 rounded-2xl border border-linea bg-noche/50 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="font-bold">Probar la conexión</p>
              <p className="text-sm text-celeste">Ingresa a ARCA con el certificado y trae los puntos de venta y el último número de cada comprobante.</p>
            </div>
            <Boton variante="suave" icono="recargar" cargando={probando} onClick={probar} disabled={!pasoCert || cambiado}>
              Probar
            </Boton>
          </div>
          {prueba && (
            <div className="flex flex-col gap-2 text-sm">
              {prueba.error ? (
                <p className="text-alerta">{prueba.error}</p>
              ) : (
                <p className="flex items-center gap-2 text-ok">
                  <Icono nombre="check" className="size-4" />
                  Ingreso correcto
                </p>
              )}
              {prueba.puntosVenta.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-humo">Puntos de venta de web service:</span>
                  {prueba.puntosVenta.map((p) => (
                    <button key={p.numero} type="button" onClick={() => set({ puntoVenta: p.numero })}>
                      <Pastilla tono={p.bloqueado || p.baja ? 'rojo' : a.puntoVenta === p.numero ? 'verde' : 'azul'}>
                        N° {p.numero}
                        {p.bloqueado ? ' · bloqueado' : p.baja ? ' · de baja' : ''}
                      </Pastilla>
                    </button>
                  ))}
                </div>
              )}
              {prueba.ingreso && !prueba.puntosVenta.length && <p className="text-alerta">ARCA no tiene puntos de venta de web service para este CUIT. Crealo (paso 4).</p>}
              {prueba.ultimo.length > 0 && <p className="text-humo">Último número: {prueba.ultimo.map((u) => `${u.tipo} ${u.numero}`).join(' · ')}</p>}
            </div>
          )}
        </div>
      </Tarjeta>

      {/* ------------------------------------------------ opciones */}
      <Tarjeta className="flex flex-col gap-4">
        <h2 className="titular-medio text-2xl">Opciones de las facturas</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <Selector etiqueta="Qué se factura casi siempre" value={a.conceptoDefault} onChange={(ev) => set({ conceptoDefault: Number(ev.target.value) })}>
            {[1, 2, 3].map((c) => (
              <option key={c} value={c}>
                {CONCEPTOS[c]}
              </option>
            ))}
          </Selector>
          <Selector etiqueta="IVA de los renglones nuevos" value={a.alicuotaDefault} onChange={(ev) => set({ alicuotaDefault: Number(ev.target.value) })}>
            {ALICUOTAS.map((x) => (
              <option key={x.id} value={x.id}>
                {x.pct.toLocaleString('es-AR')} %
              </option>
            ))}
          </Selector>
          <Campo etiqueta="Condición de venta habitual" value={a.condicionVentaDefault} onChange={(ev) => set({ condicionVentaDefault: ev.target.value })} />
          <Campo etiqueta="Monto para pedir DNI al consumidor final" type="number" min={0} value={a.limiteConsumidorFinal} onChange={(ev) => set({ limiteConsumidorFinal: Number(ev.target.value) || 0 })} ayuda={`Hoy ARCA lo pide desde ${plata(10_000_000)} (RG 5700/2025).`} />
          <Campo etiqueta="Texto al pie de la factura" value={a.pie} onChange={(ev) => set({ pie: ev.target.value })} placeholder="Ej.: Alias para transferir: GESETEC.CALDERAS" className="sm:col-span-2" />
        </div>
      </Tarjeta>

      <div className="flex flex-wrap gap-2.5">
        <BotonLink href="/facturacion" variante="contorno" icono="recibo">
          Ir a Facturación
        </BotonLink>
        <BotonLink href="/facturacion/iva" variante="contorno" icono="porcentaje">
          IVA del mes
        </BotonLink>
      </div>
    </>
  );
}

function Paso({ n, listo, titulo, children }: { n: number; listo: boolean; titulo: string; children: React.ReactNode }) {
  return (
    <li className="flex gap-3.5 rounded-2xl border border-linea bg-noche/30 p-4">
      <span className={cn('tabular grid size-8 shrink-0 place-items-center rounded-full text-sm font-bold', listo ? 'bg-whatsapp/25 text-ok' : 'bg-rojo text-white')}>{listo ? <Icono nombre="check" className="size-4" /> : n}</span>
      <div className="flex min-w-0 flex-1 flex-col gap-2.5 text-[0.95rem] text-celeste">
        <p className="font-bold text-white">{titulo}</p>
        {children}
      </div>
    </li>
  );
}
