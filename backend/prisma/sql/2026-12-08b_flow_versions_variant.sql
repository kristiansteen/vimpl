-- B12 follow-up: separate sign-off of AS-IS and TO-BE.
-- Run once in the Supabase SQL editor of the AILEAN project, after 2026-12-08_flow_versions.sql.
ALTER TABLE "flow_versions" ADD COLUMN IF NOT EXISTS "variant" TEXT NOT NULL DEFAULT 'as-is';
