/* Efectos visuales: nieve, aurora y árbol de integridad.
   Cada luz del árbol es una solicitud real (NAV-0001 arriba, NAV-1000 en la base);
   la estrella son los 3 registros canario. El color de cada luz sale del dato:
   firma válida = encendida, firma inválida = roja, borrada = apagada. */
(() => {
  const reducido = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const DPR = Math.min(window.devicePixelRatio || 1, 2);
  const ahora = () => performance.now();

  // ------------------------------------------------------------ Nieve
  const nieve = document.getElementById('nieve');
  const cn = nieve.getContext('2d');
  let copos = [];
  function tamNieve() {
    nieve.width = innerWidth * DPR; nieve.height = innerHeight * DPR;
    const n = innerWidth < 700 ? 45 : 110;
    copos = Array.from({ length: n }, () => ({
      x: Math.random(), y: Math.random(), r: 0.5 + Math.random() * 2.1,
      v: 0.00025 + Math.random() * 0.0009, d: Math.random() * 6.28, o: 0.2 + Math.random() * 0.5,
    }));
  }
  function pintarNieve(t) {
    const w = nieve.width, h = nieve.height;
    cn.clearRect(0, 0, w, h);
    cn.fillStyle = '#fff';
    for (const c of copos) {
      if (!reducido) { c.y += c.v; c.x += Math.sin(c.d + t / 2400) * 0.00018; if (c.y > 1.02) { c.y = -0.02; c.x = Math.random(); } }
      cn.globalAlpha = c.o;
      cn.beginPath(); cn.arc(c.x * w, c.y * h, c.r * DPR, 0, 6.283); cn.fill();
    }
    cn.globalAlpha = 1;
  }

  // ------------------------------------------------------------ Árbol
  const N = 1000;
  const W = 460, H = 540, CX = W / 2, PUNTA = 78, BASE = 462;
  const arbol = document.createElement('canvas');
  arbol.className = 'arbol';
  arbol.width = W * DPR; arbol.height = H * DPR;
  arbol.setAttribute('role', 'img');
  const ca = arbol.getContext('2d');
  ca.scale(DPR, DPR);

  // Sprites de brillo pre-renderizados (dibujar 1000 gradientes por cuadro sería lento)
  function sprite(color) {
    const s = document.createElement('canvas'); s.width = s.height = 64;
    const g = s.getContext('2d'); const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, '#ffffff'); gr.addColorStop(0.18, color); gr.addColorStop(0.45, color + '55'); gr.addColorStop(1, color + '00');
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64); return s;
  }
  const SP = { oro: sprite('#F4C35A'), blanco: sprite('#FFE9C7'), rojo: sprite('#FF6B6E'), aurora: sprite('#5FE3B3'),
    alarma: sprite('#E5484D'), lima: sprite('#B7D433') };
  const TONOS = ['oro', 'blanco', 'oro', 'rojo', 'aurora', 'blanco'];

  const luces = Array.from({ length: N }, (_, i) => {
    const t = Math.sqrt((i + 0.5) / N); // reparte las luces por área: más abajo, más luces
    const tier = (t * 5) % 1;            // cinco pisos de ramas
    return { t, a: i * 2.399963, r: (10 + 188 * t) * (0.7 + 0.3 * tier), tono: TONOS[(i * 7) % TONOS.length],
      fase: Math.random() * 6.28, estado: 'ok', previo: 'ok', golpe: 0, enciende: 0 };
  });
  let estrella = 'ok';
  let rot = 0;
  let datosListos = false;

  function pintarArbol(t) {
    ca.clearRect(0, 0, W, H);
    // suelo nevado y tronco
    const gs = ca.createRadialGradient(CX, BASE + 40, 10, CX, BASE + 40, 230);
    gs.addColorStop(0, 'rgba(234,242,246,.16)'); gs.addColorStop(1, 'rgba(234,242,246,0)');
    ca.fillStyle = gs; ca.fillRect(0, BASE - 10, W, 120);
    ca.fillStyle = '#3a2a22'; ca.fillRect(CX - 13, BASE - 4, 26, 34);
    // silueta tenue del cono para dar volumen
    ca.fillStyle = 'rgba(95,227,179,.025)';
    ca.beginPath(); ca.moveTo(CX, PUNTA - 6); ca.lineTo(CX + 205, BASE); ca.lineTo(CX - 205, BASE); ca.closePath(); ca.fill();

    ca.globalCompositeOperation = 'lighter';
    const tw = reducido ? 0 : t / 380;
    for (const l of luces) {
      const ang = l.a + rot;
      const z = Math.sin(ang);                       // -1 detrás, 1 delante
      const x = CX + Math.cos(ang) * l.r;
      const y = PUNTA + l.t * (BASE - PUNTA) + z * 7 * l.t;
      const prof = (z + 1) / 2;
      let est = l.estado, sp, tam, alfa;
      if (l.enciende && t < l.enciende) est = l.previo; // aún no le llega la ola de reencendido
      if (l.golpe && t - l.golpe < 900) {               // destello del ataque
        sp = SP.lima; tam = 9 + 10 * (1 - (t - l.golpe) / 900); alfa = 1;
      } else if (est === 'off') {
        ca.globalCompositeOperation = 'source-over';
        ca.fillStyle = `rgba(110,135,160,${0.25 + prof * 0.25})`;
        ca.beginPath(); ca.arc(x, y, 1.1, 0, 6.283); ca.fill();
        ca.globalCompositeOperation = 'lighter';
        continue;
      } else if (est === 'mal' || est === 'golpe') {
        sp = SP.alarma; const p = reducido ? 1 : 0.55 + 0.45 * Math.sin(t / 110 + l.fase);
        tam = 9 + 6 * p; alfa = 0.7 + 0.3 * p;
      } else {
        sp = SP[l.tono];
        const brillo = 0.72 + 0.28 * Math.sin(tw + l.fase);
        tam = (2.2 + prof * 3.4) * brillo; alfa = (0.28 + prof * 0.72) * brillo;
        if (l.enciende && t >= l.enciende && t - l.enciende < 650) {  // chispa al reencender
          const k = 1 - (t - l.enciende) / 650; sp = SP.oro; tam += 12 * k; alfa = Math.min(1, alfa + k);
        }
      }
      ca.globalAlpha = alfa;
      ca.drawImage(sp, x - tam, y - tam, tam * 2, tam * 2);
    }
    ca.globalAlpha = 1;
    // estrella = canarios
    const pul = reducido ? 1 : 0.85 + 0.15 * Math.sin(t / (estrella === 'ok' ? 600 : 120));
    ca.drawImage(estrella === 'ok' ? SP.oro : SP.alarma, CX - 40 * pul, PUNTA - 64 - 40 * pul + 22, 80 * pul, 80 * pul);
    ca.globalCompositeOperation = 'source-over';
    ca.save(); ca.translate(CX, PUNTA - 20); ca.rotate(reducido ? 0 : Math.sin(t / 1800) * 0.06);
    ca.fillStyle = estrella === 'ok' ? '#F4C35A' : '#E5484D';
    ca.beginPath();
    for (let k = 0; k < 10; k++) { const rr = k % 2 ? 7 : 17; const an = -Math.PI / 2 + k * Math.PI / 5; ca.lineTo(Math.cos(an) * rr, Math.sin(an) * rr); }
    ca.closePath(); ca.fill(); ca.restore();
    if (!datosListos) {
      ca.fillStyle = 'rgba(234,242,246,.6)'; ca.font = '15px "Atkinson Hyperlegible", sans-serif'; ca.textAlign = 'center';
      ca.fillText('Encendiendo luces…', CX, BASE + 50);
    }
  }

  // ------------------------------------------------------------ Bucle
  function cuadro(t) {
    pintarNieve(t);
    if (arbol.isConnected) { if (!reducido) rot += 0.0032; pintarArbol(t); }
    if (!reducido) requestAnimationFrame(cuadro);
  }
  addEventListener('resize', () => { tamNieve(); if (reducido) cuadro(ahora()); });
  tamNieve();
  requestAnimationFrame(cuadro);
  const repintar = () => { if (reducido) cuadro(ahora()); };

  // ------------------------------------------------------------ API para app.js
  const idDe = (i) => `NAV-${String(i + 1).padStart(4, '0')}`;
  window.FX = {
    montar(slot) { if (slot && arbol.parentNode !== slot) { slot.appendChild(arbol); repintar(); } },
    /** Aplica el estado real de los datos. Devuelve el resumen para el texto del héroe. */
    datos(lista, canarios) {
      const mapa = new Map(lista.map((x) => [x.id_solicitud, x]));
      const t = ahora(); let enc = 0, rojas = 0, apag = 0, reenc = 0;
      luces.forEach((l, i) => {
        const r = mapa.get(idDe(i));
        const nuevo = !r ? 'off' : r.firma_valida ? 'ok' : 'mal';
        const antes = l.golpe ? 'mal' : l.estado;
        if (nuevo === 'ok' && antes !== 'ok' && datosListos) {
          l.previo = antes; l.enciende = t + 120 + (1 - l.t) * 1100; reenc++;  // ola de abajo hacia arriba
        }
        if (nuevo !== 'ok') l.enciende = 0;
        l.estado = nuevo; l.golpe = 0;
        if (nuevo === 'ok') enc++; else if (nuevo === 'mal') rojas++; else apag++;
      });
      if (canarios) estrella = canarios.comprometidos && canarios.comprometidos.length ? 'mal' : 'ok';
      datosListos = true;
      arbol.setAttribute('aria-label', `Árbol de integridad: ${enc} de ${N} solicitudes intactas, ${rojas} alteradas, ${apag} borradas. Estrella de canarios ${estrella === 'ok' ? 'intacta' : 'tocada'}.`);
      repintar();
      return { encendidas: enc, rojas, apagadas: apag, reencendidas: reenc, estrella, total: N };
    },
    /** Marca al instante las luces que el Grinch acaba de tocar (antes de que lleguen los datos). */
    golpear(ids) {
      const t = ahora();
      ids.forEach((id) => {
        const n = Number(String(id).replace('NAV-', '')) - 1;
        if (n >= 0 && n < N) { luces[n].golpe = t; luces[n].estado = 'golpe'; }
        if (n >= 9000) estrella = 'mal';
      });
      repintar();
    },
    alerta(on) { document.body.classList.toggle('alerta', !!on); },
    celebrar() {
      document.body.classList.remove('celebra'); void document.body.offsetWidth; document.body.classList.add('celebra');
      setTimeout(() => document.body.classList.remove('celebra'), 2600);
    },
  };
})();
