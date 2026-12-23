/* Datos del servidor con usuarios (Supabase). Se cargan UNA sola vez: el jefe los pega acá y todos los celulares y PC los toman.
 * Son valores públicos (no son secretos): la seguridad la dan las reglas de la base de datos (servidor/instalar.sql).
 * Mientras estén vacíos, la app sigue funcionando con la nube de GitHub de antes.
 *
 *   url:     Supabase → Project Settings → API → Project URL        (ej. https://abcdxyz.supabase.co)
 *   anonKey: Supabase → Project Settings → API → anon / public key   (empieza con eyJ... o sb_publishable_...)
 */
window.SERVIDOR = { url: 'https://ymyimmtzjazqkqkobhmk.supabase.co', anonKey: 'sb_publishable_xK3cwiX73dPcV3PrMBvRCw_crsYV5Wm' };
