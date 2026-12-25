-- Add nullable reason fields; legacy ticket records remain intact.
ALTER TABLE "Ticket" ADD COLUMN "openReason" TEXT, ADD COLUMN "closeReason" TEXT;
