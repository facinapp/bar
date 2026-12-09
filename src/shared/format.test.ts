import test from "node:test";
import assert from "node:assert/strict";
import {
  formatPhoneBR, isValidPhoneBR, formatDateBR, parseDateBR,
  formatISODateBR, formatBRL, formatTimeBR, isValidTimeBR, arredondarCentavos,
} from "./format.ts";

test("format: telefone BR com DDD", () => {
  assert.equal(formatPhoneBR("81999998888"), "(81) 99999-8888");
  assert.equal(isValidPhoneBR("(81) 99999-8888"), true);
  assert.equal(isValidPhoneBR("99999-8888"), false);
  assert.equal(isValidPhoneBR("00999998888"), false);
});

test("format: data BR e ISO", () => {
  assert.equal(formatDateBR("09032026"), "09/03/2026");
  assert.equal(parseDateBR("09/03/2026"), "2026-03-09");
  assert.equal(parseDateBR("31/02/2026"), null);
  assert.equal(formatISODateBR("2026-03-09"), "09/03/2026");
});

test("format: hora, BRL e centavos", () => {
  assert.equal(formatTimeBR("0830"), "08:30");
  assert.equal(isValidTimeBR("08:30"), true);
  assert.equal(isValidTimeBR("25:00"), false);
  assert.ok(formatBRL(32).includes("32"));
  assert.equal(arredondarCentavos(10.005), 10.01);
});
