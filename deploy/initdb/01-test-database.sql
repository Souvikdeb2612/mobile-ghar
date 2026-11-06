-- Runs once when the local Postgres volume is first created.
-- A separate database for `npm run test:db` and the Playwright flows.
CREATE DATABASE mobileghar_test OWNER mobileghar;
