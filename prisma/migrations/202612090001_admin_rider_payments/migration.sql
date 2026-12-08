BEGIN;

CREATE TABLE IF NOT EXISTS "XenditTestPayout" (
  "reference" TEXT PRIMARY KEY,
  "riderId" TEXT NOT NULL REFERENCES "User"("id"),
  "review" JSONB NOT NULL,
  "payload" JSONB NOT NULL,
  "actor" JSONB NOT NULL,
  "status" TEXT NOT NULL CHECK ("status" IN ('PROCESSING', 'SUCCEEDED', 'FAILED')),
  "providerId" TEXT UNIQUE,
  "failure" TEXT,
  "estimatedArrivalAt" TIMESTAMPTZ,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "XenditTestPayout_open_rider"
  ON "XenditTestPayout" ("riderId") WHERE "status" = 'PROCESSING';

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'fetch_admin_login') THEN
    GRANT SELECT ON TABLE "RiderFeeRemittance" TO fetch_admin_login;
    GRANT SELECT ("riderId", "status", "amountCents", "providerPaymentId", "paidAt", "createdAt")
      ON TABLE "RiderFeeXenditTestCheckout" TO fetch_admin_login;
    GRANT SELECT, INSERT ON TABLE "XenditTestPayout" TO fetch_admin_login;
    GRANT UPDATE ("status", "providerId", "failure", "estimatedArrivalAt")
      ON TABLE "XenditTestPayout" TO fetch_admin_login;
  END IF;
END $$;

COMMIT;
