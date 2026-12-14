import { createHash } from "node:crypto";
import { PaymentError } from "./payments";

const endpoint = "https://api.xendit.co/v3/payouts";
const version = "2025-09-01";
export const onlineTestPaymentPrefixes = ["TEST-", "DEMO-"] as const;

export function isLocalPayoutPreview(env = process.env) {
  if (env.NODE_ENV !== "development" || env.VERCEL_ENV || !env.DATABASE_URL) return false;
  try {
    const { hostname, protocol } = new URL(env.DATABASE_URL);
    return ["postgresql:", "postgres:"].includes(protocol) && ["localhost", "127.0.0.1", "[::1]"].includes(hostname);
  } catch {
    return false;
  }
}

export function xenditTestKey(env = process.env) {
  const key = env.XENDIT_PAYOUT_TEST_SECRET_KEY?.trim();
  return (isLocalPayoutPreview(env) || env.VERCEL_ENV === "production") &&
    key && /^xnd_development_[A-Za-z0-9+/=_-]+$/.test(key) ? key : undefined;
}

const testRiders = new Map([["pay-r-0", "001"], ["pay-r-1", "002"], ["pay-r-2", "003"], ["pay-r-3", "004"]]);
const payoutRoutes = {
  gcash: { label: "GCash", routingType: "WALLET", routingCode: "PH_GCASH", accountPrefix: "09170001" },
  maya: { label: "Maya", routingType: "WALLET", routingCode: "PH_PAYMAYA", accountPrefix: "09170002" },
  bpi: { label: "BPI bank transfer", routingType: "SWIFT", routingCode: "BOPIPHMM", accountPrefix: "0000003" },
} as const;
export type PayoutMethod = keyof typeof payoutRoutes;

export function isPayoutMethod(value: unknown): value is PayoutMethod {
  return typeof value === "string" && Object.hasOwn(payoutRoutes, value);
}

export function testPayoutDestination(riderId: string, riderName: string, method: PayoutMethod = "gcash", hosted = false) {
  const suffix = hosted
    ? String(100 + createHash("sha256").update(riderId).digest().readUInt16BE() % 900)
    : testRiders.get(riderId);
  const accountHolder = hosted ? "Fetch Rider" : riderName;
  const [givenName, ...surname] = accountHolder.trim().split(/\s+/);
  if (!suffix || !givenName || !surname.length) return null;
  const route = payoutRoutes[method];
  const account = `${route.accountPrefix}${suffix}`;
  const mobile = route.routingType === "WALLET" ? account : `${payoutRoutes.gcash.accountPrefix}${suffix}`;
  return { method, account, mobile, routingType: route.routingType, routingCode: route.routingCode,
    display: { channel: route.label, lastFour: account.slice(-4), accountHolder }, givenName, surname: surname.join(" ") };
}

export function testPayoutDestinations(riderId: string, riderName: string, hosted = false) {
  return Object.keys(payoutRoutes).filter(isPayoutMethod).flatMap(method => {
    const destination = testPayoutDestination(riderId, riderName, method, hosted);
    return destination ? [destination] : [];
  });
}

export function payoutPayload(reference: string, destination: NonNullable<ReturnType<typeof testPayoutDestination>>, totalCents: number) {
  return {
    reference_id: reference,
    recipient: {
      type: "INDIVIDUAL", given_name: destination.givenName, surname: destination.surname, relationship: "SUPPLIER",
      details: { personal_mobile_number: `+63${destination.mobile.slice(1)}` },
      address: { country: "PH", street_line_1: "123 Test Avenue", city: "Manila", province_state: "Metro Manila", postal_code: "1000" },
      account_details: {
        currency: "PHP", account_country: "PH", account_holder_name: destination.display.accountHolder,
        account_number: destination.account, routing_type_1: destination.routingType, routing_value_1: destination.routingCode,
        ...(destination.method === "bpi" ? { account_type: "SAVINGS" } : {}),
      },
    },
    payout_details: { source_currency: "PHP", destination_currency: "PHP", destination_amount: totalCents },
    source_of_fund: "BUSINESS_REVENUE", purpose_code: "DELIVERY", description: "Fetch-It rider earnings",
  };
}

export type TestPayoutPayload = ReturnType<typeof payoutPayload>;
export type ProviderResult = {
  status: "PROCESSING" | "SUCCEEDED" | "FAILED";
  providerId: string | null;
  failure: string | null;
  estimatedArrivalAt: Date | null;
};

export async function requestTestPayout(key: string, payload: TestPayoutPayload, providerId: string | null, send = fetch): Promise<ProviderResult> {
  if (!key.startsWith("xnd_development_")) throw new PaymentError("A Xendit development key is required.", 503);

  const headers: Record<string, string> = { authorization: `Basic ${Buffer.from(`${key}:`).toString("base64")}`, "api-version": version };
  const request: RequestInit = { headers, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(10000) };
  if (!providerId) {
    headers["content-type"] = "application/json";
    headers["idempotency-key"] = payload.reference_id;
    request.method = "POST";
    request.body = JSON.stringify(payload);
  }

  const response = await send(providerId ? `${endpoint}/${encodeURIComponent(providerId)}` : endpoint, request);
  const data = await response.json();
  if (!response.ok) {
    if (!providerId && [400, 422].includes(response.status) && ["API_VALIDATION_ERROR", "CHANNEL_CODE_NOT_SUPPORTED", "RECIPIENT_ACCOUNT_NUMBER_ERROR", "MINIMUM_TRANSFER_LIMIT_ERROR", "MAXIMUM_TRANSFER_LIMIT_ERROR", "AMOUNT_INCREMENT_NOT_SUPPORTED"].includes(data.error_code)) {
      return { status: "FAILED", providerId: null, failure: "Xendit declined the test amount or destination.", estimatedArrivalAt: null };
    }
    if ([401, 403].includes(response.status)) throw new PaymentError("Xendit denied Money Out access. Check the development key and try again.", 503);
    throw new PaymentError("Xendit could not confirm the payout yet. Check status to resume this request.", 503);
  }

  if (typeof data.payout_id !== "string" || !/^po-[\da-f-]{36}$/i.test(data.payout_id) ||
      (providerId && data.payout_id !== providerId) || data.reference_id !== payload.reference_id ||
      data.source_currency !== "PHP" || data.destination_currency !== "PHP" ||
      (data.status === "SUCCEEDED" && data.destination_amount !== payload.payout_details.destination_amount)) {
    throw new PaymentError("Xendit returned details that could not be verified. Check status to resume this request.", 503);
  }

  const estimate = typeof data.estimated_arrival_time === "string" ? Date.parse(data.estimated_arrival_time) : NaN;
  const estimatedArrivalAt = Number.isFinite(estimate) ? new Date(estimate) : null;
  const payout = { providerId: data.payout_id, estimatedArrivalAt };
  if (data.status === "SUCCEEDED") return { ...payout, status: "SUCCEEDED", failure: null };
  if (["FAILED", "REJECTED", "EXPIRED", "CANCELLED", "REVERSED"].includes(data.status)) {
    return { ...payout, status: "FAILED", failure: "Xendit did not complete this test payout." };
  }
  return { ...payout, status: "PROCESSING", failure: null };
}
