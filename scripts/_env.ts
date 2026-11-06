// Loads .env for command-line scripts (Next.js loads it itself for the app).
import { existsSync } from "node:fs";

if (existsSync(".env")) process.loadEnvFile(".env");
