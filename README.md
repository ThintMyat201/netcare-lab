# 📡 Atlas NetCare — Campus Network Operations & Lab Asset Management Platform

<div align="center">

![Python Version](https://img.shields.io/badge/Python-3.12%2B-3776AB?style=for-the-badge&logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-Async%20REST-009688?style=for-the-badge&logo=fastapi&logoColor=white)
![React](https://img.shields.io/badge/React-19%20%2B%20TypeScript%205.9-61DAFB?style=for-the-badge&logo=react&logoColor=0f172a)
![MongoDB](https://img.shields.io/badge/MongoDB-8.x%20Motor%20Async-47A248?style=for-the-badge&logo=mongodb&logoColor=white)
![Security](https://img.shields.io/badge/Security-3--Tier%20RBAC%20%2B%20HttpOnly%20JWT-8B5CF6?style=for-the-badge)
![Status](https://img.shields.io/badge/University%20Project-Grade%20A%2B%20Ready-F59E0B?style=for-the-badge)

*A full-stack, enterprise-grade web platform built to unify campus wireless telemetry monitoring, physical lab workstation inspections, an assign-and-verify incident workflow, hardware asset management, and staff duty handovers across university laboratories and shared zones.*

---

</div>

## 📖 Executive Summary

**Atlas NetCare** is an integrated campus IT operations platform engineered for **Asia Pacific University of Technology & Innovation (APU)** to eliminate operational silos across computer laboratories, academic blocks, and shared wireless zones. In many higher-education environments, wireless access-point monitoring, physical lab workstation readiness checks, incident ticketing, hardware inventory tracking, and student/staff assistant shift handovers are scattered across disconnected spreadsheets and standalone tools. Atlas NetCare consolidates these workflows into a single role-tailored operational portal featuring a **Live Wireless Telemetry & Fault Simulation Engine**, standardized **5-Point Workstation Checklists**, **Admin-Dispatched Incident Tickets with Verified Fixes**, and **Exportable SLA & Audit Compliance Reports**.

To demonstrate rigorous full-stack software engineering, clean domain boundaries, and production-grade reliability, the platform is built with an asynchronous **Python 3.12 & FastAPI** backend, a **indexed MongoDB** persistence layer (15 collections) powered by **Motor**, a strictly typed **React 19 + TypeScript 5.9 + Tailwind CSS** SPA supporting both Dark and Light themes, and **138 automated `pytest` tests** (integration, RBAC, simulation and AST architecture) plus a headless-browser smoke test.

> **Academic Demonstration Note:** Wireless telemetry metrics, remote ICMP/PoE/5GHz diagnostics, radio remediation, and password-recovery notices are deterministically simulated so examiners and evaluators can safely inject, diagnose, and resolve realistic campus network faults live without connecting to physical university switches or wireless controllers. All operational records—users, sessions, locations, assets, checklists, tickets, shifts, alerts, telemetry samples, and audit logs—are persisted in **MongoDB**.

---

## 🌟 Key Technical Highlights & Architecture

Why this implementation exemplifies software engineering best practices:

- **🏗️ Strictly Enforced Unidirectional Architecture**: Backend domain modules (`core` → `auth` → `campus` / `monitoring` → `inventory` / `team` / `roster` / `tickets` → `reporting` → `server`) follow a strict one-way dependency graph verified automatically on every test run via Python AST static analysis (`tests/test_architecture.py`), guaranteeing zero circular or upward imports.
- **🛡️ Enterprise-Grade Security**:
  - **JWT Sessions the Server Can Revoke**: Short-lived `HS256` access tokens (15 minutes) and 7-day refresh tokens, each tied to a server-side session that sign-out, a password change or a suspension deletes. Tokens travel in `HttpOnly` cookies; because the site and the API live on different domains (and some browsers block third-party cookies), the SPA also keeps a copy in browser storage and sends it as a `Bearer` header. Serving both from one domain would allow cookie-only sessions.
  - **Bcrypt Hashing & Sliding-Window Rate Limiting**: User passwords are encrypted with `bcrypt`, and authentication/recovery endpoints enforce per-IP + account rate limiting (`db.login_attempts` with TTL expiry) returning `429 Too Many Requests` against brute-force attacks.
  - **Strict Origin & Custom Header CSRF Defense**: Every state-mutating request (`POST`, `PATCH`, `PUT`, `DELETE`) validates the `Origin` header against `FRONTEND_URL` and requires `X-Atlas-Request: 1`, while Pydantic v2 `Input` models enforce `extra='forbid'` and automatic whitespace stripping.
  - **Distributed Atomic Leases & Idempotency Fingerprinting**: Cross-worker short leases (`db.locks` with 30-second TTL) and compound `(created_by, request_id)` payload fingerprinting prevent race conditions on overlapping shift assignments, double-submitted checklists, and concurrent incident creation.
- **⚡ High-Performance Asynchronous Design**:
  - **100% Non-Blocking Motor I/O & Strategic Indexing**: All database queries execute asynchronously over `motor.motor_asyncio`, backed by unique, compound, partial-filter (`active_key`), and automatic TTL indexes (`telemetry`, `sessions`, `locks`, `login_attempts`).
  - **Side-Effect-Free Reads & 15s Background Worker**: `GET` endpoints never mutate database state. An asynchronous background maintenance loop (paired with an HMAC-authenticated `POST /api/cron/maintain` webhook) samples AP metrics every 15 seconds, opens/resolves threshold alerts, and (in demo mode) keeps the seeded shifts lined up with the clock.
- **👥 3-Tier Role-Based Access Control (RBAC)**: React Router hides what a role cannot use, but the FastAPI `authorize()` check on every endpoint is the real gate: calling the API directly with an IT Assistant's session is refused just the same (`tests/test_critical_flows.py` checks all 14 admin-only endpoints for both other roles), and every refusal is recorded in the audit trail.

---

## 🏗️ System Architecture

Three parts, each with one job: the **React SPA** draws the screens, the **FastAPI service** owns every rule and permission, and **MongoDB** stores every record. The browser never talks to the database, and the backend never trusts the browser: a screen hidden in React is also refused by the API.

```mermaid
flowchart LR
    subgraph Browser["Browser: React 19 + TypeScript SPA (frontend/)"]
        UI["Pages and components<br/>Dashboard · Shifts · Checklists · Tickets · Monitoring …"]
        Auth["AuthContext (context.tsx)<br/>who is signed in · role-based routes"]
        Client["Axios client (lib/api.ts)<br/>X-Atlas-Request header · Bearer token<br/>401 → refresh token → retry once"]
        UI --> Auth
        UI --> Client
        Auth --> Client
    end

    subgraph API["FastAPI service (backend/)"]
        MW["Middleware (server.py)<br/>CORS → origin / CSRF guard → JSON error handler"]
        Routers["Routers<br/>auth · team · inventory · roster · tickets · monitoring · reporting"]
        Gate["current(): JWT + live session<br/>authorize(user, action): role table in core.py<br/>Pydantic models validate every body"]
        Loop["Background loop, every 15 s<br/>telemetry samples · alerts · demo shift clock"]
        MW --> Routers --> Gate
    end

    DB[("MongoDB (Motor, async)<br/>users · sessions · shifts · checklists · tickets<br/>assets · labs · telemetry · alerts · audit")]
    Cron["External scheduler (optional)"]

    Client -- "HTTPS JSON /api/*<br/>+ httpOnly session cookies" --> MW
    Gate --> DB
    Loop --> DB
    Cron -- "POST /api/cron/maintain<br/>Bearer WEBHOOK_CRON_SECRET" --> MW
```

**One request, end to end:** what happens when an IT Assistant fails a check on a PC.

```mermaid
sequenceDiagram
    actor A as IT Assistant
    participant R as React (Checklists page)
    participant F as FastAPI
    participant M as MongoDB
    A->>R: Marks "Display" as failed on PC-CL-A-05 and describes the fault
    R->>F: POST /api/checklists {request_id, asset_id, checks, notes}<br/>Bearer token + X-Atlas-Request: 1
    F->>F: Middleware: allowed origin? anti-CSRF header present?
    F->>M: current(): token signature, session still live, account active
    F->>F: authorize(user, "inspect") · Pydantic validates the body (422 if not)
    F->>M: Is this assistant on duty in this lab? (409 if not)
    F->>M: Save the inspection · open the PC's ticket (New) or join the open one · audit entry
    F-->>R: 200 {result: "failed", ticket: {number: "INC-1004", status: "new"}}
    R-->>A: "Fault reported as INC-1004"
    Note over F,M: The ticket now waits in the administrator's New queue:<br/>assign → engineer starts and resolves → administrator verifies and closes
```

<details>
<summary>Plain-text version of the diagram (for viewers that do not render Mermaid)</summary>

```text
 Browser (React SPA)                     FastAPI (backend/)                              MongoDB
 ───────────────────                     ──────────────────                              ───────
 Pages ─┐                                 CORS ─► origin/CSRF guard ─► JSON errors
        ├─► AuthContext                        │
        └─► Axios client ── HTTPS JSON ──►     ▼
            (Bearer token,    /api/*      Routers (auth, team, inventory, roster,
             X-Atlas-Request, cookies)      tickets, monitoring, reporting)
             401 → refresh → retry              │
                                                ▼
                                          current()  : JWT + live session
                                          authorize(): role table (core.PERMS)   ── Motor ──►  15 collections
                                          Pydantic   : body validation                          (users, shifts,
                                                                                                 tickets, audit …)
                                          Background loop every 15 s ─────────── Motor ──►
 External scheduler ── POST /api/cron/maintain (Bearer secret) ──► FastAPI
```
</details>

**Where each rule lives:**

| Concern | File | What it does |
| :--- | :--- | :--- |
| Who you are | `backend/auth.py` | Sign-in, bcrypt passwords, 15-minute access + 7-day refresh tokens, sessions the server can revoke |
| What you may do | `backend/core.py` (`PERMS`, `authorize`) | One role → permissions table; every endpoint calls `authorize()` and refusals are audited |
| Which rows you see | `ticket_scope`, `checklist_scope`, `shift_scope` | Engineers see tickets assigned to them; assistants see only their own shifts, inspections and reports |
| Request hygiene | `backend/server.py` | CORS allow-list, `Origin` + `X-Atlas-Request` anti-CSRF guard, unexpected errors → logged JSON 500 |
| Input validation | Pydantic models (`core.Input`) | Unknown fields rejected, strings trimmed, lengths bounded; typed fields block `{"$ne": …}` injection |
| Import direction | `tests/test_architecture.py` | `core → auth → domain modules → reporting → server`; checked on every test run |

---

## 👥 Role-Based Feature Matrix

| Feature / Operational Domain | 🛠️ IT Assistant | 🌐 Network Engineer | ⚙️ Administrator |
| :--- | :---: | :---: | :---: |
| **Campus Dashboard (`/`)** | — | ✅ | ✅ |
| **Personal Daily Activity Log (`/`)** | ✅ | — | — |
| **Assign & Cancel Lab Shifts (`/shifts`)** | — | — | ✅ |
| **Start Own Shift, End It with a Handover (`/shifts`)** | ✅ (own only) | — | 👁️ Monitor |
| **5-Point PC Inspections While On Duty (`/checklists`)** | ✅ (own lab) | — | 👁️ Records |
| **Report Faults** | ✅ (by failing a check) | — | ✅ (New Ticket / Monitoring) |
| **Assign Tickets to Engineers & Set Priority (`/tickets`)** | — | — | ✅ |
| **Fix Assigned Tickets: Start Work → Mark Resolved (`/tickets`)** | — | ✅ (assigned to them) | — |
| **Verify Fixes: Close or Reopen (`/tickets`)** | — | — | ✅ |
| **Live Wireless AP Telemetry, 24h Traffic Charts & Alerts (`/monitoring`)** | — | ✅ | ✅ |
| **Remote Remediation: PoE Reboot / 5GHz Rebalance / Agent Restart (`/monitoring`)** | — | ✅ | — |
| **Trigger & Reset Network Fault Simulations (demo) (`/monitoring`)** | — | ✅ | ✅ |
| **Manage Hardware Inventory, VLANs & DHCP Reservations (`/assets`)** | — | — | ✅ |
| **Manage Campus Locations, Buildings & Room Codes (`/locations`)** | — | — | ✅ |
| **Provision Staff Accounts, Roles & Password Resets (`/users`)** | — | — | ✅ |
| **SLA Reports with CSV/PDF Export & the Activity Log (`/reports`, `/audit`)** | — | — | ✅ |

**The workflow in one line:** Admin plans a shift → the Assistant starts it and inspects every PC → a failed check reports a fault (**New**) → the Admin assigns an engineer (**Assigned**) → the Engineer starts work (**In Progress**) and fixes it (**Resolved**) → the Admin verifies the fix (**Closed**), or reopens it.

See [`docs/ROLE_WORKFLOWS.md`](docs/ROLE_WORKFLOWS.md) for every rule per role, and [`docs/DEMO_SCRIPT.md`](docs/DEMO_SCRIPT.md) for an 8-minute walkthrough.

---

## 🗄️ Database Schema & Collection Structure

The application is backed by a **12-collection indexed MongoDB database** (isolated automatically under `<DB_NAME>_atlas_demo` in demonstration mode) engineered for referential clarity, concurrency safety, and bounded storage:

```
+------------------+       +-------------------------+       +--------------------+
|      users       | <---- |         sessions        |       |   login_attempts   |
+------------------+       +-------------------------+       +--------------------+
  |      |      |
  |      |      +--------> +-------------------------+
  |      |                 |         shifts          |
  |      |                 +-------------------------+
  |      |                              |
  |      |                              v
  |      |                 +-------------------------+       +--------------------+
  |      +---------------> |       checklists        | ----> |       assets       |
  |                        +-------------------------+       +--------------------+
  |                                     |                       |       |      |
  |                                     v                       v       |      v
  +----------------------> +-------------------------+       +------+   |   +-----------+
  |                        |         tickets         |       | labs |   |   | telemetry |
  |                        +-------------------------+       +------+   |   +-----------+
  |                                     |                               v
  +----------------------> +-------------------------+       +--------------------+
                           |          audit          |       |       alerts       |
                           +-------------------------+       +--------------------+
                                                                +--------------+
                                                                | system/locks |
                                                                +--------------+
```

### Collection Breakdown
1. `users`: Staff credentials (`bcrypt` hashed), campus email (`unique`), full name, RBAC role (`admin`, `engineer`, `assistant`), active status flag, and operational scope.
2. `sessions`: Server-side revocable refresh/access session records mapped to `user_id` with an automatic 7-day MongoDB TTL index on `expires_at`.
3. `login_attempts`: Sliding 15-minute rate-limiting buckets keyed by `<client_ip>:<email>:<window>` with automatic TTL cleanup.
4. `labs`: Directory of 11 campus computing laboratories, lecture theatres, library, canteen, and outdoor wireless zones with building, floor, and room code metadata.
5. `assets`: Unified hardware inventory for **28 Wireless Access Points (`AP`)** and **40 Lab Workstations (`PC`)**, storing unique asset tags, VLAN IDs, DHCP/static IPs, hardware models, archive flags, and active simulation scenarios.
6. `telemetry`: Time-series wireless performance samples (`clients`, `load`, `throughput`, `latency`, `queue_depth`) indexed uniquely by `(asset_id, timestamp)` with a 7-day TTL retention policy.
7. `alerts`: Automated fleet anomaly records (`congested`, `offline`, `stale`) deduplicated via a partial unique index on `active_key`.
8. `checklists`: Standardized 5-point workstation inspection submissions (*Power & Boot*, *Display*, *Keyboard & Mouse*, *Network Connectivity*, *OS & Lab Software*) protected by a unique `(created_by, request_id)` idempotency index and SHA-256 payload fingerprint.
9. `tickets`: Incident records (`INC-1001+`) moving New → Assigned → In Progress → Resolved → Closed, with the assigned engineer, priority and due time, the failed checks, a partial-unique `active_key` (the asset id: one open ticket per device), resolution notes, and an embedded `events` history.
10. `shifts`: Lab shifts scheduled in Malaysia Time (`Asia/Kuala_Lumpur`, `UTC+8`) with their start/end window, when the assistant started and completed them, and the handover summary and note.
11. `audit`: Immutable chronological ledger of administrative, operational, and security events (`Signed in`, `Shift assigned`, `Ticket resolved`, `Scenario simulated`, `Access denied`).
12. `locks` *(plus `counters`, `cron_runs` & `meta`)*: Distributed 30-second TTL mutex leases for conflict-free roster/ticket mutations, atomic `INC-*` sequence counters, idempotent cron execution tracking, and startup seed markers.

---

## 📂 Project Directory Structure

```text
netcare-lab/
├── backend/                     # FastAPI + AsyncIO Motor Backend Service (Python 3.12)
│   ├── server.py                # App entry point, CORS, Origin/CSRF middleware & 15s maintenance loop
│   ├── core.py                  # Env loader, MongoDB client, RBAC matrix, TTL indexes & distributed leases
│   ├── auth.py                  # HttpOnly JWT cookies, login/logout, token refresh & profile updates
│   ├── campus.py                # Campus zone catalog, VLAN mapping, DHCP IP allocator & asset tagger
│   ├── inventory.py             # Campus locations & hardware asset CRUD / archive endpoints
│   ├── team.py                  # User provisioning, role assignment & password administration
│   ├── roster.py                # MYT shift scheduling, overlap validation, start / end with handover, PC board
│   ├── tickets.py               # Idempotent 5-point checklists & the New → Closed ticket lifecycle
│   ├── monitoring.py            # AP telemetry generator, fault simulation, diagnostics & remediation
│   ├── reporting.py             # Role overview, SLA/MTTR analytics, audit trail & cron webhook
│   ├── seed.py                  # Idempotent demo data seeder & MYT timestamp normalizer
│   ├── reset_demo.py            # Guarded CLI utility to wipe and re-seed `_atlas_demo` collections
│   ├── .env.example             # Every backend setting, explained (copy to .env)
│   ├── requirements.txt         # Production Python dependencies
│   └── requirements-dev.txt     # Test & lint toolchain (pytest, mongomock-motor, flake8, black)
├── frontend/                    # React 19 + TypeScript 5.9 + Tailwind CSS Frontend SPA
│   ├── src/
│   │   ├── pages/               # Route views: Login, Dashboard, Monitoring, Checklists, Tickets,
│   │   │                        # Shifts, Assets, Locations, Team, Reports, Audit, Alerts
│   │   ├── components/          # Layout shell (sidebar, topbar, role bell alerts), Telemetry charts,
│   │   │                        # APTable, Simulation modal, UserProfileModal & shared UI primitives
│   │   ├── lib/                 # Axios refresh client, TypeScript contracts, CSV exporter & fleet helpers
│   │   ├── context.tsx          # Authentication context & sessionStorage tab-lifecycle manager
│   │   ├── App.tsx              # ThemeProvider & strict 3-tier role-protected routing guard
│   │   ├── index.css            # Tailwind layers & Dark/Light CSS custom properties
│   │   └── App.css              # Enterprise data tables, cards, modals & responsive breakpoints
│   ├── scripts/smoke-test.mjs   # Headless-Chrome smoke test: every role, every page, zero console errors
│   ├── .env.example             # Frontend settings (copy to .env)
│   ├── tailwind.config.js       # Tailwind CSS design tokens & dark-mode class configuration
│   └── package.json             # Build, dev server, strict TypeScript & Prettier scripts
├── tests/                       # 138 automated Pytest tests (see Testing & Debugging)
│   ├── test_critical_flows.py   # The walkthrough suite: auth, RBAC, shifts, checklists, incidents
│   ├── test_api*.py             # Every workflow rule, admin tools, operations
│   ├── test_simulation.py       # Telemetry and simulation unit tests
│   ├── test_architecture.py     # One-way import rule (AST)
│   └── conftest.py, helpers.py  # Seeded in-memory MongoDB per test, login fixture, request helpers
└── .github/workflows/ci.yml     # GitHub Actions CI Pipeline (Backend Python 3.12 + Frontend Node 24)
```

---

## 🛠️ Step-by-Step Installation & Setup Guide

Atlas NetCare runs locally on macOS, Linux, or Windows with Python, Node.js, and MongoDB.

### Prerequisites
- **Python**: Version `3.12` (or `3.13`)
- **Node.js**: Version `20+` LTS (`24.x` recommended) and **npm**
- **Database**: **MongoDB** `8.x` (or `7.x+`) running locally on `mongodb://127.0.0.1:27017`

### 1. Clone the Repository
```bash
git clone https://github.com/your-username/netcare-lab.git
cd netcare-lab
```

### 2. Backend & Database Initialization
1. Create an isolated Python virtual environment and install backend dependencies:
   ```bash
   cd backend
   python3.12 -m venv .venv
   .venv/bin/pip install -r requirements.txt
   ```
   *(On Windows PowerShell/CMD, run `.venv\Scripts\pip install -r requirements.txt`).*

2. Create `backend/.env` with your local configuration (start from `cp .env.example .env`; every variable is explained there):
   ```dotenv
   MONGO_URL=mongodb://127.0.0.1:27017
   DB_NAME=netcare
   DEMO_MODE=true
   JWT_SECRET=replace-with-a-secure-random-secret-at-least-32-characters
   WEBHOOK_CRON_SECRET=replace-with-a-webhook-maintenance-secret
   ADMIN_EMAIL=owner@apu.edu.my
   ADMIN_PASSWORD=OwnerSecure2026!
   DEMO_PASSWORD=AtlasDemo2026
   FRONTEND_URL=http://localhost:3000
   CAMPUS_TIMEZONE=Asia/Kuala_Lumpur
   ```

3. Launch the FastAPI server on port `8001`:
   ```bash
   .venv/bin/uvicorn server:app --host 0.0.0.0 --port 8001 --reload
   ```
   *(On initial startup with `DEMO_MODE=true`, the backend automatically creates all MongoDB indexes and seeds **11 campus locations**, **28 wireless access points**, **40 lab workstations**, default staff accounts, active shifts, sample tickets, and **24 hours of historical telemetry**).*
   - **API Health Check**: `http://localhost:8001/api/health`
   - **Interactive Swagger / OpenAPI Docs**: `http://localhost:8001/docs`

### 3. Frontend Configuration & Launch
1. Open a second terminal, navigate to `frontend/`, and install dependencies:
   ```bash
   cd frontend
   npm install --legacy-peer-deps
   ```
2. Create `frontend/.env` (or `cp .env.example .env`):
   ```dotenv
   REACT_APP_BACKEND_URL=http://localhost:8001
   PORT=3000
   # Optional, demo only: lets the Quick Demo Access buttons fill in the passwords
   REACT_APP_DEMO_PASSWORD=<same value as DEMO_PASSWORD in backend/.env>
   REACT_APP_DEMO_OWNER_PASSWORD=<same value as ADMIN_PASSWORD in backend/.env>
   ```
   *Everything in `frontend/.env` is built into the public JavaScript, so it must never hold a real secret. Without the two demo variables, the Quick Demo Access buttons fill in only the email.*
3. Start the React development server:
   ```bash
   npm start
   ```
   Open your browser and navigate to **`http://localhost:3000`** (unauthenticated sessions redirect cleanly to **`http://localhost:3000/login`**).

### 4. Reset the Demo Data (optional)
To wipe and re-seed the demonstration database back to its starting state (only ever touches `<DB_NAME>_atlas_demo`):
```bash
cd backend
.venv/bin/python reset_demo.py --confirm RESET-ATLAS-DEMO
```
To run the tests, see [Testing & Debugging](#-testing--debugging).

---

## 🔑 Test Credentials for Evaluation

The database is pre-seeded with ready-to-use demonstration accounts across all 3 operational role tiers (using `DEMO_PASSWORD` = **`AtlasDemo2026`** from the sample `.env` above):

| Role Tier | Email Address | Password | Staff Name | Key Modules & Routes to Evaluate |
| :--- | :--- | :--- | :--- | :--- |
| **Administrator** | `admin@apu.edu.my` | `AtlasDemo2026` | Alex Morgan | `/`, `/assets`, `/locations`, `/users`, `/shifts`, `/reports`, `/audit` |
| **Network Engineer** | `engineer@apu.edu.my` | `AtlasDemo2026` | Daniel Reyes | `/`, `/tickets` *(My Tickets: start & resolve)*, `/monitoring` *(Diagnostics & Remediation)* |
| **IT Assistant** | `assistant@apu.edu.my` | `AtlasDemo2026` | Jamie Santos | `/` *(My Activity)*, `/shifts` *(Start & End Shift)*, `/checklists` *(PC Inspections)* |
| **Network Engineer 2** | `sofia@apu.edu.my` | `AtlasDemo2026` | Sofia Cruz | *(Second engineer: test assigning and reassigning tickets)* |
| **IT Assistant 2** | `mika@apu.edu.my` | `AtlasDemo2026` | Mika Flores | *(Test multi-assistant shift scheduling, overlap guards & lab handovers)* |
| **Owner Admin** | `owner@apu.edu.my` | `OwnerSecure2026!` | Campus Owner | *(Protected root administrator configured via `ADMIN_EMAIL` / `ADMIN_PASSWORD`)* |

On the sign-in page, the **Quick Demo Access** buttons (Administrator · Engineer · Assistant) fill these in for you when `REACT_APP_DEMO_PASSWORD` / `REACT_APP_DEMO_OWNER_PASSWORD` are set in `frontend/.env`.

*(Additional seeded IT Assistant roster accounts: `leo@apu.edu.my`, `nina@apu.edu.my`, and `kai@apu.edu.my` — all using `AtlasDemo2026`).*

---

## 🧪 Testing & Debugging

### What is tested, and how

| Layer | What it proves | Command (from the project root) | Needs running services? |
| :--- | :--- | :--- | :---: |
| **Critical flows** | Sign-in, RBAC, shift assignment → start → handover, checklist retrieval, incident reporting: 54 tests, one readable file | `backend/.venv/bin/pytest tests/test_critical_flows.py -v` | No |
| **Full backend suite** | Every workflow rule, admin tools, monitoring, cron, error handling, architecture: 138 tests | `backend/.venv/bin/pytest` | No |
| **Lint & format** | flake8 + black (backend), TypeScript + Prettier (frontend) | `backend/.venv/bin/flake8 backend tests && backend/.venv/bin/black --check backend tests`<br/>`cd frontend && npm run typecheck && npm run format:check` | No |
| **Browser smoke test** | Signs in as each role, opens every page, starts a shift, saves an inspection, reloads, signs out; fails on any console error/warning, uncaught exception, unhandled rejection or failed API call | `cd frontend && npm run smoke` | Yes (app + MongoDB) |

The same lint, format, test and type checks run on every push in GitHub Actions (`.github/workflows/ci.yml`).

**How the backend tests work.** They are integration tests: each request goes through the real FastAPI app (routing, middleware, cookies, `current()`, `authorize()`, Pydantic) using FastAPI's `TestClient`. Only the database is swapped for an in-memory MongoDB (`mongomock-motor`). `tests/conftest.py` seeds it once exactly like a first start, then gives **every test its own fresh copy**, so tests never depend on each other and need no running MongoDB. The `login(email)` fixture signs in a seeded account and keeps its session cookies on the client.

| File | Covers |
| :--- | :--- |
| `tests/test_critical_flows.py` | The five critical flows above, written to be read top to bottom during a walkthrough |
| `tests/test_api.py` | Every workflow rule in depth: roster rules, inspections, the full ticket lifecycle, reports, audit |
| `tests/test_api_admin.py` | Hardware inventory, locations, DHCP/VLAN allocation, team management |
| `tests/test_api_ops.py` | Sessions and refresh, monitoring tools, cron webhook, startup, JSON error responses |
| `tests/test_simulation.py` | Telemetry model and fault simulation (unit tests with a small fake database) |
| `tests/test_architecture.py` | Backend modules only import "downwards" (AST check) |
| `tests/conftest.py`, `tests/helpers.py` | Fixtures (seeded database, client, `login`) and shared request helpers |

### Handy pytest commands

```bash
backend/.venv/bin/pytest tests/test_critical_flows.py -v        # the walkthrough, one line per test
backend/.venv/bin/pytest -k admin_only_endpoints -v             # just the 28 RBAC checks (2 roles × 14 endpoints)
backend/.venv/bin/pytest -k "ticket and lifecycle" -v           # select tests by name
backend/.venv/bin/pytest -x --pdb                               # stop at the first failure and open the debugger
backend/.venv/bin/pytest --lf                                   # re-run only what failed last time
backend/.venv/bin/pytest -vv --tb=long tests/test_api.py        # full assertion diffs and tracebacks
```

### Show that the tests catch real bugs (a 1-minute live demo)

1. In `backend/core.py`, give IT Assistants a permission they must not have: add `'users'` to the `'assistant'` set in `PERMS`.
2. Run `backend/.venv/bin/pytest tests/test_critical_flows.py -k admin_only_endpoints`: the assistant's `/api/users` cases fail, naming the endpoint and the unexpected status code.
3. Undo it with `git checkout backend/core.py` and run the tests again: all green.

### Debugging playbook

| Symptom | Where to look | Likely cause |
| :--- | :--- | :--- |
| Is the backend up? | `curl http://localhost:8001/api/health` → `{"status": "ok", …}` | MongoDB not running, or wrong `MONGO_URL` |
| Explore the API | `http://localhost:8001/docs` (Swagger) | Every endpoint with its request and response models |
| UI shows "Something went wrong on the server" | Backend terminal: the full traceback is logged by `atlas.errors` | An unexpected exception (the browser only receives a clean JSON 500) |
| `401 Your session has ended` | Browser DevTools → Network | Access token expired and refresh failed (signed out elsewhere, password changed) |
| `403 Your role cannot perform this action.` | Activity Log (`/audit`) shows an **Access denied** entry with the action name | The signed-in role lacks that permission in `core.PERMS` |
| `403 Untrusted request origin` | Backend `.env` → `FRONTEND_URL` | The site's address is not on the CORS / origin allow-list |
| `422` with a field name | The message names the field, e.g. "New password: String should have at least 10 characters" | Pydantic validation; the UI shows the same text |
| `429 Too many sign-in attempts` | Wait 15 minutes, or reset the demo database | More than 10 sign-in attempts for one email from one address |
| Data looks wrong | `mongosh` → `use netcare_atlas_demo` → `db.tickets.find({status: "new"})` | Inspect the stored documents directly |

### Interview-day runbook

```bash
# Terminal 1: database (Homebrew install shown; any local MongoDB 7+ works)
brew services start mongodb-community

# Terminal 2: backend, starting from a clean demo database
cd backend
.venv/bin/python reset_demo.py --confirm RESET-ATLAS-DEMO
.venv/bin/uvicorn server:app --host 0.0.0.0 --port 8001 --reload

# Terminal 3: frontend
cd frontend && npm start                     # http://localhost:3000

# Terminal 4: prove it all works, then reset again so the demo starts clean
backend/.venv/bin/pytest                      # 138 passed
cd frontend && npm run smoke                  # ✓ No console errors … or failed API calls
cd ../backend && .venv/bin/python reset_demo.py --confirm RESET-ATLAS-DEMO
```

The smoke test starts a shift and saves an inspection, so reset the demo database afterwards if you want the walkthrough to begin from the seeded state.

---

## 📡 Telemetry Algorithms, Fault Escalation & SLA Mechanics

### 1. Deterministic Wireless Telemetry & Honest Anomaly Classification
Each of the 28 campus access points is modeled using zone-specific baseline profiles (computing labs, lecture theatres, library, canteen, lounge, outdoor bus stop) combined with sinusoidal diurnal client waves across six injectable operational states:
- **Online (`normal`)**: Healthy client density, balanced airtime load (`12% – 78%`), and low RTT latency.
- **Congested (`congestion` / `degradation`)**: High wireless client density and airtime load (`85% – 98%`) with elevated packet queue depth (`260+` frames) and RTT spikes (`122+ ms`).
- **Offline (`outage`)**: Confirmed hardware or PoE link loss (`0` clients, `0.0 Mbps` throughput, `null` RTT).
- **Feed Interrupted (`stale`)**: Triggered by `feed` interruption, `flapping` microbursts, or telemetry silence exceeding **20 minutes (`1,200s`)**—honestly distinguishing unmonitored telemetry daemons from confirmed hardware outages.

### 2. Fault Reporting, Dispatch & Verification
When an IT Assistant fails any of the five checks on a PC, an administrator logs a fault, or a simulated access-point fault reports itself, the fault becomes a **New** ticket in the administrator's queue. Nothing is assigned automatically:
- **One open ticket per device** (`active_key = <asset_id>`): a second report on the same device is added to its open ticket instead of creating a duplicate.
- **The administrator dispatches**: picks the Network Engineer and the priority, which sets the due time (High 4h · Medium 24h · Low 72h from the report).
- **The engineer fixes** only tickets assigned to them: *Start Work*, then *Mark Resolved* with what was done.
- **The administrator verifies**: *Confirm Fix & Close*, or *Reopen* with the reason (back to the same engineer). A fault found again on a resolved ticket reopens it automatically.

---

## 🎓 Academic Learning Outcomes Demonstrated

This capstone project demonstrates core university software engineering and network operations competencies:
1. **Full-Stack Asynchronous Web Engineering**: End-to-end integration of an async Python/FastAPI REST service with a strictly typed React 19 + TypeScript single-page application.
2. **Database Modeling, Indexing & Concurrency Control**: Designing compound unique, partial-filter, and TTL indexes alongside distributed MongoDB lease locks to guarantee data integrity under concurrent writes.
3. **Clean Software Architecture & Automated Verification**: Enforcing unidirectional domain module boundaries via AST static analysis, backed by 138 automated `pytest` tests, a browser smoke test and GitHub Actions CI.
4. **Web Security & Defensive API Design**: Implementing `HttpOnly` JWT cookie authentication, `bcrypt` hashing, sliding-window rate limiting, strict CORS/`Origin` verification, anti-CSRF headers, and 3-tier RBAC.
5. **Operational Observability & UX Design**: Translating complex NOC telemetry, 2D physical lab readiness maps, and SLA compliance metrics into an accessible, mobile-responsive Dark/Light interface with instant CSV and printable PDF exports.

---

<div align="center">
  <p><b>Built with ❤️ for Campus Network Reliability & Academic Excellence.</b></p>
  <p><i>Atlas NetCare Platform © 2026 · Asia Pacific University of Technology & Innovation (APU)</i></p>
</div>
