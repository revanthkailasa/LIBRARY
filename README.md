# LG 1 – Campus Library Circulation System API

A modular Node.js & Express backend API for issuing and returning books, holding reservations, charging late fines, streaming bulk CSV book imports (with ISBN-10/ISBN-13 validation and `rejects.csv`), exporting daily overdue loan reports, and querying the book catalogue via MongoDB/Mongoose.

## Team Members & Ownership

| Member | Owned Resources & Cross-Cutting Modules |
|---|---|
| **Ganugula Ayyappa** | `books`, `copies`, ISBN validator, Transform stream CSV bulk import (`rejects.csv`), MongoDB `GET /books` query API & `CatalogBook` schema |
| **Gurrampally Ganesh** | `members`, Authentication (`bcrypt` + JWT access/refresh + expiry), RBAC middleware (`authorize`, `authorizeSelfOrRoles`), `CatalogMember` schema |
| **Gampa Sai Pratheek** | `loans`, SQLite JOIN endpoints, overdue daily CSV export Transform stream, circulation reports, `CatalogLoan` schema |
| **Kailasa Revanth** | `reservations`, `fines`, central error handler, async file logger (`fs/promises`), `AppError`, `CatalogReservation` & `CatalogFine` schemas, automated tests, Postman collection & README |

---

## Architecture Overview

### Repository Layout

- `frontend/` contains the browser UI served by the API.
- `backend/` contains the Express app, scripts, and tests.
- `database/` stores the local SQLite database. MongoDB remains hosted in Atlas.

```mermaid
flowchart LR
  Client[Postman / Client] --> Express[Express App]
  Express --> Auth[JWT Auth + RBAC]
  Auth --> Val[Zod Validation]
  Val --> Ctrl[Modular Controllers]
  Ctrl --> SQLite[(SQLite - Phase 1\n6 Tables + FKs + JOINs)]
  Ctrl --> Mongo[(MongoDB / Mongoose - Phase 2\nRefs + Populate + GET /books)]
  Ctrl --> Streams[Node Transform Streams\nCSV Import & Overdue Export]
  Streams --> Disk[exports/rejects.csv\nexports/overdue-loans-YYYY-MM-DD.csv]
  Express --> Err[Central Error Handler]
  Err --> Logs[logs/error.log\nfs/promises async]
```

### Dual-Layer Database Strategy

- **SQLite (`node:sqlite`, built into Node.js >= 22.5)** — Phase 1 relational store with `PRAGMA foreign_keys = ON`, 6 normalized tables (`members`, `books`, `copies`, `loans`, `reservations`, `fines`), `CHECK`/`UNIQUE`/`NOT NULL` constraints, parameterized `?` queries, transactions, and multiple `INNER JOIN` / `LEFT JOIN` endpoints.
- **MongoDB + Mongoose** — Phase 2 document store powering the protected `GET /books` query API (filters, case-insensitive regex search, sorting, pagination) and `.populate()` endpoints.

#### Embed vs. Reference Rationale (MongoDB)

| Collection | Strategy | Reason |
|---|---|---|
| `CatalogBook` | **Embeds** `editionInfo`, `ratingsSummary`, `tags` | Small, bounded fields always read together with the book |
| `CatalogMember` | Separate document (no password hash stored) | Auth credentials stay isolated in SQLite |
| `CatalogLoan` | **References** `CatalogBook` & `CatalogMember` (`ObjectId`); **embeds** `renewalHistory` | Avoids duplicating mutable book/member docs; renewals are bounded immutable events owned by the loan |
| `CatalogReservation` | **References** `CatalogBook` & `CatalogMember` | Single source of truth, resolved via `.populate()` |
| `CatalogFine` | **References** `CatalogLoan` & `CatalogMember` | Single source of truth for fine audit & reporting |

---

## Prerequisites & Setup

1. **Node.js `>= 22.5.0`** (uses built-in `node:sqlite` — zero native C++ compilation needed).
2. **MongoDB** (local `mongodb://127.0.0.1:27017` or MongoDB Atlas connection string).
3. Install dependencies:
   ```bash
   npm install
   ```
4. Configure environment variables:
   ```bash
   cp .env.example .env
   ```
   Update `JWT_SECRET`, `JWT_REFRESH_SECRET`, and `MONGODB_URI` in `.env`.
   For MongoDB Atlas, create a **database user** (not an Atlas account/API key), then copy the connection string from **Connect > Drivers** and replace its username, password, and cluster host. URL-encode special characters in the password and allow your client IP in Atlas **Network Access**. Keep the completed URI only in `.env`; do not commit or share it.
5. Seed databases:
   ```bash
   # Phase 1: SQLite (creates database/library.db with 6 tables and sample records)
   npm run seed:sqlite

   # Phase 2: MongoDB (syncs SQLite records into Mongoose collections)
   npm run seed:mongo
   ```
6. Start the server:
   ```bash
   npm run dev     # watch mode
   npm start       # production mode
   ```
7. Run automated tests:
   ```bash
   npm test
   ```

### Deployment (Vercel frontend + Render API)

1. Create a Render Blueprint from this repository using `render.yaml`. The API service uses a persistent disk for SQLite, uploads, exports, and logs. Render requires a plan that supports persistent disks.
2. MongoDB remains hosted by MongoDB Atlas; Render does not provide a managed MongoDB service. In the Render service environment, provide `MONGODB_URI` with your Atlas connection string and allow the Render service's outbound IPs in Atlas Network Access. Render generates the JWT secrets.
3. After the API deploys, copy its HTTPS `onrender.com` URL.
4. In the Vercel project, keep the repository root as the Root Directory and add `API_BASE_URL` with the Render URL in Project Settings > Environment Variables. Redeploy after setting it. The Vercel build fails clearly if this value is missing.

> **Note:** If MongoDB is temporarily offline, all SQLite endpoints, auth, RBAC, streams, reports, and tests continue to work; MongoDB-backed endpoints return a clean `503 MONGODB_UNAVAILABLE` JSON error instead of crashing or faking results.

### Seeded Demo Accounts

| Role | Email | Password |
|---|---|---|
| `admin` | `admin@campus.edu` | `Admin@123` |
| `librarian` | `librarian@campus.edu` | `Librarian@123` |
| `member` | `revanth@campus.edu` | `Member@123` |
| `member` | `ananya@campus.edu` | `Member@123` |

---

## Complete Endpoint & Ownership Table

Public registration creates a `member` by default and may create a browse-only `visitor`. Visitors can browse book listings and details, but cannot access copies, reservations, circulation, or staff features. Public registration cannot create admins; only an existing admin can assign that role.

| Method | Endpoint | Auth / Allowed Roles | DB Layer | Description | Owner |
|---|---|---|---|---|---|
| `GET` | `/` | Public | — | API info & resource directory | Kailasa Revanth |
| `GET` | `/health` | Public | — | API status and uptime | Kailasa Revanth |
| `POST` | `/auth/register` | Public | SQLite (+ Mongo sync) | Register a member or browse-only visitor (`bcrypt` hash; admin role rejected) | Gurrampally Ganesh |
| `POST` | `/auth/login` | Public | SQLite | Authenticate & issue JWT access + refresh tokens | Gurrampally Ganesh |
| `POST` | `/auth/refresh` | Public | SQLite | Rotate JWT tokens using valid refresh token | Gurrampally Ganesh |
| `GET` | `/auth/me` | JWT (all roles) | SQLite | Return current authenticated user profile | Gurrampally Ganesh |
| `GET` | `/members` | `admin`, `librarian` | SQLite | List members with search, role/status filters, pagination | Gurrampally Ganesh |
| `GET` | `/members/:id` | Staff or member self | SQLite | Get member profile by ID | Gurrampally Ganesh |
| `GET` | `/members/:id/summary` | Staff or member self | SQLite (JOIN) | Full member circulation summary (loans, reservations, fines) | Gurrampally Ganesh |
| `POST` | `/members` | `admin` | SQLite (+ Mongo sync) | Create member, visitor, or staff account with chosen role | Gurrampally Ganesh |
| `PATCH` | `/members/:id` | Staff or member self (`role`/`status`: `admin` only) | SQLite (+ Mongo sync) | Update member profile/role/status | Gurrampally Ganesh |
| `DELETE` | `/members/:id` | `admin` | SQLite (+ Mongo sync) | Delete member without active loans | Gurrampally Ganesh |
| `GET` | `/books` | JWT (`admin`, `librarian`, `member`, `visitor`) | MongoDB (Mongoose) | Search `title`/`author` (case-insensitive), filter `genre`, `availability`, `yearFrom`/`yearTo`, sort by `year`/`popularity`/`title`, paginated | Ganugula Ayyappa |
| `GET` | `/books/:id` | JWT (`admin`, `librarian`, `member`, `visitor`) | SQLite + MongoDB | Get book details + physical copies + Mongo edition metadata | Ganugula Ayyappa |
| `GET` | `/books/:id/activity` | `admin`, `librarian` | MongoDB (`.populate()`) | Populated loans & reservations referencing the book | Ganugula Ayyappa |
| `POST` | `/books` | `admin`, `librarian`, `member` | SQLite + MongoDB | Create book + optional initial physical copies; member submissions appear in the shared catalogue | Ganugula Ayyappa |
| `PATCH` | `/books/:id` | `admin`, `librarian` | SQLite (+ Mongo sync) | Update book metadata | Ganugula Ayyappa |
| `DELETE` | `/books/:id` | `admin` | SQLite (+ Mongo sync) | Delete book (blocked if any copy is loaned) | Ganugula Ayyappa |
| `POST` | `/books/import` | `admin`, `librarian` | Stream -> SQLite (+ Mongo) | Bulk-import CSV via `Transform` + `pipeline`; writes bad rows to `exports/rejects.csv` | Ganugula Ayyappa |
| `GET` | `/books/import/rejects` | `admin`, `librarian` | File stream | Download latest `exports/rejects.csv` | Ganugula Ayyappa |
| `GET` | `/copies` | JWT (`admin`, `librarian`, `member`) | SQLite (JOIN) | List physical copies joined with book details | Ganugula Ayyappa |
| `GET` | `/copies/:id` | JWT (`admin`, `librarian`, `member`) | SQLite (JOIN) | Get copy details joined with book | Ganugula Ayyappa |
| `POST` | `/copies` | `admin`, `librarian` | SQLite (+ Mongo count sync) | Add physical copy & recompute book copy counts | Ganugula Ayyappa |
| `PATCH` | `/copies/:id` | `admin`, `librarian` | SQLite (+ Mongo count sync) | Update copy condition/status/shelf location | Ganugula Ayyappa |
| `DELETE` | `/copies/:id` | `admin`, `librarian` | SQLite (+ Mongo count sync) | Remove copy (blocked if loaned) | Ganugula Ayyappa |
| `GET` | `/loans` | JWT (members see own only) | SQLite (JOIN) | List loans joined with books, copies & members | Gampa Sai Pratheek |
| `GET` | `/loans/overdue` | `admin`, `librarian` | SQLite (JOIN) | List overdue loans with `days_overdue` & `estimated_fine` | Gampa Sai Pratheek |
| `GET` | `/loans/catalog/populated` | `admin`, `librarian` | MongoDB (`.populate()`) | Populated `CatalogLoan` docs with book & member refs | Gampa Sai Pratheek |
| `GET` | `/loans/export/overdue` | `admin`, `librarian` | Stream -> CSV file | Export daily overdue loans CSV (`?download=true` streams file) | Gampa Sai Pratheek |
| `GET` | `/loans/export/overdue/stream` | `admin`, `librarian` | Live `pipeline()` stream | Stream overdue CSV directly to HTTP response | Gampa Sai Pratheek |
| `GET` | `/loans/:id` | Staff or owner | SQLite (JOIN) | Get single loan with full details | Gampa Sai Pratheek |
| `POST` | `/loans` | `admin`, `librarian` | SQLite tx (+ Mongo sync) | Issue copy, enforce max loan limit, fulfill reservation | Gampa Sai Pratheek |
| `PATCH` | `/loans/:id/renew` | `admin`, `librarian` | SQLite (+ Mongo history) | Renew active loan (max 2 renewals) | Gampa Sai Pratheek |
| `PATCH` | `/loans/:id/return` | `admin`, `librarian` | SQLite tx (+ Mongo sync) | Return copy & auto-generate fine if overdue | Gampa Sai Pratheek |
| `GET` | `/reservations` | JWT (members see own only) | SQLite (JOIN) | List reservations joined with books & members | Kailasa Revanth |
| `GET` | `/reservations/:id` | Staff or owner | SQLite (JOIN) | Get single reservation | Kailasa Revanth |
| `POST` | `/reservations` | JWT (`admin`, `librarian`, `member`) | SQLite (+ Mongo sync) | Hold a book reservation (prevents duplicates) | Kailasa Revanth |
| `PATCH` | `/reservations/:id` | Staff or owner (`cancel` only for members) | SQLite (+ Mongo sync) | Update reservation status | Kailasa Revanth |
| `DELETE` | `/reservations/:id` | Staff or owner | SQLite (+ Mongo sync) | Delete reservation | Kailasa Revanth |
| `GET` | `/fines` | JWT (members see own only) | SQLite (JOIN) | List fines with unpaid total summary | Kailasa Revanth |
| `GET` | `/fines/:id` | Staff or owner | SQLite (JOIN) | Get single fine details | Kailasa Revanth |
| `POST` | `/fines` | `admin`, `librarian` | SQLite (+ Mongo sync) | Issue manual fine linked to a loan | Kailasa Revanth |
| `PATCH` | `/fines/:id` | `admin`, `librarian` (`waived`: `admin` only) | SQLite (+ Mongo sync) | Mark fine as `paid` or `waived` | Kailasa Revanth |
| `GET` | `/reports/circulation` | `admin`, `librarian` | SQLite (aggregate JOIN) | Library circulation summary, top books & genre breakdown | Gampa Sai Pratheek |
| `POST` | `/reports/overdue-export` | `admin`, `librarian` | Stream -> CSV file | Trigger daily overdue loans CSV export job | Gampa Sai Pratheek |
| `GET` | `/reports/exports` | `admin`, `librarian` | `fs/promises` async | List generated CSV reports in `exports/` | Gampa Sai Pratheek |

---

## Uniform JSON Response Envelope

Success:
```json
{
  "success": true,
  "message": "Books retrieved from MongoDB catalog.",
  "data": [],
  "meta": { "page": 1, "limit": 10, "totalItems": 8, "totalPages": 1 }
}
```

Error:
```json
{
  "success": false,
  "message": "Validation failed for request body.",
  "error": {
    "code": "VALIDATION_ERROR",
    "details": [{ "field": "isbn", "message": "Must be a valid ISBN-10 or ISBN-13 checksum" }]
  }
}
```

---

## Streams Walkthrough (CO4)

### 1. Bulk CSV Import (`POST /books/import`)
- Uses `multer` **diskStorage** so large uploads never stay in RAM.
- Chains `fs.createReadStream` → `createLineSplitTransform()` → `createBookValidationTransform()` → `createBookPersistenceWritable()` using `node:stream/promises` `pipeline()`.
- Validates ISBN-10 & ISBN-13 checksums (`backend/src/utils/isbn.js`), required columns, publication year, copy count, and duplicates.
- Writes every bad row with its reason to `exports/rejects.csv` with backpressure handling (`drain`).
- The automated import tests generate a temporary 10-row CSV (4 valid, 6 intentionally rejected) and remove it after the run.

### 2. Daily Overdue Export (`GET /loans/export/overdue` & `/reports/overdue-export`)
- Reads overdue SQLite rows in cursor batches of 100 (`Readable` in objectMode) → `createOverdueCsvTransform()` (computes `days_overdue` & `estimated_fine`) → writes `exports/overdue-loans-YYYY-MM-DD.csv` (or streams straight to HTTP via `pipeline()`).

---

## Postman Collection

Import both files from `postman/`:
1. `postman/Campus-Library-API.postman_collection.json`
2. `postman/Campus-Library-API.postman_environment.json`

Run folders in order (`0` → `8`). Folder `1. Auth` automatically saves `adminToken`, `librarianToken`, `memberToken`, `member2Token`, and `refreshToken` into the environment.

---

## Suggested Git Contribution Plan (8/8 Rubric Marks)

Every member should commit their own files across **both Phase 1 (SQLite/REST/Auth/RBAC) and Phase 2 (Streams/MongoDB/Queries/Tests)** on feature branches merged via PR:

- **Ganugula Ayyappa**: `feat/books-copies-sqlite` (Phase 1) → `feat/csv-import-stream-and-mongo-query` (Phase 2)
- **Gurrampally Ganesh**: `feat/auth-jwt-rbac-members` (Phase 1) → `feat/member-mongo-schema-and-summary` (Phase 2)
- **Gampa Sai Pratheek**: `feat/loans-sqlite-joins` (Phase 1) → `feat/overdue-export-stream-and-reports` (Phase 2)
- **Kailasa Revanth**: `feat/reservations-fines-error-handler` (Phase 1) → `feat/mongo-refs-tests-postman-docs` (Phase 2)
