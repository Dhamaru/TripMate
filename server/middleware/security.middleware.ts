import helmet from "helmet";
import cors from "cors";
import mongoSanitize from "express-mongo-sanitize";
import hpp from "hpp";
import { config } from "../config";

const isProd = config.NODE_ENV === "production";

const devCsp = {
  "default-src": ["'self'"],
  "script-src": ["'self'", "'unsafe-inline'", "'unsafe-eval'", "https://replit.com"],
  "style-src": [
    "'self'",
    "'unsafe-inline'",
    "https://unpkg.com",
    "https://cdnjs.cloudflare.com",
    "https://fonts.googleapis.com",
  ],
  "img-src": [
    "'self'",
    "data:",
    "https:",
    "blob:",
    "https://*.tile.opentopomap.org",
    "https://*.basemaps.cartocdn.com",
    "https://api.maptiler.com",
    "https://tile.openstreetmap.org",
    "https://cdnjs.cloudflare.com",
  ],
  "connect-src": [
    "'self'",
    "https://generativelanguage.googleapis.com",
    "https://maps.googleapis.com",
    "https://api.open-meteo.com",
    "https://geocoding-api.open-meteo.com",
    "https://api.frankfurter.app",
    "https://*.tile.opentopomap.org",
    "https://*.basemaps.cartocdn.com",
    "https://api.maptiler.com",
    "https://tile.openstreetmap.org",
    "https://tiles.openfreemap.org",
    "wss:",
    "ws:",
  ],
  "font-src": ["'self'", "https://fonts.gstatic.com", "https://cdnjs.cloudflare.com", "data:"],
  "frame-src": ["'none'"],
  "object-src": ["'none'"],
};

// Hash of the inline theme script in client/index.html; must change with it.
const THEME_SCRIPT_HASH = "'sha256-LYT3qqTDwZom/yaQYnZPb6sstptNd2+8GC8dpn/7gQk='";
// And the one that gets the app back when its main file is missing.
const BOOT_SCRIPT_HASH = "'sha256-xPgZN+h7hDfS+/Gp/NYKIh1zp7QUVWbk7ydBLD9a7jw='";

const prodCsp = {
  "default-src": ["'self'"],
  "script-src": ["'self'", THEME_SCRIPT_HASH, BOOT_SCRIPT_HASH],
  "style-src": [
    "'self'",
    "'unsafe-inline'",
    "https://unpkg.com",
    "https://cdnjs.cloudflare.com",
    "https://fonts.googleapis.com",
  ],
  "img-src": [
    "'self'",
    "data:",
    "https:",
    "blob:",
    "https://*.tile.opentopomap.org",
    "https://*.basemaps.cartocdn.com",
    "https://api.maptiler.com",
    "https://tile.openstreetmap.org",
    "https://cdnjs.cloudflare.com",
  ],
  "connect-src": [
    "'self'",
    "https://generativelanguage.googleapis.com",
    "https://maps.googleapis.com",
    "https://api.open-meteo.com",
    "https://geocoding-api.open-meteo.com",
    "https://api.frankfurter.app",
    "https://*.tile.opentopomap.org",
    "https://*.basemaps.cartocdn.com",
    "https://api.maptiler.com",
    "https://tile.openstreetmap.org",
    "https://tiles.openfreemap.org",
    // Socket.io to this app only (was any wss: host).
    ...(config.FRONTEND_URL ? [config.FRONTEND_URL.replace(/^http/, "ws")] : ["wss:"]),
  ],
  "font-src": ["'self'", "https://fonts.gstatic.com", "https://cdnjs.cloudflare.com", "data:"],
  "frame-src": ["'none'"],
  "object-src": ["'none'"],
  "base-uri": ["'self'"],
  "form-action": ["'self'"],
  "frame-ancestors": ["'self'"],
};

export const helmetMiddleware = helmet({
  contentSecurityPolicy: {
    useDefaults: false,
    directives: isProd ? prodCsp : devCsp,
  },
  crossOriginEmbedderPolicy: false,
});

const extraOrigins = (config.CORS_ALLOWED_ORIGINS ?? "")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

export const allowedOrigins = [
  "http://localhost:5000",
  "http://localhost:5001",
  "http://localhost:3000",
  "http://localhost:3001",
  "http://localhost:5173",
  "http://127.0.0.1:5000",
  "http://127.0.0.1:5001",
  "http://127.0.0.1:3000",
  "http://127.0.0.1:3001",
  "http://127.0.0.1:5173",
  config.FRONTEND_URL,
  ...extraOrigins,
].filter(Boolean) as string[];

export const corsMiddleware = cors({
  origin: (origin, callback) => {
    if (!origin) return callback(null, true);
    if (allowedOrigins.includes(origin)) return callback(null, true);
    if (
      !isProd &&
      (origin.startsWith("http://localhost:") || origin.startsWith("http://127.0.0.1:"))
    ) {
      return callback(null, true);
    }
    // Refuse quietly (no CORS headers) instead of throwing, which turned
    // every cross-origin probe into a logged 500.
    callback(null, false);
  },
  credentials: true,
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization", "X-Request-ID", "X-CSRF-Token", "X-XSRF-Token"],
  exposedHeaders: ["X-Request-ID", "X-CSRF-Token"],
});

export const mongoSanitizeMiddleware = mongoSanitize({ replaceWith: "_" });

export const hppMiddleware = hpp({
  whitelist: ["travelStyle", "status", "sort"],
});
