// Correo de alerta del Guardián: una "carta desde el Polo Norte" para Santa.
// HTML compatible con clientes de correo (tablas y estilos en línea, sin JS ni CSS externo)
// y versión de texto plano. Lógica pura: se prueba sin AWS.
//
// La guirnalda de luces de la cabecera repite la metáfora de la web: cada luz es una
// solicitud firmada. Si el Grinch ataca, algunas se apagan; si el Guardián repara,
// todas vuelven a encenderse.

const C = {
  nieve: '#EEF4F9', hielo: '#FFFFFF', escarcha: '#DCE5EE', tinta: '#182B3D', tinta2: '#4E6377', tinta3: '#7A8DA0',
  pino: '#17785F', pinoClaro: '#E4F3EE', arandano: '#C93446', arandanoClaro: '#FCEDEF', oro: '#E9A92E', oroClaro: '#FDF4DF',
  cielo: '#2E6CAD', cieloClaro: '#EAF2FB', cable: '#2F5D4A',
};
const LUCES = ['#E9A92E', '#C93446', '#17785F', '#2E6CAD', '#E9A92E', '#C93446', '#17785F'];
const SERIF = "Georgia,'Times New Roman',serif";
const SANS = "'Segoe UI',Helvetica,Arial,sans-serif";
const MONO = "Consolas,'Courier New',monospace";

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const seg = (ms) => (ms == null ? null : ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`);
const fecha = (d) => {
  try { return new Date(d).toLocaleString('es-EC', { timeZone: 'America/Guayaquil', dateStyle: 'long', timeStyle: 'medium' }); } catch { return new Date(d).toISOString(); }
};

const VARIANTES = {
  ataque: {
    fondo: C.arandanoClaro, acento: C.arandano, etiqueta: 'Ataque en curso',
    titulo: 'El Grinch metió la mano en la lista',
    asunto: (d) => `🎄 Alerta del Guardián: ${d.total} cambio(s) no autorizados · ${d.incidente}`,
    asuntoSns: (d) => `[ALERTA] Posible sabotaje del Grinch - ${d.incidente}`,
    intro: (d) => `Esta noche alguien cambió ${d.total === 1 ? 'una solicitud' : `${d.total} solicitudes`} sin pasar por el taller: las escrituras no traen la firma de ningún elfo. La auto-reparación está desactivada, así que esas luces siguen apagadas hasta que las rebobines.`,
    paso: 'Entra como Santa, abre el incidente y pulsa <b>Rebobinar incidente</b>. Cada registro vuelve a su último estado firmado.',
  },
  reparado: {
    fondo: C.pinoClaro, acento: C.pino, etiqueta: 'Reparado',
    titulo: 'Las luces volvieron a encenderse',
    asunto: (d) => `✨ Ataque detectado y reparado: ${d.reparados} registro(s) · ${d.incidente}`,
    asuntoSns: (d) => `[ALERTA] Sabotaje del Grinch reparado - ${d.incidente}`,
    intro: (d) => `El Grinch alteró ${d.total === 1 ? 'una solicitud' : `${d.total} solicitudes`} directamente en la base de datos. El Guardián lo notó${d.mttd ? ` en ${d.mttd}` : ''} y devolvió ${d.reparados === 1 ? 'el registro' : `los ${d.reparados} registros`} a su último estado legítimo. No tienes que hacer nada.`,
    paso: 'Si quieres el detalle para el informe, abre el incidente: ahí está la auditoría encadenada y el informe forense.',
  },
  critico: {
    fondo: '#FBE3E7', acento: '#A3182C', etiqueta: 'Crítico',
    titulo: 'Alguien tocó un regalo señuelo',
    asunto: (d) => `🚨 CRÍTICO: tocaron un registro señuelo · ${d.incidente}`,
    asuntoSns: (d) => `[CRITICO] Registro canario tocado - ${d.incidente}`,
    intro: (d) => `Los registros señuelo no los usa nadie del taller. Si uno cambió, alguien está explorando la base de datos con credenciales robadas. ${d.auto ? `El Guardián ya restauró ${d.reparados} registro(s), pero conviene revisar quién tiene acceso.` : 'La auto-reparación está desactivada: rebobina el incidente y revisa quién tiene acceso.'}`,
    paso: 'Revisa el incidente, rota las credenciales que puedan estar expuestas y genera el informe forense.',
  },
  prueba: {
    fondo: C.cieloClaro, acento: C.cielo, etiqueta: 'Simulacro',
    titulo: 'Simulacro del Guardián',
    asunto: () => '🔔 Simulacro: el Guardián del Polo Norte está de guardia',
    asuntoSns: () => '[PRUEBA] Guardian del Polo Norte',
    intro: () => 'Esto es una prueba: nadie ha tocado la lista. Si te llegó este correo, el canal de alertas funciona y así te avisaremos cuando el Grinch lo intente de verdad.',
    paso: 'No hace falta hacer nada. Las cifras de abajo son de ejemplo.',
  },
};

/** Guirnalda de luces colgantes. `apagadas` = índices de luces apagadas. */
function guirnalda(n, apagadas, variante) {
  const caida = [2, 8, 13, 16, 17, 16, 13, 8, 2]; // largo del cable de cada luz: forma de guirnalda
  let celdas = '';
  for (let i = 0; i < n; i++) {
    const largo = caida[Math.round((i / (n - 1)) * (caida.length - 1))];
    const off = apagadas.has(i);
    const color = variante === 'critico' && !off ? C.arandano : LUCES[i % LUCES.length];
    const foco = off
      ? `background:${C.hielo};border:2px dashed #B9C7D3;width:10px;height:15px;`
      : `background:${color};border:2px solid ${color};width:10px;height:15px;box-shadow:0 0 12px ${color};`;
    celdas += `<td align="center" valign="top" style="padding:0;">
      <div style="width:2px;height:${largo}px;background:${C.cable};margin:0 auto;line-height:0;font-size:0;">&nbsp;</div>
      <div style="width:7px;height:5px;background:#8B9AA7;margin:0 auto;border-radius:2px 2px 0 0;line-height:0;font-size:0;">&nbsp;</div>
      <div style="${foco}margin:0 auto;border-radius:50% 50% 50% 50% / 58% 58% 42% 42%;line-height:0;font-size:0;">&nbsp;</div>
    </td>`;
  }
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-top:3px solid ${C.cable};"><tr>${celdas}</tr></table>`;
}

/** Elige qué luces se apagan: proporcional al daño y repartidas a lo largo del cable. */
function lucesApagadas(n, variante, total) {
  const s = new Set();
  if (variante === 'ataque') {
    const k = Math.max(2, Math.min(n - 4, Math.ceil(total / 4)));
    for (let j = 0; j < k; j++) s.add(Math.min(n - 1, Math.round(((j + 0.5) * n) / k)));
  }
  if (variante === 'critico') for (let i = 1; i < n; i += 2) s.add(i);
  return s;
}

function etiquetaRegalo(numero, texto, acento) {
  return `<td valign="top" style="padding:0 6px 10px 0;">
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border:1.5px dashed ${acento};border-radius:12px;background:${C.hielo};"><tr>
      <td style="padding:10px 14px 9px;">
        <div style="font:700 24px/1.1 ${SERIF};color:${C.tinta};">${esc(numero)}</div>
        <div style="font:400 12.5px/1.3 ${SANS};color:${C.tinta2};padding-top:3px;">${esc(texto)}</div>
      </td></tr></table>
  </td>`;
}

const QUE = { REMOVE: 'Borrada', INSERT: 'Intrusa', MODIFY: 'Alterada' };
const REGLA = {
  firma_invalida: 'sin firma de elfo', borrado_fisico_fuera_de_la_app: 'borrada fuera del taller', registro_inyectado: 'no estaba en la lista',
  canario_tocado: 'registro señuelo', cantidad_fuera_de_rango: 'cantidad imposible', edad_fuera_de_rango: 'edad imposible',
  regalo_desconocido: 'regalo inventado', regalo_incompatible_con_edad: 'regalo no apto para la edad', pais_desconocido: 'país inventado',
  ciudad_no_pertenece_al_pais: 'ciudad de otro país', estado_invalido: 'estado de entrega inválido', retroceso_de_estado: 'estado de entrega hacia atrás',
  entregado_modificado: 'cambiada tras la entrega', cambio_de_identidad: 'cambio de destinatario', fecha_alterada: 'fecha alterada',
  fecha_invalida: 'fecha inválida', nombre_vacio: 'nombre vacío', texto_invalido: 'texto no permitido', repeticion_de_firma_antigua: 'firma reutilizada',
};
// Las reglas que solo repiten el tipo de cambio (borrada, intrusa) no se muestran dos veces
const OBVIAS = new Set(['borrado_fisico_fuera_de_la_app', 'registro_inyectado']);
const reglasVisibles = (e) => (e.reglas || []).filter((r) => !OBVIAS.has(r));
const regla = (r) => REGLA[r] || String(r).replace(/_/g, ' ');
const ACCION = { detectado: 'Pendiente', reparado: 'Restaurada', recreado: 'Recreada', inyectado_eliminado: 'Retirada', sin_cambios: 'Sin cambios' };

/**
 * Arma el correo.
 * @param {object} d { variante: ataque|reparado|critico|prueba, incidente, total, modificados, eliminados,
 *                     inyectados, canarios, reparados, auto, mttd_ms, mttr_ms, detectado, eventos:[{id,tipo,reglas,accion}], web }
 * @returns {{asunto, asuntoSns, html, texto}}
 */
export function correoAlerta(entrada) {
  const d = { total: 0, modificados: 0, eliminados: 0, inyectados: 0, canarios: 0, reparados: 0, eventos: [], ...entrada };
  d.mttd = seg(d.mttd_ms);
  const v = VARIANTES[d.variante] || VARIANTES.ataque;
  const n = 15;
  const luces = guirnalda(n, lucesApagadas(n, d.variante, d.total), d.variante);

  const etiquetas = [
    d.modificados && [d.modificados, 'alteradas'],
    d.eliminados && [d.eliminados, 'borradas'],
    d.inyectados && [d.inyectados, 'intrusas'],
    d.canarios && [d.canarios, 'señuelos tocados'],
    d.reparados && [d.reparados, 'restauradas'],
    d.mttd && [d.mttd, 'en detectarlo'],
    d.mttr_ms && [seg(d.mttr_ms), 'en repararlo'],
  ].filter(Boolean);
  const filasEtiquetas = etiquetas.length
    ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:18px 0 4px;"><tr>${etiquetas.map(([a, b]) => etiquetaRegalo(a, b, v.acento)).join('')}</tr></table>`
    : '';

  const eventos = d.eventos.slice(0, 8);
  const tabla = eventos.length ? `
    <div style="font:700 13px/1.4 ${SANS};color:${C.tinta2};margin:18px 0 8px;">Lo que vio el Guardián${d.total > eventos.length ? ` (primeros ${eventos.length} de ${d.total})` : ''}</div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid ${C.escarcha};border-radius:12px;border-collapse:separate;overflow:hidden;">
      ${eventos.map((e, i) => `<tr style="background:${i % 2 ? C.nieve : C.hielo};">
        <td style="padding:8px 12px;font:600 13px/1.3 ${MONO};color:${C.tinta};white-space:nowrap;">${esc(e.id)}</td>
        <td style="padding:8px 6px;font:400 13px/1.3 ${SANS};color:${C.tinta2};">${esc(QUE[e.tipo] || e.tipo)}${reglasVisibles(e).length ? `<span style="color:${C.tinta3};"> · ${esc(reglasVisibles(e).slice(0, 2).map(regla).join(', '))}</span>` : ''}</td>
        <td align="right" style="padding:8px 12px;font:700 12px/1.3 ${SANS};white-space:nowrap;color:${e.accion === 'detectado' ? C.arandano : C.pino};">${esc(ACCION[e.accion] || e.accion)}</td>
      </tr>`).join('')}
    </table>` : '';

  const boton = d.web ? `
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0 6px;"><tr>
      <td style="border-radius:999px;background:${C.pino};">
        <a href="${esc(d.web)}" style="display:inline-block;padding:12px 24px;font:700 15px/1 ${SANS};color:#FFFFFF;text-decoration:none;border-radius:999px;">Abrir el Centro anti-Grinch</a>
      </td></tr></table>` : '';

  const cuando = fecha(d.detectado || Date.now());
  const preheader = `${v.titulo}. ${d.incidente ? `Incidente ${d.incidente}.` : ''}`;

  const html = `<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(v.titulo)}</title></head>
<body style="margin:0;padding:0;background:${C.nieve};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${esc(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${C.nieve};"><tr><td align="center" style="padding:28px 12px 36px;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;background:${C.hielo};border-radius:20px;border:1px solid ${C.escarcha};overflow:hidden;">
    <tr><td style="background:${v.fondo};padding:18px 18px 22px;">
      <div style="padding:0 8px;">${luces}</div>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:22px;"><tr>
        <td style="font:600 13px/1.4 ${SANS};color:${C.tinta2};padding-left:6px;">🎄 Taller del Polo Norte</td>
        <td align="right" style="padding-right:6px;"><span style="display:inline-block;padding:4px 12px;border-radius:999px;background:${C.hielo};border:1px solid ${v.acento};font:700 12px/1.4 ${SANS};color:${v.acento};">${esc(v.etiqueta)}</span></td>
      </tr></table>
      <h1 style="margin:14px 6px 0;font:600 30px/1.15 ${SERIF};color:${C.tinta};letter-spacing:-0.3px;">${esc(v.titulo)}</h1>
      ${d.incidente ? `<div style="margin:8px 6px 0;font:400 13.5px/1.4 ${SANS};color:${C.tinta2};">Incidente <span style="font-family:${MONO};color:${C.tinta};">${esc(d.incidente)}</span> · ${esc(cuando)}</div>` : `<div style="margin:8px 6px 0;font:400 13.5px/1.4 ${SANS};color:${C.tinta2};">${esc(cuando)}</div>`}
    </td></tr>
    <tr><td style="padding:24px 24px 8px;">
      <p style="margin:0 0 10px;font:italic 400 18px/1.4 ${SERIF};color:${C.tinta};">Querido Santa:</p>
      <p style="margin:0;font:400 15.5px/1.65 ${SANS};color:${C.tinta2};">${esc(v.intro(d))}</p>
      ${filasEtiquetas}
      ${tabla}
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:20px;"><tr>
        <td style="border-left:3px solid ${C.oro};background:${C.oroClaro};border-radius:0 10px 10px 0;padding:12px 14px;font:400 14.5px/1.55 ${SANS};color:${C.tinta};">
          <b style="color:${C.tinta};">Qué hacer ahora.</b> ${v.paso}
        </td></tr></table>
      ${boton}
      <p style="margin:22px 0 4px;font:italic 400 16px/1.4 ${SERIF};color:${C.tinta};">Con cariño y vigilancia,<br>el Guardián del Polo Norte</p>
    </td></tr>
    <tr><td align="center" style="padding:14px 24px 22px;">
      <div style="font:400 18px/1 ${SANS};color:#B5CBE0;letter-spacing:10px;">❄ ❅ ❆ ❅ ❄</div>
      <p style="margin:12px 0 0;font:400 12px/1.5 ${SANS};color:${C.tinta3};">Aviso automático de AWS Lambda (DynamoDB Streams) enviado con Amazon SES.<br>Cada cambio sin firma de un elfo queda en la auditoría encadenada.</p>
    </td></tr>
  </table>
</td></tr></table>
</body></html>`;

  const texto = [
    `${v.titulo.toUpperCase()}`,
    d.incidente ? `Incidente: ${d.incidente} (${cuando})` : cuando,
    '',
    'Querido Santa:',
    v.intro(d),
    '',
    etiquetas.map(([a, b]) => `- ${a} ${b}`).join('\n'),
    eventos.length ? `\nLo que vio el Guardián:\n${eventos.map((e) => `- ${e.id} [${QUE[e.tipo] || e.tipo}] ${reglasVisibles(e).map(regla).join(', ')} -> ${ACCION[e.accion] || e.accion}`).join('\n')}` : '',
    '',
    `Qué hacer ahora: ${v.paso.replace(/<[^>]+>/g, '')}`,
    d.web ? `Centro anti-Grinch: ${d.web}` : '',
    '',
    '-- El Guardián del Polo Norte',
  ].filter((l) => l !== null).join('\n');

  return { asunto: v.asunto(d), asuntoSns: v.asuntoSns(d), html, texto };
}

/** Datos de ejemplo para el simulacro ("Probar alerta"). */
export function datosPrueba(web) {
  return {
    variante: 'prueba', incidente: null, total: 3, modificados: 2, eliminados: 1, mttd_ms: 950,
    detectado: new Date().toISOString(), web,
    eventos: [
      { id: 'NAV-0042', tipo: 'MODIFY', reglas: ['firma_invalida'], accion: 'reparado' },
      { id: 'NAV-0317', tipo: 'MODIFY', reglas: ['firma_invalida', 'cantidad_fuera_de_rango'], accion: 'reparado' },
      { id: 'NAV-0588', tipo: 'REMOVE', reglas: ['borrado_fisico_fuera_de_la_app'], accion: 'recreado' },
    ],
  };
}
