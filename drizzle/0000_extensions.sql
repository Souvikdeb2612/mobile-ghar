-- Trigram matching for partial, case-insensitive name search (SPEC §5).
-- pg_trgm is a trusted extension, so the database owner can create it.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
