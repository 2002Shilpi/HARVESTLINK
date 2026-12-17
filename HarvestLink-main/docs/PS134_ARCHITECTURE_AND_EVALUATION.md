# HarvestLink (KisanConnect) — PS 134 (PS26132) Architecture, Schema & Evaluation

**Problem Statement:** Strengthening market linkages and price discovery for farmers — Government of Maharashtra.

---

## 1. System Architecture

```mermaid
flowchart LR
  subgraph Client["React 18 + Vite Frontend (src/)"]
    AuthUI["Login & ProtectedRoute (JWT RBAC)"]
    FarmerUI["FarmerDashboard · FarmerPane · VoiceOverlay"]
    BuyerUI["BuyerDashboard · BuyerPane"]
    LogisticsUI["AdminDashboard · LogisticsPane · RouteMap"]
    MarketUI["MarketWorkflowPanel · DashboardShell Ticker"]
    BotUI["AIChatbot (Prices · Demand · Best Mandi)"]
  end

  subgraph API["Node.js + Express 5 API (server/)"]
    AuthR["/api/auth (Users & Credentials)"]
    ListR["/api/listings (Individual & FPO Lots)"]
    DemandR["/api/demand"]
    OfferR["/api/offers"]
    OrderR["/api/orders"]
    DisputeR["/api/disputes"]
    MarketR["/api/markets (Prices · Seasonality · Storage · Net Return)"]
  end

  subgraph Services["Ingestion & Routing Services"]
    AgApi["agmarknet.js (data.gov.in API)"]
    AgCsv["agmarknet-csv.js + market-matching.js"]
    Mswc["import-mswc-storage.js (MSWC Warehouses)"]
    CoordVer["market-coordinates.js + update-market-coordinates.js"]
    Osrm["road-routing.js (OSRM Driving Route)"]
  end

  subgraph DB["PostgreSQL Database (harvestlink)"]
    Tables["users · produce_listings · demand_pool · demand_allocations · buyer_offers · orders · deliveries · order_disputes · storage_facilities · markets · mandi_prices · mandi_price_imports · phase2_legacy_market_targets"]
  end

  subgraph External["External Data & Geo Sources"]
    DataGov["data.gov.in AGMARKNET (9ef84268 & 35985678)"]
    MSWC["mswarehousing.com (MSWC Storage Directory)"]
    OSM["OpenStreetMap Nominatim + MSAMB Directory"]
    OSRM["router.project-osrm.org"]
  end

  Client -->|"HTTPS JSON + Bearer JWT"| API
  API --> DB
  MarketR --> Osrm --> OSRM
  OrderR --> Osrm
  AgApi --> DataGov
  AgCsv --> DB
  AgApi --> DB
  Mswc --> MSWC
  Mswc --> DB
  CoordVer --> OSM
  CoordVer --> DB
```

---

## 2. PostgreSQL Database Schema (ER Diagram)

```mermaid
erDiagram
  users ||--o{ produce_listings : "lists (farmer_id)"
  users ||--o{ demand_pool : "requests (buyer_id)"
  produce_listings ||--o{ demand_allocations : "allocated"
  demand_pool ||--o{ demand_allocations : "fulfilled_by"
  demand_pool ||--o{ buyer_offers : "negotiated_for"
  produce_listings ||--o{ buyer_offers : "offered_on"
  buyer_offers ||--o| orders : "accepted_as"
  orders ||--o| deliveries : "routed_via"
  orders ||--o{ order_disputes : "disputed_in"
  markets ||--o{ mandi_prices : "records"
  markets ||--o| phase2_legacy_market_targets : "tracked_in"
  mandi_price_imports ||--o{ mandi_prices : "imported_in (import_batch_id)"

  users {
    bigint id PK
    text name
    text role "farmer | buyer | logistics"
    text email UK
    text password_hash
    text organization_type
    text verification_status "unverified | verified"
    double lat
    double lng
  }

  produce_listings {
    bigint id PK
    bigint farmer_id FK
    text crop
    numeric qty
    numeric price
    text status "listed | matched | assigned | fulfilled"
    text grade "A | B | processing"
    date harvest_date
    text fpo_name
    integer member_count
    double lat
    double lng
  }

  demand_pool {
    bigint id PK
    bigint buyer_id FK
    text crop
    numeric requested_qty
    numeric matched_qty
    numeric target_price
    text min_grade "A | B | processing"
    numeric max_distance_km
    text status "open | matching | ready | fulfilled"
  }

  demand_allocations {
    bigint id PK
    bigint listing_id FK
    bigint demand_id FK
    numeric allocated_qty
    text status "allocated | cancelled | fulfilled"
  }

  buyer_offers {
    bigint id PK
    bigint demand_id FK
    bigint listing_id FK
    bigint buyer_id FK
    bigint farmer_id FK
    numeric quantity
    numeric unit_price
    text created_by_role "buyer | farmer"
    text status "proposed | countered | accepted | rejected | withdrawn"
    bigint parent_offer_id FK
  }

  orders {
    bigint id PK
    bigint offer_id FK
    bigint demand_id FK
    bigint listing_id FK
    numeric quantity
    numeric unit_price
    numeric total_amount
    text status "confirmed | in_transit | delivered | cancelled"
    text payment_status "pending | paid | failed | refunded"
    text delivery_status "pending | assigned | picked_up | in_transit | delivered | failed"
  }

  deliveries {
    bigint id PK
    bigint order_id FK
    bigint assigned_by FK
    numeric vehicle_capacity
    numeric route_distance_km
    numeric estimated_cost
    integer estimated_minutes
    text status
  }

  markets {
    bigint id PK
    text name
    text district
    text state
    double lat
    double lng
    text coordinate_status "unverified | verified | needs_review"
    text coordinate_verified_address
    text coordinate_source
    text coordinate_source_url
    timestamptz coordinate_verified_at
    text coordinate_verified_by
  }

  mandi_prices {
    bigint id PK
    bigint market_id FK
    text crop
    text variety
    text grade
    date recorded_on
    numeric min_price
    numeric max_price
    numeric modal_price
    text source
    text price_unit "INR/kg"
    boolean is_sample
    bigint import_batch_id FK
  }

  mandi_price_imports {
    bigint id PK
    text file_name
    text source
    text status "running | completed | partial | failed"
    integer input_rows
    integer rows_processed
    integer duplicate_rows_skipped
    integer invalid_rows
    date date_from
    date date_to
  }

  storage_facilities {
    bigint id PK
    text name
    text facility_type "warehouse | cold_storage"
    text district
    text state
    numeric capacity_tonnes
    boolean is_verified
    text source
    text source_url
  }

  order_disputes {
    bigint id PK
    bigint order_id FK
    bigint raised_by FK
    text category
    text status "open | under_review | resolved | rejected"
    text resolution_notes
  }
```

---

## 3. Real-Data Chronological Forecast & Net-Return Evaluation (2024–2026)

Evaluated directly against the stored multi-state PostgreSQL dataset (**567,614 official AGMARKNET records**, `2024-01-01` to `2026-12-17`, **150 distinct dates** across **1,850 markets**, `0` sample rows — including multi-year imports across Maharashtra, Tamil Nadu, Uttar Pradesh, Madhya Pradesh, Gujarat, Punjab, and Karnataka) using an 80/20 chronological split (`train: 2024-01-01 to 2026-06-25` [120 dates]; `holdout: 2026-07-01 to 2026-12-17` [30 dates]).

### A. Chronological Holdout Price Evaluation (`/api/markets/evaluation`)

| Crop | Holdout Actual Mean (₹/kg) | Mean Baseline MAE (₹/kg) | Mean Baseline RMSE (₹/kg) | Mean Baseline sMAPE (%) | Linear Trend MAE (₹/kg) | Linear Trend RMSE (₹/kg) | Linear Trend sMAPE (%) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **Tomato** | 17.61 | **5.70** | **6.95** | **32.26%** | 5.88 | 7.25 | 33.03% |
| **Onion** | 33.16 | **12.43** | **15.25** | **41.80%** | 18.71 | 20.85 | 74.13% |
| **Potato** | 16.96 | 5.19 | 5.92 | 29.96% | **4.67** | **5.40** | **27.17%** |
| **Wheat** | 27.64 | **2.01** | **2.62** | **7.30%** | 2.50 | 3.13 | 9.21% |
| **Green Chilli** | 37.86 | **5.13** | **6.13** | **13.66%** | 6.18 | 7.87 | 16.11% |
| **Soyabean** | 67.49 | 21.81 | 22.66 | 38.06% | **12.33** | **13.59** | **19.67%** |

### B. Net-Return Recommendations on Verified Yards (500 kg lot, `₹12/km` transport, origin `20.08, 73.69`, 16 Verified Yards)

| Crop | Eligible Verified Markets | Top Recommended Market | Modal Price (₹/kg) | OSRM Driving Distance | Est. Transport Cost | Est. Net Return | Latest Official Date |
| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: |
| **Tomato** | 9 | APMC Ghoti (Nashik) | ₹15.25 | 55.8 km | ₹669.45 | **₹6,955.55** | 2026-11-05 |
| **Onion** | 9 | Mumbai-Onion & Potato Market (Mumbai) | ₹29.00 | 177.5 km | ₹2,129.90 | **₹12,370.10** | 2026-12-17 |
| **Potato** | 9 | Khed(Chakan) (Pune) | ₹16.67 | 198.5 km | ₹2,382.54 | **₹5,950.79** | 2026-12-17 |
| **Wheat** | 9 | APMC Pune (Pune) | ₹47.50 | 236.3 km | ₹2,835.99 | **₹20,914.01** | 2026-04-15 |
| **Green Chilli** | 8 | APMC Mumbai (Mumbai) | ₹58.67 | 176.8 km | ₹2,121.39 | **₹27,211.94** | 2026-12-17 |
| **Soyabean** | 6 | APMC Partur (Jalna) | ₹64.21 | 321.1 km | ₹3,853.03 | **₹28,250.30** | 2026-12-17 |

### C. Verified Storage Directory (`storage_facilities`)
- Imported **195** official verified Maharashtra State Warehousing Corporation (MSWC) storage facilities (**194 warehouses** = `1,591,003` tonnes + **1 Panvel cold storage** = `5,000` tonnes; **1,596,003 tonnes** total).

---

## 4. Known Limitations & Remaining External Blockers

1. **Market-Yard Coordinate Coverage (External Blocker):** Out of **91** legacy Maharashtra markets, **16** are strictly verified via OpenStreetMap + MSAMB (`APMC Pune`, `Khed(Chakan)`, `APMC Ahilyanagar`, `APMC Chattrapati Sambhajinagar`, `APMC Partur`, `Chandrapur(Ganjwad)`, `APMC Mumbai`, `Mumbai- Fruit Market`, `Mumbai-Onion & Potato Market`, `APMC Solapur`, `APMC Akluj`, `APMC  Latur`, `Kolhapur(Laxmipuri)`, `Sangli(Phale, Bhajipala Market)`, `APMC Hingoli`, `APMC Ghoti`), while **75** remain `needs_review` with MSAMB APMC codes/addresses/PINs and `1,759` non-legacy markets nationwide remain `unverified` (`eligible_net_return_markets = 16`). Verified `.gov.in` / MSAMB GIS pins or OpenStreetMap yard polygons are required externally to unblock the remaining 75.
2. **Historical Density:** Imported 2024–2026 historical records cover sampled calendar dates across 7 major states (`Tamil Nadu`: `243,578`, `Maharashtra`: `99,232`, `Uttar Pradesh`: `67,073`, `Madhya Pradesh`: `62,911`, `Gujarat`: `40,408`, `Punjab`: `37,202`, `Karnataka`: `12,265`) plus `2026-12-17` snapshots for other states; full daily backfill is configurable via `fetch-historical-agmarknet.js` and `fetch-multistate-agmarknet.js`.
3. **Forecasting Baselines:** Current forecasts are exploratory mean ± SD and single-step linear trend baselines (`Onion` linear extrapolation error shows why seasonal/ARIMA/ML models in a dedicated Python forecasting service are recommended next).
4. **Operational Placeholders Remaining in Scope:** Payment and delivery tracking are manual operational statuses (`payment_status`, `delivery_status`) with no payment gateway or live GPS vehicle telemetry; `LogisticsPane.jsx` fleet status cards are explicitly labeled illustrative placeholders.
