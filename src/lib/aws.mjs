// Acceso a AWS compartido por las Lambdas.
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand, ScanCommand,
  UpdateCommand, DeleteCommand, BatchWriteCommand,
} from '@aws-sdk/lib-dynamodb';
import { SecretsManagerClient, GetSecretValueCommand } from '@aws-sdk/client-secrets-manager';
import { S3Client, GetObjectCommand, PutObjectCommand, HeadObjectCommand } from '@aws-sdk/client-s3';
import { SNSClient, PublishCommand } from '@aws-sdk/client-sns';
import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';
import { correoAlerta } from './correo.mjs';
import {
  negocio, hashNegocio, firmar, verificarFirma, hashRaiz, esCanario, hashEntrada,
} from './puro.mjs';

export const T = {
  sol: process.env.TABLA_SOLICITUDES,
  aud: process.env.TABLA_AUDITORIA,
  inc: process.env.TABLA_INCIDENTES,
  cfg: process.env.TABLA_CONFIG,
};
export const BUCKET = process.env.BUCKET_EVIDENCIAS;

export const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
  marshallOptions: { removeUndefinedValues: true, convertEmptyValues: false },
});
const sm = new SecretsManagerClient({});
const s3 = new S3Client({});
const sns = new SNSClient({});
const ses = new SESv2Client({});

let _secreto;
export async function secreto() {
  if (!_secreto) {
    const r = await sm.send(new GetSecretValueCommand({ SecretId: process.env.SECRETO_FIRMA }));
    _secreto = r.SecretString;
  }
  return _secreto;
}

/**
 * Claves de los roles Elfo/Santa. Viven en Secrets Manager (no en variables de
 * entorno visibles en la consola de Lambda). Compatibilidad: si no hay secreto, usa el entorno.
 */
let _roles;
export async function clavesRoles() {
  if (!_roles) {
    if (process.env.SECRETO_ROLES) {
      const r = await sm.send(new GetSecretValueCommand({ SecretId: process.env.SECRETO_ROLES }));
      _roles = JSON.parse(r.SecretString);
    } else {
      _roles = { elfo: process.env.CLAVE_ELFO, santa: process.env.CLAVE_SANTA };
    }
  }
  return _roles;
}

export const ahoraISO = () => new Date().toISOString();

/**
 * Scan completo en paralelo (Segment/TotalSegments): los segmentos se leen a la vez,
 * asi que la latencia es la del segmento mas lento y no la suma de todas las paginas.
 */
export async function escanearTodo(tabla, extra = {}, segmentos = 4) {
  const segmento = async (Segment) => {
    const out = [];
    let ExclusiveStartKey;
    do {
      const r = await ddb.send(new ScanCommand({ TableName: tabla, ExclusiveStartKey, Segment, TotalSegments: segmentos, ...extra }));
      out.push(...(r.Items || []));
      ExclusiveStartKey = r.LastEvaluatedKey;
    } while (ExclusiveStartKey);
    return out;
  };
  const partes = await Promise.all(Array.from({ length: segmentos }, (_, i) => segmento(i)));
  return partes.flat();
}

/** Ejecuta fn sobre cada elemento con como maximo `limite` tareas a la vez; conserva el orden. */
export async function enParalelo(elementos, limite, fn) {
  const res = new Array(elementos.length);
  let i = 0;
  const trabajador = async () => {
    while (i < elementos.length) {
      const k = i++;
      res[k] = await fn(elementos[k], k);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limite, elementos.length) }, trabajador));
  return res;
}

export async function obtener(id) {
  return (await ddb.send(new GetCommand({ TableName: T.sol, Key: { id_solicitud: id }, ConsistentRead: true }))).Item || null;
}

/** BatchWrite en grupos de 25, varios grupos a la vez, con reintento de UnprocessedItems. */
export async function lotes(tabla, peticiones, simultaneos = 4) {
  const grupos = [];
  for (let i = 0; i < peticiones.length; i += 25) grupos.push(peticiones.slice(i, i + 25));
  await enParalelo(grupos, simultaneos, async (grupo) => {
    let req = { [tabla]: grupo };
    for (let intento = 0; intento < 8 && Object.keys(req).length; intento++) {
      const r = await ddb.send(new BatchWriteCommand({ RequestItems: req }));
      req = r.UnprocessedItems || {};
      if (Object.keys(req).length) await new Promise((ok) => setTimeout(ok, 100 * 2 ** intento));
    }
    if (Object.keys(req).length) throw new Error(`BatchWrite: quedaron ${req[tabla]?.length || 0} escrituras sin procesar en ${tabla}`);
  });
}

// ------------------------------------------------------------------ Config
export async function leerConfig(pk) {
  return (await ddb.send(new GetCommand({ TableName: T.cfg, Key: { pk } }))).Item || null;
}
export async function guardarConfig(pk, datos) {
  await ddb.send(new PutCommand({ TableName: T.cfg, Item: { pk, ...datos, actualizado: ahoraISO() } }));
}
export async function autoreparacionActiva() {
  const c = await leerConfig('AUTOREPARACION');
  return c ? !!c.activo : true;
}

// ------------------------------------------------------------------ Firma de escrituras legitimas
export async function sellar(item, actor, origen, extra = {}) {
  const s = await secreto();
  const r = { ...item, ...extra, updated_by: actor, updated_at: ahoraISO(), origen };
  if (!r.eliminado) delete r.eliminado;
  if (!r.canario) delete r.canario;
  r.hash = hashNegocio(r);
  r.firma = firmar(r, s);
  return r;
}

// ------------------------------------------------------------------ Linea base inmutable (S3 Object Lock)
let _base;
export async function lineaBase(forzar = false) {
  if (_base && !forzar) return _base;
  try {
    const r = await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: 'linea-base/baseline.json' }));
    _base = JSON.parse(await r.Body.transformToString());
  } catch { _base = null; }
  return _base;
}

export async function guardarLineaBase(registros) {
  const hashes = {};
  const base = {};
  for (const r of registros) {
    if (esCanario(r)) continue;
    hashes[r.id_solicitud] = hashNegocio(r);
    base[r.id_solicitud] = negocio(r);
  }
  const manifiesto = {
    generado: ahoraISO(),
    algoritmo: 'SHA-256 sobre JSON canonico de los 10 campos de negocio',
    total: Object.keys(hashes).length,
    raiz: hashRaiz(hashes),
    registros: hashes,
  };
  const pm = await s3.send(new PutObjectCommand({ Bucket: BUCKET, Key: 'linea-base/manifest.json', Body: JSON.stringify(manifiesto), ContentType: 'application/json', ChecksumAlgorithm: 'SHA256' }));
  await s3.send(new PutObjectCommand({ Bucket: BUCKET, Key: 'linea-base/baseline.json', Body: JSON.stringify({ generado: manifiesto.generado, registros: base }), ContentType: 'application/json', ChecksumAlgorithm: 'SHA256' }));
  _base = { generado: manifiesto.generado, registros: base };
  _manifiesto = manifiesto;
  _manifiestoEtag = pm.ETag;
  return { total: manifiesto.total, raiz: manifiesto.raiz, version_s3: pm.VersionId };
}

let _manifiesto;
let _manifiestoEtag;
/**
 * Manifiesto de la linea base. Con forzar=true se revalida contra S3 con una
 * peticion condicional (If-None-Match): si no cambio, S3 responde 304 sin cuerpo
 * y se usa la copia en memoria, que es identica byte a byte.
 */
export async function manifiesto(forzar = false) {
  if (_manifiesto && !forzar) return _manifiesto;
  try {
    const r = await s3.send(new GetObjectCommand({
      Bucket: BUCKET, Key: 'linea-base/manifest.json',
      ...(_manifiesto && _manifiestoEtag ? { IfNoneMatch: _manifiestoEtag } : {}),
    }));
    _manifiesto = JSON.parse(await r.Body.transformToString());
    _manifiestoEtag = r.ETag;
  } catch (e) {
    if (e?.$metadata?.httpStatusCode === 304 || e?.name === 'NotModified') return _manifiesto;
    _manifiesto = null;
    _manifiestoEtag = undefined;
  }
  return _manifiesto;
}

export async function evidenciaManifiesto() {
  try {
    const h = await s3.send(new HeadObjectCommand({ Bucket: BUCKET, Key: 'linea-base/manifest.json' }));
    return { bucket: BUCKET, clave: 'linea-base/manifest.json', version: h.VersionId, modo_bloqueo: h.ObjectLockMode, retenido_hasta: h.ObjectLockRetainUntilDate, modificado: h.LastModified };
  } catch (e) { return { error: e.name }; }
}

// ------------------------------------------------------------------ Auditoria (append-only, encadenada por registro)
export async function ultimaEntrada(id) {
  const r = await ddb.send(new QueryCommand({ TableName: T.aud, KeyConditionExpression: 'id_solicitud = :i', ExpressionAttributeValues: { ':i': id }, ScanIndexForward: false, Limit: 1 }));
  return r.Items?.[0] || null;
}

export async function registrarAuditoria(e) {
  const prev = await ultimaEntrada(e.id_solicitud);
  const entrada = { ...e, prev_hash: prev?.entry_hash || 'GENESIS' };
  entrada.entry_hash = hashEntrada(entrada.prev_hash, entrada);
  if (!entrada.incidente_id) delete entrada.incidente_id;
  await ddb.send(new PutCommand({ TableName: T.aud, Item: entrada, ConditionExpression: 'attribute_not_exists(sk)' }));
  return entrada;
}

export async function historial(id) {
  const out = [];
  let ExclusiveStartKey;
  do {
    const r = await ddb.send(new QueryCommand({ TableName: T.aud, KeyConditionExpression: 'id_solicitud = :i', ExpressionAttributeValues: { ':i': id }, ScanIndexForward: true, ExclusiveStartKey }));
    out.push(...(r.Items || []));
    ExclusiveStartKey = r.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  let prev = 'GENESIS';
  let cadenaIntegra = true;
  for (const e of out) {
    const ok = e.prev_hash === prev && hashEntrada(e.prev_hash, e) === e.entry_hash;
    e.eslabon_valido = ok;
    if (!ok) cadenaIntegra = false;
    prev = e.entry_hash;
  }
  return { entradas: out, cadena_integra: cadenaIntegra };
}

/** Ultimo estado LEGITIMO conocido de un registro (auditoria -> linea base S3). */
export async function ultimoLegitimo(id) {
  let ExclusiveStartKey;
  do {
    const r = await ddb.send(new QueryCommand({ TableName: T.aud, KeyConditionExpression: 'id_solicitud = :i', ExpressionAttributeValues: { ':i': id }, ScanIndexForward: false, Limit: 50, ExclusiveStartKey }));
    for (const e of r.Items || []) {
      if (e.legitimo && e.new_image && e.tipo !== 'REMOVE') return { imagen: e.new_image, fuente: 'auditoria', sk: e.sk };
    }
    ExclusiveStartKey = r.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  const base = await lineaBase();
  if (base?.registros?.[id]) return { imagen: base.registros[id], fuente: 'linea_base_s3' };
  return null;
}

/**
 * Restaura un registro a su ultimo estado legitimo y lo vuelve a firmar.
 * Si el registro nunca fue legitimo (inyectado), lo elimina.
 */
export async function restaurarRegistro(id, actor, motivo) {
  const s = await secreto();
  const actual = await obtener(id);
  const legit = await ultimoLegitimo(id);
  if (!legit) {
    if (actual && !verificarFirma(actual, s)) {
      await ddb.send(new DeleteCommand({ TableName: T.sol, Key: { id_solicitud: id } }));
      return { id, accion: 'inyectado_eliminado', antes: negocio(actual), despues: null };
    }
    return { id, accion: 'sin_cambios' };
  }
  const img = legit.imagen;
  if (actual && verificarFirma(actual, s) && hashNegocio(actual) === hashNegocio(img) && !!actual.eliminado === !!img.eliminado) {
    return { id, accion: 'sin_cambios' };
  }
  const base = { ...negocio(img) };
  if (img.eliminado) base.eliminado = true;
  if (esCanario(img)) base.canario = true;
  base.version = Math.max(Number(actual?.version || 0), Number(img.version || 0)) + 1;
  const nuevo = await sellar(base, actor, 'restauracion', { motivo });
  await ddb.send(new PutCommand({ TableName: T.sol, Item: nuevo }));
  return { id, accion: actual ? 'reparado' : 'recreado', fuente: legit.fuente, antes: actual ? negocio(actual) : null, despues: negocio(nuevo) };
}

// ------------------------------------------------------------------ Verificador de integridad
export async function verificarIntegridad(itemsPrevios) {
  const [items, man, s] = await Promise.all([itemsPrevios || escanearTodo(T.sol), manifiesto(true), secreto()]);
  if (!man) return { error: 'No hay linea base. Ejecute el reinicio/carga inicial.' };
  const res = {
    verificado: ahoraISO(), manifiesto_generado: man.generado, total_original: man.total,
    presentes: 0, integros_original: 0, modificados_legitimos: 0, creados_legitimos: 0,
    eliminados_logicos: 0, comprometidos: [], eliminados: [], inyectados: [],
    canarios: { total: 0, intactos: 0, comprometidos: [] },
  };
  const presentes = new Set();
  const hashesActuales = {};
  for (const it of items) {
    const id = it.id_solicitud;
    presentes.add(id);
    const ok = verificarFirma(it, s);
    if (esCanario(it)) {
      res.canarios.total++;
      if (ok) res.canarios.intactos++; else res.canarios.comprometidos.push(id);
      continue;
    }
    const h = hashNegocio(it);
    if (man.registros[id]) hashesActuales[id] = h;
    if (!ok) {
      if (man.registros[id] || it.version) res.comprometidos.push({ id, motivo: 'firma_invalida', actual: negocio(it) });
      else res.inyectados.push({ id, actual: negocio(it) });
      continue;
    }
    res.presentes++;
    if (it.eliminado) res.eliminados_logicos++;
    else if (man.registros[id] === h) res.integros_original++;
    else if (man.registros[id]) res.modificados_legitimos++;
    else res.creados_legitimos++;
  }
  for (const id of Object.keys(man.registros)) {
    if (!presentes.has(id)) { res.eliminados.push(id); hashesActuales[id] = 'FALTA'; }
  }
  for (const c of ['NAV-9001', 'NAV-9002', 'NAV-9003']) {
    if (!presentes.has(c)) { res.canarios.total++; res.canarios.comprometidos.push(c); }
  }
  res.raiz_manifiesto = man.raiz;
  res.raiz_actual = hashRaiz(hashesActuales);
  res.raiz_coincide = res.raiz_actual === man.raiz;
  const malos = res.comprometidos.length + res.eliminados.length + res.inyectados.length;
  const base = man.total + res.creados_legitimos;
  res.registros_afectados = malos;
  res.integridad_pct = Math.max(0, Math.round(((base - res.comprometidos.length - res.eliminados.length) / base) * 10000) / 100);
  res.estado = malos === 0 && res.canarios.comprometidos.length === 0 ? 'INTEGRO' : 'COMPROMETIDO';
  return res;
}

// ------------------------------------------------------------------ Incidentes y alertas
/**
 * Avisa a Santa. Primero intenta el correo HTML navideño por Amazon SES; si SES no está
 * disponible (identidad sin verificar, cuenta en sandbox, etc.) usa el tema SNS con el
 * mismo contenido en texto plano. Devuelve el canal usado.
 */
export async function alertar(datos) {
  const correo = correoAlerta({ ...datos, web: datos.web || process.env.WEB_URL });
  const para = process.env.ALERT_EMAIL;
  if (para) {
    try {
      await ses.send(new SendEmailCommand({
        FromEmailAddress: `Guardian del Polo Norte <${process.env.REMITENTE || para}>`,
        Destination: { ToAddresses: [para] },
        Content: { Simple: {
          Subject: { Data: correo.asunto, Charset: 'UTF-8' },
          Body: { Html: { Data: correo.html, Charset: 'UTF-8' }, Text: { Data: correo.texto, Charset: 'UTF-8' } },
        } },
      }));
      return 'ses';
    } catch (e) { console.warn(JSON.stringify({ evento: 'SES_NO_DISPONIBLE', error: e.name, mensaje: e.message })); }
  }
  if (!process.env.TOPIC_ALERTAS) return 'ninguno';
  try {
    await sns.send(new PublishCommand({ TopicArn: process.env.TOPIC_ALERTAS, Subject: correo.asuntoSns.slice(0, 99), Message: correo.texto }));
    return 'sns';
  } catch (e) { console.error('SNS', e); return 'error'; }
}

export function metrica(nombre, valor, unidad = 'Count') {
  console.log(JSON.stringify({
    _aws: { Timestamp: Date.now(), CloudWatchMetrics: [{ Namespace: 'PoloNorte', Dimensions: [[]], Metrics: [{ Name: nombre, Unit: unidad }] }] },
    [nombre]: valor,
  }));
}

// Eventos separados por menos de esta pausa pertenecen al mismo ataque (un ataque masivo llega
// en varios lotes del stream). Un ataque nuevo, unos segundos despues, abre su propio incidente,
// con su alerta y su correo.
const VENTANA_INCIDENTE_MS = 20000;

export async function incidenteActivo(eventoMs) {
  const ahora = Date.now();
  const c = await leerConfig('INCIDENTE_ACTIVO');
  if (c?.incidente_id && ahora - Number(c.ultimo_ms) < VENTANA_INCIDENTE_MS) {
    await guardarConfig('INCIDENTE_ACTIVO', { incidente_id: c.incidente_id, ultimo_ms: ahora });
    return { id: c.incidente_id, nuevo: false };
  }
  const id = 'INC-' + new Date(ahora).toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  await ddb.send(new PutCommand({
    TableName: T.inc,
    Item: {
      incidente_id: id, inicio: new Date(eventoMs).toISOString(), detectado: new Date(ahora).toISOString(),
      mttd_ms: Math.max(0, ahora - eventoMs), estado: 'abierto', severidad: 'alta',
      eventos: 0, modificados: 0, eliminados: 0, inyectados: 0, canarios: 0, reparados: 0,
    },
    ConditionExpression: 'attribute_not_exists(incidente_id)',
  })).catch(() => {});
  await guardarConfig('INCIDENTE_ACTIVO', { incidente_id: id, ultimo_ms: ahora });
  return { id, nuevo: true };
}

export async function sumarIncidente(id, campos, extra = {}) {
  const sets = ['fin = :fin'];
  const adds = [];
  const vals = { ':fin': ahoraISO() };
  for (const [k, v] of Object.entries(campos)) { adds.push(`${k} :${k}`); vals[`:${k}`] = v; }
  for (const [k, v] of Object.entries(extra)) { sets.push(`${k} = :x_${k}`); vals[`:x_${k}`] = v; }
  await ddb.send(new UpdateCommand({
    TableName: T.inc, Key: { incidente_id: id },
    UpdateExpression: `SET ${sets.join(', ')}${adds.length ? ' ADD ' + adds.join(', ') : ''}`,
    ExpressionAttributeValues: vals,
  }));
}

export async function eventosDeIncidente(id) {
  const out = [];
  let ExclusiveStartKey;
  do {
    const r = await ddb.send(new QueryCommand({ TableName: T.aud, IndexName: 'porIncidente', KeyConditionExpression: 'incidente_id = :i', ExpressionAttributeValues: { ':i': id }, ExclusiveStartKey }));
    out.push(...(r.Items || []));
    ExclusiveStartKey = r.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  return out;
}
