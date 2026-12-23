(() => {
  'use strict';

  // --- CONFIGURACIÓN DE SUPABASE ---
  const SUPABASE_URL = 'https://TU_SUPABASE_URL.supabase.co'; // <-- REEMPLAZAR
  const SUPABASE_KEY = 'TU_SUPABASE_ANON_KEY'; // <-- REEMPLAZAR
  let supabaseClient = null;
  if (typeof supabase !== 'undefined' && !SUPABASE_URL.includes('TU_SUPABASE') && !SUPABASE_KEY.includes('TU_SUPABASE')) {
    supabaseClient = supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
  }

  const DEBUG = false;
  const STORAGE_KEY = 'escaner_dni_historial';
  const MAX_HISTORIAL = 50;
  const PAIS_KEY = 'pais_escaner';
  const TEMA_KEY = 'tema_escaner';
  const SONIDO_KEY = 'sonido_escaner';
  const BRILLO_UMBRAL_BAJO = 80;
  const BRILLO_UMBRAL_ALTO = 140;
  let autoFlashActivo = false;

  function log(msg) { if (DEBUG) console.log(msg); }

  // DOM
  const video = document.getElementById('scan-video');
  const canvas = document.getElementById('scan-canvas');
  const img = document.getElementById('scan-img');
  const estado = document.querySelector('.captura-estado');
  const escaneoEstado = document.querySelector('.escaneo-estado');
  const scanFrame = document.getElementById('scan-frame');
  const cameraHint = document.getElementById('camera-hint');
  const cameraError = document.getElementById('camera-error');
  const cameraErrorText = document.getElementById('camera-error-text');
  const btnCamara = document.getElementById('btn-camara');
  const btnRetryCamara = document.getElementById('btn-retry-camara');
  const btnUpload = document.getElementById('btn-upload');
  const btnRepetir = document.getElementById('btn-repetir');
  const btnFlash = document.getElementById('flash-btn');
  const btnFoto = document.getElementById('btn-foto');
  let procesandoFoto = false;
  const btnTema = document.getElementById('btn-tema');
  const fileInput = document.getElementById('file-input');
  const resultado = document.getElementById('resultado');
  const badgeMetodo = document.getElementById('badge-metodo');
  const badgePais = document.getElementById('badge-pais');
  const resultPais = document.getElementById('result-pais');
  const labelNumero = document.getElementById('label-numero');
  const statusPill = document.getElementById('status-pill');
  const statusText = document.getElementById('status-text');
  const btnCopiar = document.getElementById('btn-copiar');
  const btnDescargar = document.getElementById('btn-descargar');
  const btnGuardarHistorial = document.getElementById('btn-guardar-historial');
  const btnHistorial = document.getElementById('btn-historial');
  const historialCount = document.getElementById('historial-count');
  const modalHistorial = document.getElementById('modal-historial');
  const btnCerrarHistorial = document.getElementById('btn-cerrar-historial');
  const btnLimpiarHistorial = document.getElementById('btn-limpiar-historial');
  const historialLista = document.getElementById('historial-lista');
  const toast = document.getElementById('toast');
  
  const focusReticle = document.getElementById('focus-reticle');
  const zoomControl = document.getElementById('zoom-control');
  const zoomSlider = document.getElementById('zoom-slider');

  // DORSO / OCR
  const btnDomicilio = document.getElementById('btn-domicilio');
  const modalDomicilio = document.getElementById('modal-domicilio');
  const btnCerrarModalDomicilio = document.getElementById('btn-cerrar-modal-domicilio');
  const btnCancelarDomicilio = document.getElementById('btn-cancelar-domicilio');
  const btnCapturarDomicilio = document.getElementById('btn-capturar-domicilio');
  const btnReintentarDomicilio = document.getElementById('btn-reintentar-domicilio');
  const btnGuardarDomicilio = document.getElementById('btn-guardar-domicilio');
  const domicilioVideo = document.getElementById('domicilio-video');
  const domicilioPreview = document.getElementById('domicilio-preview');
  const domicilioProgress = document.getElementById('domicilio-progress');
  const domicilioProgressFill = document.getElementById('domicilio-progress-fill');
  const domicilioProgressText = document.getElementById('domicilio-progress-text');
  const domicilioResultado = document.getElementById('domicilio-resultado');
  const domInputDomicilio = document.getElementById('dom-input-domicilio');
  const domInputNacimiento = document.getElementById('dom-input-nacimiento');
  const domInputCuil = document.getElementById('dom-input-cuil');
  const domInputVencimiento = document.getElementById('dom-input-vencimiento');
  const domInputNacionalidad = document.getElementById('dom-input-nacionalidad');
  const domicilioFlashBtn = document.getElementById('domicilio-flash-btn');

  let stream = null;
  let trackActual = null;
  let flashEncendido = false;
  let flashSoportado = false;
  let stopScan = null;
  let ultimoResultado = null;
  let ultimaFotoDataUrl = null;
  let ultimaFotoCompletaUrl = null;   // la foto entera (sin enderezar): la usa la lectura del texto del frente
  // Encuadre automático: deja el DNI derecho y recortado; si no encuentra los bordes con seguridad, queda la foto como está
  function fotoEnderezada(c, zona) {
    try {
      if (!c) return c;
      if (!zona && c.marcoRel) zona = zonaRel(c, c.marcoRel);   // foto recortada con margen: se sabe dónde estaba el marco
      const r = typeof Encuadre !== 'undefined' ? Encuadre.enderezar(c, zona) : null;
      if (r) return r.canvas;
      // no encontró los bordes: por lo menos se queda solo lo que está dentro del recuadro (sin lo de afuera)
      if (zona && zona.w > 50 && zona.h > 30) {
        const o = document.createElement('canvas'); o.width = Math.round(zona.w); o.height = Math.round(zona.h);
        o.getContext('2d').drawImage(c, zona.x, zona.y, zona.w, zona.h, 0, 0, o.width, o.height);
        return o;
      }
      return c;
    } catch (e) { return c; }
  }
  function zonaRel(c, rel) {   // marco guardado como fracciones [x0, y0, x1, y1] de la foto c → píxeles
    if (!c || !rel || rel.length !== 4) return null;
    const z = { x: rel[0] * c.width, y: rel[1] * c.height, w: (rel[2] - rel[0]) * c.width, h: (rel[3] - rel[1]) * c.height };
    return z.w > 50 && z.h > 30 ? z : null;
  }
  function zonaDelMarco(c) {   // dónde está el marco de escaneo, en píxeles de la foto c (sacada del video entero)
    try {
      if (!scanFrame || !video || !video.videoWidth || video.hidden) return null;
      const b = scanFrame.getBoundingClientRect(); if (b.width < 40 || b.height < 40) return null;
      const r = rectEnVideo(video, { left: b.left, top: b.top, width: b.width, height: b.height }, 0);
      const k = c.width / video.videoWidth;
      return r ? { x: r.x * k, y: r.y * k, w: r.w * k, h: r.h * k } : null;
    } catch (e) { return null; }
  }
  let ultimaFotoReversoUrl = null, dniDeLaFoto = null;   // v48: foto del reverso (para verla ampliada en la ficha)
  // v56: solo DNI argentino (viejo y nuevo). Los lectores de otros países siguen en el código, pero no se muestran.
  const SOLO_ARGENTINA = true;
  let paisSeleccionado = SOLO_ARGENTINA ? 'arg' : (localStorage.getItem(PAIS_KEY) || 'arg');
  if (SOLO_ARGENTINA) { try { localStorage.setItem(PAIS_KEY, 'arg'); } catch (e) { /* nada */ } }
  // Tipo de DNI argentino elegido arriba de la cámara: 'viejo' (código de barras en el frente) o 'nuevo' (QR atrás).
  // Con el tipo sabido, la cámara busca solo lo que corresponde: más rápido y sin trabar la imagen.
  const TIPO_KEY = 'tipo_dni';
  let tipoDNI = 'viejo';
  try { const t = localStorage.getItem(TIPO_KEY); if (t === 'viejo' || t === 'nuevo') tipoDNI = t; } catch (e) { /* sin almacenamiento */ }
  const esArgViejo = () => paisSeleccionado === 'arg' && tipoDNI === 'viejo';
  const esArgNuevo = () => paisSeleccionado === 'arg' && tipoDNI === 'nuevo';
  const sonidoActivo = localStorage.getItem(SONIDO_KEY) !== 'false';
  
  let currentZoom = 1;
  let maxZoom = 1;
  let touchStartDistance = 0;
  let initialZoomValue = 1;

  let domicilioStream = null;
  let domicilioTrack = null;
  let domicilioFlashSoportado = false;
  let domicilioFlashEncendido = false;
  
  // Variables para el Auto-Escaneo
  let autoScanActivo = false;
  let autoScanProcesando = false;

  const BANDERAS = { arg: '🇦🇷', chl: '🇨🇱', ury: '🇺🇾', pry: '🇵🇾', per: '🇵🇪', bol: '🇧🇴', col: '🇨🇴', ecu: '🇪🇨', ven: '🇻🇪', bra: '🇧🇷' };

  function setStatus(texto, tipo = 'idle') {
    if (statusText) statusText.textContent = texto;
    if (statusPill) { statusPill.classList.remove('active', 'error'); if (tipo === 'active') statusPill.classList.add('active'); if (tipo === 'error') statusPill.classList.add('error'); }
  }

  function mostrarToast(msg, tipo = 'success') {
    if (!toast) return;
    toast.className = 'toast ' + tipo; toast.textContent = msg; toast.hidden = false;
    setTimeout(() => toast.classList.add('visible'), 10);
    setTimeout(() => { toast.classList.remove('visible'); setTimeout(() => { toast.hidden = true; }, 300); }, 2500);
  }

  function mostrarErrorCamara(msg) {
    if (cameraError) cameraError.hidden = false;
    if (cameraErrorText) cameraErrorText.textContent = msg;
    if (scanFrame) scanFrame.classList.remove('activo');
    if (cameraHint) cameraHint.style.opacity = '0';
  }
  function ocultarErrorCamara() { if (cameraError) cameraError.hidden = true; }

  function setEstadoMarco(estado) {
    if (!scanFrame) return;
    scanFrame.classList.remove('buscando', 'detectando', 'ok', 'error');
    scanFrame.classList.add(estado);
  }

  function animarCaptura() {
    if (btnFoto) btnFoto.hidden = true;
    if (!scanFrame) return;
    scanFrame.classList.add('capturando');
    setTimeout(() => scanFrame.classList.remove('capturando'), 600);
  }

  function reproducirSonidoExito() {
    if (!sonidoActivo) return;
    try {
      const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
      const ctx = new AC(); const notas = [{ freq: 880, start: 0, dur: 0.08 }, { freq: 1318.5, start: 0.09, dur: 0.12 }];
      notas.forEach(nota => {
        const osc = ctx.createOscillator(); const gain = ctx.createGain();
        osc.type = 'sine'; osc.frequency.value = nota.freq; osc.connect(gain); gain.connect(ctx.destination);
        const t = ctx.currentTime + nota.start;
        gain.gain.setValueAtTime(0, t); gain.gain.linearRampToValueAtTime(0.15, t + 0.01); gain.gain.exponentialRampToValueAtTime(0.001, t + nota.dur);
        osc.start(t); osc.stop(t + nota.dur);
      });
      setTimeout(() => ctx.close(), 500);
    } catch (e) {}
  }

  function reproducirSonidoError() {
    if (!sonidoActivo) return;
    try {
      const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
      const ctx = new AC(); const osc = ctx.createOscillator(); const gain = ctx.createGain();
      osc.type = 'sine'; osc.frequency.value = 220; osc.connect(gain); gain.connect(ctx.destination);
      const t = ctx.currentTime; gain.gain.setValueAtTime(0.15, t); gain.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
      osc.start(t); osc.stop(t + 0.25); setTimeout(() => ctx.close(), 500);
    } catch (e) {}
  }

  function vibrarExito() { if (sonidoActivo && 'vibrate' in navigator) navigator.vibrate([60, 40, 100]); }
  function vibrarError() { if (sonidoActivo && 'vibrate' in navigator) navigator.vibrate([200, 100, 200]); }

  function aplicarTema(tema) {
    if (tema === 'light') {
      document.documentElement.setAttribute('data-theme', 'light');
      const meta = document.querySelector('meta[name="theme-color"]'); if (meta) meta.setAttribute('content', '#e9edf3');
    } else {
      document.documentElement.removeAttribute('data-theme');
      const meta = document.querySelector('meta[name="theme-color"]'); if (meta) meta.setAttribute('content', '#0a1220');
    }
    localStorage.setItem(TEMA_KEY, tema);
  }

  function inicializarTema() {
    const guardado = localStorage.getItem(TEMA_KEY) || 'dark'; aplicarTema(guardado);
    if (btnTema) { btnTema.addEventListener('click', () => { const actual = document.documentElement.getAttribute('data-theme'); aplicarTema(actual === 'light' ? 'dark' : 'light'); }); }
  }

  function detectarPaisDelTexto(texto) {
    if (!texto) return null;
    if (typeof DNIParser !== 'undefined' && DNIParser.esDeEstePais(texto)) return 'arg';
    if (typeof ParsersMundo !== 'undefined' && ParsersMundo.detectarPais) { const d = ParsersMundo.detectarPais(texto); if (d) return d; }
    return null;
  }

  function nombrePaisDesdeCodigo(codigo) {
    const n = { arg: 'Argentina', chl: 'Chile', ury: 'Uruguay', pry: 'Paraguay', per: 'Perú', bol: 'Bolivia', col: 'Colombia', ecu: 'Ecuador', ven: 'Venezuela', bra: 'Brasil' };
    return n[codigo] || codigo;
  }

  function destacarChipPais(codigo) {
    const chips = document.querySelectorAll('.country-chip[data-country]');
    chips.forEach(chip => { if (chip.dataset.country === codigo && !chip.disabled) { chip.style.animation = 'chipPulse 0.8s ease-in-out 3'; setTimeout(() => { chip.style.animation = ''; }, 2500); } });
  }

  function mostrarErrorDocumento(titulo, mensajeHtml) {
    const overlay = document.createElement('div');
    overlay.className = 'modal'; overlay.style.display = 'flex'; overlay.style.zIndex = '300';
    overlay.innerHTML = `<div class="modal-content" style="max-width: 440px;"><div class="modal-header"><h2 style="display:flex;align-items:center;gap:10px;"><span style="font-size:1.3rem;">⚠️</span><span>${titulo}</span></h2><button type="button" class="icon-btn-close" data-close>✕</button></div><div class="modal-body" style="padding: 20px 24px;"><p style="font-size: 0.95rem; line-height: 1.65; color: var(--text-secondary); margin: 0;">${mensajeHtml}</p></div><div class="modal-footer" style="justify-content: center;"><button type="button" class="btn btn-primary" data-close style="min-width: 140px;">Entendido</button></div></div>`;
    document.body.appendChild(overlay);
    const cerrar = () => overlay.remove();
    overlay.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', cerrar));
    overlay.addEventListener('click', (e) => { if (e.target === overlay) cerrar(); });
  }

  async function evaluarAutoFlash(brillo) {
    if (!trackActual || !flashSoportado) return;
    if (brillo < BRILLO_UMBRAL_BAJO && !flashEncendido && !autoFlashActivo) {
      try { await trackActual.applyConstraints({ advanced: [{ torch: true }] }); flashEncendido = true; autoFlashActivo = true; if (btnFlash) btnFlash.classList.add('encendido'); } catch (e) {}
    } else if (brillo > BRILLO_UMBRAL_ALTO && flashEncendido && autoFlashActivo) {
      try { await trackActual.applyConstraints({ advanced: [{ torch: false }] }); flashEncendido = false; autoFlashActivo = false; if (btnFlash) btnFlash.classList.remove('encendido'); } catch (e) {}
    }
  }

  function setupCameraControls() {
    if (!trackActual) return;
    const caps = trackActual.getCapabilities ? trackActual.getCapabilities() : {};
    if (caps.zoom) {
      maxZoom = caps.zoom.max || 1;
      if (maxZoom > 1 && zoomControl) {
        zoomControl.hidden = false; zoomSlider.min = caps.zoom.min || 1; zoomSlider.max = maxZoom; zoomSlider.step = 0.1; zoomSlider.value = caps.zoom.min || 1;
      }
    } else if (zoomControl) { zoomControl.hidden = true; }
  }

  async function aplicarZoom(valor) {
    if (!trackActual) return;
    try { await trackActual.applyConstraints({ advanced: [{ zoom: valor }] }); currentZoom = valor; if (zoomSlider) zoomSlider.value = valor; } catch (e) {}
  }

  if (zoomSlider) { zoomSlider.addEventListener('input', (e) => { aplicarZoom(parseFloat(e.target.value)); }); }

  const cameraViewport = document.getElementById('captura-dni');
  cameraViewport.addEventListener('touchstart', (e) => {
    if (e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX; const dy = e.touches[0].clientY - e.touches[1].clientY;
      touchStartDistance = Math.sqrt(dx * dx + dy * dy); initialZoomValue = currentZoom;
    }
  }, { passive: true });
  cameraViewport.addEventListener('touchmove', (e) => {
    if (e.touches.length === 2 && maxZoom > 1) {
      const dx = e.touches[0].clientX - e.touches[1].clientX; const dy = e.touches[0].clientY - e.touches[1].clientY;
      const distance = Math.sqrt(dx * dx + dy * dy);
      if (touchStartDistance > 0) {
        const scale = distance / touchStartDistance; let newZoom = initialZoomValue * scale;
        newZoom = Math.max(1, Math.min(newZoom, maxZoom)); aplicarZoom(newZoom);
      }
    }
  }, { passive: true });
  cameraViewport.addEventListener('touchend', (e) => { if (e.touches.length < 2) touchStartDistance = 0; });
  cameraViewport.addEventListener('click', async (e) => {
    if (!trackActual || e.target.closest('button')) return;
    const caps = trackActual.getCapabilities ? trackActual.getCapabilities() : {};
    if (!caps.focusMode || !caps.focusMode.includes('manual')) return;
    const rect = video.getBoundingClientRect(); const x = (e.clientX - rect.left) / rect.width; const y = (e.clientY - rect.top) / rect.height;
    if (focusReticle) { focusReticle.style.left = e.clientX + 'px'; focusReticle.style.top = e.clientY + 'px'; focusReticle.classList.remove('animating'); void focusReticle.offsetWidth; focusReticle.classList.add('animating'); }
    try {
      await trackActual.applyConstraints({ advanced: [{ focusMode: 'manual', pointsOfInterest: [{ x: x, y: y }] }] });
      setTimeout(async () => { try { await trackActual.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }); } catch (err) {} }, 3000);
    } catch (error) {}
  });

  async function iniciarCamara() {
    if (stream) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { mostrarErrorCamara('Este navegador no permite acceder a la cámara.'); setStatus('Sin cámara', 'error'); return; }
    // DNI viejo: el código de barras se lee bien con 1920x1080 (menos carga para el celular: la imagen se mueve más fluida).
    // DNI nuevo: el QR es muy denso y conviene la mayor resolución.
    const anchoCam = esArgViejo() ? 1920 : 2560, altoCam = esArgViejo() ? 1080 : 1440;
    const configs = [
      { video: { facingMode: { ideal: 'environment' }, width: { ideal: anchoCam }, height: { ideal: altoCam }, frameRate: { ideal: 30, max: 30 }, focusMode: 'continuous', exposureMode: 'continuous' }, audio: false },
      { video: { facingMode: 'environment' }, audio: false },
      { video: true, audio: false }
    ];
    let ultimoError = null;
    for (let i = 0; i < configs.length; i++) {
      try { setStatus('Iniciando cámara…'); stream = await navigator.mediaDevices.getUserMedia(configs[i]); break; }
      catch (err) { ultimoError = err; stream = null; }
    }
    if (!stream) {
      let msg = 'No se pudo acceder a la cámara.';
      if (ultimoError) { if (ultimoError.name === 'NotAllowedError') msg = 'Permiso denegado. Habilitá la cámara.'; else if (ultimoError.name === 'NotFoundError') msg = 'No hay cámara disponible.'; else if (ultimoError.name === 'NotReadableError') msg = 'La cámara está en uso.'; }
      mostrarErrorCamara(msg); setStatus('Error cámara', 'error'); return;
    }
    try {
      video.srcObject = stream; video.hidden = false; video.setAttribute('autoplay', ''); video.setAttribute('playsinline', ''); video.setAttribute('muted', ''); video.muted = true;
      try { await video.play(); } catch (e) { setTimeout(async () => { try { await video.play(); } catch (e) {} }, 500); }
      await new Promise((resolve) => { if (video.videoWidth > 0) return resolve(); const check = setInterval(() => { if (video.videoWidth > 0) { clearInterval(check); resolve(); } }, 100); setTimeout(() => { clearInterval(check); resolve(); }, 3000); });
      ocultarErrorCamara(); if (img) img.hidden = true;
      if (scanFrame) { scanFrame.classList.add('activo'); setEstadoMarco('buscando'); }
      if (cameraHint) cameraHint.style.opacity = '1'; if (btnCamara) btnCamara.hidden = true; if (btnRepetir) btnRepetir.hidden = true;
      if (estado) estado.textContent = 'Apuntá al código del documento.'; setStatus('Cámara activa', 'active');
      trackActual = stream.getVideoTracks()[0]; const caps = trackActual.getCapabilities ? trackActual.getCapabilities() : {};
      flashSoportado = !!caps.torch; if (flashSoportado && btnFlash) btnFlash.classList.add('activo');
      optimizarTrack(trackActual, caps);
      setupCameraControls(); autoFlashActivo = false; iniciarEscaneoContinuo(); iniciarDeteccionDNINuevo(); iniciarMonitorCalidad(); actualizarBotonFoto();
    } catch (err) { mostrarErrorCamara('Error al mostrar el video.'); setStatus('Error', 'error'); }
  }

  function detenerCamara() {
    detenerDeteccionDNINuevo();
    if (typeof detenerMonitorCalidad === 'function') detenerMonitorCalidad();
    if (stopScan) { stopScan(); stopScan = null; }
    if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; }
    trackActual = null; flashEncendido = false; autoFlashActivo = false; currentZoom = 1;
    if (btnFlash) btnFlash.classList.remove('encendido', 'activo'); if (zoomControl) zoomControl.hidden = true;
    if (btnFoto) btnFoto.hidden = true;
  }

  function iniciarEscaneoContinuo() {
    if (stopScan) { stopScan(); stopScan = null; }
    // DNI nuevo: no tiene código de barras (el QR lo busca su propio lector)
    if (esArgNuevo()) { if (escaneoEstado) escaneoEstado.textContent = '🔍 DNI nuevo: reverso (QR) al instante · frente: tocá «Sacar foto del DNI»'; setEstadoMarco('buscando'); return; } if (escaneoEstado) escaneoEstado.textContent = '🔍 Buscando código…'; setEstadoMarco('buscando');
    stopScan = DNIScanner.escanearContinuo(video, canvas, (texto) => exitoEscaneo(texto), () => { if (escaneoEstado) escaneoEstado.textContent = '⏱ No se detectó. Acercá el DNI y mantenelo quieto dentro del marco.'; setEstadoMarco('error'); setStatus('Sin detección'); }, { intervaloMs: 300, timeoutMs: 3600000, anchoMax: 1920, usarROI: true, framesConfirmacion: 1, onBrillo: (brillo) => evaluarAutoFlash(brillo) });
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function parsearSeguro(texto) {
    try {
      return paisSeleccionado === 'arg'
        ? DNIParser.parsear(texto)
        : ParsersMundo.parsear(paisSeleccionado, texto);
    } catch (e) {
      log(e);
      return null;
    }
  }

  function nitidez(c) {
    const w = 480;
    const h = Math.max(2, Math.round(c.height * w / c.width));
    const t = document.createElement('canvas');
    t.width = w; t.height = h;
    const x = t.getContext('2d', { willReadFrequently: true });
    x.drawImage(c, 0, 0, w, h);
    const d = x.getImageData(0, 0, w, h).data;
    let s = 0;
    for (let y = 0; y < h - 1; y++) {
      for (let i = 0; i < w - 1; i++) {
        const p = (y * w + i) * 4 + 1;
        const gx = d[p] - d[p + 4];
        const gy = d[p] - d[p + w * 4];
        s += gx * gx + gy * gy;
      }
    }
    return s;
  }

  async function capturarMasNitido(videoEl, n = 5, pausaMs = 150) {
    let mejor = null;
    let mejorScore = -1;
    for (let i = 0; i < n; i++) {
      const c = document.createElement('canvas');
      c.width = videoEl.videoWidth;
      c.height = videoEl.videoHeight;
      c.getContext('2d').drawImage(videoEl, 0, 0, c.width, c.height);
      const s = nitidez(c);
      if (s > mejorScore) { mejorScore = s; mejor = c; }
      if (i < n - 1) await new Promise(r => setTimeout(r, pausaMs));
    }
    return mejor;
  }

  function aISO(s) {
    const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s);
    if (m) return `${m[3]}-${m[2]}-${m[1]}`;
    return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
  }

  async function exitoEscaneo(texto) {
    detenerDeteccionDNINuevo();
    if (typeof DomicilioOCR !== 'undefined' && DomicilioOCR.cancelarFrente) DomicilioOCR.cancelarFrente();   // el código manda
    if (stopScan) { stopScan(); stopScan = null; } if (cameraHint) cameraHint.style.opacity = '0'; setEstadoMarco('ok'); animarCaptura();
    if (flashEncendido && trackActual) { trackActual.applyConstraints({ advanced: [{ torch: false }] }).catch(() => {}); flashEncendido = false; autoFlashActivo = false; if (btnFlash) btnFlash.classList.remove('encendido'); }
    
    const dataUrl = canvas.toDataURL('image/jpeg', 0.92); 
    ultimaFotoCompletaUrl = dataUrl;
    ultimaFotoDataUrl = fotoEnderezada(canvas, zonaDelMarco(canvas)).toDataURL('image/jpeg', 0.92);
    
    if (img) { img.src = ultimaFotoDataUrl; img.hidden = false; } video.hidden = true;
    if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; } trackActual = null; if (zoomControl) zoomControl.hidden = true;
    await new Promise(r => setTimeout(r, 250)); if (scanFrame) scanFrame.classList.remove('activo');
    const paisDelDocumento = detectarPaisDelTexto(texto); const paisElegidoNombre = nombrePaisDesdeCodigo(paisSeleccionado);
    
    if (paisDelDocumento && paisDelDocumento !== paisSeleccionado) {
      const nd = nombrePaisDesdeCodigo(paisDelDocumento); setEstadoMarco('error');
      mostrarErrorDocumento('Documento incorrecto', `${SOLO_ARGENTINA ? 'Este documento' : `Elegiste <strong>${paisElegidoNombre}</strong> pero este documento`} parece ser de <strong>${nd}</strong>.<br><br>${SOLO_ARGENTINA ? 'Esta app lee solo el DNI argentino (viejo o nuevo).' : 'Cambiá el país en el selector de arriba y volvé a escanear.'}`);
      if (estado) { estado.textContent = `⚠️ Este documento es de ${nd}`; estado.classList.add('error'); estado.classList.remove('ok'); }
      if (escaneoEstado) escaneoEstado.textContent = ''; setStatus('Documento incorrecto', 'error'); if (btnRepetir) btnRepetir.hidden = false;
      destacarChipPais(paisDelDocumento); reproducirSonidoError(); vibrarError(); return;
    }
    
    let datos = parsearSeguro(texto);
    const esQRNuevo = !!(datos && datos.formatoQR === 'nuevo' && typeof QRDNINuevo !== 'undefined');
    if (esQRNuevo) {
      const q = QRDNINuevo.parsear(texto);
      if (q) { ultimaIdentidad = combinarIdentidad(q, null); datos = fusionarConFrente(Object.assign(datosDesdeIdentidad(ultimaIdentidad), { raw: texto })); }
    }

    if (!datos || (!datos.dni && !datos.numero && !datos.apellido && !datos.nombre)) {
      setEstadoMarco('error');
      if (paisDelDocumento) { const nd = nombrePaisDesdeCodigo(paisDelDocumento); mostrarErrorDocumento('Documento no reconocido', `No pudimos leer este documento como uno de ${paisElegidoNombre}. Parece ser de ${nd}.`); }
      else { mostrarErrorDocumento('Documento no reconocido', `No pudimos interpretar este código como un documento de ${paisElegidoNombre}.<br><br>Si es un <strong>DNI nuevo</strong>, mantenelo quieto dentro del marco: se lee solo.`); }
      if (estado) { estado.textContent = '⚠️ No se pudieron extraer datos'; estado.classList.add('error'); estado.classList.remove('ok'); }
      if (escaneoEstado) escaneoEstado.textContent = 'Texto: ' + texto.substring(0, 60); setStatus('Sin datos', 'error'); if (btnRepetir) btnRepetir.hidden = false; reproducirSonidoError(); vibrarError(); return;
    }
    render(datos); if (estado) { estado.textContent = '✓ ' + (datos.nombreCompleto || datos.dni || datos.numero || 'Documento'); estado.classList.remove('error'); estado.classList.add('ok'); }
    if (escaneoEstado) escaneoEstado.textContent = '✅ Escaneo OK'; setStatus('Escaneo OK', 'active'); if (btnRepetir) btnRepetir.hidden = false; reproducirSonidoExito(); vibrarExito();
    if (esQRNuevo) {
      // es el reverso del DNI nuevo: se abre la lectura del reverso para sumar domicilio, CUIL, lugar y vencimiento
      if (escaneoEstado) escaneoEstado.textContent = '✅ QR leído · leyendo domicilio y CUIL…';
      setTimeout(() => { if (ultimoResultado) abrirModalDomicilio(); }, 700);
      return;
    }
    setTimeout(completarDesdeFrente, 2500); precargarMotorMRZ();
    if (paisSeleccionado === 'arg' && escaneoEstado) escaneoEstado.textContent = '✅ Frente OK · tocá "Escanear reverso" para domicilio y CUIL';
  }

  function setTexto(id, valor) { const el = document.getElementById(id); if (!el) return; el.textContent = (valor === null || valor === undefined || valor === '') ? '—' : String(valor); el.classList.remove('ok', 'err'); }
  function setBool(id, valor, sSi, sNo) { const el = document.getElementById(id); if (!el) return; if (valor === true) { el.textContent = sSi; el.classList.add('ok'); el.classList.remove('err'); } else if (valor === false) { el.textContent = sNo; el.classList.add('err'); el.classList.remove('ok'); } else { el.textContent = '—'; el.classList.remove('ok', 'err'); } }
  
  // v48: miniaturas del frente y del reverso en la ficha (se tocan para verlas ampliadas, con zoom)
  function actualizarFotosFicha() {
    if (typeof VisorFoto === 'undefined') return;
    try {
      if (VisorFoto.setPrefijo) VisorFoto.setPrefijo('DNI_' + ((ultimoResultado && (ultimoResultado.dni || ultimoResultado.numero)) || 'documento'));
      VisorFoto.actualizarFicha({ frente: ultimaFotoDataUrl, reverso: ultimaFotoReversoUrl });
    } catch (e) { /* nada */ }
  }

  function render(d) {
    // otra persona: la foto del reverso de la anterior ya no corresponde
    const dniNuevo = d && (d.dni || d.numero) ? String(d.dni || d.numero) : null;
    if (dniNuevo && dniDeLaFoto && dniNuevo !== dniDeLaFoto) ultimaFotoReversoUrl = null;
    if (dniNuevo) dniDeLaFoto = dniNuevo;
    setTimeout(actualizarFotosFicha, 0);
    ultimoResultado = d;
    const esChile = d.pais === 'CHL', esUruguay = d.pais === 'URY', esParaguay = d.pais === 'PRY', esBrasil = d.pais === 'BRA';
    if (labelNumero) { if (esChile) labelNumero.textContent = 'RUN'; else if (esUruguay || esParaguay) labelNumero.textContent = 'Número de CI'; else if (esBrasil) labelNumero.textContent = 'Número de pasaporte'; else labelNumero.textContent = 'Número de DNI'; }
    if (badgePais) { const cp = (d.pais || 'ARG').toLowerCase(); badgePais.textContent = BANDERAS[cp] || '📄'; }
    if (resultPais) resultPais.textContent = d.paisNombre ? `Datos extraídos · ${d.paisNombre}` : 'Datos extraídos del documento';
    if (badgeMetodo) badgeMetodo.textContent = (d.metodo || 'código').toUpperCase();
    // identificador del tipo de DNI: por lo que se leyó (código de barras = viejo, QR nuevo = nuevo); si no hay pista, el elegido
    if (d.pais === 'ARG' || (!d.pais && paisSeleccionado === 'arg')) {
      d.versionDNI = d.metodo === 'pdf417' ? 'viejo'
        : (d.formatoQR === 'nuevo' || d.esNuevoDNI === true || /DNI nuevo/i.test(d.tipoDocumento || '')) ? 'nuevo'
        : (d.versionDNI || tipoDNI);
    }
    const bTipo = document.getElementById('badge-tipo');
    if (bTipo) { bTipo.hidden = !d.versionDNI; bTipo.textContent = d.versionDNI === 'nuevo' ? 'DNI NUEVO' : 'DNI VIEJO'; }
    setTexto('r-dni', d.dni || d.numero || null); setTexto('r-apellido', d.apellido); setTexto('r-nombre', d.nombre); setTexto('r-nombreCompleto', d.nombreCompleto); setTexto('r-sexo', d.sexo); setTexto('r-nacimiento', d.fechaNacimiento); setTexto('r-edad', d.edad != null ? d.edad + ' años' : null); setTexto('r-nacionalidad', d.nacionalidad); setTexto('r-lugarNacimiento', d.lugarNacimiento); setTexto('r-tipo', d.tipoDocumento); setTexto('r-ejemplar', d.ejemplar); setTexto('r-tramite', d.tramite); setTexto('r-cuil', d.cuil); setTexto('r-emision', d.fechaEmision); setTexto('r-vencimiento', d.fechaVencimiento); setBool('r-vigente', d.vigente, '✅ Vigente', '❌ Vencido'); setTexto('r-pais', d.pais || '—'); setTexto('r-domicilio', d.domicilio);
    const numValido = d.numeroValido != null ? d.numeroValido : (d.dni ? /^\d{7,8}$/.test(d.dni) : null);
    setBool('r-val-dni', numValido, '✅ Válido', '❌ Inválido'); setBool('r-val-cuil', d.cuil ? Validators.validarCUIL(d.cuil) : null, '✅ Válido', '❌ Inválido'); setTexto('r-val-mrz', d.metodo === 'mrz' ? 'Sin verificar' : '—'); setTexto('r-raw', d.raw);
    if (resultado) { resultado.hidden = false; setTimeout(() => resultado.scrollIntoView({ behavior: 'smooth', block: 'start' }), 100); }
  }

  function datosComoTexto(d) { if (!d) return ''; return ['DATOS DEL DOCUMENTO', '================', `País: ${d.paisNombre || d.pais || '—'}`, `Tipo: ${d.tipoDocumento || '—'}${d.versionDNI ? ' · DNI ' + d.versionDNI : ''}`, `Número: ${d.dni || d.numero || '—'}`, `Nombre: ${d.nombreCompleto || '—'}`, `Sexo: ${d.sexo || '—'}`, `Nacimiento: ${d.fechaNacimiento || '—'}`, `Edad: ${d.edad != null ? d.edad + ' años' : '—'}`, `Nacionalidad: ${d.nacionalidad || '—'}`, `Lugar de nacimiento: ${d.lugarNacimiento || '—'}`, `Domicilio: ${d.domicilio || '—'}`, `Ejemplar: ${d.ejemplar || '—'}`, `Trámite: ${d.tramite || '—'}`, `CUIL: ${d.cuil || '—'}`, `Emisión: ${d.fechaEmision || '—'}`, `Vencimiento: ${d.fechaVencimiento || '—'}`, `Método: ${d.metodo || '—'}`].join('\n'); }
  async function copiarDatos() { if (!ultimoResultado) return; const texto = datosComoTexto(ultimoResultado); try { await navigator.clipboard.writeText(texto); mostrarToast('✓ Datos copiados', 'success'); } catch (e) { const ta = document.createElement('textarea'); ta.value = texto; ta.style.position = 'fixed'; ta.style.left = '-9999px'; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); mostrarToast('✓ Copiado', 'success'); } catch (err) { mostrarToast('No se pudo copiar', 'error'); } document.body.removeChild(ta); } }
  function descargarJSON() { if (!ultimoResultado) return; const json = JSON.stringify(ultimoResultado, null, 2); const blob = new Blob([json], { type: 'application/json' }); const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; const num = ultimoResultado.dni || ultimoResultado.numero || 'escaneo'; a.download = `doc-${num}-${Date.now()}.json`; document.body.appendChild(a); a.click(); document.body.removeChild(a); URL.revokeObjectURL(url); mostrarToast('✓ JSON descargado', 'success'); }

  function leerHistorial() { try { const raw = localStorage.getItem(STORAGE_KEY); return raw ? JSON.parse(raw) : []; } catch (e) { return []; } }
  function escribirHistorial(arr) { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(arr)); } catch (e) {} }
  function actualizarContadorHistorial() { const arr = leerHistorial(); if (historialCount) historialCount.textContent = arr.length; if (btnHistorial) btnHistorial.style.display = (arr.length > 0 || (typeof Nube !== 'undefined' && Nube.activa())) ? 'flex' : 'none'; }
  
  async function guardarEnHistorial() {
    if (!ultimoResultado) return;

    const arr = leerHistorial();
    const id = Date.now();
    const conFotos = !!(ultimaFotoDataUrl || ultimaFotoReversoUrl);
    arr.unshift({ id, fecha: new Date().toISOString(), datos: ultimoResultado, conFotos });
    if (arr.length > MAX_HISTORIAL) arr.length = MAX_HISTORIAL;
    escribirHistorial(arr);
    actualizarContadorHistorial();
    // v49: las fotos (frente y reverso) se guardan en el celular junto al registro
    if (conFotos && typeof HistorialFotos !== 'undefined') {
      HistorialFotos.guardar(id, { frente: ultimaFotoDataUrl, reverso: ultimaFotoReversoUrl })
        .then((ok) => { mostrarToast(ok ? '✓ Registrado con las fotos' : 'Registrado (las fotos no se pudieron guardar)', ok ? 'success' : 'error'); return HistorialFotos.dejarSolo(leerHistorial().map((x) => x.id)); })
        .catch(() => mostrarToast('Registrado (las fotos no se pudieron guardar)', 'error'));
    }

    if (typeof Nube !== 'undefined' && Nube.activa()) {
      // las fotos tardan un instante en quedar guardadas en el celular: se sube cuando ya están
      Nube.encolar(id);
      setTimeout(() => subirANube(true), 600);
    }

    if (supabaseClient && ultimaFotoDataUrl) {
      mostrarToast('Guardando en la nube...', 'success');
      
      try {
        const nombreArchivo = `dni_${Date.now()}.jpg`;
        const respuestaFetch = await fetch(ultimaFotoDataUrl);
        const blob = await respuestaFetch.blob();

        const { data: uploadData, error: uploadError } = await supabaseClient
          .storage
          .from('fotos-dni')
          .upload(nombreArchivo, blob, { contentType: 'image/jpeg' });

        if (uploadError) throw uploadError;

        const { data: urlData } = supabaseClient
          .storage
          .from('fotos-dni')
          .getPublicUrl(nombreArchivo);

        const { error: dbError } = await supabaseClient
          .from('escaneos')
          .insert([{
            dni: ultimoResultado.dni || ultimoResultado.numero || 'N/A',
            nombre_completo: ultimoResultado.nombreCompleto || 'N/A',
            pais: ultimoResultado.pais || 'ARG',
            datos: ultimoResultado,
            foto_url: urlData.publicUrl
          }]);

        if (dbError) throw dbError;

        mostrarToast('✓ Guardado en la base de datos', 'success');
      } catch (e) {
        console.error('Error Supabase:', e);
        mostrarToast('Guardado local, falló en la nube', 'error');
      }
    } else {
      mostrarToast('✓ Guardado en historial local', 'success');
    }
  }

  // v49: historial con la foto al lado de los datos de la persona (las fotos se guardan en el celular, en IndexedDB)
  async function renderHistorial() {
    if (!historialLista) return;
    if (modoHistorial === 'nube') return renderNube();
    const arr = leerHistorial();
    if (arr.length === 0) { historialLista.innerHTML = '<p class="empty-state">No hay escaneos guardados</p>'; return; }
    const q = sinAcentos(((document.getElementById('historial-buscar') || {}).value || '').trim().toUpperCase());
    const lista = !q ? arr : arr.filter((it) => { const d = it.datos || {}; return sinAcentos([d.nombreCompleto, d.apellido, d.nombre, d.dni, d.numero, d.cuil].join(' ').toUpperCase()).replace(/\./g, '').includes(q.replace(/\./g, '')); });
    if (!lista.length) { historialLista.innerHTML = '<p class="empty-state">Ninguna lectura coincide con la búsqueda</p>'; return; }
    const minis = typeof HistorialFotos !== 'undefined' ? await HistorialFotos.miniaturas() : {};
    const fila = (et, v) => v ? `<div class="hist-dato"><span>${esc(et)}</span><b>${esc(v)}</b></div>` : '';
    historialLista.innerHTML = lista.map((item) => {
      const d = item.datos || {};
      const id = Number(item.id) || 0;
      const fecha = new Date(item.fecha).toLocaleString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
      const num = d.dni || d.numero || '—';
      const nac = d.fechaNacimiento ? String(d.fechaNacimiento).split('-').reverse().join('/') + (d.edad != null ? ` (${d.edad} años)` : '') : '';
      const venc = d.fechaVencimiento ? String(d.fechaVencimiento).split('-').reverse().join('/') + (d.vigente === false ? ' · VENCIDO' : '') : '';
      const mini = minis[id];
      const foto = mini
        ? `<button type="button" class="hist-foto" data-action="foto" data-id="${id}" aria-label="Ver fotos de ${esc(d.nombreCompleto || '')}"><img src="${mini}" alt=""><span>🔍</span></button>`
        : `<div class="hist-foto vacia">Sin foto</div>`;
      return `<div class="hist-card" data-id="${id}">
        ${foto}
        <div class="hist-info">
          <div class="hist-nombre">${esc(d.nombreCompleto || 'Sin nombre')}</div>
          <div class="hist-dni">DNI ${esc(num)}${d.sexo ? ' · ' + esc(d.sexo) : ''}</div>
          ${fila('Nacimiento', nac)}${fila('Domicilio', d.domicilio)}${fila('CUIL', d.cuil)}${fila('Vencimiento', venc)}
          <div class="hist-fecha">Registrado: ${esc(fecha)}</div>
          <div class="hist-acciones">
            <button type="button" class="historial-btn" data-action="ver" data-id="${id}">Abrir ficha</button>
            <button type="button" class="historial-btn delete" data-action="borrar" data-id="${id}" aria-label="Borrar">🗑</button>
          </div>
        </div>
      </div>`;
    }).join('');

    historialLista.querySelectorAll('[data-action]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = Number(btn.dataset.id);
        const item = leerHistorial().find((x) => x.id === id);
        if (btn.dataset.action === 'foto') {
          const f = typeof HistorialFotos !== 'undefined' ? await HistorialFotos.obtener(id) : null;
          if (f && (f.frente || f.reverso) && typeof VisorFoto !== 'undefined') {
            if (item && VisorFoto.setPrefijo) VisorFoto.setPrefijo('DNI_' + ((item.datos && (item.datos.dni || item.datos.numero)) || id));
            VisorFoto.abrir(f.frente || f.reverso, f.frente ? 'Frente del DNI' : 'Reverso del DNI', f.frente && f.reverso ? [{ src: f.frente, nombre: 'Frente del DNI' }, { src: f.reverso, nombre: 'Reverso del DNI' }] : null);
          }
        } else if (btn.dataset.action === 'ver') {
          if (!item) return;
          render(item.datos);
          // las fotos guardadas vuelven a la ficha (para verlas y ampliarlas)
          const f = typeof HistorialFotos !== 'undefined' ? await HistorialFotos.obtener(id) : null;
          ultimaFotoDataUrl = (f && f.frente) || null; ultimaFotoCompletaUrl = null; ultimaFotoReversoUrl = (f && f.reverso) || null;
          dniDeLaFoto = String((item.datos && (item.datos.dni || item.datos.numero)) || '');
          actualizarFotosFicha();
          if (resultado) resultado.hidden = false;
          cerrarHistorial();
        } else {
          // (dos toques: el confirm() del navegador no aparece en algunas APK)
          if (!btn.dataset.seguro) { btn.dataset.seguro = '1'; btn.textContent = '¿Borrar? Tocá de nuevo'; btn.classList.add('confirmar'); setTimeout(() => { if (btn.isConnected) { delete btn.dataset.seguro; btn.textContent = '🗑'; btn.classList.remove('confirmar'); } }, 3500); return; }
          escribirHistorial(leerHistorial().filter((x) => x.id !== id));
          if (typeof HistorialFotos !== 'undefined') HistorialFotos.borrar(id);
          renderHistorial();
          actualizarContadorHistorial();
        }
      });
    });
  }
  const sinAcentos = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '');


  function abrirHistorial() {
    const b = document.getElementById('historial-buscar');
    if (b && !b.dataset.listo) { b.dataset.listo = '1'; b.addEventListener('input', () => { clearTimeout(b._t); b._t = setTimeout(renderHistorial, 150); }); }
    if (b) b.value = '';
    // en la PC (sin lecturas propias) se abre directo en "Todos los aparatos"
    const tabNube = document.querySelector('#hist-tabs [data-modo="nube"]');
    if (tabNube && modoHistorial === 'local' && typeof Nube !== 'undefined' && Nube.activa() && !leerHistorial().length) { tabNube.click(); }
    else renderHistorial();
    if (modalHistorial) modalHistorial.hidden = false;
  }
  function cerrarHistorial() { if (modalHistorial) modalHistorial.hidden = true; }

  // ---------- v53: nube (lo que se guarda en el celular aparece en la PC y al revés) ----------
  let modoHistorial = 'local';
  const nubeEstado = document.getElementById('nube-estado');
  function estadoNube(texto, error) { if (!nubeEstado) return; nubeEstado.textContent = texto || ''; nubeEstado.hidden = !texto; nubeEstado.classList.toggle('error', !!error); }
  function marcarBotonNube() { const b = document.getElementById('btn-nube'); if (b) { const a = typeof Nube !== 'undefined' && Nube.activa(); b.classList.toggle('activa', a); b.textContent = Nube.modoServidor ? (a ? '👤 ' + (((Nube.usuario() || {}).nombre) || 'Mi cuenta').split(' ')[0].slice(0, 12) : '👤 Ingresar') : (a ? '☁ Conectado' : '☁ Nube'); } }
  function subirANube(avisar) {
    if (typeof Nube === 'undefined' || !Nube.activa() || !Nube.pendientes().length) return Promise.resolve(0);
    return Nube.procesar(
      (id) => leerHistorial().find((x) => x.id === id) || null,
      (id) => (typeof HistorialFotos !== 'undefined' ? HistorialFotos.obtener(id) : null),
      (hechos, err) => {
        if (err) { if (err.sesionVencida) { Nube.cerrarSesion(); marcarBotonNube(); abrirIngreso(true); } else if (avisar && !err.sinRed) mostrarToast('No se pudo subir a la nube: ' + err.message, 'error'); }
        else if (hechos && avisar) mostrarToast('☁ Subido: ya se ve en la PC', 'success');
        if (modoHistorial === 'nube' && modalHistorial && !modalHistorial.hidden) renderNube();
      });
  }
  window.addEventListener('online', () => subirANube(false));
  setTimeout(() => subirANube(false), 4000);

  function tarjetaNube(it) {
    const d = it.datos || {};
    const fecha = new Date(it.fecha).toLocaleString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    const nac = d.fechaNacimiento ? String(d.fechaNacimiento).split('-').reverse().join('/') + (d.edad != null ? ` (${d.edad} años)` : '') : '';
    const venc = d.fechaVencimiento ? String(d.fechaVencimiento).split('-').reverse().join('/') + (d.vigente === false ? ' · VENCIDO' : '') : '';
    const fila = (et, v) => v ? `<div class="hist-dato"><span>${esc(et)}</span><b>${esc(v)}</b></div>` : '';
    const tieneFoto = it.fotos && (it.fotos.frente || it.fotos.reverso);
    const id = esc(String(it.id));
    return `<div class="hist-card" data-id="${id}">
      ${tieneFoto ? `<button type="button" class="hist-foto" data-accion="foto" data-id="${id}" aria-label="Ver fotos"><img alt="" data-ruta="${esc(it.fotos.frente || it.fotos.reverso)}"><span>🔍</span></button>` : '<div class="hist-foto vacia">Sin foto</div>'}
      <div class="hist-info">
        <div class="hist-nombre">${esc(d.nombreCompleto || 'Sin nombre')}</div>
        <div class="hist-dni">DNI ${esc(d.dni || d.numero || '—')}${d.sexo ? ' · ' + esc(d.sexo) : ''}</div>
        ${fila('Nacimiento', nac)}${fila('Domicilio', d.domicilio)}${fila('CUIL', d.cuil)}${fila('Vencimiento', venc)}
        <div class="hist-fecha">Registrado: ${esc(fecha)}<span class="hist-aparato">${esc(it.aparato || '')}</span>${it.agente && Nube.esAdmin && Nube.esAdmin() ? `<span class="hist-agente">${esc(it.agente)}</span>` : ''}</div>
        <div class="hist-acciones">
          <button type="button" class="historial-btn" data-accion="ver" data-id="${id}">Abrir ficha</button>
          <button type="button" class="historial-btn delete" data-accion="borrar" data-id="${id}" aria-label="Borrar de la nube">🗑</button>
        </div>
      </div>
    </div>`;
  }
  let nubeLista = [];
  function pintarNube() {
    const q = sinAcentos(((document.getElementById('historial-buscar') || {}).value || '').trim().toUpperCase()).replace(/\./g, '');
    const lista = !q ? nubeLista : nubeLista.filter((it) => { const d = it.datos || {}; return sinAcentos([d.nombreCompleto, d.apellido, d.nombre, d.dni, d.numero, d.cuil, it.aparato].join(' ').toUpperCase()).replace(/\./g, '').includes(q); });
    if (!nubeLista.length) { historialLista.innerHTML = '<p class="empty-state">Todavía no hay lecturas en la nube</p>'; return; }
    if (!lista.length) { historialLista.innerHTML = '<p class="empty-state">Ninguna lectura coincide con la búsqueda</p>'; return; }
    historialLista.innerHTML = lista.map(tarjetaNube).join('');
    // miniaturas: se traen de a poco
    historialLista.querySelectorAll('img[data-ruta]').forEach((im) => { Nube.foto(im.dataset.ruta).then((u) => { if (u) im.src = u; }).catch(() => {}); });
    historialLista.querySelectorAll('[data-accion]').forEach((btn) => btn.addEventListener('click', async () => {
      const it = nubeLista.find((x) => String(x.id) === btn.dataset.id); if (!it) return;
      const f = it.fotos || {};
      if (btn.dataset.accion === 'foto') {
        const [fr, rv] = await Promise.all([Nube.foto(f.frente).catch(() => null), Nube.foto(f.reverso).catch(() => null)]);
        if ((fr || rv) && typeof VisorFoto !== 'undefined') {
          if (VisorFoto.setPrefijo) VisorFoto.setPrefijo('DNI_' + ((it.datos && (it.datos.dni || it.datos.numero)) || it.id));
          VisorFoto.abrir(fr || rv, fr ? 'Frente del DNI' : 'Reverso del DNI', fr && rv ? [{ src: fr, nombre: 'Frente del DNI' }, { src: rv, nombre: 'Reverso del DNI' }] : null);
        }
      } else if (btn.dataset.accion === 'ver') {
        btn.disabled = true;
        const [fr, rv] = await Promise.all([Nube.foto(f.frente).catch(() => null), Nube.foto(f.reverso).catch(() => null)]);
        render(it.datos || {});
        ultimaFotoDataUrl = fr || null; ultimaFotoCompletaUrl = null; ultimaFotoReversoUrl = rv || null;
        dniDeLaFoto = String((it.datos && (it.datos.dni || it.datos.numero)) || '');
        actualizarFotosFicha();
        if (resultado) resultado.hidden = false;
        cerrarHistorial();
      } else if (btn.dataset.accion === 'borrar') {
        if (!btn.dataset.seguro) { btn.dataset.seguro = '1'; btn.textContent = '¿Borrar de la nube? Tocá de nuevo'; btn.classList.add('confirmar'); setTimeout(() => { if (btn.isConnected) { delete btn.dataset.seguro; btn.textContent = '🗑'; btn.classList.remove('confirmar'); } }, 3500); return; }
        btn.disabled = true;
        try { await Nube.borrar(it.id); nubeLista = nubeLista.filter((x) => x !== it); pintarNube(); mostrarToast('Borrado de la nube', 'success'); }
        catch (e) { mostrarToast(e.message, 'error'); btn.disabled = false; }
      }
    }));
  }
  async function renderNube() {
    if (typeof Nube === 'undefined' || !Nube.activa()) {
      estadoNube('');
      historialLista.innerHTML = '<div class="empty-state">Para ver acá lo que se escanea en el celular y en la PC, tocá <b>☁ Nube</b> y conectá este aparato.<br><br><button type="button" class="btn btn-primary" id="btn-nube-ir">Conectar la nube</button></div>';
      const b = document.getElementById('btn-nube-ir'); if (b) b.addEventListener('click', abrirNube);
      return;
    }
    nubeLista = Nube.enCache(); pintarNube();
    const p = Nube.pendientes().length;
    estadoNube('Actualizando…' + (p ? ` · ${p} de este aparato sin subir todavía` : ''));
    try {
      if (p) await subirANube(false);
      nubeLista = await Nube.listar();
      const p2 = Nube.pendientes().length;
      estadoNube((nubeLista.length === 1 ? '1 lectura en total' : `${nubeLista.length} lecturas en total`) + (p2 ? ` · ${p2} de este aparato sin subir (falta internet)` : ''));
      if (modoHistorial === 'nube') pintarNube();
    } catch (e) { estadoNube(e.message + (nubeLista.length ? ' (se muestran las últimas que se vieron)' : ''), true); }
  }
  document.querySelectorAll('#hist-tabs .hist-tab').forEach((t) => t.addEventListener('click', () => {
    modoHistorial = t.dataset.modo;
    document.querySelectorAll('#hist-tabs .hist-tab').forEach((x) => x.classList.toggle('activa', x === t));
    if (modoHistorial === 'local') estadoNube('');
    if (btnLimpiarHistorial) btnLimpiarHistorial.hidden = modoHistorial === 'nube';
    renderHistorial();
  }));

  // configuración
  const modalNube = document.getElementById('modal-nube');
  const nubeMsg = document.getElementById('nube-msg');
  function msgNube(t, error) { if (!nubeMsg) return; nubeMsg.textContent = t || ''; nubeMsg.hidden = !t; nubeMsg.classList.toggle('error', !!error); }
  function abrirNube() {
    if (!modalNube || typeof Nube === 'undefined') return;
    if (Nube.modoServidor) { abrirIngreso(); return; }
    document.getElementById('nube-srv').hidden = true; document.getElementById('nube-gh').hidden = false; document.getElementById('nube-ayuda-gh').hidden = false;
    const c = Nube.config() || {};
    document.getElementById('nube-repo').value = c.repo || '';
    document.getElementById('nube-token').value = c.token ? '••••••••••••' : '';
    document.getElementById('nube-aparato').value = c.aparato || (/Android|iPhone|iPad/i.test(navigator.userAgent) ? 'Celular' : 'PC');
    document.getElementById('btn-nube-desconectar').hidden = !Nube.activa();
    msgNube(Nube.activa() ? '✓ Este aparato está conectado a ' + c.repo : '');
    modalNube.hidden = false;
  }
  const btnNube = document.getElementById('btn-nube'); if (btnNube) btnNube.addEventListener('click', abrirNube);
  const btnCerrarNube = document.getElementById('btn-cerrar-nube'); if (btnCerrarNube) btnCerrarNube.addEventListener('click', () => { modalNube.hidden = true; });
  const btnConectar = document.getElementById('btn-nube-conectar');
  if (btnConectar) btnConectar.addEventListener('click', async () => {
    if (Nube.modoServidor) { await ingresarServidor(btnConectar); return; }
    const anterior = Nube.config();
    let token = document.getElementById('nube-token').value.trim();
    if (/^•+$/.test(token) && anterior) token = anterior.token;
    try { Nube.guardarConfig(document.getElementById('nube-repo').value, token, document.getElementById('nube-aparato').value); }
    catch (e) { msgNube(e.message, true); return; }
    btnConectar.disabled = true; msgNube('Probando la conexión con GitHub…');
    try {
      await Nube.probar();
      // lo que ya estaba guardado en este aparato también se sube (una sola vez)
      if (!anterior) leerHistorial().slice().reverse().forEach((x) => Nube.encolar(x.id));
      msgNube('✓ Conectado. Lo que guardes acá se va a ver en los otros aparatos.');
      document.getElementById('btn-nube-desconectar').hidden = false;
      marcarBotonNube(); actualizarContadorHistorial();
      subirANube(true);
      if (modoHistorial === 'nube') renderNube();
    } catch (e) {
      if (anterior) { Nube.desconectar(); Nube.guardarConfig(anterior.repo, anterior.token, anterior.aparato); } else Nube.desconectar();
      msgNube(e.message, true);
    } finally { btnConectar.disabled = false; }
  });
  const btnDesconectar = document.getElementById('btn-nube-desconectar');
  if (btnDesconectar) btnDesconectar.addEventListener('click', () => {
    if (Nube.modoServidor) { salirServidor(); return; }
    Nube.desconectar(); marcarBotonNube(); actualizarContadorHistorial();
    btnDesconectar.hidden = true; document.getElementById('nube-token').value = '';
    msgNube('Este aparato ya no está conectado. Lo que está en GitHub no se borró.');
    if (modoHistorial === 'nube') renderNube();
  });

  // ---- v59: ingreso con usuario y contraseña (servidor) ----
  function abrirIngreso(obligatorio) {
    const u = Nube.activa() ? Nube.usuario() : null;
    document.getElementById('nube-srv').hidden = false; document.getElementById('nube-gh').hidden = true; document.getElementById('nube-ayuda-gh').hidden = true;
    modalNube.querySelector('h2').textContent = u ? '👤 Mi cuenta' : '👤 Ingresar';
    document.querySelectorAll('.srv-ing').forEach((l) => { l.hidden = !!u; });
    document.querySelector('.srv-sesion').hidden = !u;
    document.getElementById('srv-explica').textContent = u ? `Ingresaste como ${u.nombre || u.usuario}${u.rol === 'admin' ? ' (jefe: ves las lecturas de todo el personal)' : ''}. Cada lectura queda guardada a tu nombre.` : 'Ingresá con tu usuario y contraseña. Cada lectura queda guardada a tu nombre.';
    btnConectar.textContent = 'Ingresar'; btnConectar.hidden = !!u;
    const d = document.getElementById('btn-nube-desconectar'); d.textContent = 'Cerrar sesión'; d.hidden = !u;
    document.getElementById('btn-cerrar-nube').hidden = !!obligatorio && !u;
    msgNube(''); modalNube.hidden = false;
    if (!u) setTimeout(() => { const i = document.getElementById('srv-usuario'); if (i) i.focus(); }, 80);
  }
  async function ingresarServidor(btn) {
    btn.disabled = true; msgNube('Ingresando…');
    try {
      const s = await Nube.login(document.getElementById('srv-usuario').value, document.getElementById('srv-clave').value);
      document.getElementById('srv-clave').value = '';
      mostrarToast('Hola, ' + (s.nombre || s.usuario), 'success');
      modalNube.hidden = true; marcarBotonNube(); actualizarContadorHistorial();
      if (modoHistorial === 'nube') renderNube();
    } catch (e) { msgNube(e.message, true); } finally { btn.disabled = false; }
  }
  function salirServidor() {
    if (Nube.pendientes().length && !confirm('Hay lecturas de este celular que todavía no se subieron (falta internet). Si cerrás sesión ahora se pierden de la nube. ¿Cerrar igual?')) return;
    Nube.cerrarSesion(); marcarBotonNube(); actualizarContadorHistorial();
    if (modoHistorial === 'nube') renderNube();
    abrirIngreso(true);
  }
  const btnCambiar = document.getElementById('btn-srv-cambiar');
  if (btnCambiar) btnCambiar.addEventListener('click', async () => {
    try { await Nube.cambiarClave(document.getElementById('srv-nueva').value); document.getElementById('srv-nueva').value = ''; msgNube('✓ Contraseña cambiada.'); }
    catch (e) { msgNube(e.message, true); }
  });
  ['srv-usuario', 'srv-clave'].forEach((id) => { const el = document.getElementById(id); if (el) el.addEventListener('keydown', (e) => { if (e.key === 'Enter') btnConectar.click(); }); });
  // si la sesión venció (o nunca se ingresó), se pide ingresar: así cada lectura queda a nombre de alguien
  window.addEventListener('srv-sesion', () => { marcarBotonNube(); });
  if (typeof Nube !== 'undefined' && Nube.modoServidor) {
    if (!Nube.activa()) setTimeout(() => abrirIngreso(true), 600);
    else Nube.probar().then(() => marcarBotonNube()).catch((e) => { if (e.sesionVencida) { Nube.cerrarSesion(); abrirIngreso(true); } });
  }
  marcarBotonNube();

  async function procesarImagen(file) {
    const reader = new FileReader();
    reader.onload = async (e) => {
      const src = e.target.result; const imageEl = new Image();
      imageEl.onload = async () => {
        if (img) { img.src = src; img.hidden = false; } if (video) video.hidden = true; if (scanFrame) scanFrame.classList.remove('activo'); if (cameraHint) cameraHint.style.opacity = '0';
        detenerCamara(); setStatus('Procesando imagen…'); if (escaneoEstado) escaneoEstado.textContent = '🔍 Analizando…';
        
        let texto = null;
        try { texto = await DNIScanner.escanearImagen(imageEl); } catch (e) { log(e); }
        if (!texto && paisSeleccionado === 'arg' && typeof QRDNINuevo !== 'undefined') {
          const cf = canvasDesdeImagen(imageEl);
          const rq = await QRDNINuevo.decodificar(cf, { modo: 'frame', anchos: [Math.min(cf.width, 3000), 2000] });
          if (rq) { await exitoDNINuevo(rq, cf); return; }
        }

        // sin código: puede ser el REVERSO (líneas <<<, también si la foto está girada): se lee por OCR
        if (!texto && paisSeleccionado === 'arg' && typeof DomicilioOCR !== 'undefined') {
          const cf = canvasDesdeImagen(imageEl);
          await leerReversoDirecto(cf, { siFalla: () => {
            if (estado) { estado.textContent = '⚠️ No se detectó código ni las líneas <<<'; estado.classList.add('error'); }
            if (escaneoEstado) escaneoEstado.textContent = 'Probá con una imagen más nítida'; setStatus('Sin datos', 'error'); if (btnRepetir) btnRepetir.hidden = false; reproducirSonidoError(); vibrarError();
          } });
          return;
        }
        if (!texto) { if (estado) { estado.textContent = '⚠️ No se detectó código'; estado.classList.add('error'); } if (escaneoEstado) escaneoEstado.textContent = 'Probá con una imagen más nítida'; setStatus('Sin código', 'error'); if (btnRepetir) btnRepetir.hidden = false; reproducirSonidoError(); vibrarError(); return; }
        const paisDelDocumento = detectarPaisDelTexto(texto); const paisElegidoNombre = nombrePaisDesdeCodigo(paisSeleccionado);
        if (paisDelDocumento && paisDelDocumento !== paisSeleccionado) { const nd = nombrePaisDesdeCodigo(paisDelDocumento); mostrarErrorDocumento('Documento incorrecto', `Elegiste <strong>${paisElegidoNombre}</strong> pero este documento parece ser de <strong>${nd}</strong>.`); if (estado) { estado.textContent = `⚠️ Este documento es de ${nd}`; estado.classList.add('error'); } setStatus('Documento incorrecto', 'error'); if (btnRepetir) btnRepetir.hidden = false; destacarChipPais(paisDelDocumento); reproducirSonidoError(); vibrarError(); return; }
        
        const datos = parsearSeguro(texto);
        ultimaFotoDataUrl = src; ultimaFotoCompletaUrl = null;
        
        if (datos && (datos.dni || datos.numero || datos.apellido || datos.nombre)) { render(datos); if (estado) { estado.textContent = '✓ ' + (datos.nombreCompleto || datos.dni || datos.numero); estado.classList.remove('error'); estado.classList.add('ok'); } if (escaneoEstado) escaneoEstado.textContent = '✅ Escaneo OK'; setStatus('Escaneo OK', 'active'); if (btnRepetir) btnRepetir.hidden = false; reproducirSonidoExito(); vibrarExito(); setTimeout(completarDesdeFrente, 2500); precargarMotorMRZ(); return; }
        mostrarErrorDocumento('Documento no reconocido', `No pudimos interpretar este código como un documento de ${paisElegidoNombre}.`); if (estado) { estado.textContent = '⚠️ No se pudieron extraer datos'; estado.classList.add('error'); } setStatus('Sin datos', 'error'); if (btnRepetir) btnRepetir.hidden = false; reproducirSonidoError(); vibrarError();
      }; 
      imageEl.onerror = () => { mostrarToast('No se pudo abrir la imagen', 'error'); setStatus('Error', 'error'); };
      imageEl.src = src;
    }; reader.readAsDataURL(file);
  }

  function inicializarSelectorTipo() {
    const caja = document.getElementById('tipo-dni');
    const btns = document.querySelectorAll('.tipo-dni-btn[data-tipo]');
    if (!caja || !btns.length) return;
    const marcar = () => btns.forEach((b) => { const on = b.dataset.tipo === tipoDNI; b.classList.toggle('active', on); b.setAttribute('aria-checked', on ? 'true' : 'false'); });
    marcar();
    caja.hidden = paisSeleccionado !== 'arg';
    btns.forEach((b) => b.addEventListener('click', () => {
      if (b.dataset.tipo === tipoDNI) return;
      tipoDNI = b.dataset.tipo;
      try { localStorage.setItem(TIPO_KEY, tipoDNI); } catch (e) { /* nada */ }
      marcar();
      mostrarToast(tipoDNI === 'nuevo' ? 'DNI nuevo: frente con «Sacar foto», reverso por QR' : 'DNI viejo: frente por código de barras', 'success');
      // la cámara vuelve a arrancar buscando solo lo de este tipo
      if (stream) { detenerCamara(); iniciarCamara(); }
    }));
  }

  function inicializarSelectorPais() {
    const chips = document.querySelectorAll('.country-chip[data-country]'); if (!chips.length) return;
    chips.forEach(chip => { chip.classList.toggle('active', chip.dataset.country === paisSeleccionado); });
    chips.forEach(chip => {
      chip.addEventListener('click', () => {
        if (chip.disabled) return; paisSeleccionado = chip.dataset.country; localStorage.setItem(PAIS_KEY, paisSeleccionado);
        const cajaTipo = document.getElementById('tipo-dni'); if (cajaTipo) cajaTipo.hidden = paisSeleccionado !== 'arg';
        chips.forEach(c => c.classList.toggle('active', c === chip)); const nombrePais = chip.querySelector('.chip-name')?.textContent || '';
        mostrarToast(`País: ${nombrePais}`, 'success'); if (resultado) resultado.hidden = true;
        if (!stream && !img.hidden && img.src) { img.hidden = true; img.src = ''; video.hidden = false; iniciarCamara(); }
      });
    });
  }

  async function activarLinternaReverso() { if (!domicilioTrack || !domicilioFlashSoportado) return; try { await domicilioTrack.applyConstraints({ advanced: [{ torch: true }] }); domicilioFlashEncendido = true; if (domicilioFlashBtn) domicilioFlashBtn.classList.add('encendido'); } catch (e) {} }
  async function apagarLinternaReverso() { if (!domicilioTrack || !domicilioFlashEncendido) return; try { await domicilioTrack.applyConstraints({ advanced: [{ torch: false }] }); domicilioFlashEncendido = false; if (domicilioFlashBtn) domicilioFlashBtn.classList.remove('encendido'); } catch (e) {} }
  async function toggleLinternaReverso() { if (!domicilioTrack || !domicilioFlashSoportado) return; if (domicilioFlashEncendido) await apagarLinternaReverso(); else await activarLinternaReverso(); }
  
  async function abrirModalDomicilio() {
    if (!ultimoResultado && !modoReversoNuevo) { mostrarToast('Primero escaneá el frente', 'error'); return; }
    // si el frente todavía se está completando (DNI viejo), se corta ya: el reverso no espera (el vencimiento sale de las líneas <<<)
    if (!modoReversoNuevo && ocrFrenteEnCurso && typeof DomicilioOCR !== 'undefined' && DomicilioOCR.abortarFrente) DomicilioOCR.abortarFrente();
    
    // 🔥 PRECARGA TESSERACT
    if (typeof DomicilioOCR !== 'undefined' && DomicilioOCR.precargar) {
      DomicilioOCR.precargar().catch(console.warn);
      // motor de las líneas <<< (sexo / vencimiento que no vinieron con el frente): se carga mientras se abre la cámara
      if (ultimoResultado && (!ultimoResultado.sexo || !ultimoResultado.fechaVencimiento) && DomicilioOCR.precargarMRZ) DomicilioOCR.precargarMRZ();
    }

    modoFotoReverso = false; if (btnCapturarDomicilio) { btnCapturarDomicilio.textContent = TEXTO_BTN_CAPTURAR; btnCapturarDomicilio.disabled = false; }
    if (domInputCuil) domInputCuil.classList.remove('dato-calculado');
    if (modalDomicilio) modalDomicilio.hidden = false; if (domicilioPreview) domicilioPreview.hidden = true; if (domicilioResultado) domicilioResultado.hidden = true; if (domicilioProgress) domicilioProgress.hidden = true;
    if (btnCapturarDomicilio) btnCapturarDomicilio.hidden = false; if (btnReintentarDomicilio) btnReintentarDomicilio.hidden = true; if (btnGuardarDomicilio) btnGuardarDomicilio.hidden = true;
    [domInputDomicilio, domInputNacimiento, domInputCuil, domInputVencimiento, domInputNacionalidad].forEach(inp => { if (inp) inp.value = ''; });
    try {
      domicilioStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
      if (domicilioVideo) { domicilioVideo.srcObject = domicilioStream; domicilioVideo.hidden = false; try { await domicilioVideo.play(); } catch (e) {} }
      
      domicilioTrack = domicilioStream.getVideoTracks()[0]; const caps = domicilioTrack.getCapabilities ? domicilioTrack.getCapabilities() : {};
      if ((caps.focusMode || []).includes('continuous')) {
        domicilioTrack.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
      }
      
      domicilioFlashSoportado = !!caps.torch; if (domicilioFlashBtn) { if (domicilioFlashSoportado) { domicilioFlashBtn.style.display = 'flex'; } else { domicilioFlashBtn.style.display = 'none'; } }
      await new Promise((resolve) => { if (domicilioVideo.videoWidth > 0) return resolve(); const check = setInterval(() => { if (domicilioVideo.videoWidth > 0) { clearInterval(check); resolve(); } }, 100); setTimeout(() => { clearInterval(check); resolve(); }, 2000); });
      prepararMarcoDomicilio(); iniciarMonitorLuz();

      // v44: con el frente ya leído, el reverso se lee de UNA foto (no hay que sostener el DNI en el marco).
      // Si no, el auto-escaneo de siempre (DNI nuevo sin frente, otros casos).
      if (usarModoFoto()) prepararModoFoto(); else iniciarAutoScanDomicilio();
    } catch (e) {
      // sin cámara en la página: si se puede, la cámara del celular (foto) en lugar de cerrar
      if (usarModoFoto() && camaraNativaUsable()) {
        modoFotoReverso = true;
        if (domicilioVideo) domicilioVideo.hidden = true;
        asegurarBotonCamaraNativa(true);
        mostrarToast('Tocá «Cámara del celular» para sacarle una foto al reverso', 'error');
      } else { mostrarToast('No se pudo acceder a la cámara', 'error'); if (modalDomicilio) modalDomicilio.hidden = true; }
    }
  }

  // ===== REVERSO CON UNA FOTO (v44) =====
  // Antes: el OCR corría sobre el video y había que sostener el DNI quieto dentro del marco hasta que leyera.
  // Ahora: se toca «Sacar foto», se saca una foto en alta resolución, se apaga la cámara (el DNI se puede soltar)
  // y de esa foto se leen el domicilio y el CUIL. La tarjeta se ubica sola dentro de la foto: no hace falta que
  // quede justo en el marco. El CUIL se controla con el DNI del frente y su dígito verificador.
  let modoFotoReverso = false;
  const TEXTO_BTN_CAPTURAR = btnCapturarDomicilio ? btnCapturarDomicilio.textContent : '📸 Capturar y leer';
  const HINT_FOTO = 'Mostrá el reverso quieto: la foto se saca sola';
  const hintBase = () => (modoFotoReverso ? HINT_FOTO : HINT_OK);

  function usarModoFoto() {
    return !modoReversoNuevo && paisSeleccionado === 'arg' && !!ultimoResultado && !!(ultimoResultado.dni || ultimoResultado.numero) &&
      typeof DomicilioOCR !== 'undefined' && typeof DomicilioOCR.leerReversoFoto === 'function';
  }
  // la cámara del sistema (input con capture) funciona en el navegador; en la APK depende de la app, así que ahí no se ofrece
  function camaraNativaUsable() { return !(DomicilioOCR.nativoDisponible && DomicilioOCR.nativoDisponible()); }

  function prepararModoFoto() {
    modoFotoReverso = true;
    autoScanActivo = false; autoScanProcesando = false;
    if (domicilioProgress) domicilioProgress.hidden = true;
    if (btnCapturarDomicilio) { btnCapturarDomicilio.textContent = '📸 Sacar foto'; btnCapturarDomicilio.hidden = false; btnCapturarDomicilio.disabled = false; }
    asegurarBotonCamaraNativa(camaraNativaUsable());
    const txt = document.getElementById('dni-marco-hint'); if (txt) txt.textContent = HINT_FOTO;
    // la resolución alta se pide ya, mientras se acomoda el DNI: así la foto sale nítida y sin esperar
    if (typeof subirResolucion === 'function') subirResolucion();
    iniciarAutoFoto();
  }

  // ===== FOTO AUTOMÁTICA DEL REVERSO (v46) =====
  // Cada ~0,35 s se mira si la imagen del marco está quieta. Si lleva medio segundo quieta, una lectura rápida
  // (menos de 1 s, motor OCR-B) confirma que hay líneas <<< (es el reverso); ahí se saca la foto sola.
  // El botón «Sacar foto» sigue funcionando igual.
  let autoFotoTimer = null, autoFotoOcupado = false, miniPrev = null, quietoDesde = 0;
  function miniGris() {
    try {
      const r = rectEnVideo(domicilioVideo, marcoClient(), 0.1);
      if (r.w < 20 || r.h < 20) return null;
      const c = document.createElement('canvas'); c.width = 64; c.height = 40;
      const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(domicilioVideo, r.x, r.y, r.w, r.h, 0, 0, 64, 40);
      const d = x.getImageData(0, 0, 64, 40).data, g = new Uint8Array(64 * 40);
      for (let i = 0, j = 0; i < g.length; i++, j += 4) g[i] = (d[j] * 3 + d[j + 1] * 6 + d[j + 2]) / 10;
      return g;
    } catch (e) { return null; }
  }
  function detenerAutoFoto() { if (autoFotoTimer) { clearInterval(autoFotoTimer); autoFotoTimer = null; } miniPrev = null; quietoDesde = 0; }
  function iniciarAutoFoto() {
    detenerAutoFoto();
    if (typeof DomicilioOCR === 'undefined' || !DomicilioOCR.pareceReverso) return;
    if (DomicilioOCR.precargarMRZ) DomicilioOCR.precargarMRZ();
    autoFotoTimer = setInterval(async () => {
      if (!modoFotoReverso || autoFotoOcupado || !domicilioStream || !domicilioVideo || !domicilioVideo.videoWidth) return;
      const m = miniGris(); if (!m) return;
      const prev = miniPrev; miniPrev = m;
      if (!prev) return;
      let dif = 0; for (let i = 0; i < m.length; i++) dif += Math.abs(m[i] - prev[i]);
      dif /= m.length;
      if (dif > 7) { quietoDesde = 0; return; }   // se está moviendo
      const ahora = Date.now();
      if (!quietoDesde) quietoDesde = ahora;
      if (ahora - quietoDesde < 500) return;
      autoFotoOcupado = true;
      try {
        const c = await capturarMasNitidoRecortado(1, 0);
        const es = c && await DomicilioOCR.pareceReverso(c);
        if (es && modoFotoReverso && domicilioStream) {
          const txt = document.getElementById('dni-marco-hint'); if (txt) txt.textContent = '✓ Reverso detectado · sacando foto…';
          detenerAutoFoto();
          await tomarFotoReverso();
        } else quietoDesde = ahora;   // no era el reverso: se vuelve a mirar en medio segundo
      } catch (e) { /* sigue mirando */ } finally { autoFotoOcupado = false; }
    }, 350);
  }

  function asegurarBotonCamaraNativa(mostrar) {
    let b = document.getElementById('btn-camara-nativa');
    if (!b && mostrar && btnCapturarDomicilio && btnCapturarDomicilio.parentNode) {
      const inp = document.createElement('input');
      inp.type = 'file'; inp.accept = 'image/*'; inp.setAttribute('capture', 'environment'); inp.hidden = true; inp.id = 'input-camara-nativa';
      inp.addEventListener('change', async () => {
        const f = inp.files && inp.files[0]; inp.value = '';
        if (!f) return;
        try { await procesarFotoReverso(await canvasDeBlob(f), null); }
        catch (e) { console.warn('Foto del reverso:', e); mostrarToast('No se pudo abrir la foto', 'error'); }
      });
      inp.addEventListener('cancel', () => { if (!domicilioStream && modoFotoReverso && modalDomicilio && !modalDomicilio.hidden) reintentarDomicilio(); });
      document.body.appendChild(inp);
      b = document.createElement('button');
      b.type = 'button'; b.id = 'btn-camara-nativa'; b.className = 'btn btn-secondary btn-sm';
      b.textContent = '📷 Cámara del celular';
      b.title = 'Sacar la foto con la cámara del teléfono';
      b.addEventListener('click', () => { detenerCamaraModal(); inp.click(); });
      btnCapturarDomicilio.parentNode.insertBefore(b, btnCapturarDomicilio);
    }
    if (b) b.hidden = !mostrar;
  }

  // foto (archivo o blob) → canvas de hasta 2600 px de lado, ya derecha (respeta la orientación de la foto)
  async function canvasDeBlob(blob) {
    let bmp = null;
    try { bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' }); } catch (e) { bmp = null; }
    if (!bmp) {
      bmp = await new Promise((ok, no) => { const im = new Image(); im.onload = () => ok(im); im.onerror = () => no(new Error('imagen')); im.src = URL.createObjectURL(blob); });
    }
    const w0 = bmp.width || bmp.naturalWidth, h0 = bmp.height || bmp.naturalHeight;
    const k = Math.min(1, 2600 / Math.max(w0, h0));
    const c = document.createElement('canvas'); c.width = Math.round(w0 * k); c.height = Math.round(h0 * k);
    const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(bmp, 0, 0, c.width, c.height);
    if (bmp.close) bmp.close();
    return c;
  }

  let tomandoFoto = false;
  async function tomarFotoReverso() {
    if (tomandoFoto) return;
    if (!domicilioVideo || !domicilioVideo.videoWidth) { mostrarToast('La cámara todavía no está lista', 'error'); return; }
    tomandoFoto = true; detenerAutoFoto();
    try { await tomarFotoReversoInterno(); } finally { tomandoFoto = false; }
  }
  async function tomarFotoReversoInterno() {
    if (btnCapturarDomicilio) btnCapturarDomicilio.disabled = true;
    asegurarBotonCamaraNativa(false);
    const txt = document.getElementById('dni-marco-hint'); if (txt) txt.textContent = '📸 Sacando foto… no muevas el DNI';
    let foto = null, marcoRel = null;
    // 1) foto del sensor (máxima resolución, con autofoco), si el navegador lo permite
    try {
      if (typeof ImageCapture !== 'undefined' && domicilioTrack && domicilioTrack.readyState === 'live') {
        const ic = new ImageCapture(domicilioTrack);
        const blob = await Promise.race([ic.takePhoto(), new Promise((_, no) => setTimeout(() => no(new Error('tiempo')), 2500))]);
        foto = await canvasDeBlob(blob);
        try { const r = rectEnVideo(domicilioVideo, marcoClient(), 0); const vw = domicilioVideo.videoWidth, vh = domicilioVideo.videoHeight;
          if (r.w > 50 && r.h > 50) marcoRel = [r.x / vw, r.y / vh, (r.x + r.w) / vw, (r.y + r.h) / vh]; } catch (e) { marcoRel = null; }
      }
    } catch (e) { foto = null; }
    // 2) si no: el cuadro más nítido del video, ENTERO (la tarjeta se ubica sola; se guarda dónde estaba el marco por las dudas)
    if (!foto) {
      foto = await capturarMasNitido(domicilioVideo, 3, 70);
      try { const r = rectEnVideo(domicilioVideo, marcoClient(), 0); const vw = domicilioVideo.videoWidth, vh = domicilioVideo.videoHeight;
        if (r.w > 50 && r.h > 50) marcoRel = [r.x / vw, r.y / vh, (r.x + r.w) / vw, (r.y + r.h) / vh]; } catch (e) { marcoRel = null; }
    }
    if (btnCapturarDomicilio) btnCapturarDomicilio.disabled = false;
    detenerCamaraModal();
    vibrarExito();
    await procesarFotoReverso(foto, marcoRel);
  }

  async function procesarFotoReverso(foto, marcoRel) {
    modoFotoReverso = true;
    ocultarMarcoDomicilio(); detenerMonitorLuz();
    if (btnCapturarDomicilio) btnCapturarDomicilio.hidden = true;
    asegurarBotonCamaraNativa(false);
    if (domicilioVideo) domicilioVideo.hidden = true;
    if (domicilioPreview) { domicilioPreview.src = fotoEnderezada(foto, zonaRel(foto, marcoRel)).toDataURL('image/jpeg', 0.92); domicilioPreview.hidden = false; }   // (calidad alta: se puede ampliar)
    if (domicilioResultado) domicilioResultado.hidden = true;
    if (domicilioProgress) domicilioProgress.hidden = false;
    if (domicilioProgressFill) domicilioProgressFill.style.width = '0%';
    if (domicilioProgressText) domicilioProgressText.textContent = '✓ Foto lista: ya podés soltar el DNI · leyendo domicilio y CUIL…';
    const dni = String((ultimoResultado && (ultimoResultado.dni || ultimoResultado.numero)) || '').replace(/\D/g, '');
    const sexo = String((ultimoResultado && ultimoResultado.sexo) || '');
    let r = null;
    // v57: DNI nuevo: el QR de la misma foto (en el hilo aparte) corrige trámite, ejemplar, emisión y nombres del frente
    const pQRf = (tipoDNI === 'nuevo' && typeof QRDNINuevo !== 'undefined') ? QRDNINuevo.decodificar(foto).catch(() => null) : null;
    // y si falta el vencimiento o el sexo (DNI viejo leído por el código de barras), las líneas <<<
    const conMRZf = !!(ultimoResultado && (!ultimoResultado.fechaVencimiento || !ultimoResultado.sexo));
    try {
      r = await DomicilioOCR.leerReversoFoto(foto, { dni, sexo, marcoRel, tipo: tipoDNI, conMRZ: conMRZf }, (p) => { if (domicilioProgressFill) domicilioProgressFill.style.width = Math.round(p * 100) + '%'; });
    } catch (e) { console.warn('Reverso (foto):', e); }
    const idM = r && r.identidad && r.identidad.dni === dni ? r.identidad : null;
    if (idM) ultimaIdentidad = Object.assign({}, ultimaIdentidad || {}, { sexo: idM.sexo, fechaVencimiento: (r && r.fechaVencimiento) || (ultimaIdentidad && ultimaIdentidad.fechaVencimiento), checks: idM.checks });
    if (pQRf) {
      const rq = await Promise.race([pQRf, new Promise((ok) => setTimeout(() => ok(null), 4000))]);
      if (rq && rq.datos && String(rq.datos.dni) === dni) ultimaIdentidad = combinarIdentidad(rq.datos, idM ? Object.assign({}, idM, { fechaVencimiento: (r && r.fechaVencimiento) || idM.fechaVencimiento }) : ultimaIdentidad);
    }
    if (idM && ultimoResultado && !ultimoResultado.sexo && idM.checks && idM.checks.nacimiento && idM.checks.vencimiento) ultimoResultado.sexo = idM.sexo;
    // CUIL: si no se pudo leer, se calcula con el DNI y el sexo (y se avisa que hay que confirmarlo)
    let cuil = r && r.cuil, cuilCalculado = false;
    if (!cuil && dni && DomicilioOCR.calcularCUIL) { cuil = DomicilioOCR.calcularCUIL(dni, sexo); cuilCalculado = !!cuil; }

    if (domInputDomicilio) domInputDomicilio.value = (r && r.domicilio) || '';
    if (domInputNacimiento) domInputNacimiento.value = (r && r.lugarNacimiento) || '';
    if (domInputCuil) domInputCuil.value = cuil || '';
    if (domInputVencimiento) domInputVencimiento.value = (ultimoResultado && ultimoResultado.fechaVencimiento) || (r && r.fechaVencimiento) || '';
    if (domInputNacionalidad) domInputNacionalidad.value = (ultimoResultado && ultimoResultado.nacionalidad) || (idM && idM.nacionalidad) || '';
    if (domicilioProgress) domicilioProgress.hidden = true;
    if (domicilioResultado) domicilioResultado.hidden = false;
    if (btnGuardarDomicilio) btnGuardarDomicilio.hidden = false;
    if (btnReintentarDomicilio) btnReintentarDomicilio.hidden = false;
    mostrarDebugOCR(((r && r.raw) || '') + (r ? `\n\n[${r.via} · ${r.ms} ms]` : ''));

    const estadoCuil = cuilCalculado ? '⚠ CUIL calculado con DNI y sexo: confirmalo con el documento'
      : cuil ? '✓ CUIL coincide con el DNI' : '';
    const info = document.querySelector('.domicilio-info');
    if (info) info.textContent = [`${(ultimoResultado && ultimoResultado.nombreCompleto) || ''} · DNI ${dni}`, estadoCuil].filter(Boolean).join(' · ');
    if (domInputCuil) domInputCuil.classList.toggle('dato-calculado', cuilCalculado);

    const faltan = [!(r && r.domicilio) && 'domicilio', !cuil && 'CUIL'].filter(Boolean);
    if (faltan.length) mostrarToast('No se leyó: ' + faltan.join(' ni ') + '. Escribilo o tocá Reintentar.', 'error');
    else if (cuilCalculado) mostrarToast('✓ Domicilio leído · CUIL calculado: revisalo', 'success');
    else { mostrarToast('✓ Domicilio y CUIL leídos', 'success'); reproducirSonidoExito(); }
  }
  
  async function cerrarModalDomicilio() {
    detenerMonitorLuz(); ocultarMarcoDomicilio();
    autoScanActivo = false;
    autoScanProcesando = false;
    await apagarLinternaReverso(); if (domicilioStream) { domicilioStream.getTracks().forEach(t => t.stop()); domicilioStream = null; } if (domicilioVideo) domicilioVideo.srcObject = null;
    if (modalDomicilio) modalDomicilio.hidden = true; domicilioTrack = null; domicilioFlashSoportado = false; domicilioFlashEncendido = false; if (domicilioFlashBtn) domicilioFlashBtn.classList.remove('encendido');
    if (modoReversoNuevo && !ultimoResultado && btnCamara) btnCamara.hidden = false;
    modoReversoNuevo = false;
    modoFotoReverso = false; detenerAutoFoto(); asegurarBotonCamaraNativa(false);
    if (btnCapturarDomicilio) { btnCapturarDomicilio.textContent = TEXTO_BTN_CAPTURAR; btnCapturarDomicilio.disabled = false; }
  }

  function detenerCamaraModal() {
    detenerMonitorLuz(); ocultarMarcoDomicilio(); if (typeof detenerAutoFoto === 'function') detenerAutoFoto();
    if (domicilioStream) { domicilioStream.getTracks().forEach(t => t.stop()); domicilioStream = null; }
    domicilioTrack = null;
    apagarLinternaReverso();
  }

  async function reintentarDomicilio() { 
    if (domicilioPreview) domicilioPreview.hidden = true; 
    if (domicilioResultado) domicilioResultado.hidden = true; 
    if (domicilioProgress) domicilioProgress.hidden = true; 
    if (btnReintentarDomicilio) btnReintentarDomicilio.hidden = true; 
    if (btnGuardarDomicilio) btnGuardarDomicilio.hidden = true; 
    await abrirModalDomicilio(); 
  }
  
  // ===== PARCHES: reverso, cámara, DNI nuevo =====
  function mostrarDebugOCR(raw) {
    let pre = document.getElementById('dom-debug-pre');
    if (!pre && domicilioResultado) {
      const det = document.createElement('details');
      det.className = 'raw-data';
      det.innerHTML = '<summary>Ver texto leído por el OCR</summary><pre id="dom-debug-pre"></pre>';
      domicilioResultado.appendChild(det);
      pre = det.querySelector('pre');
    }
    if (pre) pre.textContent = raw || '';
  }

  async function esperarVideoDomicilio(ms = 3000) {
    const t0 = Date.now();
    while (domicilioVideo && !domicilioVideo.videoWidth && Date.now() - t0 < ms) {
      await new Promise(r => setTimeout(r, 100));
    }
    return !!(domicilioVideo && domicilioVideo.videoWidth);
  }

  const RATIO_DNI = 1.586;        // proporción de la tarjeta (85,6 x 54 mm)
  const UMBRAL_OSCURO = 85;       // luma media (0-255) por debajo de la cual se prende la linterna
  const UMBRAL_REFLEJO = 0.04;    // fracción de píxeles "quemados" a partir de la cual hay reflejo
  const HINT_OK = 'Encajá el reverso del DNI en el marco';
  let monitorLuz = null, ultimoCambioLinterna = 0, noEncenderHasta = 0, linternaManual = false;

  // ---------- Marco con forma de DNI ----------
  // Zona del video que realmente se ve (si el CSS usa object-fit: contain hay franjas vacías)
  function areaVisible(videoEl) {
    const vr = videoEl.getBoundingClientRect();
    const vw = videoEl.videoWidth, vh = videoEl.videoHeight;
    const fit = getComputedStyle(videoEl).objectFit;
    if (vw && vh && (fit === 'contain' || fit === 'scale-down')) {
      const s = Math.min(vr.width / vw, vr.height / vh), w = vw * s, h = vh * s;
      return { left: vr.left + (vr.width - w) / 2, top: vr.top + (vr.height - h) / 2, width: w, height: h };
    }
    return { left: vr.left, top: vr.top, width: vr.width, height: vr.height };
  }

  function marcoClient() {
    const vr = areaVisible(domicilioVideo);
    let w = vr.width * 0.92, h = w / RATIO_DNI;
    if (h > vr.height * 0.92) { h = vr.height * 0.92; w = h * RATIO_DNI; }
    return { left: vr.left + (vr.width - w) / 2, top: vr.top + (vr.height - h) / 2, width: w, height: h };
  }

  // Pasa un rectángulo de pantalla a píxeles del video (respeta object-fit: cover / contain / fill)
  function rectEnVideo(videoEl, m, margen = 0) {
    const vr = videoEl.getBoundingClientRect();
    const vw = videoEl.videoWidth, vh = videoEl.videoHeight;
    const fit = getComputedStyle(videoEl).objectFit;
    let sx, sy;
    if (fit === 'cover') sx = sy = Math.max(vr.width / vw, vr.height / vh);
    else if (fit === 'contain' || fit === 'scale-down') sx = sy = Math.min(vr.width / vw, vr.height / vh);
    else { sx = vr.width / vw; sy = vr.height / vh; }
    const offX = (vr.width - vw * sx) / 2, offY = (vr.height - vh * sy) / 2;
    let x = (m.left - vr.left - offX) / sx, y = (m.top - vr.top - offY) / sy;
    let w = m.width / sx, h = m.height / sy;
    const mx = w * margen, my = h * margen;
    x -= mx; y -= my; w += 2 * mx; h += 2 * my;
    const x0 = Math.max(0, x), y0 = Math.max(0, y);
    return { x: x0, y: y0, w: Math.min(vw, x + w) - x0, h: Math.min(vh, y + h) - y0 };
  }

  function posicionarMarco() {
    const marco = document.getElementById('dni-marco');
    const wrap = document.getElementById('domicilio-camera-wrap');
    if (!marco || !wrap || !domicilioVideo || !domicilioVideo.videoWidth) return;
    const m = marcoClient(), wr = wrap.getBoundingClientRect();
    Object.assign(marco.style, {
      left: (m.left - wr.left) + 'px', top: (m.top - wr.top) + 'px',
      width: m.width + 'px', height: m.height + 'px'
    });
  }

  function prepararMarcoDomicilio() {
    const wrap = document.getElementById('domicilio-camera-wrap');
    if (!wrap) return;
    if (!document.getElementById('dni-marco-css')) {
      const st = document.createElement('style');
      st.id = 'dni-marco-css';
      st.textContent =
        '.dni-marco{position:absolute;z-index:2;display:none;border:2px solid rgba(255,255,255,.95);border-radius:10px;box-shadow:0 0 0 9999px rgba(0,0,0,.45);pointer-events:none;transition:border-color .2s}' +
        '.dni-marco.alerta{border-color:#fbbf24}' +
        '.dni-marco-hint{position:absolute;left:50%;bottom:6px;transform:translateX(-50%);white-space:nowrap;max-width:96%;overflow:hidden;text-overflow:ellipsis;background:rgba(0,0,0,.65);color:#fff;font-size:12px;padding:4px 10px;border-radius:12px}';
      document.head.appendChild(st);
    }
    if (getComputedStyle(wrap).position === 'static') wrap.style.position = 'relative';
    wrap.style.overflow = 'hidden';
    const guia = wrap.querySelector('.domicilio-guia');
    if (guia) guia.style.display = 'none';          // reemplaza la guía vieja de texto
    let marco = document.getElementById('dni-marco');
    if (!marco) {
      marco = document.createElement('div');
      marco.id = 'dni-marco';
      marco.className = 'dni-marco';
      marco.innerHTML = '<span class="dni-marco-hint" id="dni-marco-hint"></span>';
      wrap.appendChild(marco);
    }
    marco.style.display = 'block';
    document.getElementById('dni-marco-hint').textContent = HINT_OK;
    linternaManual = false; noEncenderHasta = 0; ultimoCambioLinterna = 0;
    posicionarMarco();
  }

  function ocultarMarcoDomicilio() {
    const marco = document.getElementById('dni-marco');
    if (marco) marco.style.display = 'none';
  }
  window.addEventListener('resize', posicionarMarco);

  // ---------- Linterna inteligente + aviso de reflejo ----------
  function decidirLuz(e) {
    let accion = null;
    if (e.soportada && !e.manual && e.ahora - e.ultimoCambio > 1500) {
      if (e.encendida && e.quemado > UMBRAL_REFLEJO) accion = 'apagar';          // el flash suele ser la causa del reflejo
      else if (!e.encendida && e.media < UMBRAL_OSCURO && e.ahora >= e.noEncenderHasta) accion = 'encender';
    }
    const hint = e.quemado > UMBRAL_REFLEJO ? 'Hay reflejo: inclinalo un poco'
      : (e.media < 60 ? 'Poca luz: acercate a una lámpara' : hintBase());
    return { accion, hint };
  }

  function medirLuz() {
    const r = rectEnVideo(domicilioVideo, marcoClient(), 0);
    if (r.w < 10 || r.h < 10) return null;
    const w = 96, h = Math.max(2, Math.round(w * r.h / r.w));
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(domicilioVideo, r.x, r.y, r.w, r.h, 0, 0, w, h);
    const d = x.getImageData(0, 0, w, h).data;
    let suma = 0, quemados = 0;
    for (let i = 0; i < d.length; i += 4) {
      const l = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      suma += l; if (l >= 250) quemados++;
    }
    const n = d.length / 4;
    return { media: suma / n, quemado: quemados / n };
  }

  function detenerMonitorLuz() { if (monitorLuz) { clearInterval(monitorLuz); monitorLuz = null; } }

  function iniciarMonitorLuz() {
    detenerMonitorLuz();
    monitorLuz = setInterval(async () => {
      if (!domicilioVideo || !domicilioVideo.videoWidth) return;
      const luz = medirLuz();
      if (!luz) return;
      const ahora = Date.now();
      const { accion, hint } = decidirLuz({
        media: luz.media, quemado: luz.quemado, encendida: domicilioFlashEncendido,
        soportada: domicilioFlashSoportado, manual: linternaManual,
        ahora, ultimoCambio: ultimoCambioLinterna, noEncenderHasta
      });
      if (accion === 'encender') { await activarLinternaReverso(); ultimoCambioLinterna = ahora; }
      if (accion === 'apagar') { await apagarLinternaReverso(); ultimoCambioLinterna = ahora; noEncenderHasta = ahora + 6000; }
      const marco = document.getElementById('dni-marco'), txt = document.getElementById('dni-marco-hint');
      if (txt) txt.textContent = hint;
      if (marco) marco.classList.toggle('alerta', hint !== hintBase());
    }, 600);
  }

  // ---------- Alta resolución (mismo campo de visión que la vista previa) ----------
  async function subirResolucion() {
    if (!domicilioTrack || !domicilioTrack.applyConstraints) return;
    try {
      await domicilioTrack.applyConstraints({ width: { ideal: 3840 }, height: { ideal: 2160 } });
      await new Promise(r => setTimeout(r, 600));   // que se estabilice y vuelva a enfocar
      posicionarMarco();
    } catch (e) { /* el teléfono no lo permite: se sigue con la resolución actual */ }
  }

  // ---------- Captura recortada al marco (elige el cuadro más nítido) ----------
  async function capturarMasNitidoRecortado(n = 2, pausaMs = 100) {
    let mejor = null, mejorScore = -1;
    for (let i = 0; i < n; i++) {
      let r = rectEnVideo(domicilioVideo, marcoClient(), 0.2);   // margen amplio: el DNI no siempre está justo en el marco
      let rel = null;
      if (r.w < 50 || r.h < 50) r = { x: 0, y: 0, w: domicilioVideo.videoWidth, h: domicilioVideo.videoHeight };
      else rel = marcoRelativo(domicilioVideo, marcoClient(), r);
      const c = document.createElement('canvas');
      c.width = Math.round(r.w); c.height = Math.round(r.h);
      c.getContext('2d').drawImage(domicilioVideo, r.x, r.y, r.w, r.h, 0, 0, c.width, c.height);
      c.marcoRel = rel;
      const s = nitidez(c);
      if (s > mejorScore) { mejorScore = s; mejor = c; }
      if (i < n - 1) await new Promise(r2 => setTimeout(r2, pausaMs));
    }
    return mejor;
  }
  let modoReversoNuevo = false;
  let ultimaIdentidad = null, tramiteReverso = null;

  function datosDesdeIdentidad(id) {
    const apellido = id.apellido || '', nombre = id.nombre || '';
    const hoy = new Date();
    let edad = null;
    if (id.fechaNacimiento) {
      const [y, m, d] = id.fechaNacimiento.split('-').map(Number);
      edad = hoy.getFullYear() - y - ((hoy.getMonth() + 1 < m || (hoy.getMonth() + 1 === m && hoy.getDate() < d)) ? 1 : 0);
    }
    return {
      pais: 'ARG', paisNombre: 'Argentina', metodo: id.fuente === 'qr' ? 'qr' : 'mrz', tipoDocumento: 'DNI (lectura del reverso)',
      tramite: id.tramite || null, ejemplar: id.ejemplar || null, fechaEmision: id.fechaEmision || null,
      dni: id.dni, numero: id.dni, numeroValido: /^\d{7,8}$/.test(id.dni || ''),
      apellido, nombre, nombreCompleto: `${apellido} ${nombre}`.trim(),
      sexo: id.sexo || null, fechaNacimiento: id.fechaNacimiento, edad,
      nacionalidad: id.nacionalidad || 'ARGENTINA', fechaVencimiento: id.fechaVencimiento || null,
      vigente: id.fechaVencimiento ? new Date(id.fechaVencimiento + 'T23:59:59') >= hoy : null,
      mrzVerificada: !!id.verificada, nombreTruncado: !!id.truncado, cruceQRMRZ: id.cruceMRZ == null ? null : id.cruceMRZ
    };
  }

  // Une lo del QR (apellido, nombres, DNI, nacimiento, trámite, ejemplar: más confiable que el OCR)
  // con lo de la MRZ (sexo y vencimiento), y cruza ambos como control.
  function combinarIdentidad(qr, ident) {
    if (!qr) return ident || null;
    const out = Object.assign({}, ident || {}, {
      dni: qr.dni, apellido: qr.apellido, nombre: qr.nombre, truncado: false,
      fechaNacimiento: qr.fechaNacimiento, tramite: qr.tramite, ejemplar: qr.ejemplar,
      fechaEmision: qr.fechaEmision, fuente: 'qr'
    });
    out.cruceMRZ = ident && ident.dni ? (ident.dni === qr.dni && ident.fechaNacimiento === qr.fechaNacimiento) : null;
    out.verificada = ident ? out.cruceMRZ === true : true;
    return out;
  }

  // Botón junto a "Activar cámara / Subir imagen" (se crea por JS, no hace falta tocar el HTML)
  function inyectarBotonDNINuevo() {
    const cont = document.querySelector('.camera-actions');
    if (!cont || document.getElementById('btn-dni-nuevo')) return;
    const b = document.createElement('button');
    b.type = 'button'; b.id = 'btn-dni-nuevo'; b.className = 'btn btn-secondary';
    b.innerHTML = '<span>DNI nuevo: leer reverso</span>';
    b.addEventListener('click', abrirReversoDNINuevo);
    cont.appendChild(b);
  }

  async function abrirReversoDNINuevo() {
    detenerCamara();                 // apaga la cámara del frente
    modoReversoNuevo = true;
    await abrirModalDomicilio();
  }

  // Hasta 3 intentos, suma lo que encuentra y corta cuando tiene todo lo necesario.
  async function iniciarAutoScanDomicilio() {
    const MAX_INTENTOS = 3;
    autoScanActivo = true;
    autoScanProcesando = true;
    if (btnCapturarDomicilio) btnCapturarDomicilio.hidden = true;
    if (domicilioProgress) domicilioProgress.hidden = false;

    const campos = ['domicilio', 'lugarNacimiento', 'cuil', 'fechaVencimiento', 'nacionalidad'];
    const acum = {};
    let raw = '', mrzOk = null, mejorCanvas = null, ident = null, qr = null;
    const necesitaIdentidad = modoReversoNuevo || !!(ultimoResultado && /ocr/.test(ultimoResultado.metodo || ''));
    const completo = () => (!necesitaIdentidad || qr || (ident && ident.dni && ident.apellido)) && acum.domicilio && acum.cuil &&
      (acum.fechaVencimiento || (ultimoResultado && ultimoResultado.fechaVencimiento) || qr);

    if (!(await esperarVideoDomicilio())) {
      autoScanActivo = autoScanProcesando = false;
      if (domicilioProgress) domicilioProgress.hidden = true;
      if (btnCapturarDomicilio) btnCapturarDomicilio.hidden = false;
      return;
    }
    const dniF0 = ultimoResultado && (ultimoResultado.dni || ultimoResultado.numero);
    const rapido = !modoReversoNuevo && dniF0 && paisSeleccionado === 'arg' && DomicilioOCR.leerReversoRapido;
    // la lectura del frente que quedaba completando datos (DNI viejo) no hace esperar al reverso: el vencimiento sale de las líneas <<<
    if (rapido && ocrFrenteEnCurso && DomicilioOCR.cancelarFrente) DomicilioOCR.cancelarFrente();
    // (modo rápido: la resolución normal alcanza y es mucho más liviana; se sube solo si el 1.er intento no leyó)
    if (!rapido && typeof subirResolucion === 'function') await subirResolucion();

    // ===== MODO RÁPIDO: el frente ya se leyó (DNI viejo o nuevo) → del reverso solo hacen falta domicilio,
    // lugar de nacimiento y CUIL. Sin MRZ ni QR: dos franjas de la tarjeta, cuadro tras cuadro, hasta tener los tres.
    const dniFrente = ultimoResultado && (ultimoResultado.dni || ultimoResultado.numero);
    // (si solo se leyó el QR del reverso, faltan el sexo y el vencimiento: se leen también las líneas <<<, en paralelo)
    if (rapido) {
      const conMRZ = !ultimoResultado.sexo || !ultimoResultado.fechaVencimiento;
      const sx = String((ultimoResultado && ultimoResultado.sexo) || '');
      const sexo = /^F/i.test(sx) ? 'F' : /^M/i.test(sx) ? 'M' : null;
      const acumR = {}; let rawR = '', mejorR = null, domLimpio = false, identR = null;
      const MAX_R = 5;
      // v57: precisión antes que velocidad. El domicilio y el lugar se leen en varios cuadros distintos de la cámara y
      // se usa el que COINCIDE entre lecturas (un error del OCR casi nunca se repite igual en dos cuadros).
      const candDom = [], candLug = [], porCuadroDom = new Map();
      // v57: DNI nuevo: el QR del reverso trae EXACTOS el trámite, el ejemplar, la emisión y los nombres. Se lee también
      // en este modo (en el hilo aparte, sin trabar la cámara) para corregir lo que el OCR del frente leyó mal.
      const esNuevoR = tipoDNI === 'nuevo' && typeof QRDNINuevo !== 'undefined';
      let qrR = null;
      const normDL = (x) => String(x || '').toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Z0-9]/g, '');
      const confirmado = (lista) => { const n = lista.map(normDL).filter(Boolean); return n.some((x, i) => n.indexOf(x) !== i); };
      const consenso = (lista) => {   // el que más se parece a los demás (y, a igualdad, el más repetido)
        if (!lista.length) return null;
        if (lista.length >= 3 && DomicilioOCR.consensoTexto && tipoDNI === 'nuevo') { const cs = DomicilioOCR.consensoTexto(lista); if (cs) return cs; }
        const sim = (a, b) => FrenteDNI.similitud(a, b);
        return lista.map((v) => ({ v, p: lista.reduce((t, o) => t + sim(v, o), 0) + 0.001 * v.length })).sort((a, b) => b.p - a.p)[0].v;
      };
      // se corta cuando el domicilio y el lugar se confirmaron en dos cuadros y está el CUIL (validado con el DNI);
      // si no coinciden, se sigue mirando (hasta 5 cuadros) y gana el más parecido a los demás
      // (si faltaba el vencimiento —DNI viejo— también tiene que salir de las líneas <<<, con sus dígitos de control)
      const listoR = (intento) => acumR.cuil && confirmado(candDom) && (confirmado(candLug) || (acumR.lugarNacimiento && intento >= 3)) && (!conMRZ || acumR.fechaVencimiento || intento >= 3) && (!esNuevoR || qrR || intento >= 3);
      let subida = false;
      for (let intento = 1; intento <= MAX_R && autoScanActivo && !listoR(intento); intento++) {
        if (domicilioProgressText) domicilioProgressText.textContent = `Leyendo domicilio, lugar de nacimiento y CUIL… (${intento})`;
        if (domicilioProgressFill) domicilioProgressFill.style.width = '0%';
        if (intento > 1 && !subida && !(acumR.domicilio && domLimpio) && typeof subirResolucion === 'function') { subida = true; await subirResolucion(); }
        const c = await capturarMasNitidoRecortado(2, 60);
        const pQRr = (esNuevoR && !qrR) ? QRDNINuevo.decodificar(c).catch(() => null) : null;
        try {
          const r = await DomicilioOCR.leerReversoRapido(c, { dni: dniFrente, sexo, marcoRel: c.marcoRel || null, conMRZ: conMRZ && intento <= 3 && !(identR && identR.sexo && acumR.fechaVencimiento), esperarMRZ: conMRZ && !acumR.fechaVencimiento && intento <= 3, intento, tipo: tipoDNI }, (p) => {
            if (domicilioProgressFill) domicilioProgressFill.style.width = (p * 100) + '%';
          });
          if (!autoScanActivo) break;
          rawR += `\n===== intento ${intento} =====\n` + (r.raw || '');
          if (r.domicilio) { candDom.push(r.domicilio); porCuadroDom.set(r.domicilio, c); if (r.limpio) domLimpio = true; }
          if (r.lugarNacimiento) candLug.push(r.lugarNacimiento);
          acumR.domicilio = consenso(candDom); acumR.lugarNacimiento = DomicilioOCR.mejorLugar ? DomicilioOCR.mejorLugar(candLug) : consenso(candLug);
          if (acumR.domicilio && porCuadroDom.has(acumR.domicilio)) mejorR = porCuadroDom.get(acumR.domicilio);
          if (!acumR.cuil && r.cuil) acumR.cuil = r.cuil;
          if (r.identidad && r.identidad.dni === String(dniFrente).replace(/\D/g, '') && (!identR || (r.identidad.verificada && !identR.verificada))) identR = r.identidad;
          if (!acumR.fechaVencimiento && r.fechaVencimiento) { acumR.fechaVencimiento = r.fechaVencimiento; acumR.nacionalidad = r.nacionalidad; }
          mejorR = mejorR || c;
          if (pQRr) {
            const rq = await Promise.race([pQRr, new Promise((ok) => setTimeout(() => ok(null), 2500))]);
            if (rq && rq.datos && String(rq.datos.dni) === String(dniFrente).replace(/\D/g, '')) { qrR = rq.datos; rawR += '\n--- QR ---\n' + (rq.texto || ''); }
          }
        } catch (e) { console.warn('Reverso rápido:', e); }
        // dos intentos sin leer nada: el DNI no está en el marco → se pasa a la lectura completa (la ubica sola)
        if (intento === 2 && !acumR.domicilio && !acumR.cuil && !acumR.lugarNacimiento) break;
      }
      if (autoScanActivo && (acumR.domicilio || acumR.cuil || acumR.lugarNacimiento)) {
        autoScanProcesando = false; autoScanActivo = false;
        detenerCamaraModal();
        if (domicilioPreview && mejorR) { domicilioPreview.src = fotoEnderezada(mejorR, zonaRel(mejorR, mejorR.marcoRel)).toDataURL('image/jpeg', 0.92); domicilioPreview.hidden = false; }
        if (domicilioVideo) domicilioVideo.hidden = true;
        if (acumR.domicilio && DomicilioOCR.sinLugarAlFinal) acumR.domicilio = DomicilioOCR.sinLugarAlFinal(acumR.domicilio, acumR.lugarNacimiento);
        if (domInputDomicilio) domInputDomicilio.value = acumR.domicilio || '';
        if (domInputNacimiento) domInputNacimiento.value = acumR.lugarNacimiento || '';
        if (domInputCuil) domInputCuil.value = acumR.cuil || '';
        if (domInputVencimiento) domInputVencimiento.value = (ultimoResultado && ultimoResultado.fechaVencimiento) || acumR.fechaVencimiento || '';
        if (domInputNacionalidad) domInputNacionalidad.value = (ultimoResultado && ultimoResultado.nacionalidad) || acumR.nacionalidad || '';
        // sexo (y lo que falte) desde las líneas <<<, si coinciden con el DNI ya leído
        if (identR) ultimaIdentidad = Object.assign({}, ultimaIdentidad || {}, { sexo: identR.sexo, fechaVencimiento: acumR.fechaVencimiento || identR.fechaVencimiento, checks: identR.checks });
        if (qrR) ultimaIdentidad = combinarIdentidad(qrR, identR ? Object.assign({}, identR, { fechaVencimiento: acumR.fechaVencimiento || identR.fechaVencimiento }) : ultimaIdentidad);
        if (identR && ultimoResultado && !ultimoResultado.sexo && identR.checks && identR.checks.nacimiento && identR.checks.vencimiento) ultimoResultado.sexo = identR.sexo;
        if (domicilioProgress) domicilioProgress.hidden = true;
        if (domicilioResultado) domicilioResultado.hidden = false;
        if (btnGuardarDomicilio) btnGuardarDomicilio.hidden = false;
        if (btnReintentarDomicilio) btnReintentarDomicilio.hidden = false;
        mostrarDebugOCR(rawR);
        const info = document.querySelector('.domicilio-info');
        if (info) info.textContent = `${ultimoResultado.nombreCompleto || ''} · DNI ${dniFrente}`;
        const faltan = [!acumR.domicilio && 'domicilio', !acumR.lugarNacimiento && 'lugar de nacimiento', !acumR.cuil && 'CUIL'].filter(Boolean);
        mostrarToast(faltan.length ? 'No se leyó: ' + faltan.join(', ') + '. Escribilo o tocá Reintentar.' : '✓ Domicilio, lugar y CUIL leídos', faltan.length ? 'error' : 'success');
        return;
      }
      if (!autoScanActivo) { autoScanProcesando = false; return; }
    }

    // 1.er intento: recortado al marco. Si no aparecieron las líneas <<< (DNI fuera del marco o girado), la imagen entera.
    const capturar = (intento) => (typeof capturarMasNitidoRecortado === 'function' && (intento === 1 || (ident && ident.dni)))
      ? capturarMasNitidoRecortado(2, 100) : capturarMasNitido(domicilioVideo, 2, 100).then((c) => {
        // cuadro entero: se anota dónde estaba el marco (para recortar la foto del reverso)
        try { const r = rectEnVideo(domicilioVideo, marcoClient(), 0); const vw = domicilioVideo.videoWidth, vh = domicilioVideo.videoHeight;
          if (c && r.w > 50 && r.h > 50 && !c.marcoRel) c.marcoRel = [r.x / vw, r.y / vh, (r.x + r.w) / vw, (r.y + r.h) / vh]; } catch (e) { /* sin marco */ }
        return c;
      });

    for (let intento = 1; intento <= MAX_INTENTOS && autoScanActivo && !completo(); intento++) {
      if (domicilioProgressText) domicilioProgressText.textContent = `Leyendo el reverso… (${intento}/${MAX_INTENTOS})`;
      if (domicilioProgressFill) domicilioProgressFill.style.width = '0%';
      const c = await capturar(intento);
      mejorCanvas = mejorCanvas || c;
      // el QR se busca en otro hilo MIENTRAS se lee el texto (antes se esperaba al QR y en un DNI viejo, sin QR, se perdían segundos)
      const pQR = (paisSeleccionado === 'arg' && !qr && typeof QRDNINuevo !== 'undefined') ? QRDNINuevo.decodificar(c).catch(() => null) : null;
      try {
        const contexto = { dni: (ultimoResultado && (ultimoResultado.dni || ultimoResultado.numero)) || (ident && ident.dni) || (qr && qr.dni), marcoRel: c.marcoRel || null };
        const res = await DomicilioOCR.leer(c, paisSeleccionado, (p) => {
          if (domicilioProgressFill) domicilioProgressFill.style.width = (p * 100) + '%';
        }, contexto);
        if (!autoScanActivo) break;
        if (pQR) { const rq = await Promise.race([pQR, new Promise((ok) => setTimeout(() => ok(null), 700))]); if (rq) { qr = rq.datos; mejorCanvas = c; } }

        let nuevo = false;
        ['domicilio', 'lugarNacimiento', 'cuil', 'tramite'].forEach(k => { if (!acum[k] && res[k]) { acum[k] = res[k]; nuevo = true; } });
        if (res.fechaVencimiento && (res.mrzVerificada || !acum.fechaVencimiento)) {
          acum.fechaVencimiento = res.fechaVencimiento; acum.nacionalidad = res.nacionalidad;
          mrzOk = res.mrzVerificada === true; nuevo = true;
        }
        const mejor = DomicilioOCR.mejorIdentidad(ident, res.identidad);
        if (mejor !== ident) { ident = mejor; nuevo = true; }
        if (nuevo) mejorCanvas = c;
        raw += `\n===== intento ${intento} =====\n` + (res.raw || '');
      } catch (e) {
        console.warn('OCR reverso:', e);
      }
    }

    autoScanProcesando = false;
    if (!autoScanActivo) return;
    autoScanActivo = false;

    const hayIdentidad = (modoReversoNuevo || paisSeleccionado === 'arg') && (qr || (ident && (ident.dni || ident.apellido)));
    if (!hayIdentidad && !campos.some(k => acum[k])) {
      if (domicilioProgress) domicilioProgress.hidden = true;
      if (btnCapturarDomicilio) btnCapturarDomicilio.hidden = false;
      mostrarToast('No se pudo leer. Acomodá el DNI y tocá "Capturar y leer".', 'error');
      return;
    }

    ultimaIdentidad = hayIdentidad ? combinarIdentidad(qr, ident) : null;
    tramiteReverso = acum.tramite || null;
    detenerCamaraModal();
    if (domicilioPreview && mejorCanvas) { domicilioPreview.src = fotoEnderezada(mejorCanvas, zonaRel(mejorCanvas, mejorCanvas.marcoRel)).toDataURL('image/jpeg', 0.92); domicilioPreview.hidden = false; }
    if (domicilioVideo) domicilioVideo.hidden = true;
    if (domInputDomicilio) domInputDomicilio.value = acum.domicilio || '';
    if (domInputNacimiento) domInputNacimiento.value = acum.lugarNacimiento || '';
    if (domInputCuil) domInputCuil.value = acum.cuil || '';
    if (domInputVencimiento) domInputVencimiento.value = acum.fechaVencimiento || (ident && ident.fechaVencimiento) || '';
    if (domInputNacionalidad) domInputNacionalidad.value = acum.nacionalidad || (ident && ident.nacionalidad) || '';
    if (domicilioProgress) domicilioProgress.hidden = true;
    if (domicilioResultado) domicilioResultado.hidden = false;
    if (btnGuardarDomicilio) btnGuardarDomicilio.hidden = false;
    if (btnReintentarDomicilio) btnReintentarDomicilio.hidden = false;
    mostrarDebugOCR(raw);

    const info = document.querySelector('.domicilio-info');
    const u = ultimaIdentidad;
    if (info && u) {
      const estadoId = u.fuente === 'qr'
        ? (u.cruceMRZ === true ? '✓ QR leído y coincide con la MRZ' : u.cruceMRZ === false ? '⚠ el QR no coincide con la MRZ: revisá' : '✓ QR leído')
        : (u.verificada ? '✓ MRZ verificada' : '⚠ revisá los datos');
      info.textContent = `${u.apellido || '?'} ${u.nombre || ''} · DNI ${u.dni || '?'} · ${estadoId}${u.truncado ? ' · nombre cortado por la MRZ' : ''}`;
    }

    if (modoReversoNuevo && !(u && u.dni && u.apellido)) mostrarToast('No se leyeron bien las líneas con < : probá de nuevo con más luz.', 'error');
    else if (!acum.domicilio) mostrarToast('No se leyó el domicilio: escribilo a mano o tocá Reintentar.', 'error');
    else if (acum.fechaVencimiento && mrzOk === false) mostrarToast('✓ Detectado · revisá el vencimiento', 'error');
    else mostrarToast('✓ Datos detectados', 'success');
  }

  // Si no hubo escaneo del frente (DNI nuevo), el resultado se arma desde la MRZ del reverso.
  function guardarDomicilioDesdeModal() {
    // la foto del reverso queda para verla en la ficha
    if (domicilioPreview && !domicilioPreview.hidden && domicilioPreview.src && /^(data:|blob:)/.test(domicilioPreview.src)) ultimaFotoReversoUrl = domicilioPreview.src;
    if (!ultimoResultado && ultimaIdentidad) ultimoResultado = datosDesdeIdentidad(ultimaIdentidad);
    if (!ultimoResultado) return;
    if (!ultimoResultado.tramite && tramiteReverso) ultimoResultado.tramite = tramiteReverso;
    if (ultimaIdentidad && typeof FrenteDNI !== 'undefined' && ultimoResultado.dni !== undefined) {
      const u = ultimaIdentidad, d = ultimoResultado;
      const mismo = !d.dni || !u.dni || FrenteDNI.similitud(d.dni, u.dni) >= 0.75;
      if (mismo) {
        if (/ocr/.test(d.metodo || '')) {
          const av = FrenteDNI.reconciliar(d, u);
          if (av.length) mostrarToast(av[0], 'error');
        }
        // lo que el frente no trae y el reverso sí (QR / MRZ)
        ['tramite', 'ejemplar', 'fechaEmision', 'fechaVencimiento', 'nacionalidad', 'apellido', 'nombre', 'fechaNacimiento', 'dni'].forEach((k) => { if (!d[k] && u[k]) d[k] = u[k]; });
        if (!d.sexo && u.sexo) d.sexo = u.sexo;
        if (!d.numero && d.dni) d.numero = d.dni;
        d.nombreCompleto = ((d.apellido || '') + ' ' + (d.nombre || '')).trim();
        if (/ocr/.test(d.metodo || '')) { d.metodo = 'frente + reverso'; d.tipoDocumento = 'DNI (frente y reverso)'; }
      } else mostrarToast('El reverso parece de otro DNI: no se mezclaron los datos', 'error');
    }
    // (el cambio de nombre del método va DESPUÉS de cruzar los datos: si no, el cruce frente/QR nunca corría)
    if (/ocr frente/.test(ultimoResultado.metodo || '')) { ultimoResultado.metodo = 'frente + reverso'; ultimoResultado.tipoDocumento = 'DNI (frente y reverso)'; }
    const val = (el) => ((el && el.value) || '').trim();

    const domicilio = val(domInputDomicilio);
    const nacimiento = val(domInputNacimiento);
    const cuil = val(domInputCuil);
    const vencISO = aISO(val(domInputVencimiento));
    const nacionalidad = val(domInputNacionalidad);

    const usaBarras = /\//.test(ultimoResultado.fechaNacimiento || '');
    const fmt = (iso) => (usaBarras ? iso.split('-').reverse().join('/') : iso);

    const origen = ultimoResultado.origenOCR = ultimoResultado.origenOCR || {};
    let actualizados = 0;
    const poner = (campo, valor, siempre) => {
      if (!valor || ultimoResultado[campo] === valor) return;
      if (siempre || !ultimoResultado[campo] || origen[campo]) {
        ultimoResultado[campo] = valor; origen[campo] = true; actualizados++;
      }
    };

    poner('domicilio', domicilio, true);
    poner('lugarNacimiento', nacimiento, true);
    poner('cuil', cuil);
    poner('nacionalidad', nacionalidad);
    if (vencISO) {
      poner('fechaVencimiento', fmt(vencISO));
      if (ultimoResultado.fechaVencimiento === fmt(vencISO)) {
        ultimoResultado.vigente = new Date(vencISO + 'T23:59:59') >= new Date();
      }
    }

    render(ultimoResultado);
    if (modoReversoNuevo) {
      if (estado) { estado.textContent = '✓ ' + (ultimoResultado.nombreCompleto || 'Documento'); estado.classList.remove('error'); estado.classList.add('ok'); }
      if (btnRepetir) btnRepetir.hidden = false;
    }
    mostrarToast(actualizados > 0 ? `✓ ${actualizados} campo(s) agregado(s)` : 'Datos cargados', 'success');
    cerrarModalDomicilio();
  }
  let detectorNuevoActivo = false, vueltasQR = 0;
  let procesandoDNINuevo = false;

  function capturarFrame(videoEl) {
    const c = document.createElement('canvas');
    c.width = videoEl.videoWidth; c.height = videoEl.videoHeight;
    c.getContext('2d').drawImage(videoEl, 0, 0, c.width, c.height);
    return c;
  }

  function recortarRect(c, r) {
    const o = document.createElement('canvas');
    o.width = Math.round(r.w); o.height = Math.round(r.h);
    o.getContext('2d').drawImage(c, r.x, r.y, r.w, r.h, 0, 0, o.width, o.height);
    return o;
  }

  function canvasDesdeImagen(im) {
    const c = document.createElement('canvas');
    c.width = im.naturalWidth || im.width; c.height = im.naturalHeight || im.height;
    c.getContext('2d').drawImage(im, 0, 0);
    return c;
  }

  function detenerDeteccionDNINuevo() { detectorNuevoActivo = false; }

  function iniciarDeteccionDNINuevo() {
    if (typeof QRDNINuevo === 'undefined' || paisSeleccionado !== 'arg') return;
    detectorNuevoActivo = true;
    procesandoDNINuevo = false;
    vueltasQR = 0;
    // El motor de OCR se carga en segundo plano mientras el usuario encuadra
    if (typeof DomicilioOCR !== 'undefined' && DomicilioOCR.precargar) DomicilioOCR.precargar().catch(() => {});
    // DNI viejo: no tiene QR; no se busca (queda libre el procesador para el código de barras y la imagen de la cámara)
    if (esArgViejo()) return;

    const tick = async () => {
      if (!detectorNuevoActivo) return;
      if (stream && video && video.videoWidth && paisSeleccionado === 'arg' && !document.hidden) {
        try {
          vueltasQR++;
          const frame = { width: video.videoWidth, height: video.videoHeight };   // se copia solo lo necesario (más liviano)
          // 1) imagen recortada al marco con forma de DNI: se amplía solo la zona del QR (rápido y lee el QR denso)
          // (camino liviano: se lee directo del video en el hilo aparte; la imagen del recorte solo se arma si apareció el QR.
          //  Si el navegador no lo permite, se usa el camino de siempre)
          let base = null, r = null, rcUsado = null;
          if (scanFrame && typeof rectEnVideo === 'function') {
            const b = scanFrame.getBoundingClientRect();
            const rc = b.width > 40 ? rectEnVideo(video, { left: b.left, top: b.top, width: b.width, height: b.height }, 0.15) : null;
            if (rc && rc.w > 200 && rc.h > 120) {
              rcUsado = rc;
              r = await QRDNINuevo.decodificarVideo(video, rc, 'vivo');
              if (r === undefined) { base = recortarRect(video, rc); r = await QRDNINuevo.decodificar(base, { modo: 'vivo' }); }
              else if (r) base = recortarRect(video, rc);
            }
          }
          // 2) de vez en cuando, el cuadro entero (por si el DNI no está dentro del marco)
          if (!r && vueltasQR % 4 === 0) {
            rcUsado = null;
            r = await QRDNINuevo.decodificarVideo(video, null, 'frame');
            if (r === undefined) { base = capturarFrame(video); r = await QRDNINuevo.decodificar(base, { modo: 'frame' }); }
            else if (r) base = capturarFrame(video);
          }
          if (r && detectorNuevoActivo) { detectorNuevoActivo = false; exitoDNINuevo(r, base, { rc: rcUsado, anchoVideo: frame.width }); return; }
        } catch (e) { log(e); }
      }
      if (detectorNuevoActivo) setTimeout(tick, 900);
    };
    setTimeout(tick, 1200);
  }

  // Reverso detectado con la cámara principal (líneas <<<) sin QR leído todavía (DNI viejo, o QR difícil):
  // se lee la MISMA cámara en alta resolución, sin abrir otra ventana. QR y texto se leen a la vez.
  async function leerReversoDirecto(frame, opciones = {}) {
    if (procesandoDNINuevo) return;
    procesandoDNINuevo = true;
    detenerDeteccionDNINuevo();
    if (stopScan) { stopScan(); stopScan = null; }
    if (cameraHint) cameraHint.style.opacity = '0';
    setEstadoMarco('ok'); animarCaptura();
    let foto = frame;
    // modo rápido (la foto viene de la cámara, recortada al marco): sin pasar a 4K, que trababa la cámara casi un segundo
    const rapidoDir = !!(DomicilioOCR.leerReversoRapido && frame && frame.marcoRel);
    if (rapidoDir && DomicilioOCR.precargarMRZ) DomicilioOCR.precargarMRZ();
    try {
      const w0 = video ? video.videoWidth : 0;
      if (!rapidoDir && trackActual && trackActual.applyConstraints && w0 && w0 < 2500) {
        if (escaneoEstado) escaneoEstado.textContent = '📸 Reverso detectado · sacando una foto en alta resolución…';
        await trackActual.applyConstraints({ width: { ideal: 3840 }, height: { ideal: 2160 } });
        await new Promise((res) => setTimeout(res, 900));
        if (video.videoWidth > w0 * 1.25) foto = await capturarFrenteRecortado(2, 100);
      }
    } catch (e) { foto = frame; }
    if (flashEncendido && trackActual) { trackActual.applyConstraints({ advanced: [{ torch: false }] }).catch(() => {}); flashEncendido = false; autoFlashActivo = false; if (btnFlash) btnFlash.classList.remove('encendido'); }
    ultimaFotoDataUrl = fotoEnderezada(foto).toDataURL('image/jpeg', 0.92); ultimaFotoCompletaUrl = null;
    if (img) { img.src = ultimaFotoDataUrl; img.hidden = false; } if (video) video.hidden = true;
    if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; }
    trackActual = null; if (zoomControl) zoomControl.hidden = true;
    if (scanFrame) scanFrame.classList.remove('activo');
    if (escaneoEstado) escaneoEstado.textContent = '🔍 Leyendo el reverso…';
    try {
      const pQR = (typeof QRDNINuevo !== 'undefined' && !esArgViejo()) ? QRDNINuevo.decodificar(foto).catch(() => null) : Promise.resolve(null);
      const prog = (p) => { if (escaneoEstado) escaneoEstado.textContent = '🔍 Leyendo el reverso… ' + Math.round(p * 100) + '%'; };
      const dniConocido = ultimoResultado && (ultimoResultado.dni || ultimoResultado.numero);
      let res = null, rq = null;
      if (rapidoDir) {
        // rápido: domicilio, lugar y CUIL + líneas <<< (DNI, nombres, sexo, vencimiento) en paralelo, y el QR en otro hilo
        res = await DomicilioOCR.leerReversoRapido(foto, { dni: dniConocido, marcoRel: foto.marcoRel, conMRZ: true, esperarMRZ: true, mrzTextos: opciones.mrzTextos || [] }, prog);
        // (DNI nuevo: el QR trae nombres completos, trámite y ejemplar; se lo espera un poco más)
        rq = await Promise.race([pQR, new Promise((ok) => setTimeout(() => ok(null), esArgNuevo() ? 2500 : 700))]);
        const mi = res && res.identidad;
        const conIdentidad = rq || (mi && mi.dni && mi.apellido && mi.checks && mi.checks.nacimiento);
        if (!conIdentidad || !(res.domicilio || res.cuil)) res = null;   // no alcanzó: lectura completa
      }
      if (!res) {
        res = await DomicilioOCR.leer(foto, 'arg', prog, { dni: dniConocido, marcoRel: foto.marcoRel || null });
        // si el texto ya terminó y el QR no apareció, se le da un instante más y se sigue (un DNI viejo no tiene QR)
        rq = rq || await Promise.race([pQR, new Promise((ok) => setTimeout(() => ok(null), 700))]);
      }
      const m = res.identidad;
      if (!rq && !(m && m.dni && m.apellido)) { procesandoDNINuevo = false; if (opciones.siFalla) opciones.siFalla(); else abrirReversoDNINuevo(); return; }
      const mrzBuena = m && m.checks && m.checks.nacimiento && m.checks.vencimiento ? m : null;
      const id = rq ? combinarIdentidad(rq.datos, mrzBuena) : Object.assign({ fuente: 'mrz' }, m);
      ultimaIdentidad = id;
      let datos = datosDesdeIdentidad(id);
      if (!datos.fechaVencimiento && res.fechaVencimiento && res.mrzVerificada) datos.fechaVencimiento = res.fechaVencimiento;
      if (res.domicilio) datos.domicilio = res.domicilio;
      if (res.lugarNacimiento) datos.lugarNacimiento = res.lugarNacimiento;
      if (res.cuil) datos.cuil = res.cuil;
      if (!datos.tramite && res.tramite) datos.tramite = res.tramite;
      if (!rq) datos.tipoDocumento = 'DNI (reverso, líneas MRZ)';
      datos = fusionarConFrente(datos);
      render(datos);
      if (estado) { estado.textContent = '✓ ' + (datos.nombreCompleto || 'Reverso leído'); estado.classList.remove('error'); estado.classList.add('ok'); }
      setStatus('Reverso leído', 'active'); reproducirSonidoExito(); vibrarExito();
      if (btnRepetir) btnRepetir.hidden = false;
      // (un domicilio que salió dudoso o sin lugar de nacimiento también se vuelve a leer: es rápido y suele salir bien)
      const faltan = [(!datos.domicilio || res.limpio === false) && 'domicilio', !datos.lugarNacimiento && 'lugar de nacimiento', !datos.cuil && 'CUIL', !datos.fechaVencimiento && 'vencimiento', !datos.sexo && 'sexo'].filter(Boolean);
      if (escaneoEstado) escaneoEstado.textContent = faltan.length ? '⚠ Falta: ' + faltan.join(', ') + '. Dejá el reverso frente a la cámara: se vuelve a leer solo.' : '✅ Escaneo completo';
      if (faltan.length) setTimeout(() => { if (ultimoResultado === datos && modalDomicilio && modalDomicilio.hidden) abrirModalDomicilio(); }, 900);
    } catch (e) {
      console.warn('Reverso:', e);
      procesandoDNINuevo = false; if (opciones.siFalla) opciones.siFalla(); else abrirReversoDNINuevo(); return;
    }
    procesandoDNINuevo = false;
  }

  async function exitoDNINuevo(r, frame, origen) {
    if (procesandoDNINuevo) return;
    procesandoDNINuevo = true;
    // corta YA la lectura del frente que estuviera en curso (si no, el reverso esperaba a que terminara: varios segundos en el celular)
    if (typeof DomicilioOCR !== 'undefined') { if (DomicilioOCR.abortarFrente) DomicilioOCR.abortarFrente(); else if (DomicilioOCR.cancelarFrente) DomicilioOCR.cancelarFrente(); }
    detectorNuevoActivo = false;
    if (stopScan) { stopScan(); stopScan = null; }
    if (cameraHint) cameraHint.style.opacity = '0';
    setEstadoMarco('ok'); animarCaptura();
    // motor de las líneas <<< (sexo y vencimiento: el QR no los trae), se carga ya
    const rapidoQR = !!DomicilioOCR.leerReversoRapido;
    if (rapidoQR && DomicilioOCR.precargarMRZ) DomicilioOCR.precargarMRZ();
    // Lectura completa (sin modo rápido): la letra del domicilio es chica, se saca una foto en máxima resolución.
    // En modo rápido no: la resolución normal alcanza y cambiarla trababa la cámara casi un segundo.
    let tarjetaHi = null;
    try {
      const w0 = video ? video.videoWidth : 0;
      if (!rapidoQR && trackActual && trackActual.applyConstraints && w0 && w0 < 2500) {
        if (escaneoEstado) escaneoEstado.textContent = '📸 QR leído · sacando una foto en alta resolución…';
        await trackActual.applyConstraints({ width: { ideal: 3840 }, height: { ideal: 2160 } });
        await new Promise((res) => setTimeout(res, 900));
        if (video.videoWidth > w0 * 1.25) {
          const hi = await capturarMasNitido(video, 2, 120);
          const k = hi.width / ((origen && origen.anchoVideo) || w0);
          const rect = QRDNINuevo.rectTarjeta(r.ubicacion, frame.width, frame.height);
          const off = (origen && origen.rc) || { x: 0, y: 0 };
          tarjetaHi = rect ? recortarRect(hi, { x: (off.x + rect.x) * k, y: (off.y + rect.y) * k, w: rect.w * k, h: rect.h * k }) : hi;
        }
      }
    } catch (e) { tarjetaHi = null; }
    if (flashEncendido && trackActual) {
      trackActual.applyConstraints({ advanced: [{ torch: false }] }).catch(() => {});
      flashEncendido = false; autoFlashActivo = false; if (btnFlash) btnFlash.classList.remove('encendido');
    }
    const dataUrl = fotoEnderezada(frame).toDataURL('image/jpeg', 0.92);
    ultimaFotoDataUrl = dataUrl; ultimaFotoCompletaUrl = null;
    if (img) { img.src = dataUrl; img.hidden = false; } if (video) video.hidden = true;
    if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; }
    trackActual = null; if (zoomControl) zoomControl.hidden = true;
    if (scanFrame) scanFrame.classList.remove('activo');

    // 1) Resultado inmediato con lo que trae el QR
    ultimaIdentidad = combinarIdentidad(r.datos, null);
    render(fusionarConFrente(datosDesdeIdentidad(ultimaIdentidad)));
    if (estado) { estado.textContent = '✓ DNI nuevo: ' + (ultimoResultado.nombreCompleto || ''); estado.classList.remove('error'); estado.classList.add('ok'); }
    setStatus('DNI nuevo detectado', 'active'); reproducirSonidoExito(); vibrarExito();
    if (btnRepetir) btnRepetir.hidden = false;

    // 2) Se completa leyendo el reverso de la MISMA foto (recortada a la tarjeta según dónde está el QR)
    if (escaneoEstado) escaneoEstado.textContent = '🔍 Leyendo domicilio, CUIL y vencimiento…';
    try {
      const rect = QRDNINuevo.rectTarjeta(r.ubicacion, frame.width, frame.height);
      const tarjeta = tarjetaHi || (rect ? recortarRect(frame, rect) : frame);
      const prog = (p) => { if (escaneoEstado) escaneoEstado.textContent = '🔍 Leyendo domicilio, lugar y CUIL… ' + Math.round(p * 100) + '%'; };
      // modo rápido: del texto solo domicilio, lugar de nacimiento y CUIL (+ líneas <<< para sexo y vencimiento, en paralelo)
      // dónde está la tarjeta dentro del recorte (el recorte tiene un margen de más alrededor)
      const c0 = rect && QRDNINuevo.rectTarjeta(r.ubicacion, frame.width, frame.height, 0);
      const marcoRel = c0 && !tarjetaHi ? [(c0.x - rect.x) / rect.w, (c0.y - rect.y) / rect.h, (c0.x + c0.w - rect.x) / rect.w, (c0.y + c0.h - rect.y) / rect.h] : null;
      let res = rapidoQR && rect ? await DomicilioOCR.leerReversoRapido(tarjeta, { dni: r.datos.dni, marcoRel, conMRZ: true, esperarMRZ: true }, prog) : null;
      if (!res || !(res.domicilio || res.cuil)) res = await DomicilioOCR.leer(tarjeta, 'arg', prog, { dni: r.datos.dni });

      // La MRZ solo se usa si sus fechas pasan el control (si no, mejor dejar el campo vacío)
      const m = res.identidad;
      const mrzBuena = m && m.checks && m.checks.nacimiento && m.checks.vencimiento ? m : null;
      const id = combinarIdentidad(r.datos, mrzBuena);
      ultimaIdentidad = id;
      let datos = datosDesdeIdentidad(id);
      if (res.domicilio) datos.domicilio = res.domicilio;
      if (res.lugarNacimiento) datos.lugarNacimiento = res.lugarNacimiento;
      if (res.cuil) datos.cuil = res.cuil;
      if (!datos.tramite && res.tramite) datos.tramite = res.tramite;
      datos = fusionarConFrente(datos);
      render(datos);

      // (un domicilio que salió dudoso o sin lugar de nacimiento también se vuelve a leer: es rápido y suele salir bien)
      const faltan = [(!datos.domicilio || res.limpio === false) && 'domicilio', !datos.lugarNacimiento && 'lugar de nacimiento', !datos.cuil && 'CUIL', !datos.fechaVencimiento && 'vencimiento', !datos.sexo && 'sexo'].filter(Boolean);
      if (escaneoEstado) escaneoEstado.textContent = faltan.length
        ? '⚠ Falta: ' + faltan.join(', ') + '. Dejá el reverso frente a la cámara: se vuelve a leer solo.'
        : '✅ Escaneo completo';
      // si faltó algo, se vuelve a leer el reverso solo (cámara del recuadro, hasta 3 intentos con imágenes nuevas)
      if (faltan.length) setTimeout(() => { if (ultimoResultado === datos && modalDomicilio && modalDomicilio.hidden) abrirModalDomicilio(); }, 900);
      if (id.cruceMRZ === false) mostrarToast('El QR no coincide con la MRZ: revisá los datos', 'error');
    } catch (e) {
      console.warn('OCR del reverso:', e);
      if (escaneoEstado) escaneoEstado.textContent = '⚠ No se pudo leer el reverso. Usá "Leer reverso".';
    }
    procesandoDNINuevo = false;
  }

  // ===== Cámara profesional: ajustes del sensor, guía en vivo y lectura automática del frente =====
  let monitorCalidad = null, ocrFrenteEnCurso = false;
  let avisoTipoDado = false;
  let camInicioMs = 0, estableDesdeMs = 0, ultimoIntentoFrenteMs = 0, intentosFrenteAuto = 0, pausadaPorSegundoPlano = false;
  let cvMuestra = null, grisPrevio = null;
  const HINT_BASE = 'Encuadrá el DNI dentro del marco';

  // Enfoque, exposición y balance de blancos continuos (solo lo que el teléfono soporta)
  function optimizarTrack(track, caps) {
    if (!track || !track.applyConstraints) return;
    const adv = {};
    if ((caps.focusMode || []).includes('continuous')) adv.focusMode = 'continuous';
    if ((caps.exposureMode || []).includes('continuous')) adv.exposureMode = 'continuous';
    if ((caps.whiteBalanceMode || []).includes('continuous')) adv.whiteBalanceMode = 'continuous';
    if (Object.keys(adv).length) track.applyConstraints({ advanced: [adv] }).catch(() => {});
  }

  // Muestrea el video en miniatura (barato): luz, reflejo y movimiento
  function muestrearVideo() {
    if (!video || !video.videoWidth) return null;
    const w = 64, h = 48;
    if (!cvMuestra) { cvMuestra = document.createElement('canvas'); cvMuestra.width = w; cvMuestra.height = h; }
    const x = cvMuestra.getContext('2d', { willReadFrequently: true });
    x.drawImage(video, 0, 0, w, h);
    const d = x.getImageData(0, 0, w, h).data;
    const gris = new Uint8Array(w * h);
    let suma = 0, quemados = 0, dif = 0;
    for (let i = 0, p = 0; i < d.length; i += 4, p++) {
      const l = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8;
      gris[p] = l; suma += l; if (l >= 250) quemados++;
      if (grisPrevio) dif += Math.abs(l - grisPrevio[p]);
    }
    const n = w * h, mov = grisPrevio ? dif / n : 0;
    grisPrevio = gris;
    return { media: suma / n, quemado: quemados / n, mov };
  }

  function detenerMonitorCalidad() {
    if (monitorCalidad) { clearInterval(monitorCalidad); monitorCalidad = null; }
    grisPrevio = null; estableDesdeMs = 0;
  }

  function iniciarMonitorCalidad() {
    detenerMonitorCalidad();
    camInicioMs = Date.now(); estableDesdeMs = 0; avisoTipoDado = false; intentosFrenteAuto = 0; ultimoIntentoFrenteMs = 0;
    monitorCalidad = setInterval(() => {
      if (!stream) { detenerMonitorCalidad(); return; }
      if (document.hidden || ocrFrenteEnCurso || procesandoDNINuevo) return;
      const m = muestrearVideo();
      if (!m) return;
      const ahora = Date.now();
      let hint = HINT_BASE, alerta = true;
      if (m.media < 55) hint = flashSoportado ? 'Poca luz: encendé la linterna 🔦' : 'Poca luz: acercate a una lámpara';
      else if (m.quemado > 0.06) hint = 'Hay reflejo: inclinalo un poco';
      else if (m.mov > 9) hint = 'Mantené quieto el celular';
      else { alerta = false; }
      if (cameraHint) {
        if (cameraHint.textContent !== hint) cameraHint.textContent = hint;
        cameraHint.classList.toggle('alerta', alerta);
      }
      // mucho rato sin leer nada: a lo mejor está elegido el otro tipo de DNI
      if (paisSeleccionado === 'arg' && !avisoTipoDado && ahora - camInicioMs > 12000 && !ocrFrenteEnCurso && escaneoEstado) {
        avisoTipoDado = true;
        escaneoEstado.textContent = '¿No lo lee? Fijate arriba que esté elegido "' + (tipoDNI === 'nuevo' ? 'DNI viejo' : 'DNI nuevo') + '" si tu documento es de ese tipo.';
      }
      // Imagen estable y con buena luz
      const estable = m.mov < 4 && m.media >= 55 && m.quemado <= 0.06;
      if (estable) { if (!estableDesdeMs) estableDesdeMs = ahora; } else estableDesdeMs = 0;

      // Sin código tras unos segundos con el DNI quieto: se prueba el frente del DNI nuevo por OCR
      // (DNI nuevo: enseguida. DNI viejo: el frente se lee por el código de barras; el OCR queda para cuando apuntan
      //  el reverso o el código no se lee, así que se espera un poco más)
      const [msQuieto, msCam] = tipoDNI === 'nuevo' ? [200, 500] : [2200, 2800];
      if (paisSeleccionado === 'arg' && tipoDNI !== 'nuevo' && detectorNuevoActivo && estableDesdeMs && ahora - estableDesdeMs > msQuieto &&
          ahora - camInicioMs > msCam && ahora - ultimoIntentoFrenteMs > 3500 && intentosFrenteAuto < 6 &&
          typeof FrenteDNI !== 'undefined' && typeof DomicilioOCR !== 'undefined' && DomicilioOCR.leerTexto) {
        intentosFrenteAuto++; ultimoIntentoFrenteMs = ahora;
        leerFrenteOCR({ auto: true });
      }
    }, tipoDNI === 'nuevo' ? 400 : 800);   // (DNI nuevo: el frente se lee por texto, así que se decide antes si está quieto)
  }

  // Al salir de la app o cambiar de pestaña se libera la cámara (batería y rendimiento) y se retoma al volver
  document.addEventListener('visibilitychange', () => {
    const modalAbierto = modalDomicilio && !modalDomicilio.hidden;
    if (document.hidden) {
      if (stream && !modalAbierto && !ocrFrenteEnCurso) { pausadaPorSegundoPlano = true; detenerMonitorCalidad(); detenerCamara(); }
    } else if (pausadaPorSegundoPlano) {
      pausadaPorSegundoPlano = false;
      if (!stream && !modalAbierto && img && img.hidden) iniciarCamara();
    }
  });

  // ===== DNI nuevo: lectura del FRENTE por OCR =====
  let ultimoFrenteDatos = null, ultimoFrenteMs = 0;

  // Captura (el cuadro más nítido de varios) recortada al marco con forma de DNI + un margen
  // Dónde quedó el marco (sin margen) dentro del recorte con margen, en fracciones: sirve para ubicar la tarjeta
  function marcoRelativo(videoEl, m, r) {
    const r0 = rectEnVideo(videoEl, m, 0);
    if (!r || !r.w || !r.h || !r0.w) return null;
    return [(r0.x - r.x) / r.w, (r0.y - r.y) / r.h, (r0.x + r0.w - r.x) / r.w, (r0.y + r0.h - r.y) / r.h].map((v) => Math.max(0, Math.min(1, v)));
  }

  async function capturarFrenteRecortado(n = 3, pausaMs = 120) {
    let mejor = null, mejorScore = -1;
    for (let i = 0; i < n; i++) {
      let r = null;
      if (scanFrame) {
        const b = scanFrame.getBoundingClientRect();
        if (b.width > 40 && b.height > 40) r = rectEnVideo(video, { left: b.left, top: b.top, width: b.width, height: b.height }, 0.22);
      }
      let rel = null;
      if (!r || r.w < 200 || r.h < 120) r = { x: 0, y: 0, w: video.videoWidth, h: video.videoHeight };
      else { const b = scanFrame.getBoundingClientRect(); rel = marcoRelativo(video, { left: b.left, top: b.top, width: b.width, height: b.height }, r); }
      const c = document.createElement('canvas');
      c.width = Math.round(r.w); c.height = Math.round(r.h);
      c.getContext('2d').drawImage(video, r.x, r.y, r.w, r.h, 0, 0, c.width, c.height);
      c.marcoRel = rel;
      const sc = nitidez(c);
      if (sc > mejorScore) { mejorScore = sc; mejor = c; }
      if (i < n - 1) await new Promise((res) => setTimeout(res, pausaMs));
    }
    return mejor;
  }

  // Une la lectura del reverso (QR/MRZ, más confiable) con el frente leído hace poco, si es del mismo documento
  function fusionarConFrente(back) {
    const f = ultimoFrenteDatos;
    if (!f || Date.now() - ultimoFrenteMs > 5 * 60 * 1000) return back;
    if (f.dni && back.dni && f.dni !== back.dni && FrenteDNI.similitud(f.dni, back.dni) < 0.75) return back;
    const out = Object.assign({}, f);
    Object.keys(back).forEach((k) => { if (back[k] !== null && back[k] !== undefined && back[k] !== '') out[k] = back[k]; });
    out.metodo = 'frente + reverso'; out.tipoDocumento = 'DNI nuevo (frente y reverso)';
    out.nombreCompleto = ((out.apellido || '') + ' ' + (out.nombre || '')).trim();
    return out;
  }

  async function leerFrenteOCR(opts) {
    const auto = !!(opts && opts.auto);
    if (ocrFrenteEnCurso) return 'ocupado';
    ocrFrenteEnCurso = true;
    try { return await leerFrenteOCRInterno(auto, opts && opts.foto); } finally { ocrFrenteEnCurso = false; }
  }

  // Devuelve 'ok' (frente leído), 'reverso' (era el reverso y se leyó), 'cancelado' (mandó el QR) o 'fallo'
  async function leerFrenteOCRInterno(auto, fotoDada) {
    if (typeof FrenteDNI === 'undefined' || typeof DomicilioOCR === 'undefined') { mostrarToast('Falta cargar el lector del frente', 'error'); return 'fallo'; }
    if (!stream || !video || !video.videoWidth) { if (!auto) mostrarToast('Primero iniciá la cámara y apuntá al frente del DNI', 'error'); return 'fallo'; }
    // en automático el lector de códigos (PDF417 / QR) sigue funcionando mientras se lee el frente
    if (!auto) { detenerDeteccionDNINuevo(); if (stopScan) { stopScan(); stopScan = null; } }
    const resultadoPrevio = ultimoResultado;
    const btnF = document.getElementById('btn-dni-frente'); if (btnF) btnF.disabled = true;
    setEstadoMarco('detectando'); setStatus('Leyendo el frente…');
    if (escaneoEstado) escaneoEstado.textContent = auto ? '🔍 DNI detectado: leyendo el frente… mantené quieto' : '🔍 Leyendo el frente del DNI… mantené quieto';
    let datosF = null, canvasF = null, textosCrudos = [], cancelada = false;
    try {
      const intentos = (auto || fotoDada) ? 1 : 2;   // en automático, una sola vuelta: si falla se reintenta solo unos segundos después
      for (let intento = 1; intento <= intentos && !datosF; intento++) {
        canvasF = fotoDada || await capturarFrenteRecortado(2, 80);
        const textos = await DomicilioOCR.leerFrente(canvasF, (p) => {
          if (escaneoEstado) escaneoEstado.textContent = `🔍 Leyendo el frente… ${Math.round(p * 100)}%`;
        }, (t) => FrenteDNI.completo(FrenteDNI.parsearVarios(t)), { tipo: tipoDNI });
        if (textos && textos.cancelado) { cancelada = true; break; }
        if (textos && textos.esReverso) { textosCrudos = textos; break; }
        datosF = FrenteDNI.parsearVarios(textos);
        textosCrudos = textos;
      }
    } catch (e) { console.warn('OCR frente:', e); }
    if (btnF) btnF.disabled = false;
    if (cancelada || procesandoDNINuevo) return 'cancelado';   // se leyó un código mientras tanto: manda el código
    // ¿Es el reverso? (tiene las líneas con <<<): se pasa directo a leer el reverso en alta resolución
    if ((textosCrudos.esReverso || !datosF) && stream && ultimoResultado === resultadoPrevio && /[I1][D0O]ARG|<<<</.test(textosCrudos.join('\n').toUpperCase().replace(/\s/g, ''))) {
      if (escaneoEstado) escaneoEstado.textContent = '🔍 Es el reverso: leyendo QR, domicilio y CUIL…';
      if (fotoDada) {   // foto sacada con el botón: se lee y, si no sale, se avisa acá mismo
        let fallo = false;
        await leerReversoDirecto(canvasF, { mrzTextos: textosCrudos.slice(0, 2), siFalla: () => { fallo = true; } });
        return fallo ? 'fallo' : 'reverso';
      }
      if (canvasF) leerReversoDirecto(canvasF, { mrzTextos: textosCrudos.slice(0, 2) }); else abrirReversoDNINuevo();
      return 'reverso';
    }
    if (!datosF && fotoDada) return 'fallo';
    if (!datosF) {
      setEstadoMarco('buscando'); setStatus('Cámara activa', 'active');
      if (escaneoEstado) escaneoEstado.textContent = auto ? '🔍 Buscando código…' : '⚠ No se pudo leer el frente. Más luz, sin reflejos, todo el DNI dentro del marco.';
      if (!auto) { mostrarToast('No se pudo leer el frente. Probá de nuevo.', 'error'); iniciarEscaneoContinuo(); iniciarDeteccionDNINuevo(); }
      return 'fallo';
    }
    if (!stream || ultimoResultado !== resultadoPrevio) {
      const d = ultimoResultado;
      if (d && (!d.dni || !datosF.dni || d.dni === datosF.dni)) {
        let n = 0;
        ['apellido', 'nombre', 'fechaNacimiento', 'fechaEmision', 'fechaVencimiento', 'nacionalidad', 'ejemplar', 'tramite'].forEach((k) => { if (!d[k] && datosF[k]) { d[k] = datosF[k]; n++; } });
        if (n) { d.nombreCompleto = ((d.apellido || '') + ' ' + (d.nombre || '')).trim(); render(d); }
      }
      return 'cancelado';
    }
    if (auto) { detenerDeteccionDNINuevo(); if (stopScan) { stopScan(); stopScan = null; } }
    setEstadoMarco('ok'); animarCaptura();
    ultimaFotoCompletaUrl = canvasF.toDataURL('image/jpeg', 0.92);
    ultimaFotoDataUrl = fotoEnderezada(canvasF).toDataURL('image/jpeg', 0.92);
    if (img) { img.src = ultimaFotoDataUrl; img.hidden = false; } if (video) video.hidden = true;
    if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; } trackActual = null; if (zoomControl) zoomControl.hidden = true;
    if (scanFrame) scanFrame.classList.remove('activo');
    const id = Object.assign({ fuente: 'ocr', verificada: false }, datosF);
    if (id.sexo === 'M') id.sexo = 'Masculino'; else if (id.sexo === 'F') id.sexo = 'Femenino';
    const datos = datosDesdeIdentidad(id);
    datos.metodo = 'ocr frente'; datos.tipoDocumento = (datosF.tramite || /TR[AÁ]MITE|OF\.?\s*IDENT|FIRMA\s*IDENT/i.test(textosCrudos.join(' '))) ? 'DNI (frente, leído por OCR)' : 'DNI nuevo (frente, leído por OCR)'; datos.mrzVerificada = false;
    datos.raw = textosCrudos.map((t, i) => '--- pasada ' + (i + 1) + ' ---\n' + t).join('\n');
    // Si el reverso ya se leyó, se cruzan los datos: el reverso corrige los errores del OCR
    const avisos = ultimaIdentidad ? FrenteDNI.reconciliar(datos, ultimaIdentidad) : [];
    ultimoFrenteDatos = Object.assign({}, datos); ultimoFrenteMs = Date.now();
    render(datos);
    if (avisos.length) mostrarToast(avisos[0], 'error');
    if (estado) { estado.textContent = '✓ ' + (datos.nombreCompleto || datos.dni || 'Documento') + ' · verificá los datos'; estado.classList.remove('error'); estado.classList.add('ok'); }
    const faltan = [!datos.dni && 'DNI', !datos.apellido && 'apellido', !datos.nombre && 'nombre', !datos.fechaNacimiento && 'nacimiento', !datos.sexo && 'sexo'].filter(Boolean);
    if (escaneoEstado) escaneoEstado.textContent = faltan.length ? '⚠ No se leyó: ' + faltan.join(', ') + '. Escaneá el reverso para completarlo.' : (ultimaIdentidad && !avisos.length ? '✅ Frente verificado con el reverso' : '✅ Frente leído. Ahora tocá "Escanear reverso" para domicilio, CUIL y verificar los datos.');
    setStatus('Frente leído', 'active'); reproducirSonidoExito(); vibrarExito();
    if (btnRepetir) btnRepetir.hidden = false;
    precargarMotorMRZ();
    return 'ok';
  }
  // motor de las líneas <<< del reverso: se carga cuando el frente ya está leído (mientras se da vuelta el DNI),
  // no antes: cargarlo durante la lectura del frente la hacía más lenta
  function precargarMotorMRZ() { if (typeof DomicilioOCR !== 'undefined' && DomicilioOCR.precargarMRZ) setTimeout(() => DomicilioOCR.precargarMRZ(), 300); }

  // DNI viejo leído por PDF417: el código no trae el vencimiento; se completa leyendo el frente de la misma foto (sin frenar la cámara)
  async function completarDesdeFrente() {
    const d = ultimoResultado;
    if (!d || paisSeleccionado !== 'arg' || d.metodo === 'ocr frente' || d.formatoQR === 'nuevo' || ocrFrenteEnCurso) return;
    // (si ya se está escaneando el reverso, no: lo que falta sale de ahí, y el reverso no tiene que esperar)
    if (modalDomicilio && !modalDomicilio.hidden) return;
    if (d.fechaVencimiento && d.nacionalidad && d.tramite && d.ejemplar && d.fechaEmision) return;
    if (!ultimaFotoDataUrl || typeof FrenteDNI === 'undefined' || typeof DomicilioOCR === 'undefined' || !DomicilioOCR.leerFrente) return;
    ocrFrenteEnCurso = true;
    const previo = escaneoEstado ? escaneoEstado.textContent : '';
    try {
      if (escaneoEstado) escaneoEstado.textContent = '🔍 Completando datos con el frente…';
      const textos = await DomicilioOCR.leerFrente(ultimaFotoCompletaUrl || ultimaFotoDataUrl, null, (t) => FrenteDNI.completo(FrenteDNI.parsearVarios(t)));
      const r = FrenteDNI.parsearVarios(textos);
      if (!r || ultimoResultado !== d) return;
      if (r.dni && d.dni && r.dni !== d.dni && FrenteDNI.similitud(r.dni, d.dni) < 0.75) return;   // no es el mismo documento
      let n = 0;
      const emi = aISO(d.fechaEmision || '') || r.fechaEmision;
      if (!d.fechaVencimiento && emi) {
        // El vencimiento es la fecha de emisión + 15 años (u 8): del OCR alcanza con leer bien el AÑO;
        // día y mes salen de la emisión, que vino exacta en el código de barras.
        const ey = +emi.slice(0, 4);
        let anio = null;
        if (r.fechaVencimiento) { const dy = +r.fechaVencimiento.slice(0, 4) - ey; if (dy === 15 || dy === 8) anio = +r.fechaVencimiento.slice(0, 4); }
        if (!anio) {
          const todo = (Array.isArray(textos) ? textos : []).concat(Object.values(textos.zonas || {}).flat()).join('\n');
          const hay = [ey + 15, ey + 8].filter((y) => new RegExp('(?<!\\d)' + y + '(?!\\d)').test(todo));
          if (hay.length === 1) anio = hay[0];
        }
        r.fechaVencimiento = anio ? anio + emi.slice(4) : null;   // lectura dudosa: mejor vacío
      }
      ['fechaVencimiento', 'nacionalidad', 'tramite', 'ejemplar', 'fechaEmision', 'apellido', 'nombre'].forEach((k) => { if (!d[k] && r[k]) { d[k] = r[k]; n++; } });
      if (!d.sexo && r.sexo) { d.sexo = r.sexo === 'M' ? 'Masculino' : r.sexo === 'F' ? 'Femenino' : r.sexo; n++; }
      if (d.fechaVencimiento) d.vigente = new Date(d.fechaVencimiento + 'T23:59:59') >= new Date();
      if (n) { render(d); mostrarToast('✓ Se completaron ' + n + ' dato(s) con el frente', 'success'); }
    } catch (e) { console.warn('Completar con el frente:', e); }
    finally { ocrFrenteEnCurso = false; if (escaneoEstado) escaneoEstado.textContent = previo.indexOf('Completando') >= 0 ? '✅ Escaneo OK' : previo; }
  }


  // ===== DNI nuevo: FOTO en máxima resolución =====
  // Sacar la foto con el sensor completo (enfoque propio de la cámara) da una imagen mucho más nítida que un cuadro del video,
  // sobre todo si la mano tiembla. De esa misma foto se lee el QR (reverso) o el texto (frente).
  function actualizarBotonFoto() {
    if (!btnFoto) return;
    btnFoto.hidden = !(esArgNuevo() && stream && (!img || img.hidden));
    btnFoto.classList.toggle('ocupado', procesandoFoto);
  }

  const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

  // Región del marco (con margen) en coordenadas del video, y dónde queda el marco dentro de ella
  function regionMarcoVideo(margen) {
    if (!scanFrame) return null;
    const b = scanFrame.getBoundingClientRect();
    if (b.width < 40 || b.height < 40) return null;
    const m = { left: b.left, top: b.top, width: b.width, height: b.height };
    const rc = rectEnVideo(video, m, margen);
    if (!rc || rc.w < 200 || rc.h < 120) return null;
    return { rc, rel: marcoRelativo(video, m, rc) };
  }

  // Foto del sensor (ImageCapture.takePhoto), recortada al marco. null si el navegador no la permite.
  async function fotoDelSensor(margen) {
    if (!trackActual || typeof ImageCapture === 'undefined' || typeof createImageBitmap !== 'function') return null;
    const vw = video.videoWidth, vh = video.videoHeight;
    const reg = regionMarcoVideo(margen);
    if (!vw || !vh || !reg) return null;
    let bmp = null;
    try {
      const ic = new ImageCapture(trackActual);
      const opts = {};
      try {
        const pc = await ic.getPhotoCapabilities();
        if (pc.imageWidth && pc.imageHeight && pc.imageWidth.max && pc.imageHeight.max) {
          // lo más grande posible, pero sin pasar de ~12 MP (más pesaría de más en el celular)
          const k = Math.min(1, 4032 / pc.imageWidth.max);
          opts.imageWidth = Math.round(pc.imageWidth.max * k); opts.imageHeight = Math.round(pc.imageHeight.max * k);
        }
        if (pc.fillLightMode && pc.fillLightMode.indexOf('off') >= 0) opts.fillLightMode = 'off';
      } catch (e) { /* sin capacidades: se usa lo de fábrica */ }
      const blob = await Promise.race([ic.takePhoto(opts), dormir(7000).then(() => { throw new Error('takePhoto tardó'); })]);
      bmp = await createImageBitmap(blob);
      const pw = bmp.width, ph = bmp.height;
      if ((pw > ph) !== (vw > vh)) { bmp.close(); return null; }   // orientación distinta: no se puede ubicar el marco
      // la foto puede tener otra proporción que el video: el video es el recorte centrado de la foto
      let cw = pw, ch = ph;
      if (pw / ph > vw / vh) cw = ph * vw / vh; else ch = pw * vh / vw;
      const k = cw / vw, ox = (pw - cw) / 2, oy = (ph - ch) / 2;
      const r = reg.rc;
      const sx = Math.max(0, ox + r.x * k), sy = Math.max(0, oy + r.y * k);
      const sw = Math.min(pw - sx, r.w * k), sh = Math.min(ph - sy, r.h * k);
      const esc = Math.min(1, 2800 / sw);   // la tarjeta no necesita más de ~2800 px de ancho
      const c = document.createElement('canvas');
      c.width = Math.round(sw * esc); c.height = Math.round(sh * esc);
      const cx = c.getContext('2d'); cx.imageSmoothingQuality = 'high';
      cx.drawImage(bmp, sx, sy, sw, sh, 0, 0, c.width, c.height);
      bmp.close();
      c.marcoRel = reg.rel; c.origen = 'sensor ' + pw + 'x' + ph;
      return c;
    } catch (e) { try { if (bmp) bmp.close(); } catch (e2) { /* nada */ } log(e); return null; }
  }

  // Sin ImageCapture: se pide la mayor resolución al video, se espera el enfoque y se queda el cuadro más nítido
  async function fotoDelVideo(n) {
    try {
      const w0 = video.videoWidth;
      if (trackActual && trackActual.applyConstraints && w0 && w0 < 3000) {
        await trackActual.applyConstraints({ width: { ideal: 3840 }, height: { ideal: 2160 } });
        await dormir(700);
      }
    } catch (e) { /* queda la resolución actual */ }
    const c = await capturarFrenteRecortado(n || 4, 110);
    if (c) c.origen = 'video ' + video.videoWidth + 'x' + video.videoHeight;
    return c;
  }

  const nitidezNorm = (c) => { const h = Math.max(2, Math.round(c.height * 480 / c.width)); return nitidez(c) / (480 * h); };

  // Saca la mejor foto posible: si la primera sale menos nítida que el video (movida / sin enfoque), saca otra y se queda con la mejor
  async function sacarFotoNitida() {
    const ref = await capturarFrenteRecortado(1, 0);   // cuadro del video como referencia de nitidez
    const sRef = ref ? nitidezNorm(ref) : 0;
    let mejor = null, sMejor = -1;
    for (let i = 0; i < 2; i++) {   // (v47: hasta 2 fotos, antes 3: cada foto del sensor tarda 1-2 s)
      let f = await fotoDelSensor(0.22);
      if (!f && i === 0) f = await fotoDelVideo(4);
      if (!f) break;
      const s = nitidezNorm(f);
      log('📸 foto ' + (i + 1) + ': ' + f.origen + ' ' + f.width + 'x' + f.height + ' nitidez ' + s.toFixed(1) + ' (video ' + sRef.toFixed(1) + ')');
      if (s > sMejor) { sMejor = s; mejor = f; }
      if (!mejor.origen.startsWith('sensor') || s >= sRef * 0.7) break;   // alcanza: casi tan nítida como el video (la foto tiene más resolución)
      if (escaneoEstado) escaneoEstado.textContent = '📸 Salió algo movida… sacando otra, mantené quieto';
      await dormir(250);
    }
    if (!mejor) mejor = ref;
    if (mejor) mejor.nitidez = sMejor;
    return mejor;
  }

  function reanudarTrasFoto() {
    if (img) { img.hidden = true; img.src = ''; }
    if (video) video.hidden = false;
    if (stream) {
      if (scanFrame) { scanFrame.classList.add('activo'); setEstadoMarco('buscando'); }
      if (cameraHint) cameraHint.style.opacity = '1';
      iniciarEscaneoContinuo(); iniciarDeteccionDNINuevo(); actualizarBotonFoto();
    } else {
      detenerCamara(); iniciarCamara();
    }
  }

  async function sacarFoto() {
    if (procesandoFoto || procesandoDNINuevo || !stream || !video || !video.videoWidth) return;
    procesandoFoto = true; actualizarBotonFoto();
    detenerDeteccionDNINuevo(); if (stopScan) { stopScan(); stopScan = null; }
    if (typeof DomicilioOCR !== 'undefined' && DomicilioOCR.precargar) DomicilioOCR.precargar().catch(() => {});
    if (escaneoEstado) escaneoEstado.textContent = '📸 Sacando foto… mantené quieto';
    setEstadoMarco('detectando'); animarCapturaFlash();
    let foto = null;
    try { foto = await sacarFotoNitida(); } catch (e) { console.warn('Foto:', e); }
    if (!foto || !stream) { procesandoFoto = false; if (stream) reanudarTrasFoto(); return; }
    // la foto queda en pantalla mientras se lee (se codifica aparte, sin frenar la lectura)
    try { foto.toBlob((b) => { if (b && img && procesandoFoto) { const u = URL.createObjectURL(b); img.onload = () => { try { URL.revokeObjectURL(u); } catch (e) { /* nada */ } }; img.src = u; img.hidden = false; if (video) video.hidden = true; } }, 'image/jpeg', 0.85); } catch (e) { /* nada */ }
    if (btnFoto) btnFoto.hidden = true;
    if (escaneoEstado) escaneoEstado.textContent = '🔍 Leyendo la foto…';
    const previo = ultimoResultado;
    // 1) texto: el frente se lee; si la foto es el reverso, lo detecta enseguida (líneas <<<) y pasa a leer QR + domicilio + CUIL
    //    (el QR NO se lee a la vez: competía por el procesador y atrasaba la lectura del frente)
    const rOCR = await leerFrenteOCR({ foto }).catch(() => 'fallo');
    // 2) solo si el texto no pudo con la foto: se prueba el QR (reverso con las líneas <<< poco legibles)
    let huboQR = false;
    if (rOCR === 'fallo' && !procesandoDNINuevo && typeof QRDNINuevo !== 'undefined') {
      if (escaneoEstado) escaneoEstado.textContent = '🔍 Buscando el QR en la foto…';
      const rq = await QRDNINuevo.decodificar(foto, { modo: 'frame', anchos: [Math.min(foto.width, 3000), 2000] }).catch(() => null);
      if (rq && !procesandoDNINuevo) { huboQR = true; await exitoDNINuevo(rq, foto); }
    }
    procesandoFoto = false;
    if (huboQR || rOCR === 'ok' || rOCR === 'reverso' || rOCR === 'cancelado' || ultimoResultado !== previo) { actualizarBotonFoto(); return; }
    // no se pudo leer: se vuelve a la cámara para sacar otra
    reproducirSonidoError(); vibrarError();
    mostrarToast('No se pudo leer la foto. Probá de nuevo.', 'error');
    reanudarTrasFoto();
    if (escaneoEstado) escaneoEstado.textContent = '⚠ No se pudo leer la foto. Más luz, sin reflejos, el DNI quieto y entero dentro del marco; tocá «Sacar foto del DNI» de nuevo.';
  }

  function animarCapturaFlash() {
    const vp = document.getElementById('captura-dni');
    if (!vp) return;
    vp.classList.add('flash-foto'); setTimeout(() => vp.classList.remove('flash-foto'), 220);
    try { if (navigator.vibrate) navigator.vibrate(30); } catch (e) { /* nada */ }
  }
  if (btnFoto) btnFoto.addEventListener('click', sacarFoto);

  function inyectarBotonFrente() {
    const cont = document.querySelector('.camera-actions');
    if (!cont || document.getElementById('btn-dni-frente')) return;
    const b = document.createElement('button');
    b.type = 'button'; b.id = 'btn-dni-frente'; b.className = 'btn btn-secondary';
    b.innerHTML = '<span>Leer frente (OCR)</span>';
    b.addEventListener('click', leerFrenteOCR);
    cont.insertBefore(b, document.getElementById('btn-dni-nuevo') || null);
  }

  if (btnCamara) btnCamara.addEventListener('click', iniciarCamara);
  if (btnRetryCamara) btnRetryCamara.addEventListener('click', iniciarCamara);
  if (btnRepetir) { btnRepetir.addEventListener('click', async () => { ultimaFotoReversoUrl = null; dniDeLaFoto = null; if (resultado) resultado.hidden = true; if (img) { img.hidden = true; img.src = ''; } if (video) video.hidden = false; btnRepetir.hidden = true; if (estado) { estado.textContent = 'Apuntá al código del documento.'; estado.classList.remove('ok', 'error'); } if (escaneoEstado) escaneoEstado.textContent = ''; await iniciarCamara(); }); }
  if (btnFlash) { btnFlash.addEventListener('click', async () => { if (!trackActual || !flashSoportado) return; try { flashEncendido = !flashEncendido; await trackActual.applyConstraints({ advanced: [{ torch: flashEncendido }] }); btnFlash.classList.toggle('encendido', flashEncendido); autoFlashActivo = false; } catch (e) {} }); }
  if (btnUpload) btnUpload.addEventListener('click', () => fileInput.click());
  if (fileInput) { fileInput.addEventListener('change', (e) => { const file = e.target.files[0]; if (!file) return; procesarImagen(file); fileInput.value = ''; }); }
  if (btnCopiar) btnCopiar.addEventListener('click', copiarDatos);
  if (btnDescargar) btnDescargar.addEventListener('click', descargarJSON);
  if (btnGuardarHistorial) btnGuardarHistorial.addEventListener('click', guardarEnHistorial);
  if (btnHistorial) btnHistorial.addEventListener('click', abrirHistorial);
  if (btnCerrarHistorial) btnCerrarHistorial.addEventListener('click', cerrarHistorial);
  // (dos toques, igual que al borrar una lectura: el confirm() del navegador no aparece en algunas APK)
  if (btnLimpiarHistorial) { const txtLimpiar = btnLimpiarHistorial.textContent; btnLimpiarHistorial.addEventListener('click', () => {
    if (!btnLimpiarHistorial.dataset.seguro) { btnLimpiarHistorial.dataset.seguro = '1'; btnLimpiarHistorial.textContent = '¿Borrar TODO y las fotos? Tocá de nuevo'; setTimeout(() => { delete btnLimpiarHistorial.dataset.seguro; btnLimpiarHistorial.textContent = txtLimpiar; }, 3500); return; }
    delete btnLimpiarHistorial.dataset.seguro; btnLimpiarHistorial.textContent = txtLimpiar;
    escribirHistorial([]); if (typeof HistorialFotos !== 'undefined') HistorialFotos.borrarTodo(); renderHistorial(); actualizarContadorHistorial(); mostrarToast('Historial borrado', 'success'); }); }
  if (modalHistorial) { modalHistorial.addEventListener('click', (e) => { if (e.target === modalHistorial) cerrarHistorial(); }); }
  if (btnDomicilio) btnDomicilio.addEventListener('click', abrirModalDomicilio);
  if (btnCerrarModalDomicilio) btnCerrarModalDomicilio.addEventListener('click', cerrarModalDomicilio);
  if (btnCancelarDomicilio) btnCancelarDomicilio.addEventListener('click', cerrarModalDomicilio);
  if (btnReintentarDomicilio) btnReintentarDomicilio.addEventListener('click', reintentarDomicilio);
  if (btnGuardarDomicilio) btnGuardarDomicilio.addEventListener('click', guardarDomicilioDesdeModal);
  if (domicilioFlashBtn) domicilioFlashBtn.addEventListener('click', () => { linternaManual = true; toggleLinternaReverso(); });
  if (btnCapturarDomicilio) btnCapturarDomicilio.addEventListener('click', () => { if (modoFotoReverso) tomarFotoReverso(); else iniciarAutoScanDomicilio(); });
  if (modalDomicilio) { modalDomicilio.addEventListener('click', (e) => { if (e.target === modalDomicilio) cerrarModalDomicilio(); }); }

  window.addEventListener('beforeunload', () => { if (stream) stream.getTracks().forEach(t => t.stop()); if (domicilioStream) domicilioStream.getTracks().forEach(t => t.stop()); if (stopScan) stopScan(); });
  if ('serviceWorker' in navigator) { window.addEventListener('load', () => { navigator.serviceWorker.register('sw.js').catch(() => {}); }); }

  inicializarTema();
  actualizarContadorHistorial();
  inicializarSelectorPais();
  inicializarSelectorTipo();

  setTimeout(iniciarCamara, 300);
})();