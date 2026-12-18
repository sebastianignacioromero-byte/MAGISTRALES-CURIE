# Cotizaciones desde la web (farmaciascurie.cl) → plataforma

El botón **«Cotiza tu receta magistral»** de la tienda abre un formulario (nombre del paciente, RUT,
teléfono, correo y hasta 3 archivos). Al enviarlo cae directo aquí:

```
Tienda Shopify (formulario) ──POST──▶ Supabase "recibir-cotizacion-web" ──▶ receta en "Por cotizar" 🌐
                                                       └──▶ archivos en el bucket privado "cotizaciones-web"
```

En la plataforma aparece la receta con un 🌐 junto al nombre; al abrirla se ve el RUT, el correo y los
archivos adjuntos (enlaces que duran 10 minutos). Los datos son de salud e identidad: los archivos
**nunca** quedan en una dirección pública.

## Instalación paso a paso (desde el navegador, una sola vez)

Entrar a <https://supabase.com/dashboard> con la cuenta dueña del proyecto `ufcjxcwwosmznjgjealo`.

### Paso 1 — Preparar la base de datos y el almacenamiento (2 min)
1. **SQL Editor** → **New query**.
2. Abrir [`migrations/20261216000000_cotizacion_web.sql`](migrations/20261216000000_cotizacion_web.sql),
   copiar **todo**, pegar y **Run**. Debe decir *Success*.
   (Agrega las columnas RUT, correo, origen y adjuntos, y crea el bucket privado `cotizaciones-web`.)
3. Comprobar en **Storage** que existe `cotizaciones-web` y que dice **Private**.

### Paso 2 — Crear la función (3 min)
1. **Edge Functions** → **Deploy a new function** → **Via Editor**.
2. Nombre: `recibir-cotizacion-web` (exactamente así).
3. Borrar el ejemplo, abrir [`functions/recibir-cotizacion-web/index.ts`](functions/recibir-cotizacion-web/index.ts),
   **Raw**, copiar todo y pegar. **Deploy function**.
4. Entrar a la función → **Details/Settings** → desactivar **Enforce JWT verification** → **Save**.
   (El formulario de la tienda no puede mandar la llave de Supabase; se protege por origen, límites y señuelo.)

La dirección que usa la tienda queda así:

```
https://ufcjxcwwosmznjgjealo.supabase.co/functions/v1/recibir-cotizacion-web
```

### Paso 3 (opcional) — Orígenes permitidos
Por defecto solo acepta pedidos que vengan de `https://farmaciascurie.cl` y `https://www.farmaciascurie.cl`.
Para agregar otro (por ejemplo una vista previa de la tienda): **Edge Functions → Secrets → Add new secret**,
Name `ORIGENES_PERMITIDOS`, Value con los orígenes separados por coma:
`https://farmaciascurie.cl,https://www.farmaciascurie.cl,https://1c3bcd-87.myshopify.com`.

### Paso 4 — Publicar la pantalla nueva
Subir `index.html` a `main` como siempre (GitHub Pages). Es solo el bloque «Solicitud desde la web» y el 🌐.

## Probar
Desde la tienda enviar una solicitud de prueba (RUT real válido y una foto). Debe aparecer en
**Panel (Por cotizar)** con el 🌐. Si algo falla: **Edge Functions → recibir-cotizacion-web → Logs**.

## Protecciones de la función
- Solo acepta el `Origin` de la tienda; campo señuelo contra robots; RUT con dígito verificador.
- Máx. 3 archivos, 5 MB c/u, solo foto (jpg/png/webp/heic) o PDF, **comprobado por el contenido del
  archivo** (no por el tipo que declara el navegador). El pedido completo no puede pasar de 16 MB.
- Máx. 5 solicitudes por hora con el mismo correo, teléfono o conexión (de la IP solo se guarda una
  huella con sal secreta, `recetas.ip_hash`), y máx. 40 solicitudes web por hora en total.
- Si falla el guardado de la receta, borra los archivos ya subidos (no quedan huérfanos).
- **Una receta por archivo** (el laboratorio procesa de a una): si el paciente "Sebastian" sube 2
  archivos se crean "Sebastian" y "Sebastian 2", cada una con 1 adjunto y los mismos teléfono, RUT,
  correo y observación. Si "Sebastian 2" ya existe en una receta activa, se usa el siguiente número
  libre. Se crean todas en un solo paso (todas o ninguna).
- Los límites por hora cuentan recetas, por eso son 15 por persona y 120 en total (= 5 y 40
  solicitudes de hasta 3 archivos).

## Pruebas de la lógica
`node --experimental-strip-types --test supabase/functions/recibir-cotizacion-web/index.test.ts`
