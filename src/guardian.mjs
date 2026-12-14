// Guardian: consume DynamoDB Streams. Ve TODA escritura sobre la tabla
// (app, consola, CLI, SDK) y la clasifica, audita, alerta y, si la
// auto-reparacion esta activa, restaura el ultimo estado legitimo.
import { unmarshall } from '@aws-sdk/util-dynamodb';
import { clasificar, negocio } from './lib/puro.mjs';
import {
  secreto, leerConfig, autoreparacionActiva, registrarAuditoria, restaurarRegistro,
  incidenteActivo, sumarIncidente, alertar, metrica,
} from './lib/aws.mjs';

export async function handler(event) {
  const s = await secreto();
  const auto = await autoreparacionActiva();
  const mant = await leerConfig('MANTENIMIENTO');
  const enMantenimiento = !!mant && Date.now() < Number(mant.hasta_ms);

  let incidente = null;
  let incidenteNuevo = false;
  let canarioTocado = false;
  let maliciosos = 0;
  let reparados = 0;
  const detalle = [];

  for (const rec of event.Records) {
    const tipo = rec.eventName;
    const nuevo = rec.dynamodb.NewImage ? unmarshall(rec.dynamodb.NewImage) : null;
    const viejo = rec.dynamodb.OldImage ? unmarshall(rec.dynamodb.OldImage) : null;
    const id = (nuevo || viejo).id_solicitud;
    const eventoMs = Math.round(Number(rec.dynamodb.ApproximateCreationDateTime) * 1000) || Date.now();
    const ts = new Date(eventoMs).toISOString();
    const sk = `${ts}#${String(rec.dynamodb.SequenceNumber).padStart(40, '0')}`;

    const c = clasificar(tipo, viejo, nuevo, s, { enMantenimiento });

    if (!c.legitimo) {
      if (!incidente) {
        const r = await incidenteActivo(eventoMs);
        incidente = r.id;
        incidenteNuevo = incidenteNuevo || r.nuevo;
      }
      maliciosos++;
      if (c.canario) canarioTocado = true;
    }

    try {
      await registrarAuditoria({
        id_solicitud: id, sk, ts, tipo, actor: c.actor, legitimo: c.legitimo,
        sospechoso: !!c.sospechoso, motivo: c.motivo, reglas: c.reglas, severidad: c.severidad,
        incidente_id: c.legitimo ? undefined : incidente,
        old_image: viejo || undefined, new_image: nuevo || undefined,
        detectado: new Date().toISOString(),
      });
    } catch (e) {
      if (e.name !== 'ConditionalCheckFailedException') throw e; // reintento del stream: ya auditado
    }

    if (!c.legitimo) {
      const campos = { eventos: 1 };
      if (tipo === 'REMOVE') campos.eliminados = 1;
      else if (c.reglas.includes('registro_inyectado')) campos.inyectados = 1;
      else campos.modificados = 1;
      if (c.canario) campos.canarios = 1;
      const extra = c.canario ? { severidad: 'critica' } : {};
      await sumarIncidente(incidente, { ...campos, ids: new Set([id]) }, extra);

      let accion = 'detectado';
      if (auto) {
        const r = await restaurarRegistro(id, 'guardian', `Auto-reparacion del incidente ${incidente}`);
        if (r.accion !== 'sin_cambios') {
          reparados++;
          accion = r.accion;
          await sumarIncidente(incidente, { reparados: 1 }, { estado: 'autorreparado', mttr_ms: Date.now() - eventoMs, reparado_por: 'guardian' });
        }
      }
      detalle.push(`- ${id} [${tipo}] ${c.reglas.join(', ')} -> ${accion}`);
      console.log(JSON.stringify({ evento: 'MALICIOSO', id, tipo, reglas: c.reglas, accion, incidente, antes: viejo && negocio(viejo), despues: nuevo && negocio(nuevo) }));
    }
  }

  if (maliciosos) metrica('EventosMaliciosos', maliciosos);
  if (reparados) metrica('EventosReparados', reparados);

  if (incidente && (incidenteNuevo || canarioTocado)) {
    const asunto = canarioTocado
      ? `[CRITICO] Registro canario tocado - ${incidente}`
      : `[ALERTA] Posible sabotaje del Grinch - ${incidente}`;
    const cuerpo = [
      `El Guardian del Polo Norte detecto ${maliciosos} cambio(s) no autorizado(s) en las solicitudes.`,
      `Incidente: ${incidente}`,
      `Auto-reparacion: ${auto ? `ACTIVA (${reparados} registro(s) restaurados automaticamente)` : 'DESACTIVADA - use "Rebobinar incidente" en la consola de seguridad'}`,
      canarioTocado ? 'ATENCION: se toco un registro canario (senuelo). Alguien esta explorando la base de datos.' : '',
      '',
      'Primeros eventos:',
      ...detalle.slice(0, 15),
    ].filter((x) => x !== null).join('\n');
    await alertar(asunto, cuerpo);
  }
  return { procesados: event.Records.length, maliciosos, reparados, incidente };
}
