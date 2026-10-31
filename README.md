# Roster Manager

Web app for building fortnightly staff rosters under Australian employment conditions (Full time, Part time, Casual).

## Run

Requirements: Node 22+ and Docker (for PostgreSQL).

```bash
npm install
cp .env.example .env
npm run db:up     # PostgreSQL 17 on localhost:5434 (also creates the roster_test database)
npm run dev       # web on http://localhost:5173 + API on http://localhost:3001
```

On first run the app asks you to create the **admin account** (optionally with demo data). Admins add the other users in *Settings → Users*.

```bash
npm test          # domain + API tests (API tests need the database running)
npm run build     # type-check web + server, build the frontend into dist/
npm start         # production: one Node process serving the API and dist/ (uses PORT, DATABASE_URL)
```

Deploying to production: see [docs/DEPLOY.md](docs/DEPLOY.md).

### Backend

- `server/` — Fastify + PostgreSQL. Migrations in `server/migrations/` run automatically on start.
- **Commands**: every change is a command (`src/domain/commands.ts`) sent to `POST /api/commands`. The server runs the same function the domain tests use, inside a transaction with a lock so concurrent edits never interleave, stores the diff and returns it to the browser.
- **Live updates**: `GET /api/events` (Server-Sent Events) tells every open browser when data changes, so several managers see each other's changes without refreshing.
- **Users & roles** (`src/domain/permissions.ts`, enforced by the server): email + password (scrypt hashes), session cookie (httpOnly). *Admin*: everything incl. settings, users, import/clear. *Manager*: rosters, incidents, staff, positions, leave, holidays. *Supervisor*: reports absences, late starts and no-shows and covers them (replacement search, temps), no administrative tasks. *Employee*: account linked to their employee record; sees only their own shifts and leave (the server filters the data), reports sick and uploads medical certificates. *Viewer*: read only. Incidents and published rosters are stamped with the signed-in user.
- **Installable app & push notifications**: the app is a PWA (`public/manifest.webmanifest`, `public/sw.js`) that installs on phones and desktops. Web push (VAPID keys are generated on first use and kept in the database): staff are notified of sick reports, no-shows and taken offers; employees of published rosters, new shifts and shift offers. Each person turns notifications on per device (portal, or Settings for staff).
- **Mobile number verification**: people verify their mobile with a 6-digit code (10 min, rate limited). SMS goes through the SMS gateway when `SMSGW_URL` and `SMSGW_API_KEY` are set (the gateway creates, sends and checks the code); without them (development) the code is logged and shown on screen. Employees with a verified number also get shift offers and new shifts by SMS. Verified numbers identify people who text in.
- **Incoming SMS & sick reports by text**: the gateway posts incoming SMS to `/api/webhooks/sms` (HMAC-signed with `SMSGW_WEBHOOK_SECRET`; set `https://<app domain>/api/webhooks/sms` as the app's webhook in the gateway panel). Where the gateway can't reach the app (local development), `SMSGW_POLL_SECONDS` fetches them instead. An employee who texts that they're sick gets the days read back ("Reply YES to confirm or NO to cancel", in Spanish when they write in Spanish); YES records the sick leave as if they reported it in the app. Staff (not viewers) get a push for each message and read and answer them in **Messages**. The gateway only passes a reply on to the app that last texted that number in the last 7 days, unless the app is set in the panel to also receive SMS from numbers no app has texted.
- **Free-text sick reports**: employees can write "Estoy enfermo, no voy hoy ni mañana"; the days are read by an AI service and always confirmed before the report is sent. Only the message and the date are sent. Services (`server/interpret.ts`): **Anthropic** (Claude through the official SDK, structured output), any **OpenAI-compatible** chat-completions API (DeepSeek, OpenRouter, OpenAI, Groq, Together, Mistral, a local Ollama/vLLM…), or the **built-in English/Spanish rules** (`src/domain/absenceText.ts`), which are also the fallback whenever the service fails.
- **AI settings in the app**: admins pick the service (with presets), model, base URL and API key in *Settings → AI for sick messages* and can test it. The key stays on the server (only its last 4 characters are shown; encrypted with AES-256-GCM when `APP_SECRET` is set) and is dropped when the service changes. Without settings saved in the app, the environment variables apply: `AI_PROVIDER` (`anthropic` | `openai` | `rules`), `AI_MODEL`, `AI_BASE_URL`, `AI_API_KEY`, or `ANTHROPIC_API_KEY`.
- **Shift offers**: from a vacant shift, supervisors offer it to suitable people (from the replacement suggestions); they get a push notification and accept or decline in the portal. The first to accept gets it, after the rules are checked again; the offer ends when the shift is covered any other way.
- **Documents**: PDFs and photos (up to 10 MB) are stored in PostgreSQL (`attachments`) and linked to leave records; staff open any document, employees only their own.
- Environment: see `.env.example` (`DATABASE_URL`, `API_PORT`, `COOKIE_SECURE`, `SESSION_DAYS`, `TEST_DATABASE_URL`).

## Features

- **Employees** – contract type, contracted hours, custom min/max per week, max per fortnight (e.g. student visa 48h), max days per week, trained positions (one main), weekly availability.
- **Positions** – shift templates per position (times, unpaid break, days, headcount) and a priority (critical / normal / low).
- **Fixed shifts** – recurring assignments applied first on every generation.
- **Leave** – Annual, Personal/Carer's, Compassionate, FDV, Community service, Long service, Parental, Unpaid, Unavailable. Paid leave reduces the week's contract target. Clashes with already rostered shifts can be released as vacancies.
- **Roster generation** (every 14 days): locked shifts → fixed shifts → Full time up to contract → Part time up to contract → Casuals up to max → FT/PT additional hours (order configurable). Rare-skill shifts are filled first. Anything left is shown as vacant.
- **Planning** – the current and upcoming periods with their status (not generated / draft / published), shifts, vacancies, hours, public holidays and staff on leave. Generate all empty future periods at once, or generate, open and publish each one.
- **Public holidays** – Victorian holidays computed for any year (incl. weekend substitutes; the AFL Grand Final Friday is an estimate to confirm), import from .ics calendars or Excel/CSV (Date, Name, Closed), add or edit by hand, export. Closed days generate no shifts; holiday columns are highlighted on every roster view.
- **Sick calls / replacements** – open a shift → *Report absence / sick*: records the leave, vacates the shift and ranks options: people who still need contract hours, casuals with capacity, staff already rostered that day who can be moved (with a backfill), candidates that need a rule bent, or a temp/agency worker. If a FT/PT goes over contract, it suggests which later shift to hand to someone else.
- **Employee portal** – employees sign in to see their upcoming shifts (2 or 4 weeks, with weekly hours and public holidays) and their leave. *Report sick* records personal leave for a range of days, releases their shifts for a supervisor to cover and logs it; a medical certificate is requested from N days (Settings) and can be uploaded then or later. Leave lists documents and flags missing certificates.
- **Publish & plan vs actual** – publishing saves the fortnight as the plan (versioned). Later changes form the executed roster; *Plan vs actual* compares shifts, people and hours, and *History* lists every fortnight.
- **Incident log** – absences (multi-day), covers, late starts, early finishes, no-shows, reassignments, added/removed shifts and free notes, stamped with who recorded them. Filterable and exportable to CSV.
- **Training** – open any shift → *Add trainee*: someone learning that position works alongside the person rostered. Trainee shifts are paid hours for the trainee but don't count as cover, survive regenerating the roster, disappear (instead of becoming vacancies) if the trainee is absent, and raise an alert if the trained person isn't there. Employees have an *In training* list with hours done and *Mark as trained*, which moves the position to their trained positions and logs it.
- **Import / export (Excel .xlsx or CSV)** – Employees, Positions and Leave pages have *Import* and *Export*. The import wizard downloads a template, auto-matches column names from other systems (Deputy, Employment Hero, Xero, KeyPay…; title rows above the headers are fine), understands values like "Permanent Full Time", "Mon-Fri", "7:30am", DD/MM/YYYY and Excel dates/times, previews every row (new / update / error with the reason), and applies everything in one transaction recorded in the log. Exports use the template's columns, so they can be edited and re-imported. Old `.xls` files need saving as `.xlsx` or CSV.
- **External IDs** – employees, positions and leave can carry the ID they have in other systems (unique). Imports match employees by External ID, then email, then name; re-importing leave with the same Leave ID updates instead of duplicating, and only approved leave is imported (optionally releasing clashing shifts).
- **Views** – by position, by employee (weekly hours worked / rostered / remaining vs contract and max), a roster sheet like the printed roster (employees × days with shift codes, compact or detailed cells, assigned and available hours per week, filters, click a name for their shifts by position), and a day timeline. Alerts panel for vacancies, leave conflicts, double bookings, over-max and under-contract hours.

## Code layout

- `src/domain/` – pure TypeScript rules engine (`rules.ts`, `generator.ts`, `replacement.ts`, `issues.ts`) and `commands.ts`, shared by the browser and the server.
- `server/` – API (`app.ts`), database access (`repo.ts`, `db.ts`), auth (`auth.ts`) and migrations.
- `src/store/` – Zustand store that sends commands to the API and applies the returned changes.
- `src/views/`, `src/components/` – React UI (Tailwind).
