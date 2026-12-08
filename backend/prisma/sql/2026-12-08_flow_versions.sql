-- B12: sign-off and version history of a flow's AS-IS.
-- Run once in the Supabase SQL editor of the AILEAN project. Only adds a new
-- table; nothing existing changes. Matches model FlowVersion in schema.prisma.

CREATE TABLE IF NOT EXISTS "flow_versions" (
  "id"               TEXT         NOT NULL,
  "flow_id"          TEXT         NOT NULL,
  "owner_id"         TEXT         NOT NULL,
  "version"          TEXT         NOT NULL,
  "status"           TEXT         NOT NULL DEFAULT 'pending',
  "process_name"     TEXT         NOT NULL,
  "snapshot"         JSONB        NOT NULL,
  "checksum"         TEXT         NOT NULL,
  "note"             TEXT         NOT NULL DEFAULT '',
  "language"         TEXT         NOT NULL DEFAULT 'en',
  "approver_email"   TEXT         NOT NULL,
  "token"            TEXT         NOT NULL,
  "submitted_by_id"  TEXT         NOT NULL,
  "submitted_at"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "last_sent_at"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "decided_by_id"    TEXT,
  "decided_by_name"  TEXT,
  "decided_by_email" TEXT,
  "decided_at"       TIMESTAMP(3),
  "decision_comment" TEXT         NOT NULL DEFAULT '',
  CONSTRAINT "flow_versions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "flow_versions_flow_id_fkey" FOREIGN KEY ("flow_id") REFERENCES "flows"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "flow_versions_token_key" ON "flow_versions"("token");
CREATE INDEX IF NOT EXISTS "flow_versions_flow_id_idx" ON "flow_versions"("flow_id");
CREATE INDEX IF NOT EXISTS "flow_versions_approver_email_idx" ON "flow_versions"("approver_email");

-- Only the backend reads this table. Row level security with no policies keeps
-- it closed to Supabase's public API (anon and authenticated keys).
ALTER TABLE "flow_versions" ENABLE ROW LEVEL SECURITY;
