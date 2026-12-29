import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Module, Param, ParseUUIDPipe, Patch, Post, Put, Query, Res, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiTags } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import type { Response } from 'express';
import { AuthUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { SessionGuard } from '../common/guards/session.guard';
import { ArcaService } from './arca.service';
import { FacturaPdfService, nombreArchivo } from './factura-pdf.service';
import { AjustesFacturacionDto, DesdePresupuestoQuery, EntornoDto, FacturasQuery, GuardarFacturaDto, IvaImportDto, IvaManualDto, IvaPeriodoDto, MoverPeriodoDto } from './facturacion.dto';
import { FacturacionService } from './facturacion.service';
import { IvaService } from './iva.service';

const PERIODO = /^\d{4}-(0[1-9]|1[0-2])$/;
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

class BuscarQuery {
  @IsOptional() @IsString() @MaxLength(80) q?: string;
}
class MesQuery {
  @IsOptional() @Matches(PERIODO) mes?: string;
}
class EntornoQuery {
  @IsIn(['homologacion', 'produccion']) entorno: 'homologacion' | 'produccion';
}
class ComprobantesQuery {
  @Matches(PERIODO) periodo: string;
  @IsOptional() @IsIn(['VENTA', 'COMPRA']) lado?: 'VENTA' | 'COMPRA';
}
class HastaQuery {
  @IsOptional() @Matches(PERIODO) hasta?: string;
}

const periodo = (p: string) => {
  if (!PERIODO.test(p)) throw new BadRequestException('El mes va como AAAA-MM.');
  return p;
};

/** Facturación electrónica: borradores, CAE de ARCA, PDF y notas de crédito. Leo (administrador) y ventas facturan; los ajustes son solo del administrador. */
@ApiTags('facturación')
@Controller('facturacion')
@UseGuards(SessionGuard)
class FacturacionController {
  constructor(
    private readonly svc: FacturacionService,
    private readonly arca: ArcaService,
    private readonly pdf: FacturaPdfService,
  ) {}

  @Get('estado') estado() {
    return this.svc.estado();
  }

  @Patch('ajustes') @Roles('ADMIN') ajustes(@Body() dto: AjustesFacturacionDto, @CurrentUser() by: AuthUser) {
    return this.svc.guardarAjustes(dto, by);
  }

  @Post('certificado/pedido') @Roles('ADMIN') @HttpCode(200) async pedido(@Body() dto: EntornoDto) {
    const a = await this.svc.ajustes();
    return this.arca.generarPedido(dto.entorno, { cuit: a.cuit, razonSocial: a.razonSocial }, dto.forzar);
  }

  @Get('certificado/pedido.csr') @Roles('ADMIN') bajarPedido(@Query() q: EntornoQuery, @Res() res: Response) {
    const csr = this.arca.pedido(q.entorno);
    res.setHeader('Content-Type', 'application/pkcs10');
    res.setHeader('Content-Disposition', `attachment; filename="gesetec-${q.entorno}.csr"`);
    res.send(csr);
  }

  @Post('certificado') @Roles('ADMIN') @HttpCode(200) @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 64 * 1024 } }))
  async certificado(@UploadedFile() file: Express.Multer.File, @Body() dto: EntornoQuery) {
    const a = await this.svc.ajustes();
    return this.arca.subirCertificado(dto.entorno, file?.buffer, a.cuit);
  }

  @Post('probar') @Roles('ADMIN') @HttpCode(200) probar() {
    return this.svc.probar();
  }

  @Get('clientes') clientes(@Query() q: BuscarQuery) {
    return this.svc.clientes(q.q);
  }

  @Get('desde-presupuesto') desde(@Query() q: DesdePresupuestoQuery) {
    return this.svc.desdePresupuesto(q.quoteId, q.grupo ?? 0);
  }

  @Get('presupuesto/:quoteId') dePresupuesto(@Param('quoteId', ParseUUIDPipe) quoteId: string) {
    return this.svc.dePresupuesto(quoteId);
  }

  @Get('resumen') resumen(@Query() q: MesQuery) {
    return this.svc.resumen(q.mes);
  }

  @Get() list(@Query() q: FacturasQuery) {
    return this.svc.list(q);
  }

  @Get(':id') get(@Param('id', ParseUUIDPipe) id: string) {
    return this.svc.detail(id);
  }

  /** El PDF se sirve en una URL que termina con el nombre del archivo (así se comparte con ese nombre desde el celular) */
  @Get(':id/pdf') async pdfRedir(@Param('id', ParseUUIDPipe) id: string, @Query('descargar') descargar: string | undefined, @Res() res: Response) {
    const f = await this.svc.detail(id);
    res.redirect(302, `/api/facturacion/${id}/pdf/${encodeURIComponent(nombreArchivo(f))}${descargar === '1' ? '?descargar=1' : ''}`);
  }

  @Get(':id/pdf/:archivo') async pdfArchivo(@Param('id', ParseUUIDPipe) id: string, @Query('descargar') descargar: string | undefined, @Res() res: Response) {
    const [f, a] = await Promise.all([this.svc.detail(id), this.svc.ajustes()]);
    const buf = await this.pdf.render(f, a);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `${descargar === '1' ? 'attachment' : 'inline'}; filename="${nombreArchivo(f)}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.end(buf);
  }

  @Post() create(@Body() dto: GuardarFacturaDto, @CurrentUser() by: AuthUser) {
    return this.svc.create(dto, by);
  }

  @Put(':id') update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: GuardarFacturaDto, @CurrentUser() by: AuthUser) {
    return this.svc.update(id, dto, by);
  }

  @Delete(':id') remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() by: AuthUser) {
    return this.svc.remove(id, by);
  }

  @Post(':id/emitir') @HttpCode(200) emitir(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() by: AuthUser) {
    return this.svc.emitir(id, by);
  }

  @Post(':id/nota-credito') @HttpCode(200) notaCredito(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() by: AuthUser) {
    return this.svc.notaCredito(id, by);
  }
}

/** IVA del mes: libro de ventas y compras, carga de los Excel de «Mis Comprobantes» y la posición para el contador */
@ApiTags('iva')
@Controller('iva')
@UseGuards(SessionGuard)
@Roles('ADMIN')
class IvaController {
  constructor(private readonly iva: IvaService) {}

  @Get('posicion/:periodo') posicion(@Param('periodo') p: string) {
    return this.iva.posicion(periodo(p));
  }

  @Get('historial') historial(@Query() q: HastaQuery) {
    return this.iva.historial(q.hasta ?? new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).format(new Date()).slice(0, 7));
  }

  @Patch('periodo/:periodo') guardarPeriodo(@Param('periodo') p: string, @Body() dto: IvaPeriodoDto, @CurrentUser() by: AuthUser) {
    return this.iva.guardarPeriodo(periodo(p), dto, by);
  }

  @Get('comprobantes') comprobantes(@Query() q: ComprobantesQuery) {
    return this.iva.comprobantes(q.periodo, q.lado);
  }

  @Post('comprobantes') manual(@Body() dto: IvaManualDto, @CurrentUser() by: AuthUser) {
    return this.iva.manual(dto, by);
  }

  @Patch('comprobantes/:id/periodo') mover(@Param('id', ParseUUIDPipe) id: string, @Body() dto: MoverPeriodoDto, @CurrentUser() by: AuthUser) {
    return this.iva.mover(id, dto.periodo, by);
  }

  @Delete('comprobantes/:id') borrar(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() by: AuthUser) {
    return this.iva.borrar(id, by);
  }

  @Post('importar/preview') @HttpCode(200) @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 20 * 1024 * 1024 } }))
  preview(@UploadedFile() file: Express.Multer.File, @Body() dto: IvaImportDto) {
    return this.iva.preview(file, dto);
  }

  @Post('importar/:id/confirmar') @HttpCode(200) confirmar(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() by: AuthUser) {
    return this.iva.confirmar(id, by);
  }

  @Get('importaciones') importaciones() {
    return this.iva.importaciones();
  }

  @Delete('importaciones/:id') deshacer(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() by: AuthUser) {
    return this.iva.deshacer(id, by);
  }

  @Get('exportar/:archivo') async exportar(@Param('archivo') archivo: string, @Res() res: Response) {
    const p = periodo(archivo.replace(/\.xlsx$/, ''));
    const buf = await this.iva.exportar(p);
    res.setHeader('Content-Type', XLSX);
    res.setHeader('Content-Disposition', `attachment; filename="Gesetec_IVA_${p}.xlsx"`);
    res.send(Buffer.from(buf));
  }
}

@Module({
  controllers: [FacturacionController, IvaController],
  providers: [ArcaService, FacturacionService, FacturaPdfService, IvaService],
  exports: [FacturacionService],
})
export class FacturacionModule {}
