import test from "node:test";
import assert from "node:assert/strict";

import { matchMutations } from "../src/lib/payment/mutationMatching.js";

const mutation = (id_trx, jumlah, timestamp, status_key = "settlement") => ({
  id_trx,
  jumlah,
  timestamp,
  status_key,
});
const invoice = (id, amount, createdAt, expiresAt, status = "pending") => ({
  id,
  amount,
  createdAt,
  expiresAt,
  status,
});

const start = "2026-12-04T11:00:00.000Z";
const end = "2026-12-04T11:20:00.000Z";
const paidAt = "2026-12-04T11:10:00.000Z";

test("matches an exact nominal only within the invoice time window", () => {
  const invoices = [invoice("correct", 10_000, start, end)];
  assert.deepEqual(
    matchMutations([mutation("tx-1", 10_000, paidAt)], invoices).map(({ invoice: row }) => row.id),
    ["correct"],
  );
  assert.equal(matchMutations([mutation("tx-2", 100_000, paidAt)], invoices).length, 0);
  assert.equal(matchMutations([mutation("tx-3", 10_000, "2026-12-04T10:59:59.999Z")], invoices).length, 0);
  assert.equal(matchMutations([mutation("tx-4", 10_000, end)], invoices).length, 0);
});

test("does not assign a mutation when multiple same-amount invoices could match", () => {
  const invoices = [
    invoice("first", 10_000, start, end),
    invoice("second", 10_000, start, end),
  ];
  assert.equal(matchMutations([mutation("tx-1", 10_000, paidAt)], invoices).length, 0);
});

test("ignores duplicate mutation IDs and malformed amount values", () => {
  const invoices = [invoice("only", 10_000, start, end)];
  const results = matchMutations([
    mutation("tx-1", 10_000, paidAt),
    mutation("tx-1", 10_000, paidAt),
    mutation("tx-2", 10_000.5, paidAt),
    mutation("", 10_000, paidAt),
  ], invoices);
  assert.deepEqual(results.map(({ mutation: row }) => row.id_trx), ["tx-1"]);
});

test("matches separate payments to separate invoices without reusing either", () => {
  const invoices = [
    invoice("one", 10_000, start, end),
    invoice("two", 20_000, start, end),
  ];
  const results = matchMutations([
    mutation("tx-2", 20_000, paidAt),
    mutation("tx-1", 10_000, paidAt),
  ], invoices);
  assert.deepEqual(results.map(({ invoice: row }) => row.id).sort(), ["one", "two"]);
});

test("falls back to the raw gross amount when no converted amount matches", () => {
  // Safety net for a future issuer that reports plain rupiah: the converted
  // value (÷100) matches nothing, so the raw gross is tried instead.
  const invoices = [invoice("only", 10_000, start, end)];
  const results = matchMutations([
    { id_trx: "tx-raw", jumlah: 100, jumlahRaw: 10_000, timestamp: paidAt, status_key: "settlement" },
  ], invoices);
  assert.deepEqual(results.map(({ mutation: row }) => row.id_trx), ["tx-raw"]);
});

test("never falls back when the raw gross is ambiguous or identical", () => {
  const invoices = [
    invoice("first", 10_000, start, end),
    invoice("second", 10_000, start, end),
  ];
  // Raw matches two invoices -> stays unmatched.
  assert.equal(matchMutations([
    { id_trx: "tx-raw", jumlah: 100, jumlahRaw: 10_000, timestamp: paidAt, status_key: "settlement" },
  ], invoices).length, 0);
  // Raw equals the converted amount -> no second lookup needed.
  assert.deepEqual(matchMutations([
    { id_trx: "tx-same", jumlah: 10_000, jumlahRaw: 10_000, timestamp: paidAt, status_key: "settlement" },
  ], [invoice("only", 10_000, start, end)]).map(({ mutation: row }) => row.id_trx), ["tx-same"]);
});
