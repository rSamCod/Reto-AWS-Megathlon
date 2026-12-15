/* Navidad en la Nube - frontend sin dependencias */
const API = (window.CONFIG && window.CONFIG.API_URL || '').replace(/\/$/, '');
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ms = (n) => (n == null ? '—' : n < 1000 ? `${n} ms` : `${(n / 1000).toFixed(1)} s`);
const hora = (iso) => (iso ? new Date(iso).toLocaleTimeString() : '—');

localStorage.removeItem('clave'); // versiones anteriores la dejaban guardada para siempre
const estado = { clave: sessionStorage.getItem('clave') || '', rol: 'publico', datos: [], catalogo: null, pagina: 0, filtrados: [] };

async function api(metodo, ruta, cuerpo) {
  const r = await fetch(API + ruta, {
    method: metodo,
    headers: { 'content-type': 'application/json', ...(estado.clave ? { 'x-clave': estado.clave } : {}) },
    body: cuerpo ? JSON.stringify(cuerpo) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && estado.clave) {
    estado.clave = ''; sessionStorage.removeItem('clave'); estado.rol = 'publico'; pintarRol();
    throw new Error('La clave no es válida. Vuelva a ingresarla.');
  }
  if (!r.ok) throw new Error((j.error || j.message || `HTTP ${r.status}`) + (j.reglas ? `: ${j.reglas.join(', ')}` : ''));
  return j;
}
// ------------------------------------------------------------------ Avisos
const MOV_REDUCIDO = matchMedia('(prefers-reduced-motion: reduce)').matches;
const TITULO_AVISO = { exito: 'Hecho', error: 'No se pudo completar', '': 'Aviso' };
const ICONO_AVISO = { exito: '✓', error: '!', '': 'i' };
function cerrarAviso(d) {
  if (!d || d.classList.contains('sale')) return;
  clearTimeout(d._t);
  if (MOV_REDUCIDO) { d.remove(); return; }
  d.classList.add('sale'); d.addEventListener('animationend', () => d.remove(), { once: true });
}
function aviso(txt, tipo = '', titulo) {
  const cont = $('#toast');
  const dur = tipo === 'error' ? 9000 : 6000;
  // El mismo mensaje repetido no apila tarjetas: suma un contador y reinicia la cuenta atrás
  const igual = [...cont.children].find((d) => d.dataset.txt === txt && !d.classList.contains('sale'));
  if (igual) {
    igual.dataset.n = Number(igual.dataset.n || 1) + 1;
    $('.veces', igual).textContent = `×${igual.dataset.n}`;
    const c = $('.cuenta', igual); c.style.animation = 'none'; void c.offsetWidth; c.style.animation = '';
    clearTimeout(igual._t); if (MOV_REDUCIDO) igual._t = setTimeout(() => cerrarAviso(igual), dur);
    return;
  }
  while (cont.children.length >= 3) { const v = cont.firstElementChild; v.remove(); }
  const d = document.createElement('div');
  d.className = `toast ${tipo}`; d.dataset.txt = txt;
  d.setAttribute('role', tipo === 'error' ? 'alert' : 'status');
  d.style.setProperty('--dur', `${dur}ms`);
  d.innerHTML = `<span class="ico" aria-hidden="true">${ICONO_AVISO[tipo] || 'i'}</span>
    <div><b>${esc(titulo || TITULO_AVISO[tipo] || 'Aviso')} <span class="veces"></span></b><p>${esc(txt)}</p></div>
    <button class="cerrar" aria-label="Cerrar aviso">×</button><i class="cuenta" aria-hidden="true"></i>`;
  $('.cerrar', d).onclick = () => cerrarAviso(d);
  $('.cuenta', d).addEventListener('animationend', () => cerrarAviso(d));
  if (MOV_REDUCIDO) d._t = setTimeout(() => cerrarAviso(d), dur);
  cont.appendChild(d);
}
async function conBoton(btn, fn) {
  btn.disabled = true;
  try { return await fn(); } catch (e) { aviso(e.message, 'error'); } finally { btn.disabled = false; }
}

// ------------------------------------------------------------------ Sesion
function pintarRol() {
  const r = $('#rol');
  r.textContent = { santa: '🎅 Santa (admin)', elfo: '🧝 Elfo (operador)', publico: 'Público (solo lectura)' }[estado.rol] || 'Público (solo lectura)';
  r.className = `insignia ${estado.rol}`;
  $('#btnClave').textContent = estado.clave ? 'Cambiar clave' : 'Ingresar clave';
}
async function cargarSesion() {
  try { estado.rol = (await api('GET', '/sesion')).rol; } catch (e) { estado.rol = 'publico'; if (estado.clave === '') aviso(e.message, 'error', 'Clave rechazada'); }
  pintarRol();
}
$('#btnClave').onclick = () => {
  abrirDialogo(`<h3>Ingresar clave</h3><p class="ayuda">Elfo: puede crear y editar solicitudes. Santa: además restaura, rebobina incidentes y lanza el simulador.</p>
    <label for="inClave" class="ayuda">Clave de acceso</label>
    <input id="inClave" type="password" style="width:100%;margin-top:6px" autocomplete="off">
    <p class="ayuda">La clave solo se guarda mientras esta pestaña esté abierta.</p>
    <div class="pie">${estado.clave ? '<button id="salirClave" value="cancel" class="sec izq">Cerrar sesión</button>' : ''}<button value="cancel" class="sec">Cancelar</button><button id="okClave" value="ok">Entrar</button></div>`);
  $('#okClave').onclick = async () => {
    estado.clave = $('#inClave').value.trim(); sessionStorage.setItem('clave', estado.clave);
    pintarRol();
  await cargarSesion();
  vigilar();
    if (estado.rol !== 'publico') aviso(`Sesión iniciada como ${estado.rol === 'santa' ? 'Santa' : 'Elfo'}`, 'exito');
  };
  const s = $('#salirClave');
  if (s) s.onclick = () => { estado.clave = ''; sessionStorage.removeItem('clave'); estado.rol = 'publico'; pintarRol(); aviso('Sesión cerrada', 'exito'); };
};

// ------------------------------------------------------------------ Pestanas
$$('#pestanas button').forEach((b) => b.onclick = () => irA(b.dataset.vista));
function irA(v) {
  $$('#pestanas button').forEach((x) => x.classList.toggle('activa', x.dataset.vista === v));
  $$('.vista').forEach((x) => x.classList.toggle('activa', x.id === `v-${v}`));
  const slot = $(`#v-${v} .slot-arbol`); if (slot) FX.montar(slot);
  $('#elfoFlota').hidden = v !== 'seguridad';
  document.body.classList.toggle('con-elfo', v === 'seguridad');
  if (v !== 'seguridad') abrirElfo(false);
  if (v === 'seguridad') { cargarIncidentes(); cargarConfig(); cargarDatos(); }
  if (v === 'integridad') cargarEvidencia();
  if (v === 'panel' || v === 'solicitudes') cargarDatos();
}

// ------------------------------------------------------------------ Datos y panel
async function cargarDatos() {
  try {
    // Una sola peticion (un solo scan en el servidor); si la API aun no tiene /tablero, se usa la forma anterior
    let datos, v;
    if (!estado.sinTablero) {
      try { ({ solicitudes: datos, verificacion: v } = await api('GET', '/tablero')); } catch { estado.sinTablero = true; }
    }
    if (!datos) [datos, v] = await Promise.all([api('GET', '/solicitudes'), api('GET', '/verificar').catch(() => null)]);
    estado.datos = datos; estado.verif = v;
    pintarPanel(); filtrar(); pintarCielo();
  } catch (e) { aviso(`No se pudo cargar: ${e.message}`, 'error'); }
}
function barras(el, conteo, orden) {
  const max = Math.max(...Object.values(conteo), 1);
  const filas = orden ? orden.filter((k) => conteo[k]).map((k) => [k, conteo[k]]) : Object.entries(conteo).sort((a, b) => b[1] - a[1]);
  el.innerHTML = filas.map(([k, n], i) =>
    `<div class="fila"><span>${esc(k)}</span><div class="riel"><div class="b" style="width:${(n / max) * 100}%;animation-delay:${i * 40}ms"></div></div><span>${n}</span></div>`).join('');
}
// El cielo y el árbol reflejan el estado real de los datos
let enAlerta = false;
function pintarCielo() {
  const v = estado.verif;
  const r = FX.datos(estado.datos, v && v.canarios);
  const problema = r.rojas || r.apagadas || r.estrella !== 'ok' || (v && v.estado !== 'INTEGRO');
  const txt = problema
    ? `${r.encendidas} de ${r.total} luces encendidas: ${r.rojas} alteradas, ${r.apagadas} apagadas${r.estrella !== 'ok' ? ', estrella de canarios tocada' : ''}${v && v.inyectados && v.inyectados.length ? `, ${v.inyectados.length} solicitud intrusa` : ''}.`
    : `${r.encendidas} de ${r.total} luces encendidas. Integridad ${v ? v.integridad_pct : 100} % y hash raíz igual al manifiesto.`;
  ['#salud', '#salud2'].forEach((s) => { $(s).textContent = txt; });
  $('#cinta').textContent = problema ? 'El Grinch anda suelto: hay solicitudes alteradas o borradas. El Guardián ya registró el incidente.' : '';
  FX.alerta(problema);
  if (enAlerta && !problema) { FX.celebrar(); aviso('Todas las luces encendidas otra vez: integridad restablecida', 'exito'); }
  enAlerta = !!problema;
}
function pintarPanel() {
  const d = estado.datos;
  const malos = d.filter((x) => !x.firma_valida).length;
  const porEstado = {}; const porPais = {};
  d.forEach((x) => { porEstado[x.estado_entrega] = (porEstado[x.estado_entrega] || 0) + 1; porPais[x.pais] = (porPais[x.pais] || 0) + 1; });
  const ninos = d.length;
  const regalos = d.reduce((a, x) => a + Number(x.cantidad || 0), 0);
  $('#kpis').innerHTML = [
    ['Solicitudes activas', ninos, ''],
    ['Regalos a entregar', regalos, ''],
    ['Entregados', porEstado['Entregado'] || 0, ''],
    ['Con firma inválida', malos, malos ? 'mal' : 'bien'],
    ['Integridad (firmas)', `${d.length ? Number((((d.length - malos) / d.length) * 100).toFixed(1)) : 0} %`, malos ? 'mal' : 'bien'],
  ].map(([t, v, c]) => `<div class="${c}"><dt>${t}</dt><dd>${v}</dd></div>`).join('');
  $('#graf-estado').classList.add('pasos');
  barras($('#graf-estado'), porEstado, estado.catalogo && estado.catalogo.estados); barras($('#graf-pais'), porPais);
}

// ------------------------------------------------------------------ Tabla
async function cargarCatalogo() {
  estado.catalogo = await api('GET', '/catalogo');
  $('#f-pais').innerHTML += estado.catalogo.paises.map((p) => `<option>${esc(p)}</option>`).join('');
  $('#f-estado').innerHTML += estado.catalogo.estados.map((p) => `<option>${esc(p)}</option>`).join('');
}
['#f-texto', '#f-pais', '#f-estado', '#f-compro'].forEach((s) => $(s).addEventListener('input', () => { estado.pagina = 0; filtrar(); }));
function filtrar() {
  const t = $('#f-texto').value.toLowerCase(); const p = $('#f-pais').value; const e = $('#f-estado').value; const c = $('#f-compro').checked;
  estado.filtrados = estado.datos.filter((x) => (!p || x.pais === p) && (!e || x.estado_entrega === e) && (!c || !x.firma_valida) &&
    (!t || `${x.id_solicitud} ${x.nombre} ${x.apellido} ${x.ciudad} ${x.regalo}`.toLowerCase().includes(t)));
  pintarTabla();
}
function pintarTabla() {
  const N = 50; const total = estado.filtrados.length; const pags = Math.max(1, Math.ceil(total / N));
  estado.pagina = Math.min(estado.pagina, pags - 1);
  const filas = estado.filtrados.slice(estado.pagina * N, (estado.pagina + 1) * N);
  $('#tabla tbody').innerHTML = filas.map((x) => `<tr class="${x.firma_valida ? '' : 'malo'}">
    <td>${esc(x.id_solicitud)}</td><td>${esc(x.nombre)} ${esc(x.apellido)}</td><td>${esc(x.edad)}</td>
    <td>${esc(x.pais)} / ${esc(x.ciudad)}</td><td>${esc(x.regalo)}</td><td>${esc(x.cantidad)}</td><td>${esc(x.fecha_solicitud)}</td>
    <td><span class="est ${esc(String(x.estado_entrega).split(' ')[0])}">${esc(x.estado_entrega)}</span></td>
    <td class="${x.firma_valida ? 'firma-ok' : 'firma-mal'}">${x.firma_valida ? 'Válida' : 'Alterada'}</td>
    <td><button class="mini sec" data-ed="${esc(x.id_solicitud)}">Editar</button> <button class="mini sec" data-hi="${esc(x.id_solicitud)}">Historial</button> <button class="mini peligro" data-bo="${esc(x.id_solicitud)}">Eliminar</button></td></tr>`).join('')
    || '<tr><td colspan="10" class="ayuda">Sin resultados para estos filtros.</td></tr>';
  $('#pInfo').textContent = `Página ${estado.pagina + 1} de ${pags}, ${total} solicitudes`;
}
$('#pAnt').onclick = () => { estado.pagina = Math.max(0, estado.pagina - 1); pintarTabla(); };
$('#pSig').onclick = () => { estado.pagina++; pintarTabla(); };
$('#tabla').onclick = (ev) => {
  const b = ev.target.closest('button'); if (!b) return;
  if (b.dataset.ed) editar(estado.datos.find((x) => x.id_solicitud === b.dataset.ed));
  if (b.dataset.hi) verHistorial(b.dataset.hi);
  if (b.dataset.bo) borrar(b.dataset.bo);
};
$('#btnNueva').onclick = () => editar(null);

function abrirDialogo(html) { $('#dlgForm').innerHTML = html; $('#dlg').showModal(); }

function editar(x) {
  const c = estado.catalogo; const v = x || { estado_entrega: 'Pendiente', cantidad: 1, fecha_solicitud: new Date().toISOString().slice(0, 10) };
  const sel = (n, ops) => `<select name="${n}">${ops.map((o) => `<option ${String(v[n]) === String(o) ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
  const ciudades = Object.keys(c.ciudadPais).sort();
  abrirDialogo(`<h3>${x ? `Editar ${esc(x.id_solicitud)}` : 'Nueva solicitud'}</h3>
    <div class="campos">
      <label>Nombre<input name="nombre" value="${esc(v.nombre)}" required></label>
      <label>Apellido<input name="apellido" value="${esc(v.apellido)}" required></label>
      <label>Edad<input name="edad" type="number" min="1" max="17" value="${esc(v.edad)}" required></label>
      <label>País${sel('pais', c.paises)}</label>
      <label>Ciudad${sel('ciudad', ciudades)}</label>
      <label>Regalo${sel('regalo', c.regalos)}</label>
      <label>Cantidad${sel('cantidad', [1, 2, 3])}</label>
      <label>Estado de entrega${sel('estado_entrega', c.estados)}</label>
    </div>
    <p class="ayuda">La API valida las reglas (ciudad del país, cantidad 1-3, los elfos solo avanzan estados) y firma el cambio con HMAC.</p>
    <div class="pie"><button value="cancel" class="sec">Cancelar</button><button id="okEd" value="ok">Guardar</button></div>`);
  $('#okEd').onclick = async (ev) => {
    ev.preventDefault();
    const f = Object.fromEntries(new FormData($('#dlgForm')));
    f.edad = Number(f.edad); f.cantidad = Number(f.cantidad);
    try {
      if (x) await api('PUT', `/solicitudes/${x.id_solicitud}`, { ...f, version: x.version });
      else { const r = await api('POST', '/solicitudes', f); aviso(`Creada ${r.id_solicitud}`, 'exito'); }
      $('#dlg').close(); aviso('Guardado y firmado', 'exito'); cargarDatos();
    } catch (e) { aviso(e.message, 'error'); }
  };
}
async function borrar(id) {
  if (!confirm(`¿Eliminar la solicitud ${id}? Es un borrado lógico firmado: podrá restaurarse.`)) return;
  try { await api('DELETE', `/solicitudes/${id}`); aviso(`${id} eliminada (borrado lógico)`, 'exito'); cargarDatos(); } catch (e) { aviso(e.message, 'error'); }
}
async function verHistorial(id) {
  const h = await api('GET', `/solicitudes/${id}/historial`);
  abrirDialogo(`<h3>Historial de ${esc(id)}</h3>
    <p>Cadena de auditoría: ${h.cadena_integra ? '<b class="okc">✅ íntegra</b>' : '<b class="malc">❌ manipulada</b>'} · ${h.entradas.length} eventos</p>
    <div class="tabla-cont" style="max-height:50vh"><table><thead><tr><th>Hora</th><th>Evento</th><th>Actor</th><th>Legítimo</th><th>Cambios</th><th>Eslabón</th></tr></thead><tbody>
    ${h.entradas.map((e) => `<tr class="${e.legitimo ? '' : 'malo'}"><td>${hora(e.ts)}</td><td>${esc(e.tipo)}</td><td>${esc(e.actor)}</td><td>${e.legitimo ? '✅' : '❌ ' + esc((e.reglas || []).join(', '))}</td><td class="diff">${diffTxt(e.old_image, e.new_image)}</td><td class="hash">${esc((e.entry_hash || '').slice(0, 10))}… ${e.eslabon_valido ? '🔗' : '⛓️‍💥'}</td></tr>`).join('')}
    </tbody></table></div>
    ${estado.rol === 'santa' ? `<div class="pie"><button id="btnRest1" class="ok">Restaurar último estado legítimo</button><button value="cancel" class="sec">Cerrar</button></div>` : '<div class="pie"><button value="cancel" class="sec">Cerrar</button></div>'}`);
  const b = $('#btnRest1');
  if (b) b.onclick = async (ev) => { ev.preventDefault(); const r = await api('POST', `/restaurar/${id}`); aviso(`${id}: ${r.accion}`, 'exito'); $('#dlg').close(); cargarDatos(); };
}
const CAMPOS_VIS = ['nombre', 'apellido', 'edad', 'pais', 'ciudad', 'regalo', 'cantidad', 'estado_entrega'];
function diffTxt(a, b) {
  if (!a && b) return '<ins>alta</ins>';
  if (a && !b) return '<del>borrado</del>';
  if (!a || !b) return '';
  const c = CAMPOS_VIS.filter((k) => String(a[k]) !== String(b[k])).map((k) => `${k}: <del>${esc(a[k])}</del> → <ins>${esc(b[k])}</ins>`);
  if (!c.length && b.eliminado && !a.eliminado) return '<del>borrado lógico</del>';
  return c.join('<br>') || '<span class="ayuda">sin cambios de negocio</span>';
}

// ------------------------------------------------------------------ Centro anti-Grinch
const PASOS = ['ataque', 'stream', 'guardian', 'alerta', 'repara', 'verifica'];
function flujo(hasta, activo) {
  $$('#flujo li').forEach((d) => {
    const i = PASOS.indexOf(d.dataset.paso);
    d.classList.toggle('hecho', i < hasta); d.classList.toggle('on', i === activo);
  });
}
const espera = (t) => new Promise((ok) => setTimeout(ok, t));
function term(txt, clase) {
  const t = $('#terminal');
  if (t.textContent === 'Esperando ataque…') t.textContent = '';
  const s = document.createElement('div'); if (clase) s.className = clase; s.textContent = txt;
  t.appendChild(s); t.scrollTop = t.scrollHeight;
}
$$('[data-ataque]').forEach((b) => b.onclick = () => conBoton(b, () => atacar(b.dataset.ataque)));
async function atacar(tipo) {
  if (estado.rol !== 'santa') throw new Error('Ingrese la clave de Santa para usar el simulador');
  $('#terminal').textContent = '';
  flujo(0, 0);
  term(`$ # Simulador del Grinch: "${tipo}" → Lambda GrinchFunction (rol IAM sin acceso a la clave de firma)`, 'c');
  const r = await api('POST', `/grinch/${tipo}`);
  FX.golpear(r.acciones.map((a) => a.id)); FX.alerta(true); enAlerta = true;
  $('#cinta').textContent = 'El Grinch anda suelto: hay solicitudes alteradas o borradas. El Guardián ya registró el incidente.';
  r.acciones.forEach((a) => { term(`# ${a.id}: ${a.descripcion}${a.antes !== undefined ? ` (${a.antes} → ${a.despues})` : ''}`, 'c'); term(a.comando); });
  term(`# ${r.total} escrituras en ${ms(r.duracion_ms)}. ${r.como}`, 'c');
  flujo(1, 1); await espera(700);
  flujo(2, 2);
  // Esperar a que el Guardian procese y abra/actualice el incidente
  let inc = null;
  for (let i = 0; i < 20; i++) {
    await espera(1500);
    const lista = await api('GET', '/incidentes');
    inc = lista[0];
    if (inc && Date.parse(inc.fin || inc.detectado) > Date.now() - 60000 && inc.eventos >= Math.min(r.total, 1)) break;
  }
  flujo(3, 3); await cargarIncidentes();
  if (inc) { vistos.set(inc.incidente_id, inc); alertaGuardian({ inc }); }
  if (inc) term(`# 🛡️ Guardián: incidente ${inc.incidente_id} · ${inc.eventos} eventos · detectado en ${ms(inc.mttd_ms)} · estado ${inc.estado}`, 'c');
  await espera(800);
  if (inc && inc.estado === 'autorreparado') {
    flujo(4, 4); term(`# 🔁 Auto-reparación: ${inc.reparados} registros restaurados desde la auditoría (MTTR ${ms(inc.mttr_ms)})`, 'c');
    await cargarDatos(); await espera(800); flujo(5, 5);
    const v = await api('GET', '/verificar');
    term(`# ✅ Verificación: ${v.estado} · integridad ${v.integridad_pct}% · raíz SHA-256 ${v.raiz_coincide ? 'COINCIDE' : 'difiere'} con el manifiesto`, 'c');
    flujo(6, -1);
    const fin = (await api('GET', '/incidentes').catch(() => [])).find((x) => x.incidente_id === inc.incidente_id);
    if (fin) { vistos.set(fin.incidente_id, fin); alertaGuardian({ inc: fin }); }
  } else {
    flujo(4, 4); term('# Auto-reparación desactivada: revise el incidente y pulse "Rebobinar incidente".', 'c');
    cargarDatos();
  }
}
async function cargarConfig() {
  try {
    const c = await api('GET', '/config');
    $('#autorep').checked = c.autoreparacion;
    $('#autorep-txt').textContent = c.autoreparacion ? 'El Guardián revierte solo cada cambio no autorizado en segundos.' : 'Modo forense: el Guardián detecta y alerta; un humano decide y rebobina.';
  } catch { /* noop */ }
}
$('#autorep').onchange = async (e) => {
  try { await api('PUT', '/config', { autoreparacion: e.target.checked }); aviso(`Auto-reparación ${e.target.checked ? 'activada' : 'desactivada'}`, 'exito'); } catch (er) { aviso(er.message, 'error'); e.target.checked = !e.target.checked; }
  cargarConfig();
};
$('#btnRefInc').onclick = () => cargarIncidentes();
async function cargarIncidentes() {
  const l = await api('GET', '/incidentes').catch(() => []);
  $('#incidentes').innerHTML = l.length ? l.slice(0, 8).map((i) => `<div class="inc ${esc(i.severidad)}">
    <div class="cab"><b>${esc(i.incidente_id)}</b><span><span class="sev ${esc(i.severidad)}">${esc(i.severidad)}</span> <span class="estinc ${esc(i.estado)}">${esc(i.estado)}</span></span></div>
    <div class="cifras"><span><b>${i.eventos}</b> eventos</span><span><b>${i.modificados || 0}</b> modificados</span><span><b>${i.eliminados || 0}</b> eliminados</span><span><b>${i.inyectados || 0}</b> inyectados</span><span><b>${i.canarios || 0}</b> canarios</span><span><b>${i.afectados}</b> registros</span></div>
    <div class="cifras"><span>Inicio <b>${hora(i.inicio)}</b></span><span>Detección (MTTD) <b>${ms(i.mttd_ms)}</b></span><span>Recuperación (MTTR) <b>${ms(i.mttr_ms)}</b></span><span>Reparados <b>${i.reparados || 0}</b></span></div>
    <div class="acciones" style="margin:6px 0 0"><button class="mini sec" data-ver="${esc(i.incidente_id)}">Ver eventos</button>
    <button class="mini ok" data-reb="${esc(i.incidente_id)}">Rebobinar incidente</button>
    <button class="mini" data-inf="${esc(i.incidente_id)}">Redactar informe con Bedrock</button></div></div>`).join('')
    : '<p class="ayuda">Sin incidentes. El Guardián está vigilando cada cambio de DynamoDB.</p>';
}
$('#incidentes').onclick = (ev) => {
  const b = ev.target.closest('button'); if (!b) return;
  if (b.dataset.ver) conBoton(b, () => verIncidente(b.dataset.ver));
  if (b.dataset.reb) conBoton(b, () => rebobinar(b.dataset.reb));
  if (b.dataset.inf) conBoton(b, () => informe(b.dataset.inf));
};
async function verIncidente(id) {
  const i = await api('GET', `/incidentes/${id}`);
  $('#detalleInc').innerHTML = `<h4>Eventos de ${esc(id)}</h4><div class="tabla-cont" style="max-height:340px"><table><thead><tr><th>Hora</th><th>ID</th><th>Evento</th><th>Reglas violadas</th><th>Cambio</th></tr></thead><tbody>
    ${i.eventos.map((e) => `<tr><td>${hora(e.ts)}</td><td>${esc(e.id_solicitud)}</td><td>${esc(e.tipo)}</td><td>${esc((e.reglas || []).join(', '))}</td><td class="diff">${diffTxt(e.old_image, e.new_image)}</td></tr>`).join('')}
    </tbody></table></div>${i.informe ? `<h4>Informe (${esc(i.informe_fuente)})</h4><div class="informe">${md(i.informe)}</div>` : ''}`;
}
async function rebobinar(id) {
  if (estado.rol !== 'santa') throw new Error('Requiere la clave de Santa');
  flujo(4, 4);
  const r = await api('POST', `/incidentes/${id}/rebobinar`);
  term(`$ # Rebobinar ${id}: ${r.restaurados} de ${r.registros} registros restaurados al último estado legítimo en ${ms(r.duracion_ms)}`, 'c');
  r.resultados.filter((x) => x.accion !== 'sin_cambios').slice(0, 40).forEach((x) => term(`  ${x.id}: ${x.accion} (fuente: ${x.fuente || 'auditoría'})`));
  flujo(5, 5);
  const v = await api('GET', '/verificar');
  term(`# ✅ Verificación: ${v.estado} · integridad ${v.integridad_pct}% · raíz SHA-256 ${v.raiz_coincide ? 'COINCIDE' : 'difiere'} con el manifiesto`, 'c');
  flujo(6, -1);
  aviso(`Incidente ${id} rebobinado: ${r.restaurados} registros`, 'exito');
  cargarIncidentes(); cargarDatos();
}
// Markdown mínimo y seguro para el informe: se escapa todo primero y luego se da formato
function md(txt) {
  const linea = (l) => esc(l).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`(.+?)`/g, '<code>$1</code>');
  const out = []; let lista = false, tabla = [];
  const cerrar = () => {
    if (lista) { out.push('</ul>'); lista = false; }
    if (tabla.length) {
      const filas = tabla.filter((f) => !/^\|?\s*:?-{2,}/.test(f)).map((f) => f.replace(/^\||\|$/g, '').split('|').map((c) => c.trim()));
      out.push(`<table class="md"><thead><tr>${filas[0].map((c) => `<th>${linea(c)}</th>`).join('')}</tr></thead><tbody>${filas.slice(1).map((f) => `<tr>${f.map((c) => `<td>${linea(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`);
      tabla = [];
    }
  };
  for (const l of String(txt).split('\n')) {
    if (/^\s*\|/.test(l)) { if (lista) { out.push('</ul>'); lista = false; } tabla.push(l.trim()); continue; }
    if (tabla.length) cerrar();
    if (/^\s*(-{3,}|\*{3,})\s*$/.test(l)) { cerrar(); out.push('<hr>'); continue; }
    const cita = l.match(/^\s*>\s?(.*)/);
    if (cita) { cerrar(); out.push(`<blockquote>${linea(cita[1])}</blockquote>`); continue; }
    const h = l.match(/^(#{1,4})\s+(.*)/);
    if (h) { cerrar(); out.push(`<h${h[1].length === 1 ? 3 : 4}>${linea(h[2])}</h${h[1].length === 1 ? 3 : 4}>`); continue; }
    const li = l.match(/^\s*(?:[-*]|\d+[.)])\s+(.*)/);
    if (li) { if (!lista) { out.push('<ul>'); lista = true; } out.push(`<li>${linea(li[1])}</li>`); continue; }
    cerrar();
    if (l.trim()) out.push(`<p>${linea(l)}</p>`);
  }
  cerrar();
  return out.join('');
}
// ------------------------------------------------------------------ Elfo Forense (agente Bedrock con herramientas)
const elfo = { conversacion: [], ocupado: false };
const NOMBRE_MODELO = (m) => (/sonnet-4-6/.test(m) ? 'Claude Sonnet 4.6' : /haiku-4-5/.test(m) ? 'Claude Haiku 4.5' : m || 'Bedrock');
const PISTAS_ELFO = ['Leyendo la auditoría encadenada…', 'Consultando DynamoDB…', 'Comparando con la línea base de S3…', 'Cruzando firmas HMAC…', 'Atando cabos…'];
// IDs citados por el agente: los de solicitud abren su historial
const enlazarIds = (html) => html.replace(/\b(NAV-\d{4})\b/g, '<button type="button" class="id-cita" data-hi="$1">$1</button>');
function burbujaElfo(html, clase = '') {
  const d = document.createElement('div');
  d.className = `elfo-msg ${clase}`;
  d.innerHTML = html;
  $('#elfo-chat').append(d);
  const chat = $('#elfo-chat'); chat.scrollTo({ top: chat.scrollHeight, behavior: MOV_REDUCIDO ? 'auto' : 'smooth' });
  return d;
}
async function preguntarElfo(pregunta) {
  pregunta = String(pregunta || '').trim();
  if (!pregunta || elfo.ocupado) return;
  if (estado.rol === 'publico') { aviso('Ingrese la clave de Elfo o de Santa para consultar al Elfo Forense', 'error'); return; }
  elfo.ocupado = true; $('#elfo-btn').disabled = true; $('#elfo-q').value = '';
  const sug = $('#elfo-sug'); if (sug) sug.remove();
  burbujaElfo(`<p>${esc(pregunta)}</p>`, 'yo');
  const espera = burbujaElfo('<div class="pensando"><span></span><span></span><span></span><em>El elfo está investigando…</em></div>', 'agente');
  let k = 0;
  const giro = setInterval(() => { const em = espera.querySelector('em'); if (em) em.textContent = PISTAS_ELFO[k++ % PISTAS_ELFO.length]; }, 2200);
  try {
    const r = await api('POST', '/agente', { pregunta, conversacion: elfo.conversacion.slice(-6) });
    const pasos = r.pasos.length ? `<ol class="elfo-pasos">${r.pasos.map((p) => `<li class="${p.ok ? '' : 'falla'}"><span>${esc(p.etiqueta)}</span><small>${p.ms} ms</small></li>`).join('')}</ol>` : '';
    const prop = r.propuesta && r.propuesta.ids.length
      ? `<div class="elfo-prop"><p><b>Propuesta:</b> restaurar ${r.propuesta.ids.length} registro(s) a su último estado legítimo: ${r.propuesta.ids.map((i) => `<code>${esc(i)}</code>`).join(' ')}</p>${estado.rol === 'santa' ? `<button type="button" class="ok mini" data-aprobar="${esc(r.propuesta.ids.join(','))}">Aprobar y restaurar</button>` : '<small>Solo Santa puede aprobarla.</small>'}</div>`
      : '';
    espera.innerHTML = `${pasos}<div class="informe">${enlazarIds(md(r.respuesta))}</div>${prop}<p class="elfo-meta">${esc(NOMBRE_MODELO(r.modelo))} en Amazon Bedrock. ${r.pasos.length} consultas en ${r.vueltas} rondas, ${(r.ms / 1000).toFixed(1)} s.</p>`;
    elfo.conversacion.push({ rol: 'user', texto: pregunta.slice(0, 600) }, { rol: 'assistant', texto: String(r.respuesta).slice(0, 900) });
  } catch (e) {
    espera.innerHTML = `<p class="elfo-error">No pude terminar la investigación: ${esc(e.message)}. Prueba con una pregunta más concreta.</p>`;
  } finally {
    clearInterval(giro); elfo.ocupado = false; $('#elfo-btn').disabled = false;
  }
}
function abrirElfo(abrir) {
  const p = $('#elfo-panel'); const b = $('#elfo-abrir');
  if (!p || p.hidden === !abrir) return;
  p.hidden = !abrir; b.setAttribute('aria-expanded', String(abrir)); b.classList.toggle('abierto', abrir);
  if (abrir) { b.classList.add('visto'); setTimeout(() => $('#elfo-q').focus(), 50); } else if (document.activeElement && p.contains(document.activeElement)) b.focus();
}
$('#elfo-abrir').onclick = () => abrirElfo($('#elfo-panel').hidden);
$('#elfo-cerrar').onclick = () => abrirElfo(false);
$('#elfo-panel').addEventListener('keydown', (ev) => { if (ev.key === 'Escape') abrirElfo(false); });
$('#elfo-form').onsubmit = (ev) => { ev.preventDefault(); preguntarElfo($('#elfo-q').value); };
$('#elfo-q').onkeydown = (ev) => { if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); preguntarElfo($('#elfo-q').value); } };
$('#elfo-chat').onclick = (ev) => {
  const b = ev.target.closest('button'); if (!b) return;
  if (b.closest('#elfo-sug')) { preguntarElfo(b.textContent); return; }
  if (b.dataset.hi) verHistorial(b.dataset.hi);
  if (b.dataset.aprobar) conBoton(b, async () => {
    if (estado.rol !== 'santa') throw new Error('Requiere la clave de Santa');
    const ids = b.dataset.aprobar.split(',');
    const res = await Promise.all(ids.map((id) => api('POST', `/restaurar/${encodeURIComponent(id)}`)));
    const hechos = res.filter((x) => x.accion !== 'sin_cambios').length;
    b.replaceWith(Object.assign(document.createElement('p'), { className: 'elfo-ok', textContent: `Santa aprobó: ${hechos} registro(s) restaurados y firmados de nuevo.` }));
    aviso(`${hechos} registro(s) restaurados`, 'exito'); cargarDatos(); cargarIncidentes();
  });
};

async function informe(id) {
  if (estado.rol !== 'santa') throw new Error('Requiere la clave de Santa');
  aviso('El elfo forense está redactando el informe con Amazon Bedrock…');
  const r = await api('POST', `/incidentes/${id}/informe`);
  $('#detalleInc').innerHTML = `<h4>Informe forense de ${esc(id)}, redactado por ${esc(r.fuente)}</h4><div class="informe">${md(r.informe)}</div>`;
}

// ------------------------------------------------------------------ Integridad
$('#btnVerificar').onclick = (e) => conBoton(e.target, verificar);
async function verificar() {
  const v = await api('GET', '/verificar');
  const ok = v.estado === 'INTEGRO';
  $('#resVerif').innerHTML = `<section class="hoja">
    <div class="estado-v"><span class="grande ${ok ? 'okc' : 'malc'}">${ok ? 'Íntegro' : 'Comprometido'}</span><span class="ayuda">Integridad ${v.integridad_pct} %</span></div>
    <dl class="libro">
      <div class="bien"><dt>Idénticos al original</dt><dd>${v.integros_original}</dd></div>
      <div><dt>Cambios legítimos firmados</dt><dd>${v.modificados_legitimos}</dd></div>
      <div><dt>Creados por la app</dt><dd>${v.creados_legitimos}</dd></div>
      <div class="${v.comprometidos.length ? 'mal' : 'bien'}"><dt>Alterados</dt><dd>${v.comprometidos.length}</dd></div>
      <div class="${v.eliminados.length ? 'mal' : 'bien'}"><dt>Eliminados</dt><dd>${v.eliminados.length}</dd></div>
      <div class="${v.inyectados.length ? 'mal' : 'bien'}"><dt>Inyectados</dt><dd>${v.inyectados.length}</dd></div>
      <div class="${v.canarios.comprometidos.length ? 'mal' : 'bien'}"><dt>Canarios intactos</dt><dd>${v.canarios.intactos}/${v.canarios.total}</dd></div>
    </dl>
    <p>Hash raíz del manifiesto (S3 Object Lock):<br><span class="hash">${esc(v.raiz_manifiesto)}</span></p>
    <p>Hash raíz recalculado ahora sobre los ${v.total_original} registros originales:<br><span class="hash">${esc(v.raiz_actual)}</span></p>
    <p class="grande ${v.raiz_coincide ? 'okc' : 'malc'}">${v.raiz_coincide ? 'Coinciden: los datos son idénticos a la línea base' : `≠ No coinciden${v.registros_afectados ? ` · ${v.registros_afectados} registros afectados` : ''}${v.modificados_legitimos ? ` · ${v.modificados_legitimos} cambios legítimos posteriores a la línea base` : ''}`}</p>
    ${v.comprometidos.length + v.eliminados.length + v.inyectados.length ? `<p class="ayuda">Afectados: ${esc([...v.comprometidos.map((c) => c.id), ...v.eliminados, ...v.inyectados.map((c) => c.id)].slice(0, 60).join(', '))}</p>` : ''}
    <p class="ayuda">Verificado ${esc(new Date(v.verificado).toLocaleString())}. El mismo cálculo se ejecuta solo cada 5 minutos (EventBridge Scheduler) y publica la métrica en CloudWatch.</p></section>`;
  estado.verif = v; if (estado.datos.length) pintarCielo();
}
$('#btnRestTodo').onclick = (e) => conBoton(e.target, async () => {
  if (estado.rol !== 'santa') throw new Error('Requiere la clave de Santa');
  const r = await api('POST', '/restaurar/todo');
  aviso(`${r.restaurados} registros restaurados en ${ms(r.duracion_ms)}`, 'exito');
  await cargarDatos(); await verificar();
});
$('#btnReiniciar').onclick = (e) => conBoton(e.target, async () => {
  if (!confirm('Reinicia los 1000 registros al dataset original (firmados), regenera la línea base y limpia los incidentes. La auditoría se conserva. ¿Continuar?')) return;
  const r = await api('POST', '/admin/reiniciar', { limpiar_incidentes: true });
  aviso(`Cargados ${r.cargados} registros en ${ms(r.duracion_ms)}. Raíz: ${r.linea_base.raiz.slice(0, 16)}…`, 'exito');
  cargarDatos(); cargarEvidencia();
});
$('#btnAlerta').onclick = (e) => conBoton(e.target, async () => {
  if (estado.rol !== 'santa') throw new Error('Requiere la clave de Santa');
  await api('POST', '/admin/probar-alerta');
  alertaGuardian({ prueba: true });
});

// ------------------------------------------------------------------ Alerta del Guardián
const CAMPANA = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg>';
const ESCUDO = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/></svg>';
// Guirnalda: la misma metáfora del árbol y del correo. Cada luz es una solicitud firmada;
// en un ataque algunas parpadean y se apagan, al repararse se encienden una tras otra.
const COLORES_LUZ = ['#F2B544', '#C93446', '#17785F', '#2E6CAD'];
function guirnalda(tipo, afectados = 0) {
  const n = 13; const caida = [3, 9, 14, 17, 18, 17, 14, 9, 3];
  const apagadas = new Set();
  if (tipo === 'ataque') { const k = Math.max(2, Math.min(n - 4, Math.ceil(afectados / 4))); for (let j = 0; j < k; j++) apagadas.add(Math.min(n - 1, Math.round(((j + 0.5) * n) / k))); }
  if (tipo === 'critico') for (let i = 1; i < n; i += 2) apagadas.add(i);
  let luces = '';
  for (let i = 0; i < n; i++) {
    const c = tipo === 'critico' ? '#C93446' : COLORES_LUZ[i % COLORES_LUZ.length];
    luces += `<i class="${apagadas.has(i) ? 'off' : ''}" style="--i:${i};--c:${c};--h:${caida[Math.round((i / (n - 1)) * (caida.length - 1))]}px"></i>`;
  }
  return `<div class="guirnalda" aria-hidden="true">${luces}</div>`;
}
let alertaActual = null; let alertaTimer = 0;
function cerrarAlerta() {
  const a = $('#alertaG'); clearTimeout(alertaTimer); alertaActual = null;
  if (a.hidden) return;
  if (MOV_REDUCIDO) { a.hidden = true; return; }
  a.classList.add('sale'); a.addEventListener('animationend', () => { a.hidden = true; a.classList.remove('sale'); }, { once: true });
}
function alertaGuardian({ inc, prueba }) {
  const a = $('#alertaG');
  const mismo = alertaActual && inc && alertaActual === inc.incidente_id && !a.hidden;
  const reparado = inc && ['autorreparado', 'revertido'].includes(inc.estado);
  const critico = !prueba && !reparado && inc.severidad === 'critica';
  a.className = `alerta-g${prueba ? ' prueba' : reparado ? ' reparado' : critico ? ' critico' : ''}`;
  const num = (n, t) => (n ? `<li><b>${n}</b>${t}</li>` : '');
  let titulo, meta, que, numeros = '', botones = '';
  if (prueba) {
    titulo = 'Alerta de prueba del Guardián';
    meta = `Simulacro enviado a las ${new Date().toLocaleTimeString()}`;
    que = 'Santa recibe en unos segundos una carta del Guardián con el mismo aviso. Así se verá cuando el Grinch lo intente de verdad.';
  } else {
    titulo = reparado ? 'Las luces volvieron a encenderse' : critico ? 'Alguien tocó un regalo señuelo' : 'El Grinch metió la mano en la lista';
    meta = `${inc.incidente_id} · detectado ${hora(inc.detectado || inc.inicio)}${inc.mttd_ms != null ? ` en ${ms(inc.mttd_ms)}` : ''}`;
    que = reparado
      ? `El Guardián devolvió ${inc.reparados || 0} registros a su último estado legítimo${inc.mttr_ms ? ` en ${ms(inc.mttr_ms)}` : ''}. Santa ya tiene la carta con el detalle.`
      : 'Hay solicitudes alteradas o borradas sin la firma de ningún elfo. Santa ya tiene la carta; puede rebobinar el incidente para encender de nuevo esas luces.';
    numeros = `<ul class="numeros">${num(inc.modificados, 'modificadas')}${num(inc.eliminados, 'borradas')}${num(inc.inyectados, 'intrusas')}${num(inc.canarios, 'señuelos')}${num(inc.afectados, 'registros')}</ul>`;
    botones = `<button class="sec mini" data-a="ver">Ver incidente</button>${!reparado && estado.rol === 'santa' ? '<button class="ok mini" data-a="reb">Rebobinar incidente</button>' : ''}`;
  }
  a.innerHTML = `${guirnalda(prueba ? 'prueba' : reparado ? 'reparado' : critico ? 'critico' : 'ataque', inc?.afectados || inc?.eventos || 0)}<div class="dentro"><div class="campana">${reparado ? ESCUDO : CAMPANA}</div><div>
    <h3 id="alertaG-titulo">${esc(titulo)}</h3><p class="meta">${esc(meta)}</p><p class="que">${esc(que)}</p>${numeros}
    <div class="botones">${botones}<button class="sec mini" data-a="cerrar">Cerrar</button></div></div></div>`;
  if (!mismo) { a.hidden = false; a.style.animation = 'none'; void a.offsetWidth; a.style.animation = ''; }
  alertaActual = inc ? inc.incidente_id : 'prueba';
  clearTimeout(alertaTimer);
  if (prueba || reparado) alertaTimer = setTimeout(cerrarAlerta, prueba ? 9000 : 14000);
  a.onclick = (ev) => {
    const b = ev.target.closest('button'); if (!b) return;
    if (b.dataset.a === 'cerrar') cerrarAlerta();
    if (b.dataset.a === 'ver') { irA('seguridad'); verIncidente(inc.incidente_id); cerrarAlerta(); }
    if (b.dataset.a === 'reb') { irA('seguridad'); conBoton(b, () => rebobinar(inc.incidente_id)).then(cerrarAlerta); }
  };
}
addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#alertaG').hidden) cerrarAlerta(); });

// Vigía: cada pocos segundos mira si hay incidentes nuevos (también los de un ataque por la AWS CLI)
const vistos = new Map(); let vigiaListo = false;
async function vigilar() {
  if (document.hidden) return;
  const l = await api('GET', '/incidentes').catch(() => null);
  if (!l) return;
  let cambio = false;
  for (const i of l) {
    const prev = vistos.get(i.incidente_id);
    if (vigiaListo && (!prev || prev.estado !== i.estado || prev.eventos !== i.eventos)) {
      cambio = true;
      // Avisa si el incidente es nuevo, si recibió más eventos (el Grinch volvió) o si acaba de repararse
      if (!prev || alertaActual === i.incidente_id || (i.eventos || 0) > (prev.eventos || 0) || (prev.estado !== i.estado && i.estado === 'autorreparado')) alertaGuardian({ inc: i });
    }
    vistos.set(i.incidente_id, i);
  }
  vigiaListo = true;
  if (cambio) { cargarDatos(); if ($('#v-seguridad').classList.contains('activa')) cargarIncidentes(); }
}
setInterval(vigilar, 6000);
async function cargarEvidencia() {
  try {
    const e = await api('GET', '/evidencias');
    $('#evidencia').innerHTML = e.error ? `<p class="ayuda">Aún no hay manifiesto (${esc(e.error)}). Reinicie los datos.</p>` :
      `<p>s3://${esc(e.bucket)}/${esc(e.clave)}</p><p>Versión: <span class="hash">${esc(e.version)}</span></p>
       <div class="cifras"><span>Bloqueo <b>${esc(e.modo_bloqueo || '—')}</b></span><span>Retenido hasta <b>${esc(e.retenido_hasta ? new Date(e.retenido_hasta).toLocaleString() : '—')}</b></span><span>Escrito <b>${esc(new Date(e.modificado).toLocaleString())}</b></span></div>
       <p class="ayuda">Con Object Lock, ni el Grinch con credenciales de administrador puede borrar ni sobrescribir esta versión durante la retención (en producción: modo COMPLIANCE).</p>`;
  } catch (er) { $('#evidencia').textContent = er.message; }
}

// ------------------------------------------------------------------ Inicio
(async () => {
  if (!API) { aviso('Falta config.js con API_URL', 'error'); return; }
  FX.montar($('#v-panel .slot-arbol'));
  await cargarSesion();
  await cargarCatalogo().catch((e) => aviso(e.message, 'error'));
  cargarDatos();
})();
