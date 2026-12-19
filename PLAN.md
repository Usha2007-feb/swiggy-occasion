# Swiggy Occasion — Architecture & Implementation Plan

> **Status:** Phases 0–5 complete. Phase 5 passed local verification. No external deployment performed.
> **Scope:** Functional hackathon MVP with a clean, incremental path to production scale.  
> **UI Reference:** Stitch MCP project `13990420806365874607` (`Swiggy Occasion`), Design System `assets/canvas_node_node_17315359993054455326` (v1), all 10 screens preserved.  
> **Architecture Style:** Modular monolith (no microservices).

### Approved Architecture Decisions (Locked)
1. **Attendee Authentication:** Quick sign-in with demo personas (gated by `DEMO_MODE=true`). Guest checkout is deferred.
2. **Storage Hygiene:** Keep the repository and PostgreSQL data volumes outside OneDrive wherever possible (named Docker volumes live outside OneDrive).
3. **Local-First Docker Compose:** Prioritize local development via Docker Compose (`postgres` + full stack profile) while preserving hosted deployment readiness (`docker-compose.prod.yml` + multi-stage Dockerfiles).
4. **Pickup PIN Verification:** Strictly enforce 4-digit pickup PIN entry on `READY_FOR_PICKUP → COMPLETED`, with rate limiting, 5-attempt lockout, and an **audited authorized override** (requires `reason` + actor audit record).
5. **Reservation Release:** Expired and cancelled reservations atomically release `stock_remaining`, `sold_count`, and `pickup_windows.reserved_count` (reopening `FULL → OPEN` if the window is still open and in the future).
6. **Transaction Retries:** Wrap concurrency-critical DB transactions in a bounded retry helper (e.g., max 3 attempts with jittered exponential backoff) for PostgreSQL deadlocks (`40P01`) and serialization failures (`40001`).
7. **Production Demo Safety Gate:** Boot-time fail-fast config validation prevents `DEMO_MODE=true` or `ALLOW_SIMULATED_PAYMENTS=true` from starting when `NODE_ENV=production` (unless explicitly overridden by a dedicated sandbox deployment flag `ALLOW_SANDBOX_DEMO_IN_PROD=true` that forces visible UI watermarks).
8. **Transaction-Derived Analytics:** All organiser/vendor dashboard KPIs and settlement summaries are aggregated directly from stored DB transactions (`orders`, `order_items`, `payments`). Seeded demo records carry `is_demo = true` and are clearly labelled in the UI.

---

## 1. Executive Summary & Core Principles

Swiggy Occasion connects **campus/event organisers**, **food vendors**, and **festival attendees** around a single live event food lineup with zero-queue **scheduled pickup windows**.

### Non-Negotiable Principles
1. **Single source of truth:** Attendee, organiser, and vendor screens read and mutate the exact same normalized PostgreSQL records.
2. **REST for commands, Socket.IO for fan-out:** All mutations go through validated, authorized, idempotent REST endpoints. Socket.IO only pushes committed state updates and never mutates business state directly.
3. **Database-enforced invariants:** Money uses integer **paise** (never floats). Inventory, pickup-window capacity, idempotency, and state transitions are enforced transactionally inside PostgreSQL.
4. **Honest simulation:** Payments (`SIMULATED_UPI`), payouts (`T+1` settlement preview), and demo status stepping (`Simulate next`) are explicitly labelled and gated behind `DEMO_MODE`.
5. **No premature infrastructure:** Ship the MVP on Next.js + NestJS + PostgreSQL. Add Redis, BullMQ, and object storage only when concrete scaling triggers fire.

---

## 2. Technology Choices & Critical Review

| Layer | Proposed Choice | Verdict | Challenge, Trade-Off & Mitigation |
| --- | --- | --- | --- |
| Frontend | **Next.js (App Router) + TypeScript + Tailwind CSS** | **Keep** | *Risk:* Aggressive RSC/fetch caching causes stale stock or slot counts. *Mitigation:* Static/short-ISR only for public event shell; `cache: 'no-store'` + client queries synced via Socket.IO for live menus, slot availability, carts, tracking, and dashboards. |
| Backend | **NestJS + TypeScript** | **Keep (with nuance)** | *Challenge:* Running NestJS alongside Next.js adds a second runtime, CORS/cookie config, and DTO duplication compared to Next.js Route Handlers. *Why keep:* Next.js serverless routes fit stateful Socket.IO, DI modular boundaries, OpenAPI generation, and scheduled outbox dispatch poorly. *Mitigation:* Monorepo (`pnpm`), OpenAPI-generated TS client for `apps/web`, standard Express adapter for lowest friction with Socket.IO + Swagger (switch to Fastify only if throughput benchmarks require it). |
| Database | **PostgreSQL** | **Keep** | Strong ACID transactions, row-level locking, `CHECK` constraints, partial unique indexes, and JSONB for idempotency/outbox payloads. |
| ORM | **Prisma** | **Keep (hybrid SQL)** | *Challenge:* Prisma lacks native syntax for `SELECT ... FOR UPDATE`, atomic conditional `UPDATE ... RETURNING`, `CHECK` constraints, and partial indexes. *Mitigation:* Use Prisma for schema/migrations and standard typed reads; drop to `$transaction` + parameterized `$queryRaw`/`$executeRaw` for concurrency-critical paths and append custom SQL inside Prisma migration files. |
| Real-time | **Socket.IO** | **Keep (with caveat)** | *Challenge:* Most real-time updates (tracking, order queue, activity feed) are **server → client**; **SSE** is simpler, firewall-friendly, and needs no sticky sessions. *Why keep:* Already requested, handles mobile fest reconnects gracefully, and supports room multiplexing (`event:{id}`, `booking:{id}`, `order:{id}`). *Mitigation:* Strictly push-only; client always re-fetches via REST on reconnect. |
| Contracts | **OpenAPI 3.1** | **Keep** | Generated from NestJS via `@nestjs/swagger`; feeds `openapi-typescript` (or `orval`) so frontend and backend never drift. |
| Containers | **Docker / Compose** | **Keep (split dev/prod)** | *Challenge:* Running Next.js/NestJS hot-reload inside Docker on Windows (especially inside **OneDrive**) causes slow file watching and `node_modules` sync corruption. *Mitigation:* Local dev runs PostgreSQL (plus optional profiles) in Docker Compose and runs `api`/`web` natively; full multi-stage Dockerfiles + `docker-compose.prod.yml` for deployment. |
| Redis | *Deferred* | **Defer** | Zero ROI on a single-instance hackathon MVP. Add **only** when horizontally scaling (`@socket.io/redis-adapter`), sharing distributed rate limits, or caching hot public event pages (>500 req/s). |
| Background Queues | *Deferred* | **Defer (use Outbox)** | Instead of BullMQ on Day 1, persist domain events to an `outbox_events` table in the same DB transaction and drain with an in-process NestJS poller/emitter. Swap worker backend to BullMQ + Redis later with zero domain changes. |
| Object Storage | *Deferred* | **Defer** | MVP uses curated local/static image URLs and server-rendered QR data URLs. Add S3 / Cloudflare R2 (presigned uploads + CDN) when vendors upload dish photos, FSSAI certificates, or download bulk QR/settlement PDFs. |

> **Workspace note:** Before running `pnpm install` / Docker volumes, pause OneDrive sync on this folder or keep `node_modules` / PostgreSQL named Docker volumes outside synced directories to avoid lock errors and corruption.

---

## 3. UI Reference Preservation (Stitch Project `13990420806365874607`)

### 3.1 Screen-to-Route & API Map (All 10 Screens Preserved)

| # | Role & Viewport | Stitch Screen & ID | Next.js Route | Primary APIs & Real-Time Feeds |
| --- | --- | --- | --- | --- |
| 1 | Attendee (390px) | Event Food Page (`node_12960848073878290735`) | `/events/[slug]` | `GET /events/:slug/public`, `GET /events/:slug/catalog?q=&vegOnly=&maxPrepMin=&category=`, `GET /me/active-order?eventId=`, WS `event:{id}:public` |
| 2 | Attendee (390px) | Vendor Menu (`node_7156931001083796184`) | `/events/[slug]/stalls/[bookingId]` | `GET /events/:slug/stalls/:bookingId/menu`, WS `stall:{bookingId}` (stock toggles) |
| 3 | Attendee (390px) | Cart & Pickup Window (`node_12054613009266093816`) | `/events/[slug]/stalls/[bookingId]/cart` | `GET /events/:slug/stalls/:bookingId/pickup-windows?date=`, `POST /orders` (`Idempotency-Key`), `POST /payments/simulate` |
| 4 | Attendee (390px) | Live Order Tracking (`node_11192257639854646267`) | `/orders/[orderCode]` | `GET /orders/:orderCode`, `POST /orders/:orderCode/demo-advance` (`DEMO_MODE` only), WS `order:{id}` |
| 5 | Organiser (1280px) | Event & Activity Dashboard (`node_3718379852892155543`) | `/organiser/events/[eventId]` | `GET /organiser/events/:eventId/dashboard`, `GET /organiser/events/:eventId/activity`, WS `event:{id}:organiser` |
| 6 | Organiser (1280px) | Vendor Discovery & Booking (`node_8295966524934459718`) | `/organiser/events/[eventId]/vendors` | `GET /organiser/events/:eventId/vendor-discovery`, `POST /organiser/events/:eventId/bookings`, `POST /organiser/bookings/:bookingId/confirm`, `POST /organiser/bookings/:bookingId/cancel` |
| 7 | Organiser (1280px) | Create & Publish Event (`node_8166477910605136962`) | `/organiser/events/new` & `/organiser/events/[eventId]/publish` | `POST /organiser/events`, `PATCH /organiser/events/:eventId`, `POST /organiser/events/:eventId/publish`, `GET /organiser/events/:eventId/qr` |
| 8 | Vendor (1280px) | Live Order Queue (`node_11129820820409809903`) | `/vendor/events/[bookingId]/orders` | `GET /vendor/bookings/:bookingId/orders?tab=active\|ready\|completed`, `POST /vendor/orders/:orderId/transition`, WS `vendor:{vendorId}` / `stall:{bookingId}` |
| 9 | Vendor (1280px) | Menu, Stock & Requests (`node_2190589875579210733`) | `/vendor/menu-requests` | `GET /vendor/bookings/:bookingId/menu-stock`, `PATCH /vendor/bookings/:bookingId/menu-items/:itemId`, `GET /vendor/booking-requests`, `POST /vendor/bookings/:bookingId/respond` |
| 10 | Vendor (1280px) | Profile & Settlement Summary (`node_1740498002863936985`) | `/vendor/profile-settlement` | `GET /vendor/profile`, `PATCH /vendor/profile`, `GET /vendor/bookings/:bookingId/settlement`, `GET /vendor/bookings/:bookingId/item-performance` |

> **Supporting entry route:** `/login` (minimal role/demo sign-in + email/password or OTP stub) and `/` (event directory + quick demo persona switcher when `DEMO_MODE=true`). These do not replace or alter the 10 Stitch screens.

### 3.2 Design System Preservation (`tailwind.config.ts` & CSS Variables)
- **Default Polarity:** Light mode (`#FFF8F5` background/surface, `#FFFFFF` `surface-container-lowest` cards, `#FFF1EA` `surface-container-low` panels, `#FFEADF` `surface-container`, `#DEC1B0` `outline-variant`, `#241912` `on-surface`, `#574236` `on-surface-variant`). Dark tokens mapped under `[data-theme="dark"]` for future parity.
- **Brand & Semantic Tokens:** `primary: #984800`, `primary-container: #FC8019`, `secondary: #895029`, `tertiary: #006590`, `tertiary-container: #00ADF3`, `success/veg: #15803D` (`#DCFCE7`), `warning: #B45309` (`#FEF3C7`), `error: #BA1A1A` (`#FFDAD6`), `non-veg: #B91C1C`.
- **Typography (`next/font/google`):** `Wix Madefor Display` (display/headlines/`title-lg`), `Instrument Sans` (body/labels/`title-md`), `Spline Sans Mono` (`#OCC-2741` order codes, 4-digit PINs, `tabular-nums` currency).
- **Layout, Radii & Motion:** Mobile 390px fluid grid (16px margins, sticky bottom cart/status bar); Desktop max 1280px with 240px persistent left rail and 24px gutters on an 8px scale; radii `6/10/12/16/24/9999px`; transitions `100ms` state-change, `220ms` enter, `150ms` exit (`prefers-reduced-motion` respected).
- **Voice & Terminology:** Sentence case; `₹` with `tabular-nums`; 12-hour slots (`4:30 PM – 4:45 PM`); 4-digit order codes (`#OCC-2741`); use *Event*, *Vendor*, *Stall*, *Pickup window*, *Collection point*, *Order* (avoid *Food truck*, *Delivery*, *Ticket*).
- **Shared UI Primitives (`packages/ui` or `apps/web/src/components/ui`):** `Badge` (`numeric`, `success`, `warning`, `error`, `dot`), `Button` (`primary`, `secondary`, `disabled`, `icon`, `with-icon`), `Card` (`elevated`, `action`, `interactive`), `Table` (`standard`), `Tabs` (`horizontal`) — always pairing color + icon + explicit text label for status.

---

## 4. Modular Monolith Architecture

### 4.1 Repository Structure (`pnpm` Workspaces)
```text
swiggy-occasion/
├── apps/
│   ├── web/                    # Next.js App Router (Attendee, Organiser, Vendor portals)
│   │   └── src/
│   │       ├── app/            # Routes mapped in §3.1
│   │       ├── components/ui/  # Stitch Design System primitives
│   │       ├── features/       # attendee/, organiser/, vendor/ data hooks & views
│   │       └── lib/            # Generated OpenAPI client, Socket.IO client, currency/time fmt
│   └── api/                    # NestJS Modular Monolith
│       ├── prisma/
│       │   ├── schema.prisma
│       │   ├── migrations/     # Includes custom SQL CHECK & partial indexes
│       │   └── seed.ts         # Deterministic demo seed matching Stitch screens
│       └── src/
│           ├── main.ts         # Swagger/OpenAPI export, Helmet, CORS, ValidationPipe
│           ├── app.module.ts
│           ├── common/         # Guards, decorators, error filter, correlation-id, money utils
│           ├── infrastructure/ # PrismaModule, RealtimeModule (Socket.IO), OutboxModule, ConfigModule
│           └── modules/
│               ├── auth/       # JWT + refresh cookies, RBAC, demo persona login (gated)
│               ├── users/      # User profiles & memberships
│               ├── organizations/ # Tenant orgs & organiser membership
│               ├── events/     # Event lifecycle, slug/QR, publish rules, pickup-window generation
│               ├── vendors/    # Vendor profiles, capacities, canonical menu catalog
│               ├── bookings/   # Organiser ↔ Vendor booking handshake & stall assignment
│               ├── catalog/    # Event-scoped menu items, availability toggles & stock
│               ├── orders/     # Idempotent order creation, state machine, PIN verification
│               ├── payments/   # Simulated payment adapter (strategy interface for Razorpay later)
│               ├── settlements/# Derived gross sales, fee/commission ledger & item performance
│               └── analytics/  # Organiser dashboard KPIs & live event activity feed
├── packages/
│   └── shared/                 # Pure TS constants, enums, OpenAPI generated types, validation helpers
├── docker/
│   ├── api.Dockerfile
│   └── web.Dockerfile
├── docker-compose.yml          # Local dev: Postgres (+ optional profiles: redis, minio)
├── docker-compose.prod.yml     # Full containerized stack for demo/staging deployment
└── PLAN.md
```

### 4.2 High-Level Component Flow
```mermaid
flowchart LR
  subgraph Client["apps/web (Next.js)"]
    A["Attendee Mobile\n(390px)"]
    O["Organiser Portal\n(1280px)"]
    V["Vendor Portal\n(1280px)"]
  end

  subgraph API["apps/api (NestJS Modular Monolith)"]
    HTTP["REST API + OpenAPI\n(Auth/RBAC/Validation)"]
    DOM["Domain Modules\n(events, bookings, catalog,\norders, payments, settlements)"]
    OUT["Transactional Outbox\nPoller (MVP)"]
    WS["Socket.IO Gateway\n(event / stall / order rooms)"]
  end

  DB[("PostgreSQL\n(Prisma + Raw SQL Locks)")]

  A & O & V -->|"HTTPS + Idempotency-Key"| HTTP
  HTTP --> DOM
  DOM -->|"ACID Tx + Outbox write"| DB
  OUT -->|"Poll & emit committed"| DB
  OUT --> WS
  WS -->|"Push updates"| A & O & V
```

### 4.3 Domain Boundary Rules
- Modules communicate via **exported NestJS service interfaces** (never direct cross-module Prisma queries on another module's write-owned tables).
- Side effects (realtime emits, activity log entries, future SMS/push) are written to `outbox_events` **inside the same DB transaction** as the business change so UI never receives ghost events for rolled-back transactions.

---

## 5. Normalized Relational Schema & Data Model

### 5.1 Entity-Relationship Diagram
```mermaid
erDiagram
  ORGANIZATION ||--o{ ORGANIZATION_MEMBER : has
  USER ||--o{ ORGANIZATION_MEMBER : belongs
  USER ||--o{ VENDOR_MEMBER : manages
  USER ||--o{ ORDER : places

  ORGANIZATION ||--o{ EVENT : owns
  EVENT ||--o{ VENDOR_BOOKING : hosts
  EVENT ||--o{ PICKUP_WINDOW : defines
  EVENT ||--o{ ORDER : scopes
  EVENT ||--o{ EVENT_ACTIVITY : logs

  VENDOR ||--o{ VENDOR_MEMBER : has
  VENDOR ||--o{ MENU_ITEM : owns
  VENDOR ||--o{ VENDOR_BOOKING : receives

  VENDOR_BOOKING ||--o{ EVENT_MENU_ITEM : offers
  MENU_ITEM ||--o{ EVENT_MENU_ITEM : listed_as
  VENDOR_BOOKING ||--o{ PICKUP_WINDOW : caps
  VENDOR_BOOKING ||--o{ ORDER : fulfills

  PICKUP_WINDOW ||--o{ ORDER : schedules
  ORDER ||--|{ ORDER_ITEM : contains
  EVENT_MENU_ITEM ||--o{ ORDER_ITEM : snapshotted_from
  ORDER ||--o{ ORDER_STATUS_HISTORY : audits
  ORDER ||--o{ PAYMENT : paid_by
  VENDOR_BOOKING ||--o| SETTLEMENT_SUMMARY : reconciles
```

### 5.2 Core Tables & Key Constraints

> **Conventions:** UUIDv7/UUIDv4 PKs (`id`), `created_at` / `updated_at` (`timestamptz`), soft archival where needed (`archived_at`), **all currency in integer paise** (`_paise`), rates in **basis points** (`_bps`, e.g., `500` = 5.00%), timestamps stored in UTC and formatted in event timezone (`Asia/Kolkata`).

| Table | Purpose & Key Columns | Constraints & Notes |
| --- | --- | --- |
| `users` | `id`, `email`, `phone`, `full_name`, `password_hash` (nullable for demo/OTP), `platform_role` (`USER` \| `PLATFORM_ADMIN`), `is_demo` | `UNIQUE(email)`, `UNIQUE(phone)` |
| `refresh_tokens` | `id`, `user_id`, `token_hash`, `expires_at`, `revoked_at` | Enables revocation & logout without Redis |
| `organizations` | `id`, `name`, `slug`, `city`, `is_demo` | `UNIQUE(slug)` — tenant boundary for organisers |
| `organization_members` | `organization_id`, `user_id`, `role` (`OWNER` \| `ORGANISER` \| `VIEWER`) | PK `(organization_id, user_id)` |
| `events` | `id`, `organization_id`, `slug`, `name`, `venue_name`, `pickup_zone`, `start_date`, `end_date`, `daily_open_time`, `daily_close_time`, `timezone`, `expected_daily_attendance`, `slot_interval_minutes`, `attendee_platform_fee_paise`, `vendor_commission_bps`, `requirements_text`, `target_vendor_count`, `status` (`DRAFT` \| `PUBLISHED` \| `LIVE` \| `ENDED` \| `ARCHIVED`), `published_at` | `UNIQUE(slug)`, `CHECK(slot_interval_minutes IN (15, 20, 30))`, `CHECK(end_date >= start_date)`, `CHECK(attendee_platform_fee_paise >= 0)`, `CHECK(vendor_commission_bps BETWEEN 0 AND 10000)` |
| `vendors` | `id`, `slug`, `display_name`, `cuisines[]`, `description`, `fssai_verified`, `fssai_number`, `rating_avg` (`NUMERIC(2,1)`), `rating_count`, `is_pure_veg`, `capacity_per_hour`, `avg_prep_min`, `payout_account_label` (masked e.g. `HDFC ••4812`), `is_demo` | `UNIQUE(slug)`, `CHECK(capacity_per_hour > 0)`, `CHECK(avg_prep_min > 0)`. Full bank/PAN details excluded from MVP. |
| `vendor_members` | `vendor_id`, `user_id`, `role` (`OWNER` \| `MANAGER` \| `STAFF`) | PK `(vendor_id, user_id)` |
| `menu_items` | `id`, `vendor_id`, `name`, `category`, `description`, `is_veg`, `is_bestseller`, `base_price_paise`, `image_url`, `is_active` | Canonical vendor catalog; `CHECK(base_price_paise > 0)` |
| `vendor_bookings` | `id`, `event_id`, `vendor_id`, `status` (`REQUESTED` \| `ACCEPTED` \| `CONFIRMED` \| `DECLINED` \| `CANCELLED`), `stall_code` (e.g. `B4`), `collection_point`, `requested_by_user_id`, `request_note`, `slot_capacity_override`, `responded_at`, `confirmed_at`, `version` | `UNIQUE(event_id, vendor_id)` (partial: active bookings or 1 row per pair), partial `UNIQUE(event_id, stall_code) WHERE stall_code IS NOT NULL AND status = 'CONFIRMED'` |
| `event_menu_items` | `id`, `vendor_booking_id`, `menu_item_id`, `event_price_paise`, `is_available`, `stock_remaining` (`NULL` = unlimited), `sold_count`, `version` | `UNIQUE(vendor_booking_id, menu_item_id)`, `CHECK(event_price_paise > 0)`, `CHECK(stock_remaining IS NULL OR stock_remaining >= 0)`, `CHECK(sold_count >= 0)`. Isolates pricing & stock per event! |
| `pickup_windows` | `id`, `event_id`, `vendor_booking_id`, `service_date`, `starts_at`, `ends_at`, `max_capacity`, `reserved_count`, `status` (`OPEN` \| `PAUSED` \| `FULL` \| `CLOSED`) | `UNIQUE(vendor_booking_id, starts_at)`, `CHECK(ends_at > starts_at)`, `CHECK(max_capacity > 0)`, `CHECK(reserved_count >= 0 AND reserved_count <= max_capacity)` |
| `orders` | `id`, `event_id`, `vendor_booking_id`, `pickup_window_id`, `attendee_user_id`, `order_code` (e.g. `OCC-2741`), `pickup_pin` (4-digit string), `pin_attempts`, `pin_locked_at`, `pin_override_by_user_id`, `pin_override_reason`, `pin_override_at`, `status` (`PLACED` \| `ACCEPTED` \| `PREPARING` \| `READY_FOR_PICKUP` \| `COMPLETED` \| `CANCELLED` \| `EXPIRED`), `payment_status` (`PENDING` \| `SIMULATED_PAID` \| `FAILED` \| `REFUNDED`), `subtotal_paise`, `attendee_fee_paise`, `total_paise`, `commission_paise`, `net_vendor_paise`, `customer_name_snapshot`, `stall_code_snapshot`, `reservation_expires_at`, `is_demo`, `placed_at`, `accepted_at`, `preparing_at`, `ready_at`, `completed_at`, `cancelled_at`, `cancel_reason`, `version` | `UNIQUE(event_id, order_code)`, `CHECK(total_paise = subtotal_paise + attendee_fee_paise)`, `CHECK(subtotal_paise > 0)`. Snapshot fields protect historical receipts & settlements! |
| `order_items` | `id`, `order_id`, `event_menu_item_id`, `item_name_snapshot`, `is_veg_snapshot`, `unit_price_paise_snapshot`, `quantity`, `line_total_paise` | `CHECK(quantity > 0)`, `CHECK(line_total_paise = unit_price_paise_snapshot * quantity)` |
| `order_status_history` | `id`, `order_id`, `from_status`, `to_status`, `actor_user_id`, `actor_role`, `note`, `created_at` | Append-only audit trail |
| `payments` | `id`, `order_id`, `provider` (`SIMULATED_UPI` \| future `RAZORPAY`), `provider_ref`, `amount_paise`, `status` (`INITIATED` \| `SUCCEEDED` \| `FAILED` \| `REFUNDED`), `is_simulated`, `metadata_json`, `created_at`, `settled_at` | `UNIQUE(provider, provider_ref) WHERE provider_ref IS NOT NULL` |
| `idempotency_keys` | `id`, `user_id`, `scope` (e.g. `POST:/orders`), `key`, `request_hash`, `status` (`IN_PROGRESS` \| `COMPLETED`), `response_status`, `response_body_json`, `order_id`, `expires_at`, `created_at` | `UNIQUE(user_id, scope, key)` — prevents duplicate orders on retries/double-taps |
| `event_activities` | `id`, `event_id`, `vendor_booking_id`, `order_id`, `type` (`ORDER_PLACED`, `ORDER_PREPARING`, `ORDER_READY`, `BOOKING_REQUESTED`, `BOOKING_ACCEPTED`, `BOOKING_CONFIRMED`, etc.), `title`, `subtitle`, `created_at` | Powers Organiser "Live event activity" feed directly from DB |
| `settlement_summaries` | `id`, `vendor_booking_id`, `gross_sales_paise`, `order_count`, `commission_bps`, `commission_paise`, `net_settlement_paise`, `payout_status` (`PREVIEW` \| `SCHEDULED` \| `PAID`), `payout_reference`, `is_simulated`, `computed_at` | `UNIQUE(vendor_booking_id)` — materialized/refreshed from `COMPLETED` + paid non-cancelled orders (exact rule documented in §8.4) |
| `outbox_events` | `id`, `aggregate_type`, `aggregate_id`, `event_name`, `rooms[]`, `payload_json`, `attempts`, `processed_at`, `next_attempt_at`, `created_at` | Guarantees at-least-once Socket.IO/notification dispatch |

### 5.3 Cross-Workflow Data Consistency Matrix
- **Organiser confirms vendor booking (`ACCEPTED → CONFIRMED`)** → creates `event_menu_items` (from `menu_items`), generates `pickup_windows` from event interval & vendor capacity, assigns `stall_code`, logs `event_activities`, emits WS → **Attendee event page & Vendor portal immediately see the stall, menu, and windows**.
- **Vendor toggles dish `Sold out` (`is_available = false`)** → updates `event_menu_items`, emits `stall:{bookingId}` → **Attendee menu disables `Add` immediately, and checkout re-checks inside DB tx**.
- **Vendor updates capacity (`plates/hr`)** → updates `vendors.capacity_per_hour`, recalculates **future open** `pickup_windows.max_capacity` (never shrinking below `reserved_count`!).
- **Attendee places order (`SIMULATED_UPI`)** → atomically reserves `pickup_window`, decrements `stock_remaining` (if bounded), increments `sold_count`, writes `orders` + `order_items` + `payments` + `order_status_history` + `event_activities` + `outbox_events` → **Vendor Live Order Queue, Organiser GMV/KPIs/Feed, and Attendee Tracking update from the same committed record**.
- **Vendor transitions order (`PLACED → PREPARING → READY_FOR_PICKUP → COMPLETED`)** → updates `orders` + `order_status_history` + `event_activities` + `outbox_events` → **Attendee timeline, Vendor queue tabs, Organiser live activity, and Settlement summary stay synchronized**.

---

## 6. State Machines

### 6.1 Vendor Booking Lifecycle
```mermaid
stateDiagram-v2
  [*] --> REQUESTED: Organiser sends request
  REQUESTED --> ACCEPTED: Vendor accepts
  REQUESTED --> DECLINED: Vendor declines
  REQUESTED --> CANCELLED: Organiser withdraws
  ACCEPTED --> CONFIRMED: Organiser assigns stall & confirms
  ACCEPTED --> CANCELLED: Organiser/Vendor cancels
  CONFIRMED --> CANCELLED: Organiser cancels (blocks new orders)
  DECLINED --> [*]
  CANCELLED --> [*]
```

| Transition | Allowed Actor | Side Effects & Guards |
| --- | --- | --- |
| `∅ → REQUESTED` | `ORGANISER` (event org member) | Event must be `DRAFT`, `PUBLISHED`, or `LIVE`. |
| `REQUESTED → ACCEPTED` | `VENDOR` (target vendor member) | Logs activity + notifies organiser room. |
| `REQUESTED → DECLINED` | `VENDOR` | Terminal for this invitation; re-invite requires explicit organiser override or new row policy. |
| `ACCEPTED → CONFIRMED` | `ORGANISER` | Requires unique `stall_code` within event. Inside **one tx**: seeds `event_menu_items`, generates `pickup_windows`, sets `confirmed_at`. |
| `CONFIRMED → CANCELLED` | `ORGANISER` | Closes open future `pickup_windows`. Existing active orders flagged for manual resolution/refund (never silently deleted). |

### 6.2 Order Lifecycle
```mermaid
stateDiagram-v2
  [*] --> PLACED: Payment simulated/succeeded
  PLACED --> ACCEPTED: Vendor accepts
  PLACED --> PREPARING: Vendor "Accept & start preparing" (logs both)
  ACCEPTED --> PREPARING: Vendor starts prep
  PREPARING --> READY_FOR_PICKUP: Vendor marks ready
  READY_FOR_PICKUP --> COMPLETED: Vendor verifies PIN & hands over
  PLACED --> CANCELLED: Attendee/Vendor cancels
  ACCEPTED --> CANCELLED: Vendor cancels
  CANCELLED --> [*]
  COMPLETED --> [*]
```

| Transition | Allowed Actor | Guards & Side Effects |
| --- | --- | --- |
| `∅ → PLACED` | `ATTENDEE` | `payment_status = SIMULATED_PAID` (MVP). Reserves pickup slot + decrements stock atomically. |
| `PLACED → ACCEPTED` | `VENDOR` (owning booking) | Records `accepted_at` + history. |
| `PLACED → PREPARING` | `VENDOR` | Matches Stitch button `"Accept & start preparing"`: atomically writes both `PLACED→ACCEPTED` and `ACCEPTED→PREPARING` history entries with `accepted_at` & `preparing_at`. |
| `ACCEPTED → PREPARING` | `VENDOR` | Records `preparing_at`. |
| `PREPARING → READY_FOR_PICKUP` | `VENDOR` | Records `ready_at`; high-priority push to `order:{id}` so attendee walks to stall. |
| `READY_FOR_PICKUP → COMPLETED` | `VENDOR` | **Strictly requires valid 4-digit `pickup_pin`** (rate-limited; locked after 5 failed attempts via `pin_locked_at`). Authorized override (vendor owner/organiser) requires explicit `pinOverrideReason` and writes actor/timestamp/reason to both `orders` and `order_status_history`. Records `completed_at`. |
| `PLACED\|ACCEPTED → CANCELLED` | `ATTENDEE` (only while `PLACED`) or `VENDOR` | Atomically releases `pickup_windows.reserved_count - 1` (reopening `FULL → OPEN` if future & unpaused), restores `stock_remaining + qty`, decrements `sold_count`, sets `is_available = true` only when stock was auto-zeroed by sold-out decrement, sets `payment_status = REFUNDED` (`SIMULATED`). |
| `PENDING → EXPIRED` | System sweep (outbox/cron) | When `reservation_expires_at < now()` on unpaid/expired reservations, atomically releases `pickup_windows.reserved_count - 1`, restores `stock_remaining + qty`, decrements `sold_count`, marks `status = EXPIRED`. |
| `demo-advance` | Dev/Demo only (`DEMO_MODE=true`) | Advances strictly through allowed transitions for the Stitch `"Simulate next"` button; **404/disabled when `DEMO_MODE=false`**. |

> **Concurrency guard:** Every transition uses optimistic locking (`UPDATE orders SET status = $next, version = version + 1 WHERE id = $id AND status = $expected AND version = $ver`). Zero rows updated returns `409 Conflict` (`ORDER_STATE_CONFLICT`).

---

## 7. Transactional Inventory, Pickup Capacity & Idempotency

### 7.1 Idempotent Order Creation (`POST /orders`)
1. Client generates a UUIDv4 `Idempotency-Key` header per checkout attempt and persists it until terminal response.
2. Compute canonical `request_hash = SHA256(sorted JSON body)`.
3. Inside `BEGIN` transaction:
   - Insert into `idempotency_keys (user_id, scope, key, request_hash, status='IN_PROGRESS', expires_at)` with `ON CONFLICT DO NOTHING`.
   - If conflict:
     - Fetch existing row `FOR UPDATE`.
     - If `request_hash` differs → return `422 IDEMPOTENCY_KEY_REUSED`.
     - If `COMPLETED` → return stored `response_status` and `response_body_json` immediately (`Idempotency-Replayed: true`).
     - If `IN_PROGRESS` → return `409 REQUEST_IN_PROGRESS`.
4. Proceed with atomic order transaction (below), persist final response into `idempotency_keys` (`status='COMPLETED'`, 24h TTL), and `COMMIT`.

### 7.2 Lock Ordering & Atomic Decrements (Deadlock-Free)
Always acquire locks in one deterministic order:
1. `vendor_bookings` (verify `status = 'CONFIRMED'` and parent `event.status IN ('PUBLISHED', 'LIVE')`).
2. `pickup_windows` (verify belongs to same `vendor_booking_id` & `event_id`, `ends_at > now()`, atomic slot reserve):
   ```sql
   UPDATE pickup_windows
   SET reserved_count = reserved_count + 1,
       status = CASE WHEN reserved_count + 1 >= max_capacity THEN 'FULL' ELSE status END,
       updated_at = now()
   WHERE id = $1
     AND vendor_booking_id = $2
     AND event_id = $3
     AND status = 'OPEN'
     AND ends_at > now()
     AND reserved_count < max_capacity
   RETURNING id, max_capacity, reserved_count;
   -- 0 rows -> rollback & throw 409 PICKUP_WINDOW_FULL (or CLOSED)
   ```
3. `event_menu_items` sorted ascending by `id` (prevents A→B vs B→A deadlocks!):
   ```sql
   UPDATE event_menu_items
   SET stock_remaining = CASE WHEN stock_remaining IS NOT NULL THEN stock_remaining - $qty ELSE NULL END,
       sold_count = sold_count + $qty,
       is_available = CASE WHEN stock_remaining IS NOT NULL AND stock_remaining - $qty = 0 THEN false ELSE is_available END,
       version = version + 1,
       updated_at = now()
   WHERE id = $1
     AND vendor_booking_id = $2
     AND is_available = true
     AND (stock_remaining IS NULL OR stock_remaining >= $qty)
   RETURNING id, event_price_paise;
   -- 0 rows -> rollback & throw 409 ITEM_OUT_OF_STOCK (with itemId & name)
   ```
4. Recompute `subtotal_paise`, `attendee_fee_paise`, `total_paise`, `commission_paise`, and `net_vendor_paise` **strictly on the server** (client totals are ignored!).
5. Generate unique 4-digit `order_code` (`OCC-xxxx` per event) and random 4-digit `pickup_pin` (`crypto.randomInt(1000, 10000)`).
6. Insert `orders`, `order_items` (with snapshots), `payments` (`SIMULATED_UPI`, `SUCCEEDED`), `order_status_history`, `event_activities`, `outbox_events`, and mark `idempotency_keys` complete.

> **Capacity modelling trade-off:** 1 order = 1 slot unit matches the Stitch UI (`15-min slot cap: 85 orders`, `6 slots left`). *Production path:* add `load_units` per menu item and `max_load_units` per pickup window so a 10-wrap bulk order consumes proportional kitchen capacity.

> **Bounded retry helper (`withTxRetry`):** Wrap all concurrency-critical transactions (`POST /orders`, cancellations, expiry sweeps, booking confirmations) in a bounded retry loop (max **3 attempts**, jittered exponential backoff 25ms → 100ms → 250ms) catching PostgreSQL error codes **`40P01`** (deadlock detected) and **`40001`** (serialization failure). Do not retry domain conflicts (`409 PICKUP_WINDOW_FULL`, `409 ITEM_OUT_OF_STOCK`).

> **Why no soft holds / carts table in DB for MVP:** Attendee cart stays client-side (`localStorage` scoped by `eventId + bookingId`) until `Confirm pickup order`, because simulating payment succeeds instantly. The schema already includes `reservation_expires_at` and `EXPIRED` status so expired pending reservations cleanly release stock and pickup-window capacity via a periodic sweep when real gateways (Razorpay) are connected.

---

## 8. API Contracts & Real-Time Protocol

### 8.1 REST Conventions
- Base path: `/api/v1` · Full OpenAPI spec at `/api/docs-json` and UI at `/api/docs`.
- Standard pagination: cursor/offset (`limit <= 50`).
- **Response envelope:** `{ data, meta? }` on success; **RFC 9457 Problem Details** on errors:
  ```json
  {
    "type": "https://occasion.swiggy.in/errors/pickup-window-full",
    "title": "Pickup window full",
    "status": 409,
    "code": "PICKUP_WINDOW_FULL",
    "detail": "4:30 – 4:45 PM at Stall B4 has no remaining slots. Please choose another window.",
    "correlationId": "req_01J..."
  }
  ```

### 8.2 Key Endpoint Groups
- **Auth:** `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout`, `GET /auth/me`, `POST /auth/demo-login` (`DEMO_MODE=true` only).
- **Public / Attendee:**
  - `GET /events` (published/live directory for demo switcher)
  - `GET /events/:slug/public`
  - `GET /events/:slug/catalog?q=&vegOnly=&maxPrepMin=&category=`
  - `GET /events/:slug/stalls/:bookingId/menu`
  - `GET /events/:slug/stalls/:bookingId/pickup-windows?date=`
  - `POST /orders` *(header: `Idempotency-Key`, body: `{ eventId, vendorBookingId, pickupWindowId, items: [{ eventMenuItemId, quantity }], paymentMethod: "SIMULATED_UPI" }`)*
  - `GET /orders/mine?eventId=` & `GET /orders/:orderCode`
  - `POST /orders/:orderCode/cancel`
  - `POST /orders/:orderCode/demo-advance` (`DEMO_MODE=true` only)
- **Organiser (scoped by org membership):**
  - `POST /organiser/events`, `PATCH /organiser/events/:eventId`, `POST /organiser/events/:eventId/publish`, `GET /organiser/events/:eventId/qr`
  - `GET /organiser/events/:eventId/dashboard`, `GET /organiser/events/:eventId/activity`
  - `GET /organiser/events/:eventId/vendor-discovery?q=&minCapacity=&vegOnly=`
  - `POST /organiser/events/:eventId/bookings`, `POST /organiser/bookings/:bookingId/confirm`, `POST /organiser/bookings/:bookingId/cancel`
- **Vendor (scoped by vendor membership):**
  - `GET /vendor/bookings`, `GET /vendor/booking-requests`, `POST /vendor/bookings/:bookingId/respond`
  - `GET /vendor/bookings/:bookingId/orders?tab=active|ready|completed`
  - `POST /vendor/orders/:orderId/transition` *(body: `{ toStatus, expectedVersion, pickupPin?, reason? }`)*
  - `GET /vendor/bookings/:bookingId/menu-stock`, `PATCH /vendor/bookings/:bookingId/menu-items/:eventMenuItemId`
  - `GET /vendor/profile`, `PATCH /vendor/profile`, `GET /vendor/bookings/:bookingId/settlement`, `GET /vendor/bookings/:bookingId/item-performance`
- **Ops:** `GET /health/live`, `GET /health/ready` (checks DB ping).

### 8.3 Socket.IO Rooms & Events (Push-Only)
- Auth verified in Socket.IO handshake middleware (access token cookie/bearer). Clients **cannot** join arbitrary private rooms without server membership checks!
- **Rooms:**
  - `event:{eventId}:public` *(public catalog updates: vendor confirmed/removed)*
  - `stall:{vendorBookingId}` *(public stock toggle + slot availability count)*
  - `event:{eventId}:organiser` *(organiser members only: KPIs & live activity)*
  - `vendor:{vendorId}:ops` *(vendor members only: incoming orders & booking requests)*
  - `order:{orderId}` *(owning attendee + owning vendor + event organiser)*
- **Events:** `order.created`, `order.status_changed`, `menu_item.availability_changed`, `pickup_window.updated`, `booking.status_changed`, `event.activity_appended`.
- **Reconnect invariant:** Client ignores sequence gaps by triggering a lightweight REST refetch on `connect` / `reconnect`.

### 8.4 Simulated Financial Reconciliation Rule
- **Attendee pays:** `subtotal_paise + attendee_platform_fee_paise` (e.g., `₹350 + ₹15 = ₹365`).
- **Vendor gross sales:** `SUM(subtotal_paise)` for paid, non-cancelled orders.
- **Vendor commission:** `ROUND(subtotal_paise * vendor_commission_bps / 10000)` (e.g., 5% of `₹48,200` = `₹2,410`).
- **Net vendor settlement:** `gross_sales_paise - commission_paise` (`₹45,790`, labelled `Simulated T+1 Preview`).
- *Note:* Attendee platform fee and vendor commission are modeled as **distinct revenue lines** so they never collide in reports.

---

## 9. Security, Authorization & Tenant Isolation

- **Authentication:** Short-lived JWT access token (15m) + rotating opaque refresh token stored hashed in `refresh_tokens` via `HttpOnly`, `SameSite=Lax`, `Secure` (prod) cookies. Passwords hashed with `argon2id`.
- **RBAC + Ownership Guards:** Every private endpoint chains `JwtAuthGuard` → `ScopeGuard` verifying membership in `organization_members` (organiser) or `vendor_members` (vendor) or `order.attendee_user_id === user.id` (attendee).
  - **Never trust `organizationId`, `eventId`, or `vendorId` from request body** for authorization; resolve parent ownership in SQL.
  - Cross-tenant resource requests return `404` (avoid leaking existence across orgs/vendors).
- **Pickup PIN Protection:** Rate-limit handover attempts; lock PIN verification after **5 failed attempts** (`PIN_LOCKED`, requires manual organiser/vendor override logged to audit history).
- **Hardening:** `helmet`, strict CORS allow-list, global `ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true })`, parameterized SQL everywhere, CSRF mitigation via `SameSite=Lax` + custom header/origin check on state-changing cookie routes.
- **Rate Limiting:** `@nestjs/throttler` (tighter limits on `/auth/*`, `POST /orders`, and PIN verification).
- **Demo Mode Gate:** `DEMO_MODE=true` enables persona quick-switch, `Simulate next`, and seed banner. Hard-disabled (`404`) in `NODE_ENV=production` unless explicitly overridden for a sandbox demo deployment with a visible UI watermark.
- **Secrets:** Managed via validated Zod/Joi env schema at boot (fail-fast if `JWT_SECRET`, `DATABASE_URL`, etc. are missing).

---

## 10. Indexing Strategy

| Index | Query Accelerated |
| --- | --- |
| `events(slug)` UNIQUE | Public event lookup by QR/URL |
| `vendor_bookings(event_id, status)` | Event catalog confirmed stalls, organiser lineup |
| `vendor_bookings(vendor_id, status)` | Vendor booking requests & active events |
| `event_menu_items(vendor_booking_id, is_available)` | Attendee menu rendering & availability checks |
| `pickup_windows(vendor_booking_id, service_date, starts_at)` | Cart slot picker (sorted chronologically) |
| `orders(vendor_booking_id, status, placed_at DESC)` | Vendor live order queue tabs (`Active`, `Ready`, `Completed`) |
| `orders(event_id, pickup_window_id, status)` | Organiser peak window analytics & KPI aggregation |
| `orders(attendee_user_id, event_id, placed_at DESC)` | Attendee active order sticky banner & order history |
| `orders(event_id, order_code)` UNIQUE | Live order tracking lookup |
| `event_activities(event_id, created_at DESC)` | Organiser live event activity feed |
| `outbox_events(processed_at, next_attempt_at)` PARTIAL (`WHERE processed_at IS NULL`) | Fast outbox poller without scanning historical rows |
| `idempotency_keys(expires_at)` | Periodic cleanup job for expired keys |

---

## 11. Validation, Error Handling & Observability

- **Validation layers:**
  1. **Edge DTOs (`class-validator` / `zod`):** types, ranges, UUID format, max cart line items (e.g., 20), max qty per item (e.g., 10).
  2. **Domain services:** event publish readiness (`>=1` confirmed vendor, valid window times), allowed state transitions, ownership checks.
  3. **PostgreSQL constraints:** `CHECK` + `UNIQUE` + `FK` as final safety net.
- **Global Exception Filter:** Translates Prisma errors (`P2002` → `409`, `P2025` → `404`), Nest exceptions, and domain errors into uniform RFC 9457 JSON with stable `code` and `correlationId`; never leaks stack traces or SQL text to clients.
- **Observability:** Structured JSON logs (`pino` / `nestjs-pino`) carrying `correlationId`, `userId`, `eventId`, `orderId`, and latency; basic counters logged for order checkout success/conflict, slot-full rejections, and outbox lag. Add OpenTelemetry + Sentry when moving to production.

---

## 12. Testing Strategy

| Layer | Tooling | Focus (High-Value Scenarios) |
| --- | --- | --- |
| Unit | Vitest / Jest | Money/commission rounding in paise, state-machine transition matrix, pickup window generator (DST/timezone/boundary slots), idempotency request hashing. |
| Integration | Jest + Supertest + **real PostgreSQL** (Docker/Testcontainers) | Full booking handshake, event publish flow, cross-tenant `404` isolation, RBAC denials, server-side price recalculation ignoring tampered client totals. |
| Concurrency / Race | Parallel `Promise.all` tests vs Postgres | **20 concurrent checkouts for 3 remaining stock items** → exactly 3 succeed, 17 get `409 ITEM_OUT_OF_STOCK`. **15 concurrent orders for last pickup slot** → exactly 1 succeeds, 14 get `409 PICKUP_WINDOW_FULL`. **Duplicate `Idempotency-Key` in parallel** → exactly 1 order created, identical response replayed. |
| Contract | OpenAPI diff / schema validation | Verify `apps/api` Swagger matches generated types in `packages/shared`. |
| E2E | Playwright | One stitched end-to-end festival flow: Organiser creates/confirms vendor → Vendor accepts & toggles stock → Attendee browses, picks window, places simulated order → Vendor advances queue & enters PIN → Attendee & Organiser dashboard reflect live state. |

---

## 13. Deployment & Scaling Strategy

### 13.1 Deployment Environments
- **Local Dev:** `docker compose up -d postgres` + native `pnpm dev` (`apps/api` on `:4000`, `apps/web` on `:3000`). Prisma seed loads `College Cultural Fest 2027`, the 4 confirmed stalls, Keventers (`Accepted`), Chaat Bazaar (`Available`), `TechSummit Hackathon 2027` (`Pending` request), and sample orders (`#OCC-2741`, `#OCC-2742`, `#OCC-2739`) matching the Stitch screens.
- **Hackathon Demo / Staging:** `docker-compose.prod.yml` (multi-stage `node:22-alpine` images) behind a TLS reverse proxy (Caddy/Nginx) or PaaS (Railway / Render / Fly.io + managed Postgres). Startup runs `prisma migrate deploy` via release command, **never** `db push`.
- **CI/CD (GitHub Actions):** Lint → Typecheck → Unit + Integration/Concurrency tests (Postgres service) → OpenAPI typecheck → Docker build.

### 13.2 Scaling Roadmap (Trigger-Driven)
| Stage | Expected Load | Architecture Changes |
| --- | --- | --- |
| **MVP / Hackathon** | 1 campus fest, ~500 attendees, <10 stalls | Single NestJS replica, single Next.js replica, PostgreSQL, DB outbox poller, static images. |
| **Growth** | 10–50 concurrent fests, 5k–20k attendees | Add **Redis** (`@socket.io/redis-adapter` + distributed rate limiting + hot catalog cache with 10s TTL invalidated by outbox), **read replica** for organiser analytics, **BullMQ** for SMS/WhatsApp/push & settlement exports, **S3/R2** for vendor media & QR PDFs, PgBouncer connection pooling. |
| **Production Scale** | City-wide peaks (concert drops, 100k+ users) | Partition `orders`, `event_activities`, and `outbox_events` by month/event; replace `SIMULATED_UPI` with real Razorpay/Stripe adapter + signed webhook reconciliation + 5-min `slot_holds` expiry worker; consider splitting read-heavy analytics or high-fanout realtime gateway **only** when metrics prove bottleneck. |

---

## 14. Key Architectural Decision Records (ADRs)

| ID | Decision | Rationale & Trade-Off |
| --- | --- | --- |
| **ADR-01** | Modular monolith instead of microservices | Preserves single ACID transaction across orders, slots, stock, payments, and outbox with minimal ops overhead. |
| **ADR-02** | REST commands + push-only Socket.IO | Commands get strong typing, OpenAPI docs, HTTP status codes, and `Idempotency-Key`; WS handles flaky festival reconnects cleanly. |
| **ADR-03** | Integer paise + order/item snapshots | Eliminates float bugs and keeps historical receipts & settlements immutable when menu prices change. |
| **ADR-04** | `event_menu_items` join table | Lets one vendor serve multiple campus events with independent prices, availability toggles, and bounded stock. |
| **ADR-05** | Prisma + parameterized raw SQL for locks | Keeps DX/migrations from Prisma while guaranteeing race-free capacity/stock updates and DB `CHECK` constraints. |
| **ADR-06** | Transactional outbox before BullMQ | Guarantees UI/notifications never drift from committed DB state without introducing Redis on Day 1. |
| **ADR-07** | Two-step vendor booking (`REQUESTED→ACCEPTED→CONFIRMED`) | Matches Stitch UI exactly; ensures organiser controls stall codes & live publish timing. |
| **ADR-08** | Payment provider interface (`SIMULATED_UPI` first) | Explicitly honest for demo while keeping a drop-in seam for Razorpay webhooks later. |

---

## 15. Phased Implementation Plan

### Phase 4 verification — PASS

The normal workspace production build passed. The compiled web client contains localhost:4000/api/v1 and no localhost:4599 reference. The disposable browser database was removed.

- **Completed** — Retrieved all ten matching Stitch HTML screens and embedded images from project 13990420806365874607. Implemented the shared UI kit, all four attendee, three organiser and three vendor views, login and directory, generated-client requests, authenticated Socket.IO invalidation, cart persistence, demo labels and loading/error/empty states. Added organisation-scoped event listing and transaction-derived dashboard lineup and peak data. Vendor handover requires PIN entry.
- **Development database** — Applied only pending migration `20261219000100_inventory_release` using Prisma migrate deploy. Status current. Before/after counts matched for users, events, bookings, orders, payments, event menu items and pickup windows. Regression and browser fixtures used separate disposable PostgreSQL databases.
- **PASS** — Phase 1 11/11, Phase 2 4/4, Phase 3 17/17, zero skips. OpenAPI 3.1 validated (47 paths), typed client regenerated. Workspace typechecks, API/shared builds and web production build passed. Dependency audit reported zero known vulnerabilities. Initial Chrome run 3/3 passed at 390px and 1280px covering checkout, handover, live tracking, organiser creation, invitation, acceptance, confirmation, publication, live stock, loading, retry and empty search. The earlier ambiguous alert selector was fixed.
- **Visual review complete** — Compared all 10 cached Stitch HTML layouts with Chrome captures at 390px and 1280px. Adjusted menu and cart context, tracking timeline and PIN card, organiser confirmation layout, two-column vendor queue, assigned stall and payout information. The comparison used local fonts with external resources disabled, so Material Symbols glyphs were excluded from visual matching. The app uses Lucide icons and shows the PIN only to the attendee.
- **Final checks** — All four Phase 4 browser scenarios passed, including a focused rerun after correcting the PIN locator. The new test verified name, prep time, capacity and price persistence after reload, live attendee price updates, slot capacity and cart totals. Test values were restored. Web typecheck passed. The earlier 32 backend regression results stand. No Phase 5 work started.
- **Modified frontend files** — `apps/web/package.json`, `playwright.config.ts`, `test/phase4.spec.ts`, `public/stitch/*.jpeg`, `src/app/{layout.tsx,page.tsx,portal.css}`, route pages under `src/app/{login,events,orders,organiser,vendor}`, `src/components/{ui,portal}.tsx`, `src/features/{home,attendee,organiser,vendor}.tsx`, `src/lib/session.tsx`.
- **Other modified files** — `apps/api/src/modules/auth/scope.guard.ts`, `apps/api/src/modules/marketplace/marketplace.controller.ts`, `apps/api/src/modules/orders/orders.controller.ts`, `apps/api/src/openapi.ts`, `packages/shared/openapi.json`, `packages/shared/src/api.generated.ts`, `pnpm-lock.yaml`, `PLAN.md`. Stitch source HTML cached locally in `node_modules/.stitch/0.html` through `9.html` (screen order in §3.1 is 0,1,2,3,4,5,8,6,7,9).
- **Browser rerun only if needed** — Use a fresh migrated and seeded disposable PostgreSQL database with a name ending in `_test` via `DATABASE_URL`. Build web with `NEXT_PUBLIC_API_URL=http://localhost:4599/api/v1` and run `corepack pnpm --filter @swiggy-occasion/web test:phase4` with Chrome installed. Playwright starts the API on 4599 and web on 3599. Restore the normal build afterward.

**Phase 3 verification — PASS.** Each stage passed before the next began. The final disposable PostgreSQL 16 run passed 11 Phase 1, 4 Phase 2 and 17 Phase 3 tests with zero skips. Workspace typechecks and production builds passed. Redocly validated 47 OpenAPI paths. The regenerated client replayed a checkout against the API.

1. Cart validation rejects duplicate items, invalid quantities and client price fields. Checkout calculates paise totals from locked event prices.
2. Inventory and capacity tests passed both at the transaction boundary and over HTTP. Exactly 3 of 20 checkouts secured 3 items and 1 of 15 secured the final slot. Migration `20261219000100_inventory_release` distinguishes automated sellouts from manual unavailability and indexes unpaid expiry candidates.
3. Checkout requires both demo flags and a UUIDv4 idempotency key. The simulated payment commits with the order. `POST /payments/simulate` accepts an orderId and returns the owner's existing receipt. Injected payment failure rolled back the checkout and allowed retry.
4. Fulfilment verifies roles, versions, transitions and PIN lockout. Vendor owners can supply pinOverrideReason on completion. Organisers use `POST /organiser/orders/:orderId/pin-override` with expectedVersion and pinOverrideReason. Tracking accepts an order UUID or event-local code with eventId for ambiguity. The 30-second sweep handles overdue PLACED orders with PENDING payment. Tests used pending fixtures because simulated checkout settles immediately.
5. HTTP and Socket.IO coverage includes tenant isolation, replay, cancellation, handover, settlement, dashboard and activity. Build the API and shared package first. Run the API scripts `test:phase1`, `test:phase2`, then `test:phase3` on a freshly migrated and seeded disposable database ending in `_test`.

**Phase 2 verification — PASS.** A fresh disposable PostgreSQL 16 instance passed all 11 Phase 1 regressions and 4 Phase 2 integration scenarios. Run `test:phase1` then `test:phase2` from the built API package on a freshly migrated, seeded disposable `_test` database. The marketplace suite writes fixtures and changes test vendor capacity. Coverage includes draft CRUD and publishing, access denial, discovery, booking transitions, duplicate and concurrent requests, stall conflicts, pricing and inventory version conflicts, reservation floors, overrides, DST and cancellation. The workspace builds and typechecks passed. Redocly validated 33 OpenAPI paths and the shared client types were regenerated.

Phase 2 uses the existing schema. Draft deletion archives events without active bookings. Schedule changes are locked once a stall is confirmed. Capacity defaults to whole plates per interval rounded down with a minimum of one. Only complete future slots are generated. Vendor owners and managers respond to requests and edit profiles. Vendor members can edit event inventory using `expectedVersion`. Set `WEB_ORIGIN` for public QR links or use the first configured CORS origin.

**Phase 1 verification — PASS.** All 11 integration tests passed on a disposable PostgreSQL 16 instance after migration and seeding. Coverage includes JWT authentication, refresh rotation and replay, CSRF, HTTP ScopeGuard roles and tenant isolation, rate limits, production gates, Socket.IO rooms and outbox delivery. The test suite requires a dedicated seeded database with a name ending in `_test` via `DATABASE_URL`.

`corepack pnpm api:generate` exported 14 OpenAPI 3.1 paths, validated them with Redocly and generated shared TypeScript types for the `openapi-fetch` client. The live spec matched the export. Client demo login and profile retrieval passed. Workspace builds and typechecks passed. The dependency audit reported zero known vulnerabilities after the NestJS 11 upgrade and dependency fixes.

1. **Phase 0 — Monorepo & Infrastructure Bootstrap**
   - `pnpm` workspace (`apps/web`, `apps/api`, `packages/shared`), Tailwind tokens from Stitch Design System, Google Fonts, `docker-compose.yml` (Postgres), Prisma schema + custom SQL migration + deterministic demo seed matching all 10 Stitch screens.
2. **Phase 1 — Core API Foundations & Security**
   - Auth (JWT + refresh cookie + gated demo persona switch), RBAC/scope guards, RFC 9457 error filter, correlation IDs, OpenAPI generation + TS client codegen, Outbox module + Socket.IO gateway with room auth.
3. **Phase 2 — Organiser & Vendor Booking Domain**
   - Event CRUD & publish, QR/slug endpoint, vendor discovery & profile/capacity, booking handshake (`REQUESTED → ACCEPTED → CONFIRMED`), automatic `event_menu_items` & `pickup_windows` seeding.
4. **Phase 3 — Transactional Order Engine & Simulated Payments**
   - Idempotent `POST /orders`, atomic pickup-window & stock decrement, PIN generation/verification, order state machine (incl. `"Accept & start preparing"` + cancel rollback), simulated payment record, settlement & activity feed queries.
5. **Phase 4 — Frontend Portals (10 Stitch Screens)**
   - Shared UI kit (`Badge`, `Button`, `Card`, `Table`, `Tabs`) → Attendee mobile flow (4 screens) → Organiser desktop portal (3 screens) → Vendor desktop portal (3 screens) → live Socket.IO hookups & demo banner/disclaimers.
6. **Phase 5 — Verification, Polish & Deployment**
   - Unit + Postgres integration + concurrency race tests, Playwright cross-role E2E test, Lighthouse/responsive checks (390px & 1280px), production Dockerfiles & smoke-tested `docker-compose.prod.yml`.

### Phase 5 verification record

- **PASS — API and data consistency.** All 32 previous tests plus a vendor transition matrix passed (11 + 4 + 18, zero skipped) using the existing Node test runner and fresh PostgreSQL databases. Replay coverage now checks reordered JSON properties. Stock races admitted 3 of 20 and capacity races admitted 1 of 15. Coverage includes authentication, tenant boundaries, simulated payment rollback, cancellation, expiry and PIN lockout.
- **PASS — Browser.** All four Chrome Playwright scenarios passed. Separate organiser, vendor and attendee sessions exercised creation, invitation, acceptance, confirmation, publication, live stock changes, pickup selection, simulated checkout, queue progression, incorrect and correct PIN entry and live dashboard completion. Other checks covered profile and pricing persistence, loading, empty search, retry and horizontal overflow.
- **PASS — UI and contracts.** Improved labels, contrast, touch targets and cross-tab session updates. Fixed numeric pagination metadata and pickup window loading beyond 50 slots. Regenerated and validated OpenAPI 3.1 and the shared TypeScript client. Workspace typechecks and production builds passed. The normal web build points at localhost:4000 again. The pnpm audit reported zero known vulnerabilities.
- **PASS — Lighthouse.** Authenticated attendee event at 390×844 and organiser dashboard at 1280×900 both scored 100 for performance, accessibility and best practices. Local unthrottled LCP was 0.7 s and 0.4 s respectively. These are lab samples. Other pages, assistive technology, other browsers and real network conditions remain unmeasured by Lighthouse.
- **PASS — Production Compose.** Updated both Dockerfiles, build exclusions, migration command, asset packaging and health checks. A fresh isolated stack applied migrations and reached healthy PostgreSQL, API and web states. Readiness, home and a Stitch asset returned 200, unauthenticated identity returned 401 and demo personas returned 404. Test resources were removed. Development data was left intact. See README.md for environment and verification steps.
- **Limits.** Coverage targets the planned journeys, not every possible control permutation. No hosted TLS, real payments or production traffic were tested. Prisma warns that package.json configuration will require migration before Prisma 7.

---

## 16. Resolved Decisions (Approved 2026-12-18)

1. **Attendee auth:** Quick sign-in with demo personas (gated by `DEMO_MODE=true`). Guest checkout deferred.
2. **Repository & volume location:** Keep repository and database volumes outside OneDrive wherever possible. Named Docker volumes are used for PostgreSQL data. *(Note: current workspace resides inside OneDrive; relocating to a non-synced path such as `C:\dev\swiggy-occasion` is recommended before installing heavy dependencies.)*
3. **Dev & deployment target:** Local-first Docker Compose development with hosted deployment readiness (`docker-compose.prod.yml` + multi-stage Dockerfiles + release-step `prisma migrate deploy`).
4. **Pickup handover:** Strictly enforce 4-digit pickup PIN verification with rate limiting, 5-attempt lockout, and audited authorized override (`reason` required).
5. **Reservation release:** Expired and cancelled reservations atomically release stock and pickup capacity.
6. **Deadlock/serialization retries:** Bounded retries (max 3, jittered backoff) on PostgreSQL `40P01` and `40001`.
7. **Production safety gate:** Boot-time fail-fast prevents `DEMO_MODE=true` or `ALLOW_SIMULATED_PAYMENTS=true` when `NODE_ENV=production` (unless `ALLOW_SANDBOX_DEMO_IN_PROD=true` is explicitly set).
8. **Analytics & demo data:** Dashboard KPIs and settlements are computed strictly from stored DB transactions; seeded rows carry `is_demo = true` and are visibly labelled.
