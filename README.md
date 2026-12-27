# TripMate — AI Travel Planner

> **Agentic AI travel planning powered by Atlas, a travel intelligence agent running entirely on Google Gemini, with real-time collaboration via Socket.io.**

## Prerequisites

- Node.js 20+
- MongoDB (local) or MongoDB Atlas free tier
- Gemini API key — an **AI-Studio-issued key** (format `AQ.xxx`), not a plain Cloud-Console key; only AI-Studio keys actually work against the Gemini Developer API
- Google API key (Places, Maps, Cloud Translation)

## Setup

```bash
# 1. Clone
git clone <repo> && cd tripmate

# 2. Install dependencies
npm install

# 3. Configure environment
# Create .env in the repo root using the variables listed below.
# Set MONGODB_DB_NAME to a non-production database first (see the warning below).

# 4. Seed database with test data
npm run db:seed

# 5. Start development servers
npm run dev
# Frontend: http://localhost:3000
# Backend:  http://localhost:5000
```

> **Fail-closed DB isolation:** The server will refuse to start if `NODE_ENV` is
> development/test/preview and `MONGODB_DB_NAME` is `tripmate` (the production
> database name). Set `MONGODB_DB_NAME` to an explicit non-production name
> (e.g. `tripmate_dev`, `tripmate_test`) before running locally.
>
> `npm run db:seed`, `npm run db:clear` and `scripts/reset_users.ts` (deletes
> every user) never run in production: they refuse
> when `NODE_ENV` is `production`, and when `MONGODB_DB_NAME` is `tripmate` or
> unset. There is no override.

## Environment Variables

| Variable          | Required    | Description                                                                                                                                                                                                                                     |
| ----------------- | ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `MONGODB_URI`     | ✅          | MongoDB connection string (not `DATABASE_URL`)                                                                                                                                                                                                  |
| `SESSION_SECRET`  | ✅          | Random string for session signing                                                                                                                                                                                                               |
| `JWT_SECRET`      | ✅          | Random string for JWT signing                                                                                                                                                                                                                   |
| `GEMINI_API_KEY`  | ✅          | AI-Studio-issued key — powers Atlas chat, the trip-planning multi-agent pipeline, and every AI utility (weather/travel-hacks/journal/translation). Every other LLM provider this app tried (OpenAI, NVIDIA, Groq, OpenRouter) has been removed. |
| `GOOGLE_API_KEY`  | Recommended | Places search, Maps, Cloud Translation — a plain Cloud Console key works for this (unlike `GEMINI_API_KEY`)                                                                                                                                     |
| `NODE_ENV`        | ✅          | `development`, `production`, or `test`                                                                                                                                                                                                          |
| `MONGODB_DB_NAME` | Dev: ✅     | **Must be explicitly set.** Use a non-production name (e.g. `tripmate_dev`, `tripmate_test`). The server refuses to start if this is `tripmate` in development/test/preview.                                                                    |
| `SENTRY_DSN`      | Optional    | Sends server errors and browser crashes to Sentry, with personal data removed. Unset: nothing is sent                                                                                                                                           |
| `VITE_API_URL`    | Optional    | Frontend API base. Leave unset for a same-origin deploy                                                                                                                                                                                         |

See `server/config.ts` for the complete, authoritative list (SMTP, admin/feedback-routine secrets, rate-limit tuning, etc.) — this table covers what you need for local dev, not every optional var.

Copy `.env.example` to `.env` and fill in the values you need: it lists every variable `server/config.ts` reads, with placeholders only.

## npm Scripts

| Script                      | Description                                                                                                                                             |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run dev`               | Start both frontend and backend (backend serves the built client; use `dev:standalone` for separate hot-reloading dev servers)                          |
| `npm run dev:standalone`    | Frontend (port 3000) and backend (port 5000) as separate hot-reloading processes                                                                        |
| `npm run build`             | Production build (Vite client + esbuild server bundle)                                                                                                  |
| `npm run typecheck`         | TypeScript check, no emit                                                                                                                               |
| `npm run lint`              | ESLint check                                                                                                                                            |
| `npm test`                  | Run the full Vitest suite                                                                                                                               |
| `npm run test:unit`         | Backend/frontend/agent/SSE unit tests only                                                                                                              |
| `npm run test:integration`  | Integration tests only                                                                                                                                  |
| `npm run test:coverage`     | Tests with coverage report                                                                                                                              |
| `npm run test:e2e`          | Playwright end-to-end suite (runs against a live server; not part of `npm test`)                                                                        |
| `npm run db:seed`           | Seed database with test data                                                                                                                            |
| `npm run db:clear`          | **Destructive** — wipes the entire database. Refuses to run in production or against `tripmate`, with no override. Don't point it at a shared database. |
| `npm run atlas:golden-eval` | Runs real end-to-end checks against Atlas against a live `BASE_URL` (defaults to localhost) — hits real LLM/network providers, not mocked               |

## Architecture

```
Browser (React + Vite :3000)
        │
        │ HTTP / SSE / Socket.io
        ▼
Express API (Node.js :5000)
        │── requireAuth (JWT, cookie-based, revocable via Session model)
        │── Validate Middleware (Zod)
        │── Rate Limit Middleware (per-route: auth/AI/generation/places-photo limiters)
        │── Helmet, CSRF, mongo-sanitize, hpp
        │
        │── Agent Router ──────► Atlas Agent Loop
        │                              │── Two Gemini model slots (circuit breaker +
        │                              │   per-slot token-budget admission)
        │                              │── Tool Executor (~19 tools, CONFIRM_REQUIRED gate on
        │                              │   destructive ones — manage_expense removal, manage_collaborator)
        │                                    │── weatherHandler, currencyHandler, translateHandler
        │                                    │── placesHandler, emergencyHandler
        │                                    │── packingHandler, budgetHandler, journalToolHandler
        │                                    │── tripHandler, tripEdits (plan and expenses)
        │                                    └── collaboratorToolHandler, tripPlannerHandler
        │
        │── MultiAgentOrchestrator (server/services/) — itinerary generation behind
        │       POST /trips/generate-itinerary: Research, then Drafting/Critic loop, then Formatting
        │
        │── MasterOrchestrator (server/agent/multiAgent/) — event-driven domain agents:
        │       SuggestionAgent/HeroImageAgent/ItineraryAgent/BudgetAgent/MapAgent/
        │       PackingAgent/JournalAgent, tracked via AgentJob records
        │
        │── Trip / Itinerary / Expense / Packing / Journal / Collaborator Routers
        │── Socket.io (SocketService) — trip rooms (auth-checked on join), presence, live mutations
        │
        ▼
MongoDB (Mongoose) — shared/schema.ts is the single source of truth for models
```

## Features

- **Atlas Agent** — persistent chat, streamed responses, tool-use across weather/currency/translation/places/emergency/budget/packing/journal, real-time itinerary and expense edits: one small change is saved with an Undo, anything bigger is asked about once on one card
- **Trip Planner** — AI-generated multi-day itineraries, or parse a pasted free-text schedule into one
- **Real-time collaboration** — invite collaborators, live itinerary/expense/journal updates over Socket.io, presence bubbles, in-app + toast notifications with per-type mute preferences
- **Sessions & account** — real per-device session tracking (list/revoke from Profile), full data export, member-since, cascading account deletion
- **Maps** — trip map with custom pins on OpenTopoMap tiles (no map API key needed), and directions that open in Google Maps. A trip's Map tab can download the area around its stops (OpenFreeMap, drawn with MapLibre) for use with no signal; directions and traffic still need a connection
- **Smart Packing List** — AI-generated, weather-aware, save-on-click (no autosave)
- **Journal AI** — entry contextualization, prose enhancement, trip recap generation
- **Translator, currency converter, weather, emergency services** — each with a real-data fallback chain, not just an LLM guess
- **Public landing page** — dark-by-default (Night Atlas / Passport design system), live real-usage stats, real-destination showcase

## Documentation

- [`docs/API.md`](docs/API.md) — Full REST API reference
- [`docs/AGENT_PROMPTS.md`](docs/AGENT_PROMPTS.md) — Atlas prompt system reference
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — Full system architecture
- [`DESIGN.md`](DESIGN.md) — Design system (Night Atlas / Passport & Visa Stamp)
