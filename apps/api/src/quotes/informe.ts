/**
 * Texto de un informe técnico → bloques para el PDF.
 *
 * Leo arma el informe en ChatGPT y lo pega tal cual: títulos numerados ("1. Estado inicial"),
 * listas numeradas o con viñetas, líneas "Dato: valor" y párrafos. Se respeta esa estructura
 * y se limpian las marcas de Markdown (**, ###, ---) que a veces vienen al copiar.
 */
export type Bloque =
  | { tipo: 'titulo'; numero?: string; texto: string }
  | { tipo: 'dato'; clave: string; valor: string }
  | { tipo: 'parrafo'; texto: string }
  | { tipo: 'vineta'; texto: string }
  | { tipo: 'numerado'; numero: string; texto: string }
  | { tipo: 'espacio' };

const sinAcentos = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const limpiar = (s: string) =>
  s
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/__(.+?)__/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();

/** "1. Estado inicial" (corto y sin punto final) es un título; "1. Se procedió al desagote…" es un ítem */
const pareceTitulo = (t: string) => t.length <= 70 && !/[.:;,]$/.test(t);

export function bloquesInforme(body: string, opts: { titulo?: string; destinatario?: string } = {}): Bloque[] {
  const out: Bloque[] = [];
  const titulo = sinAcentos(opts.titulo ?? '');
  const lineas = body.replace(/\r\n?/g, '\n').split('\n');
  let primera = true;

  for (const cruda of lineas) {
    const raw = cruda.trim();
    if (!raw || /^[-*_=]{3,}$/.test(raw)) {
      if (out.length && out[out.length - 1].tipo !== 'espacio') out.push({ tipo: 'espacio' });
      continue;
    }

    // Encabezado Markdown o línea entera en negrita: título
    const md = raw.match(/^#{1,6}\s+(.*)$/) ?? raw.match(/^\*\*([^*]+)\*\*:?$/);
    let texto = limpiar(md ? md[1] : raw);
    if (!texto) continue;

    // La primera línea que repite el título del documento ("INFORME TÉCNICO") ya va arriba
    if (primera && titulo && sinAcentos(texto) === titulo) {
      primera = false;
      continue;
    }
    primera = false;

    // "Dirigido a: X" ya está en el bloque del destinatario
    const dirigido = texto.match(/^dirigido a\s*:\s*(.+)$/i);
    if (dirigido && opts.destinatario && sinAcentos(dirigido[1]) === sinAcentos(opts.destinatario)) continue;

    if (md) {
      const n = texto.match(/^(\d+)[.)]\s+(.*)$/);
      out.push(n ? { tipo: 'titulo', numero: n[1], texto: n[2] } : { tipo: 'titulo', texto });
      continue;
    }

    const vineta = texto.match(/^[•·▪◦●\-–*]\s*(.+)$/);
    if (vineta) {
      out.push({ tipo: 'vineta', texto: limpiar(vineta[1]) });
      continue;
    }

    const num = texto.match(/^(\d+)[.)]\s+(.+)$/);
    if (num) {
      out.push(pareceTitulo(num[2]) ? { tipo: 'titulo', numero: num[1], texto: num[2] } : { tipo: 'numerado', numero: num[1], texto: num[2] });
      continue;
    }

    // Línea corta en mayúsculas ("GESETEC CALDERAS", "CONCLUSIÓN"): título
    if (texto.length <= 60 && /[A-ZÁÉÍÓÚÑ]/.test(texto) && texto === texto.toUpperCase() && !/^\d/.test(texto)) {
      out.push({ tipo: 'titulo', texto });
      continue;
    }

    // "Lugar de intervención: Natatorio…" (clave corta, sin punto)
    const dato = texto.match(/^([^:.,]{2,40}):\s+(.+)$/);
    if (dato && !/\s(que|de los|para|con el)\s.*$/i.test(dato[1])) {
      out.push({ tipo: 'dato', clave: dato[1].trim(), valor: dato[2].trim() });
      continue;
    }

    out.push({ tipo: 'parrafo', texto });
  }

  while (out.length && out[0].tipo === 'espacio') out.shift();
  while (out.length && out[out.length - 1].tipo === 'espacio') out.pop();
  return out;
}
