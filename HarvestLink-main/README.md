# 🌾 KisanConnect

**KisanConnect** is a full-stack agricultural marketplace platform that connects **farmers**, **buyers**, and **logistics operators**. It supports produce listing, demand aggregation, stored official market-price records, and delivery status tracking; price imports are manually scheduled and route plans are estimates.

---

## ✨ Features

- 🧑‍🌾 **Farmer Dashboard** — List produce, set pricing, track listing status (listed → matched → assigned → fulfilled)
- 🏢 **Buyer Dashboard** — Post demand, browse active supply listings, track fulfillment
- 🚚 **Logistics Dashboard** — Visualize supply/demand nodes, optimize delivery routes on an interactive map
- 🔐 **JWT Authentication** — Role-based access control (farmer / buyer / logistics)
- 📊 **Mandi Price Discovery** — Stored AGMARKNET records with market, date, and source; sync is manual, not real-time
- 🤖 **Market-aware Farm Help** — Retrieves stored official prices for price questions and excludes illustrative sample records
- 🗺️ **Route Map** — Logistics route visualization between supply and demand nodes
- 🔔 **Toast Notifications** — In-app feedback for every user action
- ☁️ **Vercel-Ready** — Deployed as a serverless full-stack app

---

## 🛠️ Tech Stack

| Layer       | Technology                          |
|-------------|-------------------------------------|
| Frontend    | React 18, React Router v7, Vite 5   |
| Styling     | Tailwind CSS v3, PostCSS            |
| Backend     | Node.js, Express 5                  |
| Database    | PostgreSQL via Supabase (`pg` pool) |
| Auth        | JWT (`jsonwebtoken`), bcryptjs      |
| Deployment  | Vercel (serverless)                 |
| Dev Tools   | Concurrently, dotenv                |

---

## 📁 Project Structure

```
KisanConnect/
├── api/                   # Vercel serverless entry point
│   └── index.js
├── server/                # Express backend
│   ├── index.js           # Server bootstrap & route registration
│   ├── middleware/
│   │   └── auth.js        # JWT authentication middleware
│   ├── routes/
│   │   ├── auth.js        # POST /api/auth/login, GET /api/auth/me
│   │   ├── listings.js    # CRUD for produce listings
│   │   └── demand.js      # CRUD for demand pool
│   └── db/
│       ├── database.js    # pg pool connection
│       ├── schema.sql     # Database schema (users, listings, demand)
│       ├── seed.js        # JS seed script
│       └── seed.sql       # SQL seed data
├── src/                   # React frontend
│   ├── main.jsx           # App entry point
│   ├── App.jsx            # Route definitions
│   ├── index.css          # Global styles
│   ├── context/
│   │   └── AuthContext.jsx
│   ├── components/        # Shared UI components
│   │   ├── Login.jsx
│   │   ├── DashboardShell.jsx
│   │   ├── TopNav.jsx
│   │   ├── FarmerPane.jsx
│   │   ├── BuyerPane.jsx
│   │   ├── LogisticsPane.jsx
│   │   ├── RouteMap.jsx
│   │   ├── DemandCard.jsx
│   │   ├── StatusBar.jsx
│   │   ├── Toast.jsx
│   │   ├── PersonaSwitcher.jsx
│   │   └── ProtectedRoute.jsx
│   └── pages/
│       ├── FarmerDashboard.jsx
│       ├── BuyerDashboard.jsx
│       └── AdminDashboard.jsx
├── app.js                 # Vanilla JS for the static landing shell
├── index.html             # HTML entry point
├── style.css              # Global CSS for landing shell
├── vercel.json            # Vercel deployment config
├── vite.config.js         # Vite build config
├── tailwind.config.js     # Tailwind configuration
├── .env.example           # Environment variable template
└── package.json
```

---

## 🚀 Getting Started

### Prerequisites

- **Node.js** v18+
- **npm** v9+
- A **Supabase** project (PostgreSQL) or any hosted PostgreSQL database

### 1. Clone the repository

```bash
git clone https://github.com/your-username/KisanConnect.git
cd KisanConnect
```

### 2. Install dependencies

```bash
npm install
```

### 3. Configure environment variables

```bash
cp .env.example .env
```

Edit `.env` and fill in your values:

```env
# Supabase / PostgreSQL connection string
DATABASE_URL=postgresql://postgres:<your-password>@db.<your-project-ref>.supabase.co:5432/postgres?sslmode=require

# JWT secret (use a strong random string in production)
JWT_SECRET=your-super-secret-key

# Server
PORT=3001
NODE_ENV=development
```

### 4. Set up the database

Run the schema against your PostgreSQL database:

```bash
# Using psql
psql $DATABASE_URL -f server/db/schema.sql

# Seed with sample data (optional)
npm run db:seed

# Seed generated sample prices for the market dashboard (not official prices)
npm run db:seed:sample-prices
```

### 5. Start the development servers

Run both the API server and Vite frontend simultaneously:

```bash
npm run dev:full
```

Or run them separately:

```bash
# Terminal 1 — API server (port 3001)
npm run dev:server

# Terminal 2 — Vite dev server (port 5173)
npm run dev
```

Open your browser at **http://localhost:5173**.

---

## 📡 API Endpoints

### Public

| Method | Endpoint          | Description                        |
|--------|-------------------|------------------------------------|
| GET    | `/api/health`     | Health check — verifies DB connectivity |
| POST   | `/api/auth/login` | Login with email + password (returns JWT) |
| GET    | `/api/auth/me`    | Get current authenticated user info |

### Protected *(Bearer JWT required)*

| Method | Endpoint              | Description                        |
|--------|-----------------------|------------------------------------|
| GET    | `/api/listings/active`| Get all active produce listings    |
| POST   | `/api/listings`       | Create a new produce listing       |
| GET    | `/api/demand/active`  | Get all open demand requests       |
| POST   | `/api/demand`         | Post a new demand request          |
| POST   | `/api/demand/:id/join` | Allocate eligible available listing supply |
| GET    | `/api/markets/source-status` | Price source configuration and stored data freshness |
| GET    | `/api/markets/prices` | Latest stored crop prices by market, in INR/kg |
| GET    | `/api/markets/trends` | Stored daily observations and exploratory baseline |
| GET    | `/api/markets/history` | Official-only daily, weekly, or monthly price comparisons and volatility |
| GET    | `/api/markets/seasonality` | Historical monthly price profile when official data coverage is sufficient |
| GET    | `/api/markets/evaluation` | Chronological holdout comparison of mean and linear trend models |
| GET    | `/api/markets/recommendation` | Approximate net returns after estimated transport |
| GET    | `/api/markets/demand` | Aggregate user-submitted unmatched demand |
| GET/POST | `/api/offers` | List or submit buyer offers |
| POST   | `/api/offers/:id/respond` | Accept, reject, or counter an offer |
| GET    | `/api/orders` | Orders visible to the authenticated participant |
| PATCH  | `/api/orders/:id/status` | Logistics-only manual payment/delivery status |
| POST   | `/api/orders/optimize-deliveries` | Capacity-checked greedy delivery estimates |

---

## Market and logistics MVP limitations

- Official prices can be imported from the AGMARKNET daily market-price resource (`9ef84268-d588-465a-a308-a864a43d0070`) distributed by [data.gov.in](https://www.data.gov.in/) using `DATA_GOV_IN_API_KEY`. Data.gov.in reports prices per quintal; HarvestLink converts those values to INR/kg and upserts by market/crop/variety/grade/date/source. Run `npm run db:sync:mandi-prices` for the feed's available records. For a bounded historical import, set both `AGMARKNET_START_DATE` and `AGMARKNET_END_DATE` to inclusive `YYYY-MM-DD` dates; the importer requests each arrival date and paginates each result. `AGMARKNET_STATE` optionally limits the request to one state; when unset, no state filter is sent. `AGMARKNET_PAGE_SIZE` can be set from 1 to 1000. Pages commit transactionally; a later request failure reports committed progress and a rerun is duplicate-safe. Actual coverage depends on the records the official API returns for each date; this integration does not synthesize missing prices.
- A downloaded AGMARKNET CSV can be imported with `npm run db:import:agmarknet-csv -- "server/db/path-to-file.csv"` after running `npm run db:migrate:mandi-price-grade`. The migration adds `grade` with a `General` default for legacy rows and replaces the old uniqueness index with a grade-aware index; it preserves existing price rows and market IDs. The CSV importer recognizes the data.gov.in encoded headers, converts INR/quintal to INR/kg, validates and deduplicates records, and commits batches so a failed run can safely be resumed.
- CSV imports require exact existing market name/district/state matches; aggregate all-market reports are rejected rather than being stored as individual mandi prices. Each import run records its filename, source, date range, row counts, status, and batch ID in `mandi_price_imports`.
- Run `npm run db:migrate:phase2-market-intelligence` to add import-run metadata, the `needs_review` coordinate state, and a snapshot of the 91 legacy target markets. Verified coordinate entries must include the exact yard address as well as coordinates, HTTPS source URL, verification time, and verifier. `npm run db:report:market-coordinates` prints overall and legacy-target status counts and identities.
- The official AGMARKNET 2.0 [price/arrival filter metadata](https://api.agmarknet.gov.in/v1/daily-price-arrival/filters), checked 2026-12-17, advertises price dates from 2021-01-01 through 2026-12-17 and limits each selected date range to one year. Its report UI presents a CAPTCHA; HarvestLink does not bypass that control. This establishes advertised historical coverage, not that any particular market/crop/date has records. A live API probe for 2026-12-16 returned all 17,720 records dated 2026-12-17 despite the requested date filter; none were imported. The importer now aborts on such an out-of-scope response. The supplied CSV contains 17,720 grade-specific records for 2026-12-17 only, so historical trends and reliable seasonality remain data-insufficient until actual additional dates are obtained from a working official historical endpoint/export.
- Market coordinates are kept separate from AGMARKNET price imports. The importer identifies markets by exact market name, district, and state and never writes coordinates. Add only manually verified records with a direct HTTPS source reference to `server/db/market-coordinates.verified.json`, then run `npm run db:update:market-coordinates`. Entries require name, district, state, latitude, longitude, source, source URL, verification timestamp, and verifier. Unmatched records are skipped; duplicate or invalid entries abort the update; already-verified coordinates are never overwritten.
- The coordinate manifest starts empty intentionally. Government market-price records do not provide coordinates, and no market coordinate dataset was bundled. Source-backed market yard features may be checked against the official [Maharashtra State Agricultural Marketing Board market committee profiles](https://www.msamb.com/ApmcDetail/Profile) and an auditable geospatial feature record (for example, its exact OpenStreetMap object URL). A matching town/village centroid is not sufficient. Without verified yard coordinates, prices still display but those markets are excluded from net-return estimates.
- Coordinate status/provenance is stored on the existing `markets` rows. The migration preserves market IDs and price relationships, adds Maharashtra as the legacy state default, and enforces exact uniqueness by market name, district, and state.
- The optional `db:seed:sample-prices` command creates a **generated illustrative dataset**, explicitly marked as sample and not sourced from AGMARKNET or a government feed. Never use these values to make real trading decisions.
- `npm run db:seed` creates fixed demo accounts and marketplace examples for development only; the seed command refuses to run when `NODE_ENV=production`. Development quick-login buttons are omitted from production builds.
- Price forecasting displays a historical-mean baseline and a one-step linear trend projection when at least seven observations exist. Chronological holdout metrics compare the mean and linear trend models. These exploratory models and residual ranges are not validated production forecasts.
- `/api/markets/history` excludes all sample rows and supports `interval=daily|weekly|monthly`, optional `crop`, `marketId`, `startDate`, and `endDate`. It reports per-market averages, observed ranges, volatility, price changes, date coverage, and freshness. Fewer than two official dates are explicitly marked insufficient for change/volatility analysis. The endpoint caps returned daily market groups at 100,000; narrow long histories with a date range.
- Historical price seasonality is reported per market only when at least 24 official daily observations, two years, and six calendar months repeated across years are available. It includes the period, observation count, month averages, high/low months, and year-over-year differences. It describes observed prices, not crop-growing seasons or planting advice.
- Net-return comparison excludes unverified coordinates and requires a farmer location plus a configured `TRANSPORT_COST_PER_KM_INR` or request `transportRate` (INR per estimated road kilometre). There is deliberately no built-in transport price. The distance is Haversine straight-line distance multiplied by configurable `ROAD_DISTANCE_MULTIPLIER` (default 1.3); it is an estimate, not routed distance or a carrier quote, and excludes handling, commissions, taxes, and other costs.
- Delivery routes use an OSRM-compatible driving router. Farmer, buyer, and logistics coordinates are sent to the configured router to calculate route distance/duration. Set `ROUTING_API_BASE_URL` to a trusted compatible service. The default public OSRM demo service is best-effort and is not an SLA-backed production service. Route ordering remains a greedy nearest-next-farm heuristic, not a full vehicle-routing optimizer; transport cost is estimated using a per-kilometre rate.
- Quality grades are user-entered and not independently inspected. No quality-dependent benchmark prices are available.
- Offer acceptance creates a confirmed order. Payment status is manually recorded by logistics users; no payment gateway or settlement is connected.
- Market demand aggregation reflects user-submitted buyer requests only, not market-wide demand.
- Run the automated API and workflow checks with `npm run test:mvp`. The suite uses `pg-mem`, not a real PostgreSQL server; its transaction-failure check confirms that the API issues `ROLLBACK`, but does not prove that persisted writes are rolled back by PostgreSQL. Verify that behavior against a configured PostgreSQL instance before production use.

---

## 🗃️ Database Schema

The backend uses PostgreSQL. The canonical table definitions and indexes are in [`server/db/schema.sql`](./server/db/schema.sql). Core entities include:

- `users`, `produce_listings`, `demand_pool`, persistent `demand_allocations`, and per-crop `crop_matching_locks`
- `markets` and `mandi_prices` with market/district, variety, normalized INR/kg prices, source and sample-data provenance
- `buyer_offers`, `orders`, and `deliveries` for negotiation and transaction tracking

The schema initializer also adds the MVP's quality and demand-filter fields to existing PostgreSQL installations.

### MVP architecture

```mermaid
flowchart LR
  F[Farmer dashboard] --> API[Express REST API]
  B[Buyer dashboard] --> API
  L[Logistics dashboard] --> API
  API --> DB[(PostgreSQL)]
  DB --> Prices[Stored market prices]
  Seed[Explicit sample-price seed command] --> DB
  External[AGMARKNET via data.gov.in] -->|manual sync command| API
```

Negotiated offers create orders, and the logistics role records delivery and payment status. Delivery routing requests driving routes from the configured OSRM-compatible service; there is no payment processor, GPS tracking, or full vehicle-routing optimizer.

### Database relationships

```mermaid
erDiagram
  USERS ||--o{ PRODUCE_LISTINGS : creates
  USERS ||--o{ DEMAND_POOL : requests
  PRODUCE_LISTINGS ||--o{ DEMAND_ALLOCATIONS : supplies
  DEMAND_POOL ||--o{ DEMAND_ALLOCATIONS : receives
  MARKETS ||--o{ MANDI_PRICES : records
  DEMAND_POOL ||--o{ BUYER_OFFERS : has
  PRODUCE_LISTINGS ||--o{ BUYER_OFFERS : offered_for
  BUYER_OFFERS ||--o| ORDERS : accepted_as
  ORDERS ||--o| DELIVERIES : scheduled_for

  USERS {
    bigint id PK
    text role
    text email UK
    double lat
    double lng
  }
  PRODUCE_LISTINGS {
    bigint id PK
    bigint farmer_id FK
    text crop
    numeric qty
    text grade
  }
  DEMAND_POOL {
    bigint id PK
    bigint buyer_id FK
    text crop
    numeric requested_qty
    numeric matched_qty
  }
  DEMAND_ALLOCATIONS {
    bigint id PK
    bigint listing_id FK
    bigint demand_id FK
    numeric allocated_qty
  }
  MARKETS {
    bigint id PK
    text name
    text district
    text state
    double lat
    double lng
    text coordinate_status
  }
  MANDI_PRICES {
    bigint id PK
    bigint market_id FK
    text crop
    date recorded_on
    numeric modal_price
  }
  BUYER_OFFERS {
    bigint id PK
    bigint demand_id FK
    bigint listing_id FK
    text status
  }
  ORDERS {
    bigint id PK
    bigint offer_id FK
    text status
    text payment_status
    text delivery_status
  }
  DELIVERIES {
    bigint id PK
    bigint order_id FK
    numeric route_distance_km
    numeric estimated_cost
  }
```

---

## 🏗️ Building for Production

```bash
npm run build
```

The static frontend assets are output to `dist/`. The Express server handles API routes via Vercel's serverless functions.

### Deploying to Vercel

1. Push to GitHub
2. Import your repo on [vercel.com](https://vercel.com)
3. Set environment variables in the Vercel dashboard:
   - `DATABASE_URL`
   - `JWT_SECRET`
   - `NODE_ENV=production`
4. Deploy — Vercel will handle the rest using `vercel.json`

---

## 🔒 Security Notes

- Never commit `.env` to version control (it's already in `.gitignore`)
- Change `JWT_SECRET` to a strong, unique random string in production
- Use `sslmode=require` in your `DATABASE_URL` for Supabase

---

## 📄 License

This project is licensed under the terms in the [LICENSE](./LICENSE) file.

---

> Built with ❤️ to empower India's agricultural supply chain.
