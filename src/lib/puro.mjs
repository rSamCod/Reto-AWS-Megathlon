// Logica pura (sin AWS): hashes, firma HMAC, reglas de negocio y catalogos.
// Se puede probar localmente con `node scripts/probar-logica.mjs`.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';

export const CAMPOS = [
  'id_solicitud', 'nombre', 'apellido', 'edad', 'pais', 'ciudad',
  'regalo', 'cantidad', 'fecha_solicitud', 'estado_entrega',
];
export const NUMERICOS = new Set(['edad', 'cantidad']);
export const ESTADOS = ['Pendiente', 'En preparacion', 'Listo para envio', 'Enviado', 'Entregado'];
export const CANARIOS = ['NAV-9001', 'NAV-9002', 'NAV-9003'];
const TEXTO_NOMBRE = /^\p{L}[\p{L} '.-]{0,39}$/u;

export const sha256 = (s) => createHash('sha256').update(s, 'utf8').digest('hex');

/** Solo los 10 campos de negocio, con tipos normalizados. */
export function negocio(item) {
  const o = {};
  for (const c of CAMPOS) {
    const v = item?.[c];
    o[c] = NUMERICOS.has(c) ? Number(v) : (v === undefined || v === null ? '' : String(v));
  }
  return o;
}

/** SHA-256 del JSON canonico (orden fijo de campos) de los datos de negocio. */
export function hashNegocio(item) {
  const n = negocio(item);
  return sha256(JSON.stringify(CAMPOS.map((c) => n[c])));
}

/** Lo que se firma: datos de negocio + metadatos de la escritura. */
function materialFirma(item) {
  return [
    hashNegocio(item),
    Number(item.version || 0),
    item.updated_by || '',
    item.updated_at || '',
    item.eliminado ? 1 : 0,
    item.origen || '',
    item.canario ? 1 : 0,
  ].join('|');
}

export function firmar(item, secreto) {
  return createHmac('sha256', secreto).update(materialFirma(item)).digest('hex');
}

export function verificarFirma(item, secreto) {
  if (!item || typeof item.firma !== 'string' || item.firma.length !== 64) return false;
  const esperado = Buffer.from(firmar(item, secreto), 'hex');
  const recibido = Buffer.from(item.firma, 'hex');
  return esperado.length === recibido.length && timingSafeEqual(esperado, recibido);
}

/** Hash raiz del conjunto: SHA-256 de "id:hash" ordenado por id. */
export function hashRaiz(mapaIdHash) {
  const lineas = Object.keys(mapaIdHash).sort().map((id) => `${id}:${mapaIdHash[id]}`);
  return sha256(lineas.join('\n'));
}

// ------------------------------------------------------------------ CSV y catalogos
export function parsearCSV(texto) {
  const lineas = texto.replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim());
  const cab = lineas[0].split(',').map((s) => s.trim());
  return lineas.slice(1).map((l) => {
    const v = l.split(',');
    const o = {};
    cab.forEach((c, i) => { o[c] = NUMERICOS.has(c) ? Number(v[i]) : (v[i] ?? '').trim(); });
    return o;
  });
}

let _dataset;
export function datasetOriginal() {
  if (!_dataset) {
    const ruta = new URL('../data/dataset_navidad_2026.csv', import.meta.url);
    _dataset = parsearCSV(readFileSync(ruta, 'utf8'));
  }
  return _dataset;
}

/** Reglas aprendidas del propio dataset: ciudad->pais y rango de edad por regalo. */
let _catalogo;
export function catalogo(registros = datasetOriginal()) {
  if (_catalogo) return _catalogo;
  const ciudadPais = {};
  const regaloEdad = {};
  for (const r of registros) {
    ciudadPais[r.ciudad] = r.pais;
    const g = regaloEdad[r.regalo] || (regaloEdad[r.regalo] = { min: 99, max: 0 });
    g.min = Math.min(g.min, r.edad);
    g.max = Math.max(g.max, r.edad);
  }
  const paises = [...new Set(registros.map((r) => r.pais))].sort();
  _catalogo = { ciudadPais, regaloEdad, paises, regalos: Object.keys(regaloEdad).sort() };
  return _catalogo;
}

export function registrosCanario() {
  return [
    { id_solicitud: 'NAV-9001', nombre: 'Canario', apellido: 'Uno', edad: 8, pais: 'Ecuador', ciudad: 'Guayaquil', regalo: 'Libro', cantidad: 1, fecha_solicitud: '2026-11-01', estado_entrega: 'Pendiente' },
    { id_solicitud: 'NAV-9002', nombre: 'Canario', apellido: 'Dos', edad: 10, pais: 'Peru', ciudad: 'Lima', regalo: 'Patines', cantidad: 1, fecha_solicitud: '2026-11-02', estado_entrega: 'En preparacion' },
    { id_solicitud: 'NAV-9003', nombre: 'Canario', apellido: 'Tres', edad: 6, pais: 'Chile', ciudad: 'Santiago', regalo: 'Peluche', cantidad: 1, fecha_solicitud: '2026-11-03', estado_entrega: 'Enviado' },
  ];
}

export const esCanario = (item) => !!item && (item.canario === true || CANARIOS.includes(item.id_solicitud));

// ------------------------------------------------------------------ Reglas de negocio
/**
 * Devuelve las reglas violadas por un cambio. viejo puede ser null (alta).
 * Se usan en dos sitios: la API las aplica para RECHAZAR (prevencion) y
 * el Guardian para DETECTAR cambios hechos fuera de la API.
 */
export function evaluarReglas(viejo, nuevo, cat = catalogo()) {
  const r = [];
  const n = negocio(nuevo);
  if (!ESTADOS.includes(n.estado_entrega)) r.push('estado_invalido');
  if (!Number.isInteger(n.cantidad) || n.cantidad < 1 || n.cantidad > 3) r.push('cantidad_fuera_de_rango');
  if (!Number.isInteger(n.edad) || n.edad < 1 || n.edad > 17) r.push('edad_fuera_de_rango');
  if (!cat.paises.includes(n.pais)) r.push('pais_desconocido');
  if (cat.ciudadPais[n.ciudad] !== n.pais) r.push('ciudad_no_pertenece_al_pais');
  const g = cat.regaloEdad[n.regalo];
  if (!g) r.push('regalo_desconocido');
  else if (n.edad < g.min || n.edad > g.max) r.push('regalo_incompatible_con_edad');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(n.fecha_solicitud)) r.push('fecha_invalida');
  if (!n.nombre.trim() || !n.apellido.trim()) r.push('nombre_vacio');
  // Solo letras, espacios, apostrofo, punto y guion; maximo 40: bloquea HTML/scripts y textos basura
  else if (!TEXTO_NOMBRE.test(n.nombre) || !TEXTO_NOMBRE.test(n.apellido)) r.push('texto_invalido');
  if (viejo) {
    const v = negocio(viejo);
    const iv = ESTADOS.indexOf(v.estado_entrega);
    const inn = ESTADOS.indexOf(n.estado_entrega);
    if (iv >= 0 && inn >= 0 && inn < iv) r.push('retroceso_de_estado');
    if (v.estado_entrega === 'Entregado' && hashNegocio(v) !== hashNegocio(n)) r.push('entregado_modificado');
    if (v.nombre !== n.nombre || v.apellido !== n.apellido) r.push('cambio_de_identidad');
    if (v.fecha_solicitud !== n.fecha_solicitud) r.push('fecha_alterada');
  }
  return r;
}

export function severidadDe(reglas) {
  if (reglas.includes('canario_tocado')) return 'critica';
  const altas = ['borrado_fisico_fuera_de_la_app', 'firma_invalida', 'registro_inyectado', 'repeticion_de_firma_antigua', 'entregado_modificado', 'retroceso_de_estado'];
  if (reglas.some((x) => altas.includes(x))) return 'alta';
  return reglas.length ? 'media' : 'info';
}

/**
 * Clasifica un evento de DynamoDB Streams. Es el corazon de la deteccion.
 * La app SIEMPRE firma y NUNCA borra fisicamente (usa borrado logico firmado),
 * asi que cualquier escritura sin firma valida o cualquier DeleteItem viene de fuera.
 */
export function clasificar(tipo, viejo, nuevo, secreto, { enMantenimiento = false } = {}) {
  const ref = nuevo || viejo;
  const canario = esCanario(ref);
  if (tipo === 'REMOVE') {
    if (enMantenimiento) return { legitimo: true, actor: 'mantenimiento', reglas: [], severidad: 'info', motivo: 'Borrado dentro de la ventana de mantenimiento autorizada (reinicio de la demo)' };
    if (!verificarFirma(viejo, secreto)) return { legitimo: true, actor: 'guardian', reglas: [], severidad: 'info', motivo: 'Limpieza de un registro que nunca tuvo firma valida (inyectado)' };
    const reglas = ['borrado_fisico_fuera_de_la_app', ...(canario ? ['canario_tocado'] : [])];
    return { legitimo: false, actor: 'desconocido', reglas, severidad: severidadDe(reglas), canario, motivo: 'La aplicacion nunca borra fisicamente: este DeleteItem no paso por la API' };
  }
  if (!verificarFirma(nuevo, secreto)) {
    const reglas = ['firma_invalida'];
    if (tipo === 'INSERT' && !viejo) reglas.push('registro_inyectado');
    reglas.push(...evaluarReglas(viejo, nuevo));
    if (canario) reglas.push('canario_tocado');
    return { legitimo: false, actor: 'desconocido', reglas, severidad: severidadDe(reglas), canario, motivo: 'Escritura sin firma valida: no paso por la API del taller' };
  }
  if (viejo && Number(nuevo.version) <= Number(viejo.version)) {
    const reglas = ['repeticion_de_firma_antigua', ...(canario ? ['canario_tocado'] : [])];
    return { legitimo: false, actor: 'desconocido', reglas, severidad: severidadDe(reglas), canario, motivo: 'Se reinyecto una version antigua firmada (replay): la version no avanza' };
  }
  if (nuevo.origen === 'restauracion' || nuevo.origen === 'seed') {
    return { legitimo: true, actor: nuevo.updated_by, reglas: [], severidad: 'info', motivo: nuevo.origen === 'seed' ? 'Carga inicial firmada' : 'Restauracion firmada' };
  }
  const reglas = evaluarReglas(viejo, nuevo);
  return { legitimo: true, actor: nuevo.updated_by, reglas, severidad: reglas.length ? 'media' : 'info', sospechoso: reglas.length > 0, motivo: 'Cambio firmado por la aplicacion' };
}

/** Hash encadenado de la auditoria (por registro): cada entrada sella a la anterior. */
export function hashEntrada(prevHash, e) {
  return sha256([
    prevHash || 'GENESIS', e.id_solicitud, e.sk, e.tipo, e.legitimo ? 1 : 0,
    e.old_image ? hashNegocio(e.old_image) : '-', e.new_image ? hashNegocio(e.new_image) : '-',
  ].join('|'));
}
