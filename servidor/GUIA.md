# Sistema con usuarios: guía paso a paso

Con esto, **cada persona entra con su usuario y contraseña**, cada lectura queda **a su nombre**, cada uno ve **solo lo suyo** y el **jefe ve todo** (en el panel de la PC, sección *Personal*).

Se hace **una sola vez**. Tiempo: unos 15 minutos.

---

## Paso 1 · Crear el servidor (gratis)

1. Entrá a **https://supabase.com** y tocá **Start your project**. Creá tu cuenta (podés usar la de GitHub).
2. Tocá **New project**.
   - **Name:** `registro-dni`
   - **Database Password:** inventá una contraseña larga y **guardala en un lugar seguro** (no se usa en la app).
   - **Region:** elegí **South America (São Paulo)**.
3. Esperá 1 o 2 minutos a que termine de crearse.

## Paso 2 · Instalar las reglas

1. En el menú de la izquierda tocá **SQL Editor** → **New query**.
2. Abrí el archivo **`servidor/instalar.sql`** de este repositorio, copiá **todo** y pegalo en Supabase.
3. Tocá **Run**. Tiene que decir *Success*.

## Paso 3 · Crear al jefe

1. Menú **Authentication → Users → Add user → Create new user**.
2. **Email:** `jefe@registro.interno` (podés cambiar `jefe` por el usuario que quieras).
3. **Password:** una contraseña de al menos 8 caracteres.
4. Dejá marcado **Auto Confirm User** y tocá **Create user**.
5. Volvé a **SQL Editor → New query**, pegá esto (cambiando `jefe` si usaste otro usuario) y tocá **Run**:

```sql
update public.perfiles set rol = 'admin' where usuario = 'jefe';
```

## Paso 4 · Conectar la app

1. En Supabase: **Project Settings (⚙) → API**.
2. Copiá **Project URL** (algo como `https://abcdxyz.supabase.co`) y la clave **anon public** (empieza con `eyJ…`).
3. En GitHub abrí el archivo **`js/servidor-config.js`** → lápiz ✏ para editar, y completá:

```js
window.SERVIDOR = { url: 'https://abcdxyz.supabase.co', anonKey: 'eyJ...' };
```

4. **Commit changes**. Listo: todos los celulares y las PC toman estos datos solos (no hay que cargar nada en cada aparato).

> La clave **anon** es pública por diseño: no es un secreto. La seguridad la dan las reglas del Paso 2.
> **Nunca** pegues en la app ni mandes por chat la clave **service_role**.

## Paso 5 · Crear a cada persona

Para cada integrante del personal, en Supabase:

1. **Authentication → Users → Add user → Create new user**.
2. **Email:** `usuario@registro.interno` (ej. `perez@registro.interno`).
3. **Password:** una contraseña inicial. Marcá **Auto Confirm User**.
4. Pasale a la persona su **usuario** (`perez`) y la contraseña. Puede cambiarla desde la app (👤 → *Cambiar mi contraseña*).

La persona aparece sola en la sección **Personal** del panel. Desde ahí el jefe puede **desactivarla** (deja de poder ingresar y subir) o ponerle su nombre completo.

## Paso 6 · Usar

- **Celular:** al abrir la app pide usuario y contraseña. Después escanea como siempre; cada lectura se sube sola (si no hay señal, queda en cola y se sube cuando vuelve).
- **PC:** `…/pc.html` → *Conexión* → ingresar. Cada uno ve lo suyo. El jefe ve todo, filtra por persona y ve la sección *Personal*.

---

## Límites del plan gratis (importante con mucho personal)

| | Gratis | Qué significa |
|---|---|---|
| Fotos | 1 GB | Con fotos reducidas (~100 KB c/u, frente y reverso) alcanza para unas **4.000 lecturas**. |
| Base de datos | 500 MB | Sobra para cientos de miles de lecturas de texto. |
| Pausa | Se pausa tras ~1 semana sin uso | Se reactiva desde el panel de Supabase; las lecturas quedan guardadas. |
| Copias de seguridad | No incluye | Descargá periódicamente desde el panel (*Exportar*). |

Con mucho personal escaneando todos los días, el plan gratis **se va a llenar**. Los caminos son pasar al plan pago de Supabase (unos USD 25 por mes) o, mejor, que **la institución aloje el servidor** (el sistema es el mismo: solo cambia la dirección en `servidor-config.js`).

## Datos personales

Se guardan datos y fotos de DNI de **terceros**. Antes de usarlo con personal real conviene que el uso esté **autorizado por tu institución** y alineado con la Ley 25.326 de Protección de Datos Personales: quién puede acceder, por cuánto tiempo se guardan los datos y dónde están alojados.
