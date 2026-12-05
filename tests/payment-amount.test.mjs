import test from "node:test";
import assert from "node:assert/strict";

import { grossAmountToRupiah, txAmountToRupiah } from "../src/lib/payment/gopay.js";

test("GoPay transaction amounts stay in rupiah without implicit division", () => {
  assert.equal(grossAmountToRupiah("100"), 100);
  assert.equal(grossAmountToRupiah("10000"), 10000);
  assert.equal(grossAmountToRupiah("250000"), 250000);
});

test("invalid GoPay transaction amounts are ignored", () => {
  assert.equal(grossAmountToRupiah("0"), 0);
  assert.equal(grossAmountToRupiah("not-a-price"), 0);
  assert.equal(grossAmountToRupiah("-100"), 0);
});

// GoPay's merchant API reports QRIS gross_amount in sen (hundredths of rupiah)
// for every issuer. Verified against a month of live settlements, where each
// invoice was paid within a minute of creation:
//   invoice Rp 100    -> gross_amount 10.000    (DANA, BANK JAGO, GOPAY on-us)
//   invoice Rp 10.000 -> gross_amount 1.000.000 (DANA, GOPAY on-us, BSI, OVO)
//   invoice Rp 25.000 -> gross_amount 2.500.000 (BCA)
test("QRIS gross_amount is sen for every issuer and is converted to rupiah", () => {
  const cases = [
    { gross: 1000000, issuer: "OVO", expected: 10000 },
    { gross: 1000000, issuer: "DANA", expected: 10000 },
    { gross: 1000000, issuer: "GOPAY", expected: 10000 },
    { gross: 1000000, issuer: "BANK SYARIAH INDONESIA", expected: 10000 },
    { gross: 2500000, issuer: "BCA", expected: 25000 },
    { gross: 10000, issuer: "DANA", expected: 100 },
    { gross: 10000, issuer: "BANK JAGO", expected: 100 },
    { gross: 10000, issuer: "GOPAY", expected: 100 },
  ];
  for (const { gross, issuer, expected } of cases) {
    const tx = {
      gross_amount: gross,
      real_gross_amount: gross,
      qris_provider_aspi_issuer: issuer,
      qris_provider_aspi_acquirer: "gopay",
      payment_type: "QRIS",
    };
    assert.equal(txAmountToRupiah(tx), expected, `${issuer} gross ${gross}`);
  }
});

test("missing amounts yield zero", () => {
  assert.equal(txAmountToRupiah({}), 0);
  assert.equal(txAmountToRupiah(null), 0);
});
