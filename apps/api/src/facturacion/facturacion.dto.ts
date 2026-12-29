import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const ALICUOTA_IDS = [3, 4, 5, 6, 8, 9];
const CONDICIONES = [1, 4, 5, 6, 7, 8, 9, 10, 13, 15, 16];

export class RenglonDto {
  @IsOptional() @IsString() @MaxLength(80) codigo?: string | null;
  @IsString() @MinLength(1, { message: 'Cada renglón necesita una descripción.' }) @MaxLength(400) descripcion: string;
  @Type(() => Number) @IsNumber() @Min(0.001) @Max(1_000_000) cantidad: number;
  @IsOptional() @IsString() @MaxLength(12) unidad?: string;
  @Type(() => Number) @IsNumber({ maxDecimalPlaces: 2 }, { message: 'El precio va con hasta 2 decimales.' }) @Min(0) @Max(10_000_000_000) precio: number;
  @IsBoolean() conIva: boolean;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(100) bonificacionPct?: number;
  @Type(() => Number) @IsIn(ALICUOTA_IDS) alicuotaId: number;
}

export class ReceptorDto {
  @IsOptional() @IsUUID() clientId?: string | null;
  @IsString() @MinLength(2, { message: 'Poné el nombre o la razón social del cliente.' }) @MaxLength(160) nombre: string;
  @Type(() => Number) @IsIn([80, 86, 96, 99]) docTipo: number;
  @IsOptional() @IsString() @MaxLength(20) docNro?: string | null;
  @Type(() => Number) @IsIn(CONDICIONES, { message: 'Elegí la condición frente al IVA del cliente.' }) condicionIva: number;
  @IsOptional() @IsString() @MaxLength(200) domicilio?: string | null;
  /** Guardar estos datos en la ficha del cliente para la próxima */
  @IsOptional() @IsBoolean() guardarEnCliente?: boolean;
}

export class GuardarFacturaDto {
  @ValidateNested() @Type(() => ReceptorDto) receptor: ReceptorDto;
  @IsOptional() @IsUUID() quoteId?: string | null;
  /** Nota de crédito o débito: el comprobante que corrige */
  @IsOptional() @IsUUID() asociadaId?: string | null;
  @IsOptional() @IsIn(['FACTURA', 'NOTA_CREDITO', 'NOTA_DEBITO']) clase?: 'FACTURA' | 'NOTA_CREDITO' | 'NOTA_DEBITO';
  @Matches(FECHA, { message: 'Fecha inválida.' }) fecha: string;
  @Type(() => Number) @IsIn([1, 2, 3]) concepto: number;
  @IsOptional() @Matches(FECHA) servDesde?: string | null;
  @IsOptional() @Matches(FECHA) servHasta?: string | null;
  @IsOptional() @Matches(FECHA) vtoPago?: string | null;
  @IsOptional() @IsString() @MaxLength(80) condicionVenta?: string | null;
  @IsOptional() @IsString() @MaxLength(1000) observaciones?: string | null;
  @IsArray() @ArrayMinSize(1, { message: 'Agregá al menos un renglón.' }) @ArrayMaxSize(120) @ValidateNested({ each: true }) @Type(() => RenglonDto) renglones: RenglonDto[];
}

export class FacturasQuery {
  @IsOptional() @IsString() @MaxLength(120) q?: string;
  @IsOptional() @IsIn(['BORRADOR', 'EMITIDA', 'RECHAZADA']) estado?: string;
  @IsOptional() @Matches(/^\d{4}-\d{2}$/) mes?: string;
  @IsOptional() @IsUUID() clientId?: string;
  @IsOptional() @IsUUID() quoteId?: string;
  @IsOptional() @IsString() page?: string;
  @IsOptional() @IsString() limit?: string;
}

export class DesdePresupuestoQuery {
  @IsUUID() quoteId: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) grupo?: number;
}

export class AjustesFacturacionDto {
  @IsOptional() @Matches(/^\d{2}-?\d{8}-?\d$/, { message: 'El CUIT tiene 11 números.' }) cuit?: string;
  @IsOptional() @IsString() @MaxLength(160) razonSocial?: string;
  @IsOptional() @IsIn(['RI', 'MONOTRIBUTO', 'EXENTO']) condicion?: 'RI' | 'MONOTRIBUTO' | 'EXENTO';
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(99998) puntoVenta?: number;
  @IsOptional() @IsString() @MaxLength(40) ingresosBrutos?: string;
  @IsOptional() @Matches(/^(\d{4}-\d{2}-\d{2})?$/) inicioActividades?: string;
  @IsOptional() @IsString() @MaxLength(200) domicilio?: string;
  @IsOptional() @IsIn(['homologacion', 'produccion']) entorno?: 'homologacion' | 'produccion';
  @IsOptional() @Type(() => Number) @IsIn([1, 2, 3]) conceptoDefault?: number;
  @IsOptional() @Type(() => Number) @IsIn(ALICUOTA_IDS) alicuotaDefault?: number;
  @IsOptional() @IsString() @MaxLength(80) condicionVentaDefault?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) limiteConsumidorFinal?: number;
  @IsOptional() @IsString() @MaxLength(400) pie?: string;
}

export class EntornoDto {
  @IsIn(['homologacion', 'produccion']) entorno: 'homologacion' | 'produccion';
  @IsOptional() @IsBoolean() forzar?: boolean;
}

// ---------------------------------------------------------------- IVA

export class IvaImportDto {
  @IsIn(['VENTA', 'COMPRA']) lado: 'VENTA' | 'COMPRA';
  /** Columnas elegidas a mano en la vista previa (número de columna de Excel, 0 = no hay) */
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) headerRow?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) colFecha?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) colTipo?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) colNumero?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) colCuit?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) colNombre?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) colNeto?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) colIva?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) colTotal?: number;
}

export class IvaPeriodoDto {
  @IsOptional() @Type(() => Number) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) percepciones?: number;
  @IsOptional() @Type(() => Number) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) retenciones?: number;
  /** null = calcularlo del mes anterior */
  @IsOptional() @Type(() => Number) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) saldoAnterior?: number | null;
  @IsOptional() @IsString() @MaxLength(1000) notas?: string | null;
}

export class MoverPeriodoDto {
  @Matches(/^\d{4}-\d{2}$/) periodo: string;
}

export class IvaManualDto {
  @IsIn(['VENTA', 'COMPRA']) lado: 'VENTA' | 'COMPRA';
  @Matches(FECHA) fecha: string;
  @IsOptional() @Matches(/^\d{4}-\d{2}$/) periodo?: string;
  @IsString() @MinLength(2) @MaxLength(60) tipoTexto: string;
  @IsOptional() @Type(() => Number) @IsInt() tipo?: number | null;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) puntoVenta?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) numero?: number;
  @IsOptional() @IsString() @MaxLength(20) cuit?: string;
  @IsString() @MinLength(1) @MaxLength(160) nombre: string;
  @Type(() => Number) @IsNumber({ maxDecimalPlaces: 2 }) netoGravado: number;
  @Type(() => Number) @IsNumber({ maxDecimalPlaces: 2 }) iva: number;
  @IsOptional() @Type(() => Number) @IsNumber({ maxDecimalPlaces: 2 }) noGravado?: number;
  @IsOptional() @Type(() => Number) @IsNumber({ maxDecimalPlaces: 2 }) exento?: number;
  @IsOptional() @Type(() => Number) @IsNumber({ maxDecimalPlaces: 2 }) otrosTributos?: number;
  @Type(() => Number) @IsNumber({ maxDecimalPlaces: 2 }) total: number;
}
