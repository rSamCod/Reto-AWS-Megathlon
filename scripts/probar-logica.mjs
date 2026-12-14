// Pruebas locales de la logica de deteccion (sin AWS): node scripts/probar-logica.mjs
import assert from 'node:assert/strict';
import {
  datasetOriginal, registrosCanario, evaluarReglas, firmar, verificarFirma, clasificar,
  hashNegocio, hashRaiz, hashEntrada,
} from '../src/lib/puro.mjs';

const S = 'secreto-de-prueba';
const firmado = (it, extra = {}) => { const r = { ...it, version: 1, updated_by: 'elfo', updated_at: '2026-12-14T00:00:00Z', origen: 'app', ...extra }; r.firma = firmar(r, S); return r; };
let ok = 0;
const t = (nombre, fn) => { fn(); ok++; console.log('  OK', nombre); };

const ds = datasetOriginal();
t('dataset: 1000 registros', () => assert.equal(ds.length, 1000));
t('dataset: ningun registro original viola las reglas', () => {
  const malos = ds.filter((r) => evaluarReglas(null, r).length);
  assert.equal(malos.length, 0, JSON.stringify(malos.slice(0, 3)));
});
t('canarios: coherentes con las reglas', () => registrosCanario().forEach((c) => assert.deepEqual(evaluarReglas(null, c), [])));

const base = firmado(ds[0]);
t('firma valida', () => assert.ok(verificarFirma(base, S)));
t('firma: otra clave no sirve', () => assert.ok(!verificarFirma(base, 'otra')));
t('firma: cambiar un campo la invalida', () => assert.ok(!verificarFirma({ ...base, regalo: 'Carbon' }, S)));
t('firma: copiar la firma a otro registro no sirve', () => assert.ok(!verificarFirma({ ...firmado(ds[1]), firma: base.firma }, S)));

t('Grinch modifica (sin firma) -> malicioso', () => {
  const c = clasificar('MODIFY', base, { ...base, estado_entrega: 'Pendiente', regalo: 'Carbon' }, S);
  assert.equal(c.legitimo, false); assert.ok(c.reglas.includes('firma_invalida'));
});
t('Grinch borra fisicamente -> malicioso', () => {
  const c = clasificar('REMOVE', base, null, S);
  assert.equal(c.legitimo, false); assert.ok(c.reglas.includes('borrado_fisico_fuera_de_la_app'));
});
t('Grinch inyecta registro -> malicioso', () => {
  const c = clasificar('INSERT', null, { ...ds[2], id_solicitud: 'NAV-6666' }, S);
  assert.equal(c.legitimo, false); assert.ok(c.reglas.includes('registro_inyectado'));
});
t('Grinch toca canario -> critica', () => {
  const can = firmado({ ...registrosCanario()[0], canario: true });
  const c = clasificar('MODIFY', can, { ...can, regalo: 'Carbon' }, S);
  assert.equal(c.severidad, 'critica');
});
t('Replay de version antigua firmada -> malicioso', () => {
  const v2 = firmado(ds[0], { version: 2, estado_entrega: 'Enviado' });
  const c = clasificar('MODIFY', v2, base, S);
  assert.equal(c.legitimo, false); assert.ok(c.reglas.includes('repeticion_de_firma_antigua'));
});
t('Elfo avanza estado (firmado) -> legitimo', () => {
  const v2 = firmado({ ...ds[0], estado_entrega: 'Enviado' }, { version: 2 });
  const c = clasificar('MODIFY', base, v2, S);
  assert.equal(c.legitimo, true); assert.equal(c.reglas.length, 0);
});
t('Elfo retrocede estado (firmado) -> legitimo pero sospechoso', () => {
  const b = firmado({ ...ds[0], estado_entrega: 'Enviado' });
  const v2 = firmado({ ...ds[0], estado_entrega: 'Pendiente' }, { version: 2 });
  const c = clasificar('MODIFY', b, v2, S);
  assert.equal(c.legitimo, true); assert.ok(c.sospechoso);
});
t('Guardian limpia registro inyectado -> legitimo', () => {
  assert.equal(clasificar('REMOVE', { ...ds[2], id_solicitud: 'NAV-6666' }, null, S).legitimo, true);
});
t('Borrado en ventana de mantenimiento -> legitimo', () => {
  assert.equal(clasificar('REMOVE', base, null, S, { enMantenimiento: true }).legitimo, true);
});
t('Restauracion firmada (version mayor) -> legitima, sin bucle', () => {
  const atacado = { ...base, regalo: 'Carbon' };
  const rest = firmado(ds[0], { version: 2, updated_by: 'guardian', origen: 'restauracion' });
  assert.equal(clasificar('MODIFY', atacado, rest, S).legitimo, true);
});
t('Hash raiz: restaurar = coincide con manifiesto', () => {
  const m = Object.fromEntries(ds.map((r) => [r.id_solicitud, hashNegocio(r)]));
  const raiz = hashRaiz(m);
  const alterado = { ...m, 'NAV-0001': hashNegocio({ ...ds[0], regalo: 'Carbon' }) };
  assert.notEqual(hashRaiz(alterado), raiz);
  const restaurado = { ...alterado, 'NAV-0001': hashNegocio(firmado(ds[0], { version: 7 })) };
  assert.equal(hashRaiz(restaurado), raiz);
});
t('Cadena de auditoria detecta manipulacion', () => {
  const e1 = { id_solicitud: 'NAV-0001', sk: 'a', tipo: 'INSERT', legitimo: true, new_image: ds[0] };
  const h1 = hashEntrada('GENESIS', e1);
  const e2 = { id_solicitud: 'NAV-0001', sk: 'b', tipo: 'MODIFY', legitimo: false, old_image: ds[0], new_image: { ...ds[0], regalo: 'Carbon' } };
  const h2 = hashEntrada(h1, e2);
  assert.notEqual(hashEntrada(h1, { ...e2, legitimo: true }), h2);
});
console.log(`\n${ok} pruebas superadas`);
