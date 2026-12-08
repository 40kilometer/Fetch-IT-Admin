import { db } from "./db";
import { refreshXenditPayouts } from "./rider-payout-batch";
import { xenditTestKey } from "./xendit-test-payout";

const runtime = globalThis as typeof globalThis & { localPayoutPollStarted?: boolean };
const pollInterval = 15000;

export function startLocalPayoutPolling() {
  const key = xenditTestKey();
  if (!key || runtime.localPayoutPollStarted) return;
  runtime.localPayoutPollStarted = true;
  let reportedError = false;

  async function checkPayouts(testKey: string) {
    try {
      const results = await refreshXenditPayouts(db, testKey);
      if (results.some(result => result.status === "rejected")) throw new Error("Payout status unavailable");
      reportedError = false;
    } catch {
      if (!reportedError) console.warn("Local Xendit payout status check failed. It will retry automatically.");
      reportedError = true;
    } finally {
      setTimeout(() => void checkPayouts(testKey), pollInterval).unref();
    }
  }

  void checkPayouts(key);
}
