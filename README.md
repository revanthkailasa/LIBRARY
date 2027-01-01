# Campus Library

Campus Library is an Express API and browser UI for library members, book copies, loans, reservations, fines, reports, and CSV imports/exports. MongoDB Atlas is the persistent database. Vercel serves the static frontend and the API from the same project; no Render service or SQLite runtime database is required.

## Project layout

- `frontend/` — browser UI and static assets
- `backend/src/` — Express app, MongoDB models, controllers, validation, and streams
- `backend/scripts/createAdmin.js` — one-time first-administrator bootstrap
- `api/index.js` — Vercel serverless API entry point
- `database/` — retained local/legacy database files; the deployed app does not use them

## Run locally

Requirements: Node.js 22.5 or later and a MongoDB Atlas cluster (or local replica set; circulation operations use transactions).

1. Install packages: `npm install`
2. Copy `.env.example` to `.env`.
3. Set `MONGODB_URI` to the Atlas connection string and set distinct, random `JWT_SECRET` and `JWT_REFRESH_SECRET` values (at least 16 characters each).
4. Create the first admin account using `ADMIN_NAME`, `ADMIN_EMAIL`, and a unique `ADMIN_PASSWORD` of at least 14 characters, then run `npm run admin:create`.
5. Start the server with `npm run dev` or `npm start`; open `http://localhost:3000`.

The admin bootstrap reads credentials only from environment variables, refuses to run when an admin already exists, and does not provide a public admin-registration endpoint. Do not commit `.env` or paste secrets into source files.

Run tests with `npm test`. Build the static frontend with `npm run build:frontend`; the output is written to `dist/`.

## Deploy only to Vercel

1. Import this GitHub repository into Vercel. Set the project **Root Directory** to the repository root and use the included `vercel.json` settings (`npm run build:frontend`, output directory `dist`).
2. In Vercel **Project Settings → Environment Variables**, add:
   - `MONGODB_URI` — MongoDB Atlas connection string, including the database name
   - `JWT_SECRET` — a long random secret
   - `JWT_REFRESH_SECRET` — a different long random secret
3. In MongoDB Atlas, create a database user with a strong password and configure Network Access to allow the Vercel deployment to reach the cluster. Never put the Atlas URI in frontend variables or source control.
4. Deploy the project. Vercel serves the UI and routes `/api/*` to the serverless Express handler; the frontend uses these same-origin API paths automatically.
5. If the Atlas database has no admin yet, run the one-time bootstrap from a trusted local terminal with `MONGODB_URI`, `ADMIN_NAME`, `ADMIN_EMAIL`, and `ADMIN_PASSWORD` set, then run `npm run admin:create`. Do not add these admin credential variables to Vercel.

Vercel's filesystem is temporary. Library records are stored durably in Atlas; CSV uploads, generated exports, and logs use the function's temporary storage and may disappear between invocations. Do not rely on those files for persistent records.

## API

The API is available locally at `/` and on Vercel under `/api/`. Main resources include:

- `/auth` — registration, login, refresh, and current profile
- `/books` and `/copies` — catalogue and physical copies
- `/members` — member management and circulation summaries
- `/loans`, `/reservations`, and `/fines` — circulation
- `/reports` — circulation reporting and CSV exports
- `/health` — health check

Authenticated routes use JWT Bearer tokens. Access is further restricted by role. Public registration cannot create administrator or librarian accounts.
