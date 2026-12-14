// Verificador programado (EventBridge Scheduler, cada 5 min): recalcula firmas y
// hashes contra el manifiesto inmutable y publica metricas en CloudWatch.
// Es la red de seguridad si alguien lograra desactivar el Guardian.
import { verificarIntegridad, metrica } from './lib/aws.mjs';

export async function handler() {
  const v = await verificarIntegridad();
  if (v.error) { console.warn(v.error); return v; }
  metrica('RegistrosComprometidos', v.registros_afectados + v.canarios.comprometidos.length);
  metrica('IntegridadPct', v.integridad_pct, 'Percent');
  console.log(JSON.stringify({ estado: v.estado, integridad_pct: v.integridad_pct, comprometidos: v.comprometidos.length, eliminados: v.eliminados.length, inyectados: v.inyectados.length, raiz_coincide: v.raiz_coincide }));
  return { estado: v.estado, integridad_pct: v.integridad_pct };
}
