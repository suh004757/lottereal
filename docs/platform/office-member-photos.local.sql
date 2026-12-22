-- Synthetic Supabase compatibility entry point.
-- Canonical install SQL now includes the original private bucket and upload-only
-- office policy plus the per-request public delivery boundary.
-- Run with psql from this directory; this file is never an automatic migration.
\ir apply-office-member-photos.sql
