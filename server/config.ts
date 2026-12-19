import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const BASE_DIR = path.resolve(__dirname, "..");
dotenv.config({ path: path.join(BASE_DIR, ".env") });

const DEPRECATED_MODELS = new Set([
  "gemini-1.5-flash",
  "gemini-1.5-pro",
  "gemini-pro",
  "gemini-2.0-flash",
  "gemini-2.0-pro",
  "gemini-2.0-flash-thinking",
]);

function resolveModel(envValue: string | undefined, fallback: string): string {
  const cleaned = (envValue || "").trim();
  if (!cleaned || DEPRECATED_MODELS.has(cleaned)) return fallback;
  return cleaned;
}

export const GEMINI_API_KEY = process.env.GEMINI_API_KEY || "";
export const GEMINI_MODEL = resolveModel(process.env.GEMINI_MODEL, "gemini-helium");
export const GEMINI_FALLBACK_MODEL = resolveModel(process.env.GEMINI_FALLBACK_MODEL, "");
export const GEMINI_EMBED_MODEL = resolveModel(process.env.GEMINI_EMBED_MODEL, "gemini-embedding-2");
export const EMBED_DIMS = 256;

export const DATA_DIR = path.join(BASE_DIR, "data");
export const UPLOAD_DIR = path.join(DATA_DIR, "uploads");
export const CACHE_DIR = path.join(DATA_DIR, "cache");
export const SAMPLES_DIR = path.join(DATA_DIR, "samples");
export const STORE_PATH = path.join(CACHE_DIR, "law_lens.json");
export const FRONTEND_DIR = path.join(BASE_DIR, "frontend");

export const MAX_UPLOAD_MB = 25;
export const OCR_MIN_CHARS = 40;
export const DEFAULT_SEAT_LIMIT = 5;
export const DEFAULT_OPEN_MATTER_CAP = 25;
export const PORT = 3000;

for (const folder of [UPLOAD_DIR, CACHE_DIR, SAMPLES_DIR]) {
  fs.mkdirSync(folder, { recursive: true });
}
