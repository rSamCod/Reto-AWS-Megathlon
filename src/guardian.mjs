// Guardian: consume DynamoDB Streams. Ve TODA escritura sobre la tabla
// (app, consola, CLI, SDK) y la clasifica, audita, alerta y, si la
// auto-reparacion esta activa, restaura el ultimo estado legitimo.
//
// Rendimiento: los registros del lote se agrupan por id_solicitud. Cada grupo se
// procesa EN ORDEN (la cadena de hashes de la auditoria es por registro y Streams
// garantiza el orden por clave), pero los grupos distintos corren en paralelo.
// Los contadores del incidente se acumulan y se escriben una sola vez por lote.
import { unmarshall } from '@aws-sdk/util-dynamodb';
import { clasificar, negocio } from './lib/puro.mjs';
import {
  secreto, leerConfig, autoreparacionActiva, registrarAuditoria, restaurarRegistro,
  incidenteActivo, sumarIncidente, alertar, metrica, enParalelo,
} from './lib/aws.mjs';

const PARALELO = 10;

export async function handler(event) {
  const inicioMs = Date.now();
  const [s, auto, mant] = await Promise.all([secreto(), autoreparacionActiva(), leerConfig('MANTENIMIENTO')]);
  const enMantenimiento = !!mant && Date.now() < Number(mant.hasta_ms);

  // 1) Clasificacion (logica pura, sin red)
  const eventos = event.Records.map((rec, i) => {
    const tipo = rec.eventName;
    const nuevo = rec.dynamodb.NewImage ? unmarshall(rec.dynamodb.NewImage) : null;
    const viejo = rec.dynamodb.OldImage ? unmarshall(rec.dynamodb.OldImage) : null;
    const id = (nuevo || viejo).id_solicitud;
    const eventoMs = Math.round(Number(rec.dynamodb.ApproximateCreationDateTime) * 1000) || Date.now();
    const ts = new Date(eventoMs).toISOString();
    const sk = `${ts}#${String(rec.dynamodb.SequenceNumber).padStart(40, '0')}`;
    return { i, tipo, nuevo, viejo, id, eventoMs, ts, sk, c: clasificar(tipo, viejo, nuevo, s, { enMantenimiento }) };
  });

  // 2) Un solo incidente para todo el lote (se abre con la hora del primer evento malicioso)
  const malos = eventos.filter((e) => !e.c.legitimo);
  let incidente = null;
  let incidenteNuevo = false;
  if (malos.length) {
    const r = await incidenteActivo(Math.min(...malos.map((e) => e.eventoMs)));
    incidente = r.id;
    incidenteNuevo = r.nuevo;
  }

  // 3) Auditoria + reparacion: en orden dentro de cada registro, en paralelo entre registros
  const grupos = new Map();
  for (const e of eventos) {
    if (!grupos.has(e.id)) grupos.set(e.id, []);
    grupos.get(e.id).push(e);
  }
  const totales = { eventos: 0, modificados: 0, eliminados: 0, inyectados: 0, canarios: 0 };
  const ids = new Set();
  const detalle = [];
  let reparados = 0;

  await enParalelo([...grupos.values()], PARALELO, async (lista) => {
    for (const { i, tipo, nuevo, viejo, id, eventoMs, ts, sk, c } of lista) {
      try {
        await registrarAuditoria({
          id_solicitud: id, sk, ts, tipo, actor: c.actor, legitimo: c.legitimo,
          sospechoso: !!c.sospechoso, motivo: c.motivo, reglas: c.reglas, severidad: c.severidad,
          incidente_id: c.legitimo ? undefined : incidente,
          old_image: viejo || undefined, new_image: nuevo || undefined,
          detectado: new Date().toISOString(),
        });
      } catch (err) {
        if (err.name !== 'ConditionalCheckFailedException') throw err; // reintento del stream: ya auditado
      }
      if (c.legitimo) continue;

      totales.eventos++;
      if (tipo === 'REMOVE') totales.eliminados++;
      else if (c.reglas.includes('registro_inyectado')) totales.inyectados++;
      else totales.modificados++;
      if (c.canario) totales.canarios++;
      ids.add(id);

      let accion = 'detectado';
      if (auto) {
        const r = await restaurarRegistro(id, 'guardian', `Auto-reparacion del incidente ${incidente}`);
        if (r.accion !== 'sin_cambios') {
          reparados++;
          accion = r.accion;
        }
      }
      detalle.push({ i, id, tipo, reglas: c.reglas, accion });
      console.log(JSON.stringify({ evento: 'MALICIOSO', id, tipo, reglas: c.reglas, accion, incidente, antes: viejo && negocio(viejo), despues: nuevo && negocio(nuevo), ms_desde_evento: Date.now() - eventoMs }));
    }
  });

  // 4) Una sola escritura del incidente con los totales del lote
  const canarioTocado = totales.canarios > 0;
  if (incidente) {
    const campos = Object.fromEntries(Object.entries(totales).filter(([, v]) => v > 0));
    if (ids.size) campos.ids = ids;
    if (reparados) campos.reparados = reparados;
    const extra = {};
    if (canarioTocado) extra.severidad = 'critica';
    if (reparados) Object.assign(extra, { estado: 'autorreparado', mttr_ms: Date.now() - Math.min(...malos.map((e) => e.eventoMs)), reparado_por: 'guardian' });
    await sumarIncidente(incidente, campos, extra);
  }

  if (malos.length) metrica('EventosMaliciosos', malos.length);
  if (reparados) metrica('EventosReparados', reparados);

  if (incidente && (incidenteNuevo || canarioTocado)) {
    const primero = Math.min(...malos.map((e) => e.eventoMs));
    const canal = await alertar({
      variante: canarioTocado ? 'critico' : reparados ? 'reparado' : 'ataque',
      incidente, auto, reparados, total: malos.length, ...totales,
      detectado: new Date(inicioMs).toISOString(),
      mttd_ms: Math.max(0, inicioMs - primero),
      mttr_ms: reparados ? Date.now() - primero : null,
      eventos: detalle.sort((a, b) => a.i - b.i).slice(0, 8),
    });
    console.log(JSON.stringify({ evento: 'ALERTA_ENVIADA', incidente, canal }));
  }
  return { procesados: event.Records.length, maliciosos: malos.length, reparados, incidente };
}
