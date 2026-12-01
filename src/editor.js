// Editor de recorte a pantalla completa.
//  👆 Objetos: toca un objeto para meterlo; mantén pulsado para quitarlo.
//  🖌️ Pintar / 🧽 Borrar: retoque a mano con pincel.
//  ➰ Lazo: dibuja el contorno de lo que quieres y se queda solo eso.

const TOOLS = {
  objects: { icon: '👆', label: 'Objetos', hint: 'Toca un objeto para añadirlo · Mantén pulsado para quitarlo' },
  paint: { icon: '🖌️', label: 'Pintar', hint: 'Pinta sobre lo que quieras añadir' },
  erase: { icon: '🧽', label: 'Borrar', hint: 'Pinta sobre lo que quieras quitar' },
  lasso: { icon: '➰', label: 'Lazo', hint: 'Rodea con el dedo lo que quieres en el sticker' },
};
const LONG_PRESS_MS = 480;
const MOVE_TOLERANCE = 12;

function copyCanvas(src) {
  const c = document.createElement('canvas');
  c.width = src.width; c.height = src.height;
  c.getContext('2d').drawImage(src, 0, 0);
  return c;
}

function build() {
  const root = document.createElement('div');
  root.className = 'editor';
  root.innerHTML = `
    <div class="ed-top">
      <button class="ed-icon" data-a="cancel" aria-label="Cancelar">✕</button>
      <div class="ed-title">Editar recorte</div>
      <button class="ed-icon" data-a="undo" aria-label="Deshacer">↶</button>
      <button class="ed-icon" data-a="reset" aria-label="Restablecer">⟲</button>
      <button class="ed-done" data-a="done">Listo</button>
    </div>
    <div class="ed-hint"></div>
    <div class="ed-stage"><canvas class="ed-view"></canvas></div>
    <div class="ed-brush" hidden>
      <span>Tamaño</span><input type="range" min="8" max="90" value="36" aria-label="Tamaño del pincel"><i class="ed-dot"></i>
    </div>
    <div class="ed-tools">
      ${Object.entries(TOOLS).map(([k, t]) => `<button class="ed-tool" data-tool="${k}"><b>${t.icon}</b><span>${t.label}</span></button>`).join('')}
    </div>
    <div class="ed-sheet" hidden>
      <div class="ed-sheet-card">
        <p class="ed-sheet-title"></p>
        <button class="btn danger" data-a="sheet-ok"></button>
        <button class="btn" data-a="sheet-cancel">Cancelar</button>
      </div>
    </div>
    <div class="ed-toast" hidden></div>`;
  document.body.append(root);
  return root;
}

/**
 * original: canvas de la foto. subjects: [{x,y,w,h,canvas,on}]. mask: canvas (alfa = lo que entra).
 * Resuelve {mask, on:[bool]} o null si se cancela.
 */
export function openEditor({ original, subjects, mask }) {
  return new Promise(resolve => {
    const root = build();
    const q = s => root.querySelector(s);
    const view = q('.ed-view');
    const vctx = view.getContext('2d');
    const W = original.width, H = original.height;
    const ds = Math.min(1, 1024 / Math.max(W, H));
    view.width = Math.round(W * ds); view.height = Math.round(H * ds);

    const work = copyCanvas(mask);
    const mctx = work.getContext('2d', { willReadFrequently: true });
    const subs = subjects.map(s => ({ ...s }));
    const initial = { mask: copyCanvas(mask), on: subs.map(s => s.on) };
    const undo = [];
    let tool = 'objects';
    let lasso = null;

    // ---------- Pintado de la vista ----------
    const tmp = document.createElement('canvas');
    tmp.width = view.width; tmp.height = view.height;
    const tctx = tmp.getContext('2d');
    let raf = 0;
    function draw() {
      raf = 0;
      const w = view.width, h = view.height;
      vctx.clearRect(0, 0, w, h);
      // Fondo apagado: lo que NO entra en el sticker
      vctx.filter = 'brightness(0.35) saturate(0.4)';
      vctx.drawImage(original, 0, 0, w, h);
      vctx.filter = 'none';
      // Lo que SÍ entra, a todo color
      tctx.globalCompositeOperation = 'source-over';
      tctx.clearRect(0, 0, w, h);
      tctx.drawImage(original, 0, 0, w, h);
      tctx.globalCompositeOperation = 'destination-in';
      tctx.drawImage(work, 0, 0, w, h);
      vctx.drawImage(tmp, 0, 0);
      // Objetos detectados que están fuera: tinte verde para que se vea que se pueden tocar
      if (tool === 'objects') {
        for (const s of subs) {
          if (s.on) continue;
          tctx.globalCompositeOperation = 'source-over';
          tctx.clearRect(0, 0, w, h);
          tctx.drawImage(s.canvas, s.x * ds, s.y * ds, s.w * ds, s.h * ds);
          tctx.globalCompositeOperation = 'source-in';
          tctx.fillStyle = 'rgba(37, 211, 102, 0.45)';
          tctx.fillRect(0, 0, w, h);
          vctx.drawImage(tmp, 0, 0);
        }
      }
      // Lazo en curso
      if (lasso && lasso.length > 1) {
        vctx.save();
        vctx.lineWidth = 3; vctx.lineJoin = 'round';
        vctx.strokeStyle = '#25d366'; vctx.setLineDash([10, 8]);
        vctx.beginPath();
        lasso.forEach(([x, y], i) => (i ? vctx.lineTo(x * ds, y * ds) : vctx.moveTo(x * ds, y * ds)));
        vctx.stroke();
        vctx.restore();
      }
    }
    const redraw = () => { raf ||= requestAnimationFrame(draw); };

    // ---------- Utilidades ----------
    let toastT = 0;
    function toast(msg) {
      const t = q('.ed-toast');
      t.textContent = msg; t.hidden = false;
      clearTimeout(toastT); toastT = setTimeout(() => (t.hidden = true), 2200);
    }
    function pushUndo() {
      undo.push({ mask: copyCanvas(work), on: subs.map(s => s.on) });
      if (undo.length > 20) undo.shift();
    }
    function restore(snap) {
      mctx.globalCompositeOperation = 'copy';
      mctx.drawImage(snap.mask, 0, 0);
      mctx.globalCompositeOperation = 'source-over';
      subs.forEach((s, i) => (s.on = snap.on[i]));
      redraw();
    }
    function toImage(e) {
      const r = view.getBoundingClientRect();
      return [((e.clientX - r.left) / r.width) * W, ((e.clientY - r.top) / r.height) * H];
    }
    function hit(ix, iy) {
      let best = null;
      for (const s of subs) {
        if (ix < s.x || iy < s.y || ix >= s.x + s.w || iy >= s.y + s.h) continue;
        const a = s.canvas.getContext('2d').getImageData(Math.floor(ix - s.x), Math.floor(iy - s.y), 1, 1).data[3];
        if (a > 100 && (!best || s.w * s.h < best.w * best.h)) best = s;
      }
      return best;
    }
    const fringe = Math.max(2, Math.round(Math.max(W, H) * 0.004));
    function setSubject(s, on) {
      pushUndo();
      if (on) {
        mctx.drawImage(s.canvas, s.x, s.y);
      } else {
        // Borramos el objeto y un margen alrededor para no dejar "fantasmas" en el contorno
        mctx.globalCompositeOperation = 'destination-out';
        for (let i = 0; i < 8; i++) {
          const a = (i / 8) * Math.PI * 2;
          mctx.drawImage(s.canvas, s.x + Math.cos(a) * fringe, s.y + Math.sin(a) * fringe);
        }
        mctx.drawImage(s.canvas, s.x, s.y);
        mctx.globalCompositeOperation = 'source-over';
      }
      s.on = on;
      redraw();
    }

    /** Quita restos casi transparentes que luego el borde convertiría en líneas. */
    function cleanMask() {
      const img = mctx.getImageData(0, 0, W, H);
      const d = img.data;
      for (let i = 3; i < d.length; i += 4) if (d[i] < 48) d[i] = 0;
      mctx.putImageData(img, 0, 0);
    }
    const brushPx = () => {
      const r = view.getBoundingClientRect();
      return (+q('.ed-brush input').value) * (W / r.width);
    };

    // ---------- Hoja de acciones (mantener pulsado) ----------
    function askRemove(s) {
      navigator.vibrate?.(25);
      const sheet = q('.ed-sheet');
      q('.ed-sheet-title').textContent = 'Este objeto está en el sticker';
      const ok = q('[data-a="sheet-ok"]');
      ok.textContent = '🗑️ Quitar este objeto';
      sheet.hidden = false;
      sheet.onclick = ev => {
        const a = ev.target.closest('[data-a]')?.dataset.a;
        if (a === 'sheet-ok') { setSubject(s, false); toast('Objeto quitado'); }
        if (a === 'sheet-ok' || a === 'sheet-cancel' || ev.target === sheet) sheet.hidden = true;
      };
    }

    // ---------- Herramientas ----------
    function setTool(t) {
      tool = t;
      root.querySelectorAll('.ed-tool').forEach(b => b.classList.toggle('active', b.dataset.tool === t));
      q('.ed-hint').textContent = TOOLS[t].hint;
      q('.ed-brush').hidden = !(t === 'paint' || t === 'erase');
      redraw();
    }
    root.querySelectorAll('.ed-tool').forEach(b => b.addEventListener('click', () => setTool(b.dataset.tool)));
    const dot = q('.ed-dot');
    const updateDot = () => { const v = q('.ed-brush input').value; dot.style.width = dot.style.height = `${v}px`; };
    q('.ed-brush input').addEventListener('input', updateDot);
    updateDot();

    // ---------- Gestos ----------
    let down = null; // {x, y, ix, iy, timer, moved, last}
    view.addEventListener('pointerdown', e => {
      view.setPointerCapture(e.pointerId);
      const [ix, iy] = toImage(e);
      down = { x: e.clientX, y: e.clientY, ix, iy, moved: false, last: [ix, iy], long: false };
      if (tool === 'objects') {
        down.timer = setTimeout(() => {
          down.long = true;
          const s = hit(ix, iy);
          if (s?.on) askRemove(s);
          else if (s) toast('Ese objeto no está en el sticker: tócalo para añadirlo');
          else toast('Aquí no hay ningún objeto detectado; usa 🧽 Borrar');
        }, LONG_PRESS_MS);
      } else if (tool === 'paint' || tool === 'erase') {
        pushUndo();
        mctx.globalCompositeOperation = tool === 'paint' ? 'source-over' : 'destination-out';
        mctx.fillStyle = '#fff';
        mctx.beginPath(); mctx.arc(ix, iy, brushPx() / 2, 0, Math.PI * 2); mctx.fill();
        mctx.globalCompositeOperation = 'source-over';
        redraw();
      } else if (tool === 'lasso') {
        lasso = [[ix, iy]];
      }
    });
    view.addEventListener('pointermove', e => {
      if (!down) return;
      const [ix, iy] = toImage(e);
      if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > MOVE_TOLERANCE) {
        down.moved = true;
        clearTimeout(down.timer);
      }
      if (tool === 'paint' || tool === 'erase') {
        mctx.globalCompositeOperation = tool === 'paint' ? 'source-over' : 'destination-out';
        mctx.strokeStyle = '#fff'; mctx.lineCap = 'round'; mctx.lineJoin = 'round';
        mctx.lineWidth = brushPx();
        mctx.beginPath(); mctx.moveTo(...down.last); mctx.lineTo(ix, iy); mctx.stroke();
        mctx.globalCompositeOperation = 'source-over';
        down.last = [ix, iy];
        redraw();
      } else if (tool === 'lasso' && lasso) {
        lasso.push([ix, iy]);
        redraw();
      }
    });
    const end = () => {
      if (!down) return;
      clearTimeout(down.timer);
      if (tool === 'objects' && !down.moved && !down.long) {
        const s = hit(down.ix, down.iy);
        if (s && !s.on) { setSubject(s, true); toast('Objeto añadido'); }
        else if (s) toast('Mantén pulsado para quitarlo');
        else toast('Aquí no hay ningún objeto detectado; usa 🖌️ Pintar');
      }
      if (tool === 'lasso' && lasso) {
        if (lasso.length > 8) {
          pushUndo();
          mctx.globalCompositeOperation = 'copy';
          mctx.fillStyle = '#fff';
          mctx.beginPath();
          lasso.forEach(([x, y], i) => (i ? mctx.lineTo(x, y) : mctx.moveTo(x, y)));
          mctx.closePath(); mctx.fill();
          mctx.globalCompositeOperation = 'source-over';
          subs.forEach(s => (s.on = false));
          toast('Recortado a mano. Retoca con 🖌️ / 🧽 si hace falta');
        } else {
          toast('Dibuja una línea más larga alrededor del objeto');
        }
        lasso = null;
        redraw();
      }
      down = null;
    };
    view.addEventListener('pointerup', end);
    view.addEventListener('pointercancel', () => { if (down) clearTimeout(down.timer); down = null; lasso = null; redraw(); });
    view.addEventListener('contextmenu', e => e.preventDefault());

    // ---------- Barra superior ----------
    function close(result) {
      cancelAnimationFrame(raf);
      root.remove();
      resolve(result);
    }
    root.querySelector('.ed-top').addEventListener('click', e => {
      const a = e.target.closest('[data-a]')?.dataset.a;
      if (a === 'cancel') close(null);
      if (a === 'undo') { const s = undo.pop(); if (s) restore(s); else toast('Nada que deshacer'); }
      if (a === 'reset') { pushUndo(); restore(initial); toast('Recorte automático restaurado'); }
      if (a === 'done') { cleanMask(); close({ mask: work, on: subs.map(s => s.on) }); }
    });

    setTool(subs.length ? 'objects' : 'paint');
    if (!subs.length) toast('No he detectado objetos: recorta a mano');
    draw();
    // Para pruebas automáticas
    root.__editor = { setTool, hit, subs, work };
  });
}
