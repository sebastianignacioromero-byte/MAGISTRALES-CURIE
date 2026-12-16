/* Recibe las solicitudes "Cotiza tu receta magistral" del formulario de farmaciascurie.cl
   (tienda Shopify) y las deja en la plataforma:

   - Crea la receta en estado "POR COTIZAR" con origen = 'web' (nombre, teléfono, RUT, correo).
   - Sube hasta 3 archivos (foto o PDF de la receta) al bucket PRIVADO `cotizaciones-web`
     y deja sus rutas en `recetas.adjuntos`. La app los muestra con enlaces firmados.

   La tienda llama con POST multipart/form-data. Campos: nombre, rut, telefono, correo,
   archivo1, archivo2, archivo3 (al menos 1) y `website` (señuelo anti-robots: debe ir vacío).

   Seguridad (es un formulario público, no puede llevar clave secreta):
   - solo acepta pedidos cuyo Origin esté en ORIGENES_PERMITIDOS (secreto opcional; por defecto
     farmaciascurie.cl y www.farmaciascurie.cl);
   - campo señuelo, validación de RUT chileno, correo y teléfono;
   - máx. 3 archivos, 5 MB c/u, solo jpg/png/webp/heic/pdf;
   - máx. 5 solicitudes por hora con el mismo correo o teléfono.
   Se despliega con verify_jwt = false (ver supabase/config.toml).

   Todo va en este único archivo para poder pegarlo tal cual en el editor de Edge Functions del
   panel de Supabase. La lógica pura se prueba con
   `node --experimental-strip-types --test supabase/functions/recibir-cotizacion-web/index.test.ts`. */

/* ---------------- lógica pura ---------------- */

export const MAX_ARCHIVOS = 3;
export const MAX_BYTES_ARCHIVO = 5 * 1024 * 1024;
export const TIPOS_PERMITIDOS = [
  "image/jpeg", "image/png", "image/webp", "image/heic", "image/heif", "application/pdf",
];
export const MAX_SOLICITUDES_POR_HORA = 5;

export function limpiarTexto(s: unknown, max = 200): string {
  return String(s ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

/* "12.345.678-5" / "12345678k" -> "12.345.678-5"; null si el dígito verificador no calza. */
export function normalizarRut(entrada: unknown): string | null {
  const limpio = String(entrada ?? "").replace(/[^0-9kK]/g, "").toUpperCase();
  if (limpio.length < 7 || limpio.length > 9) return null;
  const cuerpo = limpio.slice(0, -1);
  const dv = limpio.slice(-1);
  if (!/^\d+$/.test(cuerpo)) return null;
  let suma = 0, mult = 2;
  for (let i = cuerpo.length - 1; i >= 0; i--) {
    suma += Number(cuerpo[i]) * mult;
    mult = mult === 7 ? 2 : mult + 1;
  }
  const resto = 11 - (suma % 11);
  const esperado = resto === 11 ? "0" : resto === 10 ? "K" : String(resto);
  if (dv !== esperado) return null;
  const conPuntos = cuerpo.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${conPuntos}-${dv}`;
}

export function normalizarCorreo(entrada: unknown): string | null {
  const c = limpiarTexto(entrada, 120).toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(c) ? c : null;
}

/* Teléfono chileno o internacional: 8 a 15 dígitos. Devuelve solo dígitos y "+" inicial. */
export function normalizarTelefono(entrada: unknown): string | null {
  const t = limpiarTexto(entrada, 30);
  const digitos = t.replace(/\D/g, "");
  if (digitos.length < 8 || digitos.length > 15) return null;
  return (t.trim().startsWith("+") ? "+" : "") + digitos;
}

export function nombreArchivoSeguro(nombre: string, indice: number): string {
  const base = String(nombre || "archivo")
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[^a-zA-Z0-9._-]+/g, "_").replace(/^\.+/, "").slice(-60);
  return `${indice}-${base || "archivo"}`;
}

export function origenPermitido(origin: string | null, permitidos: string[]): boolean {
  return !!origin && permitidos.includes(origin.replace(/\/$/, ""));
}

export function mesActual(d = new Date()): string {
  return d.toISOString().slice(0, 7);
}

export function nuevoId(): string {
  return "id" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

/* ---------------- servidor (solo en Supabase / Deno) ---------------- */

// deno-lint-ignore no-explicit-any
const D: any = (globalThis as any).Deno;
if (D && typeof D.serve === "function") {
  const { createClient } = await import("npm:@supabase/supabase-js@2");
  const sb = createClient(D.env.get("SUPABASE_URL")!, D.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });
  const BUCKET = "cotizaciones-web";
  const PERMITIDOS = (D.env.get("ORIGENES_PERMITIDOS") ||
    "https://farmaciascurie.cl,https://www.farmaciascurie.cl")
    .split(",").map((s: string) => s.trim().replace(/\/$/, "")).filter(Boolean);

  const cabeceras = (origin: string | null): Record<string, string> => ({
    "Access-Control-Allow-Origin": origenPermitido(origin, PERMITIDOS) ? origin! : PERMITIDOS[0],
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "content-type",
    "Vary": "Origin",
  });
  const responder = (status: number, cuerpo: Record<string, unknown>, origin: string | null) =>
    new Response(JSON.stringify(cuerpo), {
      status, headers: { "content-type": "application/json", ...cabeceras(origin) },
    });

  D.serve(async (req: Request) => {
    const origin = req.headers.get("origin");
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cabeceras(origin) });
    if (req.method !== "POST") return responder(405, { ok: false, error: "Método no permitido" }, origin);
    if (!origenPermitido(origin, PERMITIDOS)) return responder(403, { ok: false, error: "Origen no permitido" }, origin);

    let form: FormData;
    try { form = await req.formData(); } catch { return responder(400, { ok: false, error: "Formulario inválido" }, origin); }

    // Señuelo: un robot lo llena; se responde "ok" para no darle pistas.
    if (limpiarTexto(form.get("website"))) return responder(200, { ok: true }, origin);

    const nombre = limpiarTexto(form.get("nombre"), 120);
    const rut = normalizarRut(form.get("rut"));
    const telefono = normalizarTelefono(form.get("telefono"));
    const correo = normalizarCorreo(form.get("correo"));
    if (nombre.length < 3) return responder(422, { ok: false, campo: "nombre", error: "Escribe el nombre del paciente" }, origin);
    if (!rut) return responder(422, { ok: false, campo: "rut", error: "El RUT no es válido" }, origin);
    if (!telefono) return responder(422, { ok: false, campo: "telefono", error: "El teléfono no es válido" }, origin);
    if (!correo) return responder(422, { ok: false, campo: "correo", error: "El correo no es válido" }, origin);

    const archivos: File[] = [];
    for (const clave of ["archivo1", "archivo2", "archivo3"]) {
      const f = form.get(clave);
      if (f instanceof File && f.size > 0) archivos.push(f);
    }
    if (archivos.length === 0) return responder(422, { ok: false, campo: "archivo1", error: "Adjunta al menos la foto o PDF de la receta" }, origin);
    if (archivos.length > MAX_ARCHIVOS) return responder(422, { ok: false, error: "Máximo 3 archivos" }, origin);
    for (const f of archivos) {
      if (f.size > MAX_BYTES_ARCHIVO) return responder(422, { ok: false, error: `"${limpiarTexto(f.name, 40)}" pesa más de 5 MB` }, origin);
      if (!TIPOS_PERMITIDOS.includes(f.type)) return responder(422, { ok: false, error: `"${limpiarTexto(f.name, 40)}" no es una foto ni un PDF` }, origin);
    }

    // Límite por hora (mismo correo o teléfono).
    const desde = new Date(Date.now() - 3600_000).toISOString();
    const contar = async (columna: string, valor: string) => {
      const { count } = await sb.from("recetas").select("id", { count: "exact", head: true })
        .eq("origen", "web").gte("created_at", desde).eq(columna, valor);
      return count ?? 0;
    };
    const count = Math.max(await contar("correo", correo), await contar("telefono", telefono));
    if ((count ?? 0) >= MAX_SOLICITUDES_POR_HORA) return responder(429, { ok: false, error: "Recibimos varias solicitudes tuyas. Intenta de nuevo en un rato." }, origin);

    const id = nuevoId();
    const adjuntos: Record<string, unknown>[] = [];
    for (let i = 0; i < archivos.length; i++) {
      const f = archivos[i];
      const ruta = `${id}/${nombreArchivoSeguro(f.name, i + 1)}`;
      const { error } = await sb.storage.from(BUCKET).upload(ruta, f, { contentType: f.type, upsert: false });
      if (error) {
        console.error("subir adjunto", error.message);
        if (adjuntos.length) await sb.storage.from(BUCKET).remove(adjuntos.map((a) => a.ruta as string));
        return responder(500, { ok: false, error: "No pudimos guardar los archivos. Intenta de nuevo." }, origin);
      }
      adjuntos.push({ ruta, nombre: limpiarTexto(f.name, 120), tipo: f.type, tamano: f.size });
    }

    const ahora = new Date().toISOString();
    const { error: errIns } = await sb.from("recetas").insert({
      id, paciente_id: null, paciente_nombre: nombre, tutor: "", telefono,
      principios_activos: "", csp: "", fecha_pago: null, fecha_cotizado: null,
      estado: "POR COTIZAR", recetario: "Salcobrand", monto: 0, costo: 0, medio_pago: "",
      observacion: "Solicitud desde la web (farmaciascurie.cl)",
      foto: null, foto_tipo: null, mes: mesActual(),
      rut, correo, origen: "web", adjuntos,
      created_at: ahora, updated_at: ahora,
    });
    if (errIns) {
      console.error("insertar receta", errIns.message);
      await sb.storage.from(BUCKET).remove(adjuntos.map((a) => a.ruta as string));
      return responder(500, { ok: false, error: "No pudimos registrar tu solicitud. Intenta de nuevo." }, origin);
    }
    return responder(200, { ok: true }, origin);
  });
}
