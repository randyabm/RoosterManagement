# Roster Manager

Web app for building fortnightly staff rosters under Australian employment conditions (Full time, Part time, Casual).

## Run

```bash
npm install
npm run dev      # http://localhost:5173
npm test         # engine tests
```

Data is stored in the browser (localStorage). Use **Settings → Export backup** to move it elsewhere. The first load contains demo data ("Harbour Café").

## Features

- **Employees** – contract type, contracted hours, custom min/max per week, max per fortnight (e.g. student visa 48h), max days per week, trained positions (one main), weekly availability.
- **Positions** – shift templates per position (times, unpaid break, days, headcount) and a priority (critical / normal / low).
- **Fixed shifts** – recurring assignments applied first on every generation.
- **Leave** – Annual, Personal/Carer's, Compassionate, FDV, Community service, Long service, Parental, Unpaid, Unavailable. Paid leave reduces the week's contract target. Clashes with already rostered shifts can be released as vacancies.
- **Roster generation** (every 14 days): locked shifts → fixed shifts → Full time up to contract → Part time up to contract → Casuals up to max → FT/PT additional hours (order configurable). Rare-skill shifts are filled first. Anything left is shown as vacant.
- **Sick calls / replacements** – open a shift → *Report absence / sick*: records the leave, vacates the shift and ranks options: people who still need contract hours, casuals with capacity, staff already rostered that day who can be moved (with a backfill), candidates that need a rule bent, or a temp/agency worker. If a FT/PT goes over contract, it suggests which later shift to hand to someone else.
- **Publish & plan vs actual** – publishing saves the fortnight as the plan (versioned). Later changes form the executed roster; *Plan vs actual* compares shifts, people and hours, and *History* lists every fortnight.
- **Incident log** – absences (multi-day), covers, late starts, early finishes, no-shows, reassignments, added/removed shifts and free notes, stamped with who recorded them. Filterable and exportable to CSV.
- **Views** – by position, by employee (weekly hours worked / rostered / remaining vs contract and max), and a day timeline. Alerts panel for vacancies, leave conflicts, double bookings, over-max and under-contract hours.

## Code layout

- `src/domain/` – pure TypeScript rules engine (`rules.ts`, `generator.ts`, `replacement.ts`, `issues.ts`), easy to move to a backend later.
- `src/store/` – Zustand store with persistence.
- `src/views/`, `src/components/` – React UI (Tailwind).
