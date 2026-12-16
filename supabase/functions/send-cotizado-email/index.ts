// Cuando una receta recién pasa a estado "COTIZADO", envía un correo por SMTP
// a los 3 destinatarios fijos, con el nombre del paciente en el asunto, adjuntando
// la foto/PDF que esté cargado en ese pedido (si tiene) y los archivos que el cliente subió
// desde el formulario de farmaciascurie.cl (columna "adjuntos", bucket privado
// "cotizaciones-web", ver recibir-cotizacion-web).
//
// Variables de entorno a configurar como secretos de la función
// (Edge Functions → send-cotizado-email → Settings → Secrets, o Project Settings → Edge Functions):
//   WEBHOOK_SECRET   -> string aleatoria; debe coincidir con el header "x-webhook-secret"
//                       configurado en el Database Webhook (evita que cualquiera dispare esto).
//   SMTP_USER        -> la casilla que envía el correo (ej. sebastian@farmaciascurie.cl, o un
//                       Gmail para pruebas). También es el remitente que verán los destinatarios.
//   SMTP_PASSWORD    -> la "contraseña de aplicación" de esa casilla (Zoho: accounts.zoho.com →
//                       Security → App Passwords. Gmail: myaccount.google.com/apppasswords,
//                       requiere tener activada la verificación en 2 pasos). Nunca la contraseña normal.
//   SMTP_HOST        -> opcional, por defecto "smtp.zoho.com". Para probar con Gmail usa "smtp.gmail.com".
//   SMTP_PORT        -> opcional, por defecto 465.
//   TEST_RECIPIENT   -> opcional. Si se configura, TODOS los correos se mandan solo a esta
//                       dirección en vez de a los 3 destinatarios reales — para probar sin
//                       molestar a los clientes reales. Bórrala (o déjala vacía) cuando ya esté
//                       todo probado y quieras que vuelva a mandarse a los destinatarios reales.
import nodemailer from "npm:nodemailer@6.9.14";
import { Buffer } from "node:buffer";
// URL y llave de servicio del proyecto: Supabase las entrega solas a cada función.
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const BUCKET_WEB = "cotizaciones-web";
const DESTINATARIOS_REALES = [
  "clientes@qualimed.cl",
  "ventasrecetario@sb.cl",
  "lcastillom@qualimed.cl"
];
const WEBHOOK_SECRET = Deno.env.get("WEBHOOK_SECRET") || "";
const SMTP_HOST = Deno.env.get("SMTP_HOST") || "smtp.zoho.com";
const SMTP_PORT = Number(Deno.env.get("SMTP_PORT") || "465");
const SMTP_USER = Deno.env.get("SMTP_USER") || "sebastian@farmaciascurie.cl";
const SMTP_PASSWORD = Deno.env.get("SMTP_PASSWORD") || "";
const TEST_RECIPIENT = Deno.env.get("TEST_RECIPIENT") || "";
const DESTINATARIOS = TEST_RECIPIENT ? [
  TEST_RECIPIENT
] : DESTINATARIOS_REALES;
const EXT_POR_MIME = {
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "application/pdf": "pdf"
};
function sanitizeFilenamePart(s) {
  const sinTildes = s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const limpio = sinTildes.replace(/[^a-zA-Z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  return limpio || "receta";
}
// Detecta el tipo real del archivo leyendo su firma binaria (los primeros bytes), en vez
// de confiar en el mime type que reportó el navegador al subirlo (columna "foto_tipo") o
// el que venga en el propio data URL — ambos pueden llegar vacíos o genéricos
// ("application/octet-stream") según el navegador/dispositivo con el que se sacó la foto,
// y eso es lo que hacía que el adjunto llegara como archivo .bin.
function sniffMimeFromBase64(base64) {
  let bytes;
  try {
    // 40 caracteres base64 (múltiplo de 4) alcanzan para decodificar 30 bytes,
    // más que suficiente para revisar la firma de cualquiera de estos formatos.
    const bin = atob(base64.slice(0, 40));
    bytes = new Uint8Array(bin.length);
    for(let i = 0; i < bin.length; i++)bytes[i] = bin.charCodeAt(i);
  } catch  {
    return null;
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return "image/png";
  }
  if (bytes.length >= 4 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) {
    return "application/pdf";
  }
  if (bytes.length >= 4 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
    return "image/gif";
  }
  if (bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) {
    return "image/webp";
  }
  return null;
}
// Solo debe enviarse cuando la receta RECIÉN transiciona a "COTIZADO"
// (no en cada edición posterior mientras ya está en ese estado).
function shouldSendEmail(payload) {
  if (!payload || payload.table !== "recetas" || payload.type !== "UPDATE") return false;
  const estadoAnterior = payload.old_record?.estado;
  const estadoNuevo = payload.record?.estado;
  if (estadoNuevo !== "COTIZADO") return false;
  if (estadoAnterior === "COTIZADO") return false;
  return true;
}
function buildEmail(record) {
  const pacienteNombre = record?.paciente_nombre || "Sin nombre";
  return {
    to: DESTINATARIOS,
    from: SMTP_USER,
    subject: `COTIZACION RECETA "${pacienteNombre}" (CONVENIO 180002538) FARMACIA CURIE`,
    text: "Favor cotizar"
  };
}
// Arma el adjunto a partir del archivo (foto o PDF) cargado en el pedido: la columna
// "foto" guarda una data URL en base64 y "foto_tipo" el mime type. Si el pedido no
// tiene archivo, o el dato no tiene el formato esperado, devuelve null sin romper el envío.
function buildAttachment(record) {
  const fotoDataUrl = record?.foto;
  if (!fotoDataUrl) return null;
  // el mime declarado en el data URL puede venir vacío ("data:;base64,...") si el
  // navegador no supo reconocer el tipo del archivo al subirlo — por eso "*" y no "+".
  const match = /^data:([^;]*);base64,(.+)$/s.exec(fotoDataUrl);
  if (!match) return null;
  const contenidoBase64 = match[2];
  const mimeDeclarado = record?.foto_tipo || match[1] || "";
  const mimeDetectado = sniffMimeFromBase64(contenidoBase64);
  // Prioridad: lo que detectamos leyendo el archivo (confiable) por sobre lo que
  // declaró el navegador (puede venir vacío o como "application/octet-stream").
  const mime = mimeDetectado || (mimeDeclarado && mimeDeclarado !== "application/octet-stream" ? mimeDeclarado : "application/octet-stream");
  const ext = EXT_POR_MIME[mime] || (mime === "application/octet-stream" ? "bin" : mime.split("/")[1] || "bin");
  const pacienteNombre = record?.paciente_nombre ? sanitizeFilenamePart(record.paciente_nombre) : "receta";
  return {
    filename: `Receta_${pacienteNombre}.${ext}`,
    content: contenidoBase64,
    encoding: "base64",
    contentType: mime
  };
}
// Archivos de una solicitud web: "adjuntos" = [{ruta, nombre, tipo, tamano}] con la ruta en el
// bucket privado. Se descargan con la llave de servicio. Si alguno no se puede bajar, se
// envía el correo igual con los demás (y queda en el log).
async function buildWebAttachments(record) {
  const lista = Array.isArray(record?.adjuntos) ? record.adjuntos : [];
  if (!lista.length || !SUPABASE_URL || !SERVICE_ROLE_KEY) return [];
  const pacienteNombre = record?.paciente_nombre ? sanitizeFilenamePart(record.paciente_nombre) : "receta";
  const adjuntos = [];
  for (let i = 0; i < lista.length; i++) {
    const a = lista[i];
    if (!a || typeof a.ruta !== "string" || !a.ruta) continue;
    const ruta = a.ruta.split("/").map(encodeURIComponent).join("/");
    try {
      const res = await fetch(`${SUPABASE_URL}/storage/v1/object/${BUCKET_WEB}/${ruta}`, {
        headers: { Authorization: `Bearer ${SERVICE_ROLE_KEY}`, apikey: SERVICE_ROLE_KEY }
      });
      if (!res.ok) {
        console.error("No se pudo descargar el adjunto web " + a.ruta + ": HTTP " + res.status);
        continue;
      }
      const contenido = Buffer.from(await res.arrayBuffer());
      const mime = sniffMimeFromBase64(contenido.subarray(0, 30).toString("base64")) ||
        (a.tipo && a.tipo !== "application/octet-stream" ? a.tipo : "application/octet-stream");
      const ext = EXT_POR_MIME[mime] || (mime === "image/heic" || mime === "image/heif" ? "heic" : "bin");
      const sufijo = lista.length > 1 ? `_${i + 1}` : "";
      adjuntos.push({ filename: `Receta_${pacienteNombre}_web${sufijo}.${ext}`, content: contenido, contentType: mime });
    } catch (err) {
      console.error("Error descargando el adjunto web " + a.ruta + ":", err);
    }
  }
  return adjuntos;
}
Deno.serve(async (req)=>{
  try {
    if (req.method !== "POST") {
      return new Response("Método no permitido", {
        status: 405
      });
    }
    if (!WEBHOOK_SECRET || req.headers.get("x-webhook-secret") !== WEBHOOK_SECRET) {
      return new Response("No autorizado", {
        status: 401
      });
    }
    const payload = await req.json();
    if (!shouldSendEmail(payload)) {
      return new Response("Ignorado (no es una transición a COTIZADO)", {
        status: 200
      });
    }
    const email = buildEmail(payload.record);
    const attachment = buildAttachment(payload.record);
    const webAttachments = await buildWebAttachments(payload.record);
    const attachments = (attachment ? [attachment] : []).concat(webAttachments);
    if (!attachments.length) {
      console.warn("Receta cotizada sin archivo adjunto cargado — se envía el correo solo con el texto.");
    }
    if (TEST_RECIPIENT) {
      console.warn("MODO PRUEBA activo (TEST_RECIPIENT configurado): el correo NO va a los destinatarios reales, solo a " + TEST_RECIPIENT);
    }
    const transporter = nodemailer.createTransport({
      host: SMTP_HOST,
      port: SMTP_PORT,
      secure: SMTP_PORT === 465,
      auth: {
        user: SMTP_USER,
        pass: SMTP_PASSWORD
      },
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 15000
    });
    await transporter.sendMail({
      from: email.from,
      to: email.to.join(", "),
      subject: email.subject,
      text: email.text,
      attachments
    });
    return new Response("Correo enviado a: " + email.to.join(", ") + (attachments.length ? " (con adjuntos: " + attachments.map((a)=>a.filename).join(", ") + ")" : " (sin adjunto)") + (TEST_RECIPIENT ? " [MODO PRUEBA]" : ""), {
      status: 200
    });
  } catch (err) {
    console.error("Error enviando correo de cotización:", err);
    return new Response("Error: " + (err instanceof Error ? err.message : String(err)), {
      status: 500
    });
  }
});
