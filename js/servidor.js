/**
 * Servidor con usuarios (Supabase). Reemplaza a la "Nube" de GitHub cuando js/servidor-config.js tiene cargada la dirección.
 *
 *  - Cada persona ingresa con su usuario y contraseña (los crea el jefe).
 *  - Cada lectura se guarda a nombre de quien la escaneó: cada uno ve solo lo suyo; el jefe (rol "admin") ve todo.
 *  - Las reglas de quién ve qué las aplica el servidor (RLS), no esta página: ver servidor/instalar.sql.
 *  - Sin internet: la lectura queda en una cola y se sube sola cuando vuelve la señal.
 *
 * Tiene la misma interfaz que Nube (nube.js), así el resto de la app funciona igual.
 */
'use strict';
(() => {
  const C = window.SERVIDOR || {};
  if (!C.url || !C.anonKey || typeof Nube === 'undefined') return;   // sin servidor configurado: queda la nube de GitHub
  const BASE = String(C.url).trim().replace(/\/+$/, '');
  const K_SES = 'srv_sesion', K_CACHE = 'srv_cache', K_CACHE_UID = 'srv_cache_uid', K_PEND = 'srv_pendientes';
  const DOMINIO = '@registro.interno';
  const leer = (k, def) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : def; } catch (e) { return def; } };
  const escribir = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* lleno: sin caché */ } };
  const quitar = (k) => { try { localStorage.removeItem(k); } catch (e) { /* nada */ } };
  const sinRed = () => { const e = new Error('Sin conexión con el servidor.'); e.sinRed = true; return e; };
  const nombreAparato = () => /Android|iPhone|iPad/i.test(navigator.userAgent) ? 'Celular' : 'PC';
  const avisar = () => { try { window.dispatchEvent(new Event('srv-sesion')); } catch (e) { /* nada */ } };

  // ---------------- sesión ----------------
  const sesion = () => leer(K_SES, null);
  let renovando = null;
  function renovar(s) {
    if (renovando) return renovando;
    renovando = (async () => {
      let r;
      try { r = await fetch(BASE + '/auth/v1/token?grant_type=refresh_token', { method: 'POST', headers: { apikey: C.anonKey, 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh_token: s.refresh }) }); }
      catch (e) { throw sinRed(); }
      if (r.status === 400 || r.status === 401) { const e = new Error('La sesión venció: volvé a ingresar con tu usuario.'); e.sesionVencida = true; throw e; }
      if (!r.ok) throw new Error('El servidor respondió con error ' + r.status + '.');
      const j = await r.json();
      const n = Object.assign({}, sesion() || s, { access: j.access_token, refresh: j.refresh_token, expira: Date.now() + (j.expires_in || 3600) * 1000 });
      escribir(K_SES, n); return n;
    })().finally(() => { renovando = null; });
    return renovando;
  }
  async function tokenValido() {
    let s = sesion(); if (!s) { const e = new Error('Ingresá con tu usuario y contraseña.'); e.sesionVencida = true; throw e; }
    if (Date.now() > s.expira - 60000) s = await renovar(s);
    return s.access;
  }
  async function api(ruta, o = {}) {
    const t = await tokenValido();
    const esBlob = o.cuerpo instanceof Blob;
    let r;
    try {
      r = await fetch(BASE + ruta, { method: o.metodo || 'GET', cache: 'no-store', body: o.cuerpo == null ? undefined : (esBlob ? o.cuerpo : JSON.stringify(o.cuerpo)),
        headers: Object.assign({ apikey: C.anonKey, Authorization: 'Bearer ' + t }, o.cuerpo != null && !esBlob ? { 'Content-Type': 'application/json' } : {}, esBlob ? { 'Content-Type': o.cuerpo.type || 'image/jpeg' } : {}, o.headers || {}) });
    } catch (e) { throw sinRed(); }
    if (r.status === 401) { const e = new Error('La sesión venció: volvé a ingresar con tu usuario.'); e.sesionVencida = true; throw e; }
    if (r.status === 403) throw new Error('No tenés permiso para hacer eso.');
    if (r.status === 404 && o.no404) return null;
    if (!r.ok) { let m = ''; try { m = (await r.json()).message || ''; } catch (e) { /* nada */ } throw new Error('El servidor respondió con error ' + r.status + (m ? ': ' + m : '') + '.'); }
    return r;
  }

  async function login(usuario, clave) {
    const u = String(usuario || '').trim().toLowerCase().replace(/\s+/g, '');
    if (!u || !clave) throw new Error('Escribí tu usuario y tu contraseña.');
    let r;
    try { r = await fetch(BASE + '/auth/v1/token?grant_type=password', { method: 'POST', headers: { apikey: C.anonKey, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: u + DOMINIO, password: clave }) }); }
    catch (e) { throw new Error('Sin conexión: para ingresar la primera vez hace falta internet.'); }
    if (r.status === 400 || r.status === 401) {
      let m = ''; try { const j = await r.json(); m = String(j.error_description || j.msg || j.message || j.error_code || '').toLowerCase(); } catch (e) {}
      if (m.indexOf('not confirmed') >= 0 || m.indexOf('email_not_confirmed') >= 0) throw new Error('Este usuario no está confirmado. En Supabase hay que crearlo con "Auto Confirm User" tildado.');
      if (m.indexOf('api key') >= 0 || m.indexOf('apikey') >= 0 || m.indexOf('jwt') >= 0) throw new Error('La clave del servidor está mal cargada (error de clave). Avisale al jefe.');
      throw new Error('Usuario o contraseña incorrectos.' + (m ? ' (' + m.slice(0, 60) + ')' : ''));
    }
    if (!r.ok) throw new Error('No se pudo ingresar (error ' + r.status + ').');
    const j = await r.json();
    const s = { access: j.access_token, refresh: j.refresh_token, expira: Date.now() + (j.expires_in || 3600) * 1000, uid: j.user.id, usuario: u, nombre: u, rol: 'agente' };
    escribir(K_SES, s);
    try {
      const p = await (await api('/rest/v1/perfiles?id=eq.' + s.uid + '&select=usuario,nombre,rol,activo')).json();
      if (!p[0]) throw new Error('Tu usuario todavía no está habilitado. Avisale al jefe.');
      if (!p[0].activo) throw new Error('Tu usuario está desactivado. Hablá con el jefe.');
      s.nombre = p[0].nombre || u; s.rol = p[0].rol || 'agente'; escribir(K_SES, s);
    } catch (e) { quitar(K_SES); throw e; }
    if (leer(K_CACHE_UID, null) !== s.uid) { quitar(K_CACHE); escribir(K_CACHE_UID, s.uid); }   // otra persona en el mismo aparato: no se mezcla
    avisar();
    return s;
  }
  function cerrarSesion() { quitar(K_SES); quitar(K_CACHE); quitar(K_CACHE_UID); fotosUrl.clear(); avisar(); }
  async function cambiarClave(nueva) {
    if (String(nueva || '').length < 8) throw new Error('La contraseña nueva tiene que tener al menos 8 caracteres.');
    await api('/auth/v1/user', { metodo: 'PUT', cuerpo: { password: nueva } });
  }
  async function probar() {   // comprueba la sesión y trae el rol actual
    const s = sesion(); if (!s) throw new Error('Ingresá con tu usuario y contraseña.');
    const p = await (await api('/rest/v1/perfiles?id=eq.' + s.uid + '&select=usuario,nombre,rol,activo')).json();
    if (!p[0] || !p[0].activo) { cerrarSesion(); throw new Error('Tu usuario está desactivado. Hablá con el jefe.'); }
    escribir(K_SES, Object.assign({}, sesion(), { nombre: p[0].nombre || s.usuario, rol: p[0].rol })); avisar();
    return p[0];
  }

  // ---------------- cola de subida ----------------
  const kPend = () => { const s = sesion(); return s ? K_PEND + '_' + s.uid : null; };
  function pendientes() { const k = kPend(); return k ? leer(k, []) : []; }
  function encolar(id) { const k = kPend(); if (!k) return; const p = pendientes(); if (!p.includes(id)) { p.push(id); escribir(k, p); } }
  function sacarPend(id) { const k = kPend(); if (k) escribir(k, pendientes().filter((x) => x !== id)); }

  // las fotos se achican antes de subir (ahorra espacio en el servidor): máx. 1400 px de ancho, JPEG 0.82
  async function fotoBlob(u) {
    if (!u || !/^(data|blob):/.test(u)) return null;
    try {
      const blob = await (await fetch(u)).blob();
      const bmp = await createImageBitmap(blob);
      const esc = Math.min(1, 1400 / bmp.width), c = document.createElement('canvas');
      c.width = Math.round(bmp.width * esc); c.height = Math.round(bmp.height * esc);
      c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
      if (bmp.close) bmp.close();
      return await new Promise((ok) => c.toBlob((b) => ok(b), 'image/jpeg', 0.82));
    } catch (e) { return null; }
  }
  let subiendo = null;
  function procesar(obtenerItem, obtenerFotos, alTerminar) {
    if (!activa() || subiendo) return subiendo || Promise.resolve(0);
    subiendo = (async () => {
      let hechos = 0; const s = sesion();
      for (const id of pendientes().slice()) {
        const item = obtenerItem(id);
        if (!item) { sacarPend(id); continue; }
        try {
          const f = (obtenerFotos && await obtenerFotos(id)) || {}; const rutas = {};
          for (const lado of ['frente', 'reverso']) {
            const b = await fotoBlob(f[lado]); if (!b) continue;
            const ruta = `${s.uid}/${id}_${lado}.jpg`;
            await api('/storage/v1/object/fotos/' + ruta, { metodo: 'POST', cuerpo: b, headers: { 'x-upsert': 'true' } });
            rutas[lado] = ruta;
          }
          const d = item.datos || {}; let fecha; try { fecha = new Date(item.fecha).toISOString(); } catch (e) { fecha = new Date().toISOString(); }
          const fila = { usuario_id: s.uid, id: String(id), fecha, aparato: nombreAparato(), dni: String(d.dni || d.numero || ''), datos: d, foto_frente: rutas.frente || null, foto_reverso: rutas.reverso || null };
          await api('/rest/v1/lecturas?on_conflict=usuario_id,id', { metodo: 'POST', cuerpo: fila, headers: { Prefer: 'resolution=merge-duplicates,return=minimal' } });
          const cache = leer(K_CACHE, {}); cache[String(id)] = aItem(Object.assign(fila, { perfiles: { usuario: s.usuario, nombre: s.nombre } })); escribir(K_CACHE, cache);
          sacarPend(id); hechos++;
        } catch (e) { if (e.sesionVencida) avisar(); if (alTerminar) alTerminar(hechos, e); return hechos; }
      }
      if (alTerminar) alTerminar(hechos, null);
      return hechos;
    })().finally(() => { subiendo = null; });
    return subiendo;
  }

  // ---------------- leer ----------------
  function aItem(r) {
    const p = r.perfiles || {};
    return { id: String(r.id), fecha: r.fecha, aparato: r.aparato || '', datos: r.datos || {}, fotos: { frente: r.foto_frente || undefined, reverso: r.foto_reverso || undefined },
      usuario_id: r.usuario_id, agente: p.nombre || p.usuario || '', agenteUsuario: p.usuario || '', creado: r.creado };
  }
  async function listar() {
    const cache = leer(K_CACHE, {}), vivos = new Set();
    for (let off = 0; ; off += 1000) {   // 1) qué lecturas existen (liviano) → detecta las borradas
      const a = await (await api(`/rest/v1/lecturas?select=id&order=creado.asc&limit=1000&offset=${off}`)).json();
      a.forEach((x) => vivos.add(String(x.id))); if (a.length < 1000) break;
    }
    const faltan = [...vivos].filter((id) => !cache[id]);   // 2) solo se bajan las nuevas
    for (let i = 0; i < faltan.length; i += 100) {
      const lote = faltan.slice(i, i + 100).map((x) => '"' + String(x).replace(/"/g, '') + '"').join(',');
      const filas = await (await api(`/rest/v1/lecturas?select=*,perfiles(usuario,nombre)&id=in.(${encodeURIComponent(lote)})`)).json();
      filas.forEach((r) => { cache[String(r.id)] = aItem(r); });
    }
    Object.keys(cache).forEach((k) => { if (!vivos.has(k)) delete cache[k]; });
    escribir(K_CACHE, cache);
    return Object.values(cache).sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)));
  }
  const enCache = () => Object.values(leer(K_CACHE, {})).sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)));
  const fotosUrl = new Map();
  async function foto(ruta) {
    if (!ruta) return null;
    if (fotosUrl.has(ruta)) return fotosUrl.get(ruta);
    const r = await api('/storage/v1/object/authenticated/fotos/' + ruta, { no404: true }); if (!r) return null;
    const blob = await r.blob();
    const u = await new Promise((ok) => { const fr = new FileReader(); fr.onload = () => ok(fr.result); fr.onerror = () => ok(null); fr.readAsDataURL(blob.type ? blob : new Blob([blob], { type: 'image/jpeg' })); });
    if (u) fotosUrl.set(ruta, u); return u;
  }
  async function borrar(id) {
    const c = leer(K_CACHE, {}), it = c[String(id)]; if (!it) return;
    const rutas = [it.fotos && it.fotos.frente, it.fotos && it.fotos.reverso].filter(Boolean);
    await api(`/rest/v1/lecturas?usuario_id=eq.${it.usuario_id}&id=eq.${encodeURIComponent(String(id))}`, { metodo: 'DELETE' });
    if (rutas.length) { try { await api('/storage/v1/object/fotos', { metodo: 'DELETE', cuerpo: { prefixes: rutas } }); } catch (e) { /* la lectura ya se borró */ } }
    delete c[String(id)]; escribir(K_CACHE, c);
  }

  // ---------------- solo para el jefe ----------------
  async function agentes() { return (await api('/rest/v1/perfiles?select=*&order=usuario.asc')).json(); }
  async function editarAgente(uid, cambios) { await api('/rest/v1/perfiles?id=eq.' + uid, { metodo: 'PATCH', cuerpo: cambios, headers: { Prefer: 'return=minimal' } }); }

  function activa() { return !!sesion(); }
  const usuario = () => sesion();
  const esAdmin = () => !!(sesion() && sesion().rol === 'admin');

  window.Nube = {
    modoServidor: true, config: () => { const s = sesion(); return s ? { repo: s.usuario, token: '', aparato: s.nombre || s.usuario } : null; },
    activa, login, cerrarSesion, cambiarClave, probar, usuario, esAdmin, agentes, editarAgente,
    guardarConfig() { throw new Error('Este sistema usa usuario y contraseña.'); }, desconectar: cerrarSesion, limpiarRepo: (x) => x,
    encolar, pendientes, procesar, listar, enCache, foto, borrar
  };
})();
