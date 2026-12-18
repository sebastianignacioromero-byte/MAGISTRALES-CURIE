import { test } from "node:test";
import assert from "node:assert/strict";
import {
  normalizarRut, normalizarCorreo, normalizarTelefono, nombreArchivoSeguro,
  origenPermitido, limpiarTexto, mesActual,
} from "./index.ts";

test("RUT válido con y sin formato", () => {
  assert.equal(normalizarRut("12.345.678-5"), "12.345.678-5");
  assert.equal(normalizarRut("123456785"), "12.345.678-5");
  assert.equal(normalizarRut("7.654.321-6"), "7.654.321-6");
  assert.equal(normalizarRut("11.111.111-1"), "11.111.111-1");
});
test("RUT con dígito verificador K y 0", () => {
  assert.equal(normalizarRut("6.000.000-k"), "6.000.000-K");
  assert.equal(normalizarRut("6000005-0"), "6.000.005-0");
  assert.equal(normalizarRut("6.000.000-0"), null);
});
test("RUT inválido", () => {
  assert.equal(normalizarRut("12.345.678-9"), null);
  assert.equal(normalizarRut("abc"), null);
  assert.equal(normalizarRut(""), null);
  assert.equal(normalizarRut("1-9"), null);
});
test("correo", () => {
  assert.equal(normalizarCorreo(" Ana@Mail.COM "), "ana@mail.com");
  assert.equal(normalizarCorreo("sin-arroba"), null);
  assert.equal(normalizarCorreo("a@b"), null);
});
test("teléfono", () => {
  assert.equal(normalizarTelefono("+56 9 8162 8300"), "+56981628300");
  assert.equal(normalizarTelefono("9 8162 8300"), "981628300");
  assert.equal(normalizarTelefono("123"), null);
});
test("nombre de archivo seguro", () => {
  assert.equal(nombreArchivoSeguro("Receta Niño (1).JPG", 1), "1-Receta_Nino_1_.JPG");
  assert.ok(!nombreArchivoSeguro("../../etc/passwd", 2).includes("/"));
  assert.ok(!nombreArchivoSeguro("../x", 1).includes("/"));
});
test("origen permitido", () => {
  const ok = ["https://farmaciascurie.cl"];
  assert.equal(origenPermitido("https://farmaciascurie.cl", ok), true);
  assert.equal(origenPermitido("https://farmaciascurie.cl/", ok), true);
  assert.equal(origenPermitido("https://malo.cl", ok), false);
  assert.equal(origenPermitido(null, ok), false);
});
test("limpiar texto y mes", () => {
  assert.equal(limpiarTexto("  hola\n\tmundo  "), "hola mundo");
  assert.match(mesActual(), /^\d{4}-\d{2}$/);
});

test("tipo real del archivo por su contenido", async () => {
  const { tipoPorFirma } = await import("./index.ts");
  const b = (...x: number[]) => new Uint8Array(x);
  const t = (s: string) => new TextEncoder().encode(s);
  assert.equal(tipoPorFirma(b(0xff, 0xd8, 0xff, 0xe0)), "image/jpeg");
  assert.equal(tipoPorFirma(b(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)), "image/png");
  assert.equal(tipoPorFirma(t("RIFF\0\0\0\0WEBPVP8 ")), "image/webp");
  assert.equal(tipoPorFirma(t("%PDF-1.7\n")), "application/pdf");
  assert.equal(tipoPorFirma(t("\0\0\0\x18ftypheic\0\0")), "image/heic");
  assert.equal(tipoPorFirma(t("\0\0\0\x18ftypmif1\0\0")), "image/heif");
  // un HTML o un ejecutable disfrazado de foto no pasa
  assert.equal(tipoPorFirma(t("<html><script>")), null);
  assert.equal(tipoPorFirma(t("MZ\x90\0")), null);
  assert.equal(tipoPorFirma(t("\0\0\0\x18ftypmp42\0\0")), null);
  assert.equal(tipoPorFirma(b()), null);
});

test("IP del cliente y huella", async () => {
  const { ipCliente, huellaIp } = await import("./index.ts");
  assert.equal(ipCliente(new Headers({ "x-forwarded-for": "190.1.2.3, 10.0.0.1" })), "190.1.2.3");
  assert.equal(ipCliente(new Headers({ "cf-connecting-ip": "190.1.2.4" })), "190.1.2.4");
  assert.equal(ipCliente(new Headers()), null);
  const a = await huellaIp("190.1.2.3", "sal"), b2 = await huellaIp("190.1.2.3", "otra");
  assert.equal(a.length, 32);
  assert.notEqual(a, b2);
  assert.ok(!a.includes("190"));
});

test("una receta por archivo: Nombre, Nombre 2, Nombre 3", async () => {
  const { nombresParaArchivos } = await import("./index.ts");
  assert.deepEqual(nombresParaArchivos("Sebastian", 1), ["Sebastian"]);
  assert.deepEqual(nombresParaArchivos(" Sebastian ", 2), ["Sebastian", "Sebastian 2"]);
  assert.deepEqual(nombresParaArchivos("Sebastian", 3), ["Sebastian", "Sebastian 2", "Sebastian 3"]);
  // salta nombres ya usados en recetas activas (sin importar mayúsculas ni tildes)
  assert.deepEqual(nombresParaArchivos("José Pérez", 3, ["JOSE PEREZ 2", "José Pérez"]), ["José Pérez", "José Pérez 3", "José Pérez 4"]);
  assert.deepEqual(nombresParaArchivos("Ana", 0), []);
});

test("los límites por hora alcanzan para 5 solicitudes de 3 archivos", async () => {
  const m = await import("./index.ts");
  assert.equal(m.MAX_SOLICITUDES_POR_HORA, 5 * m.MAX_ARCHIVOS);
  assert.equal(m.MAX_SOLICITUDES_WEB_POR_HORA, 40 * m.MAX_ARCHIVOS);
});
