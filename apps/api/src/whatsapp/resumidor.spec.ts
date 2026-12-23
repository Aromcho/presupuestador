import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Resumidor } from './resumidor';

test('devuelve estados claros, no cambia sin evidencia y valida la fecha agendada', async () => {
  const respuestas = [
    { estado: 'ESPERA', fecha: '' },
    { estado: 'AGENDADO', fecha: '2026-02-31' },
    { estado: 'AGENDADO', fecha: '2026-12-18' },
    { estado: 'SIN_CAMBIO', fecha: '' },
  ];
  const fetchOriginal = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({
        content: [{ type: 'tool_use', name: 'anotar_caso', input: respuestas.shift() }],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );

  try {
    const resumidor = new Resumidor('clave-de-prueba');
    assert.equal((await resumidor.leer('', '', '2026-12-16'))?.estado, 'ESPERA');
    const invalido = await resumidor.leer('', '', '2026-12-16');
    assert.deepEqual({ estado: invalido?.estado, fecha: invalido?.fecha }, { estado: 'AGENDADO', fecha: null });
    const valido = await resumidor.leer('', '', '2026-12-16');
    assert.deepEqual({ estado: valido?.estado, fecha: valido?.fecha }, { estado: 'AGENDADO', fecha: '2026-12-18' });
    assert.equal((await resumidor.leer('', '', '2026-12-16'))?.estado, null);
  } finally {
    globalThis.fetch = fetchOriginal;
  }
});
