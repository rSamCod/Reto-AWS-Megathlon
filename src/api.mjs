// API del taller: CRUD firmado, verificador, restauracion, incidentes e informe IA.
import { timingSafeEqual } from 'node:crypto';
import { PutCommand, GetCommand } from '@aws-sdk/lib-dynamodb';
import {
  CAMPOS, ESTADOS, negocio, evaluarReglas, verificarFirma, esCanario, catalogo,
  datasetOriginal, registrosCanario,
} from './lib/puro.mjs';
import {
  T, ddb, secreto, escanearTodo, obtener, lotes, sellar, guardarConfig,
  autoreparacionActiva, historial, restaurarRegistro, verificarIntegridad, guardarLineaBase,
  evidenciaManifiesto, eventosDeIncidente, sumarIncidente, alertar, ahoraISO,
} from './lib/aws.mjs';

const json = (code, body) => ({ statusCode: code, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
class ErrorHttp extends Error { constructor(code, msg, extra) { super(msg); this.code = code; this.extra = extra; } }
const igual = (a, b) => typeof a === 'string' && !!b && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

function rol(event) {
  const k = event.headers?.['x-clave'];
  if (igual(k, process.env.CLAVE_SANTA)) return 'santa';
  if (igual(k, process.env.CLAVE_ELFO)) return 'elfo';
  return 'publico';
}
function exigir(r, ...permitidos) {
  if (!permitidos.includes(r)) throw new ErrorHttp(403, `Esta accion requiere el rol ${permitidos.join(' o ')}`);
}

function validar(viejo, datos, r) {
  const reglas = evaluarReglas(viejo, datos).filter((x) => x !== 'regalo_incompatible_con_edad');
  // Santa puede corregir retrocesos; los elfos solo avanzan entregas.
  const bloqueantes = r === 'santa' ? reglas.filter((x) => x !== 'retroceso_de_estado' && x !== 'entregado_modificado') : reglas;
  if (bloqueantes.length) throw new ErrorHttp(422, 'Cambio rechazado por las reglas de negocio', { reglas: bloqueantes });
}

// ------------------------------------------------------------------ CRUD
async function listar() {
  const s = await secreto();
  const items = await escanearTodo(T.sol);
  return items
    .filter((i) => !esCanario(i) && !i.eliminado)
    .map((i) => ({ ...negocio(i), version: i.version, updated_by: i.updated_by, updated_at: i.updated_at, firma_valida: verificarFirma(i, s) }))
    .sort((a, b) => a.id_solicitud.localeCompare(b.id_solicitud));
}

async function crear(body, r, actor) {
  const items = await escanearTodo(T.sol, { ProjectionExpression: 'id_solicitud' });
  const max = items.map((i) => Number(i.id_solicitud.slice(4))).filter((n) => n < 9000).reduce((a, b) => Math.max(a, b), 0);
  const id = `NAV-${String(max + 1).padStart(4, '0')}`;
  const datos = { ...negocio({ ...body, id_solicitud: id }), fecha_solicitud: body.fecha_solicitud || ahoraISO().slice(0, 10), estado_entrega: body.estado_entrega || 'Pendiente' };
  validar(null, datos, r);
  const item = await sellar({ ...datos, version: 1 }, actor, 'app');
  await ddb.send(new PutCommand({ TableName: T.sol, Item: item, ConditionExpression: 'attribute_not_exists(id_solicitud)' }));
  return item;
}

async function actualizar(id, body, r, actor) {
  const actual = await obtener(id);
  if (!actual || actual.eliminado || esCanario(actual)) throw new ErrorHttp(404, 'No existe');
  const s = await secreto();
  if (!verificarFirma(actual, s)) throw new ErrorHttp(409, 'El registro esta comprometido: restaurelo antes de editarlo');
  if (body.version !== undefined && Number(body.version) !== Number(actual.version)) throw new ErrorHttp(409, 'Otro elfo modifico este registro; recargue');
  const datos = negocio({ ...actual, ...Object.fromEntries(CAMPOS.filter((c) => body[c] !== undefined).map((c) => [c, body[c]])), id_solicitud: id });
  validar(actual, datos, r);
  const item = await sellar({ ...datos, version: Number(actual.version) + 1 }, actor, 'app');
  await ddb.send(new PutCommand({ TableName: T.sol, Item: item, ConditionExpression: 'version = :v', ExpressionAttributeValues: { ':v': actual.version } }));
  return item;
}

async function borrarLogico(id, actor) {
  const actual = await obtener(id);
  if (!actual || actual.eliminado || esCanario(actual)) throw new ErrorHttp(404, 'No existe');
  if (!verificarFirma(actual, await secreto())) throw new ErrorHttp(409, 'El registro esta comprometido: restaurelo antes');
  const item = await sellar({ ...negocio(actual), version: Number(actual.version) + 1, eliminado: true }, actor, 'app');
  await ddb.send(new PutCommand({ TableName: T.sol, Item: item, ConditionExpression: 'version = :v', ExpressionAttributeValues: { ':v': actual.version } }));
  return { id, eliminado: true, nota: 'Borrado logico firmado: el registro sigue existiendo y puede restaurarse' };
}

// ------------------------------------------------------------------ Reinicio / carga inicial
async function reiniciar(limpiarIncidentes) {
  const t0 = Date.now();
  await guardarConfig('MANTENIMIENTO', { hasta_ms: Date.now() + 90000, motivo: 'reinicio de datos' });
  const dataset = [...datasetOriginal(), ...registrosCanario().map((c) => ({ ...c, canario: true }))];
  const ids = new Set(dataset.map((d) => d.id_solicitud));
  const existentes = await escanearTodo(T.sol, { ProjectionExpression: 'id_solicitud, version' });
  const versiones = Object.fromEntries(existentes.map((e) => [e.id_solicitud, Number(e.version || 0)]));
  const sobrantes = existentes.filter((e) => !ids.has(e.id_solicitud));
  await lotes(T.sol, sobrantes.map((e) => ({ DeleteRequest: { Key: { id_solicitud: e.id_solicitud } } })));
  const items = [];
  for (const d of dataset) items.push(await sellar({ ...d, version: (versiones[d.id_solicitud] || 0) + 1 }, 'sistema', 'seed'));
  await lotes(T.sol, items.map((Item) => ({ PutRequest: { Item } })));
  const base = await guardarLineaBase(dataset);
  await guardarConfig('INCIDENTE_ACTIVO', { incidente_id: null, ultimo_ms: 0 });
  if (limpiarIncidentes) {
    const inc = await escanearTodo(T.inc, { ProjectionExpression: 'incidente_id' });
    await lotes(T.inc, inc.map((i) => ({ DeleteRequest: { Key: { incidente_id: i.incidente_id } } })));
  }
  return { cargados: items.length, eliminados_sobrantes: sobrantes.length, linea_base: base, duracion_ms: Date.now() - t0 };
}

// ------------------------------------------------------------------ Recuperacion
async function restaurarTodo(actor) {
  const v = await verificarIntegridad();
  if (v.error) throw new ErrorHttp(400, v.error);
  const ids = [...v.comprometidos.map((c) => c.id), ...v.eliminados, ...v.inyectados.map((c) => c.id), ...v.canarios.comprometidos];
  const t0 = Date.now();
  const resultados = [];
  for (const id of ids) resultados.push(await restaurarRegistro(id, actor, 'Restauracion masiva tras verificacion'));
  return { restaurados: resultados.filter((r) => r.accion !== 'sin_cambios').length, duracion_ms: Date.now() - t0, resultados };
}

async function rebobinar(incId, actor) {
  const eventos = await eventosDeIncidente(incId);
  if (!eventos.length) throw new ErrorHttp(404, 'Incidente sin eventos');
  const ids = [...new Set(eventos.map((e) => e.id_solicitud))];
  const t0 = Date.now();
  const resultados = [];
  for (const id of ids) resultados.push(await restaurarRegistro(id, actor, `Rebobinado del incidente ${incId}`));
  const n = resultados.filter((r) => r.accion !== 'sin_cambios').length;
  const inc = (await ddb.send(new GetCommand({ TableName: T.inc, Key: { incidente_id: incId } }))).Item;
  const mttr = inc?.inicio ? Date.now() - Date.parse(inc.inicio) : null;
  await sumarIncidente(incId, { reparados: n }, { estado: 'revertido', revertido: ahoraISO(), reparado_por: actor, ...(mttr ? { mttr_ms: mttr } : {}) });
  return { incidente: incId, registros: ids.length, restaurados: n, duracion_ms: Date.now() - t0, resultados };
}

// ------------------------------------------------------------------ Informe forense (Bedrock)
async function informe(incId) {
  const inc = (await ddb.send(new GetCommand({ TableName: T.inc, Key: { incidente_id: incId } }))).Item;
  if (!inc) throw new ErrorHttp(404, 'Incidente no encontrado');
  const eventos = await eventosDeIncidente(incId);
  const resumenEventos = eventos.slice(0, 80).map((e) => ({
    id: e.id_solicitud, tipo: e.tipo, hora: e.ts, reglas: e.reglas,
    pais: (e.old_image || e.new_image)?.pais, antes: e.old_image && negocio(e.old_image), despues: e.new_image && negocio(e.new_image),
  }));
  const datos = { incidente: { ...inc, ids: inc.ids ? [...inc.ids] : [] }, eventos: resumenEventos, verificacion_actual: await verificarIntegridad().then((v) => ({ estado: v.estado, integridad_pct: v.integridad_pct, raiz_coincide: v.raiz_coincide })) };
  const prompt = `Eres el "Elfo Forense" del Polo Norte. Redacta en espanol un informe de incidente de seguridad, claro para Papa Noel (no tecnico) pero preciso. Usa SOLO los datos JSON. Secciones con titulos markdown: 1) Resumen ejecutivo (3 lineas), 2) Cronologia, 3) Impacto: cuantos ninos/solicitudes y que paises, que tipo de dano (regalos cambiados, entregas retrocedidas, borrados, inyecciones), 4) Como se detecto (firma HMAC invalida, borrado fisico, canarios, reglas), 5) Respuesta y recuperacion (auto-reparacion o rebobinado, MTTD/MTTR si hay), 6) Verificacion de integridad, 7) Tres recomendaciones concretas. Maximo 350 palabras.\n\nDATOS:\n${JSON.stringify(datos)}`;
  let texto;
  let fuente;
  try {
    const { BedrockRuntimeClient, ConverseCommand } = await import('@aws-sdk/client-bedrock-runtime');
    const br = new BedrockRuntimeClient({});
    const r = await br.send(new ConverseCommand({
      modelId: process.env.BEDROCK_MODEL_ID,
      messages: [{ role: 'user', content: [{ text: prompt }] }],
      inferenceConfig: { maxTokens: 1200, temperature: 0.2 },
    }));
    texto = r.output.message.content.map((c) => c.text).join('');
    fuente = `Amazon Bedrock (${process.env.BEDROCK_MODEL_ID})`;
  } catch (e) {
    console.error('Bedrock', e);
    fuente = `Plantilla local (Bedrock no disponible: ${e.name})`;
    const paises = {};
    for (const ev of resumenEventos) if (ev.pais) paises[ev.pais] = (paises[ev.pais] || 0) + 1;
    texto = `## Resumen ejecutivo\nIncidente ${incId}: ${inc.eventos} cambios no autorizados (${inc.modificados} modificaciones, ${inc.eliminados} borrados, ${inc.inyectados} inyecciones). Estado: ${inc.estado}.\n\n## Impacto por pais\n${Object.entries(paises).map(([p, n]) => `- ${p}: ${n}`).join('\n')}\n\n## Deteccion\nFirma HMAC invalida / borrado fisico fuera de la app detectados por DynamoDB Streams.\n\n## Verificacion\nIntegridad actual: ${datos.verificacion_actual.integridad_pct}% (${datos.verificacion_actual.estado}).`;
  }
  await sumarIncidente(incId, {}, { informe: texto, informe_fuente: fuente, informe_generado: ahoraISO() });
  return { incidente: incId, fuente, informe: texto };
}

// ------------------------------------------------------------------ Router
export async function handler(event) {
  const metodo = event.requestContext?.http?.method;
  // Preflight CORS: la ruta ANY /{proxy+} tambien recibe OPTIONS
  if (metodo === 'OPTIONS') {
    return { statusCode: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET,POST,PUT,DELETE,OPTIONS', 'access-control-allow-headers': 'content-type,x-clave', 'access-control-max-age': '600' }, body: '' };
  }
  const ruta = (event.rawPath || '/').replace(/\/+$/, '') || '/';
  const p = ruta.split('/').filter(Boolean).map(decodeURIComponent);
  const r = rol(event);
  const actor = r === 'santa' ? 'santa' : r === 'elfo' ? 'elfo' : 'anonimo';
  let body = {};
  try { body = event.body ? JSON.parse(event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString() : event.body) : {}; } catch { return json(400, { error: 'JSON invalido' }); }

  try {
    const k = `${metodo} /${p[0] || ''}`;
    switch (k) {
      case 'GET /sesion': return json(200, { rol: r });
      case 'GET /catalogo': { const c = catalogo(); return json(200, { estados: ESTADOS, paises: c.paises, regalos: c.regalos, ciudadPais: c.ciudadPais, regaloEdad: c.regaloEdad }); }
      case 'GET /solicitudes':
        if (p[1] && p[2] === 'historial') return json(200, await historial(p[1]));
        if (p[1]) { const it = await obtener(p[1]); return it ? json(200, it) : json(404, { error: 'No existe' }); }
        return json(200, await listar());
      case 'POST /solicitudes': exigir(r, 'elfo', 'santa'); return json(201, await crear(body, r, actor));
      case 'PUT /solicitudes': exigir(r, 'elfo', 'santa'); return json(200, await actualizar(p[1], body, r, actor));
      case 'DELETE /solicitudes': exigir(r, 'elfo', 'santa'); return json(200, await borrarLogico(p[1], actor));
      case 'GET /verificar': return json(200, await verificarIntegridad());
      case 'GET /evidencias': return json(200, await evidenciaManifiesto());
      case 'POST /restaurar':
        exigir(r, 'santa');
        if (p[1] === 'todo') return json(200, await restaurarTodo(actor));
        return json(200, await restaurarRegistro(p[1], actor, 'Restauracion manual de Santa'));
      case 'GET /incidentes':
        if (p[1]) {
          const inc = (await ddb.send(new GetCommand({ TableName: T.inc, Key: { incidente_id: p[1] } }))).Item;
          if (!inc) return json(404, { error: 'No existe' });
          const eventos = await eventosDeIncidente(p[1]);
          return json(200, { ...inc, ids: inc.ids ? [...inc.ids] : [], eventos });
        } else {
          const inc = await escanearTodo(T.inc);
          return json(200, inc.map((i) => ({ ...i, ids: undefined, informe: undefined, afectados: i.ids ? i.ids.size : 0 })).sort((a, b) => b.incidente_id.localeCompare(a.incidente_id)));
        }
      case 'POST /incidentes':
        exigir(r, 'santa');
        if (p[2] === 'rebobinar') return json(200, await rebobinar(p[1], actor));
        if (p[2] === 'informe') return json(200, await informe(p[1]));
        break;
      case 'GET /config': return json(200, { autoreparacion: await autoreparacionActiva() });
      case 'PUT /config':
        exigir(r, 'santa');
        await guardarConfig('AUTOREPARACION', { activo: !!body.autoreparacion });
        return json(200, { autoreparacion: !!body.autoreparacion });
      case 'POST /admin':
        exigir(r, 'santa');
        if (p[1] === 'reiniciar') return json(200, await reiniciar(body.limpiar_incidentes !== false));
        if (p[1] === 'probar-alerta') { await alertar('[PRUEBA] Guardian del Polo Norte', 'Alerta de prueba: el canal SNS funciona.'); return json(200, { ok: true }); }
        break;
      default: break;
    }
    return json(404, { error: `Ruta no encontrada: ${metodo} ${ruta}` });
  } catch (e) {
    if (e instanceof ErrorHttp) return json(e.code, { error: e.message, ...(e.extra || {}) });
    if (e.name === 'ConditionalCheckFailedException') return json(409, { error: 'Conflicto de version: recargue' });
    console.error(e);
    return json(500, { error: e.message });
  }
}
