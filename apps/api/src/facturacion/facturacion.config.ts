import type { Entorno } from './arca.service';
import type { CondicionEmisor } from './arca.tablas';

/** Datos fiscales de Gesetec y opciones de la facturación (settings → "facturacion") */
export interface AjustesFacturacion {
  cuit: string;
  razonSocial: string;
  condicion: CondicionEmisor;
  /** Punto de venta de web service dado de alta en ARCA («RECE para aplicativo y web services») */
  puntoVenta: number;
  ingresosBrutos: string;
  /** AAAA-MM-DD */
  inicioActividades: string;
  domicilio: string;
  /** homologacion = pruebas (las facturas no valen) · produccion = facturas reales */
  entorno: Entorno;
  /** 1 Productos · 2 Servicios · 3 Productos y servicios */
  conceptoDefault: number;
  /** Id de alícuota de ARCA (5 = 21 %) */
  alicuotaDefault: number;
  condicionVentaDefault: string;
  /** Desde este total (pesos) una factura B a consumidor final tiene que llevar el DNI o CUIT (RG 5700/2025: $10.000.000) */
  limiteConsumidorFinal: number;
  /** Texto al pie de la factura (CBU, alias, etc.) */
  pie: string;
}

export const FACTURACION_DEFAULT: AjustesFacturacion = {
  cuit: '',
  razonSocial: '',
  condicion: 'RI',
  puntoVenta: 0,
  ingresosBrutos: '',
  inicioActividades: '',
  domicilio: '',
  entorno: 'produccion',
  conceptoDefault: 3,
  alicuotaDefault: 5,
  condicionVentaDefault: 'Contado',
  limiteConsumidorFinal: 10_000_000,
  pie: '',
};
