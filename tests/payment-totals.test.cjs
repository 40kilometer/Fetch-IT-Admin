/* eslint-disable @typescript-eslint/no-require-imports */
const test = require("node:test");
const assert = require("node:assert/strict");
const ts = require("typescript");
const fs = require("node:fs");
const source = fs.readFileSync(require.resolve("../src/lib/payment-totals.ts"), "utf8");
const api = {};
new Function("exports", ts.transpileModule(source, { compilerOptions: {
  module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
} }).outputText)(api);

test("collections, voucher funding and refunds are distinct by payment channel", () => {
  const ride = { status: "DELIVERED", paymentStatus: "PAID", paymentMethod: "DEMO_BANK",
    totalFare: "500.00", rewardDiscount: "130", customerPaidAmount: "370.00", demoCommission: "15" };
  const cash = { ...ride, paymentMethod: "CASH", totalFare: "60", rewardDiscount: "60", customerPaidAmount: null, demoCommission: null };
  const rows = [
    ride, cash, { ...cash, totalFare: "65.20", rewardDiscount: "10", customerPaidAmount: "55.20" },
    { ...ride, status: "ACCEPTED", paymentMethod: "DEMO_GCASH", totalFare: "60.10", customerPaidAmount: "45.10", rewardDiscount: "15", demoCommission: null },
    { ...ride, paymentMethod: "DEMO_MAYA", status: "CANCELLED", paymentStatus: "REFUNDED" },
    { ...cash, totalFare: "77.40", rewardDiscount: "15", customerPaidAmount: "62.40", paymentStatus: "REFUNDED" },
    { ...ride, paymentStatus: "UNPAID" }, { ...ride, paymentStatus: "FAILED" }, { ...cash, status: "CANCELLED" },
  ];
  assert.deepEqual(api.paymentTotals(rows), {
    cash: { collected: 55.2, vouchers: 70, refunded: 62.4 },
    online: { collected: 415.1, vouchers: 145, refunded: 370 },
    commission: 15, commissionAfterVouchers: -115,
  });
  assert.equal(api.paymentTotals([{ ...ride, customerPaidAmount: null }]).online.collected, 370);
});
