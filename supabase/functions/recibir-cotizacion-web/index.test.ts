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
