export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.NODE_ENV === "development") {
    const { startLocalPayoutPolling } = await import("./lib/local-payout-polling");
    startLocalPayoutPolling();
  }
}
