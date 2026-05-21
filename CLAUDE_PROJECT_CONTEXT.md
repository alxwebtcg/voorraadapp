# Claude Project Context: ALX TCG / Pokemon TCG Inventory

This file is meant to be opened by Claude AI as the first context file for this project.

## What this project is

This is a local React + Express app for managing a Pokemon TCG card inventory.

The app UI is titled `ALX TCG` and contains these main sections:

- `Toevoegen`: search cards, scan/upload photos, add cards manually, browse full sets.
- `Voorraad`: view and edit inventory.
- `Ruil Mode`: trade cards from inventory.
- `Verkocht`: sold/traded card history.
- `Analyses`: value, turnover, location, and inventory analytics.

The app stores the user's inventory and sales history in browser `localStorage`.

## How to run

From the project folder:

```bash
npm install
npm run build
npm run start
```

Then open:

```text
http://localhost:3000/
```

For development mode, the server supports Vite middleware when this environment variable is set:

```bash
VITE_DEV_SERVER=true npm run start
```

## Important files

- `package.json`: scripts and dependencies.
- `server.ts`: Express server, API routes, OCR/image matching, local card database loading.
- `src/App.tsx`: main React application and almost all UI/state logic.
- `src/types.ts`: shared TypeScript interfaces for cards, inventory items, sales, and page names.
- `src/main.tsx`: React entry point.
- `src/index.css`: Tailwind/app styling.
- `vite.config.ts`: Vite + React + Tailwind configuration.
- `data/local_cards.json`: local PkmnCards.com-based card database used by search, set browsing, inventory add flows, and OCR result matching.
- `data/image_hashes.json`: precomputed image vectors for visual matching.
- `data/manual-images/`: local manually supplied Pokemon promo card images.
- `scripts/import-dp-black-star-promos.cjs`: imports manual card data/images.
- `scripts/build-image-hashes.cjs`: builds visual image hash data.

Generated folders:

- `node_modules/`: installed dependencies. Do not edit.
- `dist/`: production build output. Rebuild with `npm run build`.

## Package scripts

```json
{
  "dev": "tsx server.ts",
  "build": "vite build --configLoader runner",
  "start": "tsx server.ts",
  "clean": "rm -rf dist server.js",
  "lint": "tsc --noEmit"
}
```

Note: On Windows, the `clean` script uses Unix `rm -rf`, so it may not work unless the shell provides `rm`.

## Frontend notes

The main frontend file is `src/App.tsx`. It is intentionally large and contains:

- top-level app state,
- inventory and sales persistence,
- card search,
- set browsing,
- OCR upload flow,
- manual card entry,
- inventory list/grid/table views,
- cash sale flow,
- trade flow,
- analytics view,
- many inline UI components.

Important localStorage keys:

- `pokemon-tcg-inventory`
- `pokemon-tcg-sales`
- `pokemon-tcg-inventory-backup-before-test`

Core TypeScript shapes are in `src/types.ts`:

- `Card`
- `InventoryItem`
- `Sale`
- `Page`
- `CONDITIONS`

## Backend/API notes

The backend is `server.ts`, an Express server listening on port `3000`.

Static paths:

- `/manual-images`: serves local files from `data/manual-images`.
- In production mode, serves the built Vite app from `dist`.

API routes:

- `GET /api/search?q=...`
  - Searches the local card database and returns up to 50 matching cards.

- `GET /api/sets?q=...`
  - Returns card sets found in the local database.

- `GET /api/sets/:setId/cards`
  - Returns all cards for a set.

- `POST /api/identify`
  - Accepts a multipart upload field named `photo`.
  - Uses `tesseract.js` for OCR and `sharp` + `data/image_hashes.json` for visual matching.

- `GET /api/card-image/:id`
  - Redirects to a fallback card image URL when a card has no stored PkmnCards image.

- `GET /api/market-value?name=...&setName=...&number=...`
  - Uses Google search to find a Cardmarket page and scrape a lowest euro price.

- `GET /api/test-seed-status`
  - Checks whether `data/test_seed_pending.json` exists.

- `GET /api/test-seed-data`
  - Generates demo inventory and sales data from local card data.

- `POST /api/test-seed-consumed`
  - Deletes `data/test_seed_pending.json` after demo seed data is consumed.

## Data flow summary

1. The React app loads saved inventory and sales from `localStorage`.
2. Search requests go to the Express API.
3. The API uses `data/local_cards.json` as the card database.
4. Imported/manual card images and source URLs come from PkmnCards.com where available.
5. Inventory changes are saved back to `localStorage`.
6. Sales and trades reduce inventory quantities and add a `Sale` record.
7. Analytics are computed client-side from inventory and sales.

## External services/libraries

Frontend:

- React 19
- Vite
- Tailwind CSS 4
- lucide-react
- recharts
- motion/framer-motion

Backend:

- Express
- axios
- multer
- sharp
- tesseract.js
- dotenv
- @google/genai, currently initialized only if `GEMINI_API_KEY` exists

External APIs/web targets:

- PkmnCards.com, used as the card database/source for local card metadata and promo imports.
- TCGDex assets, used only as a fallback image redirect when a card has no stored image.
- Google + Cardmarket scraping for market value lookup.

## Current known setup detail

The app did not start until `npm run build` was run, because production server mode expects:

```text
dist/index.html
```

If Claude runs the project and sees an error about missing `dist/index.html`, run:

```bash
npm run build
npm run start
```

Or start with Vite middleware:

```bash
VITE_DEV_SERVER=true npm run start
```

## Good next steps for Claude

When asked to modify this app, start with:

1. Read `src/types.ts` for data models.
2. Read the state section at the top of `src/App.tsx`.
3. Search inside `src/App.tsx` for the relevant component name or visible UI text.
4. Read the relevant API route in `server.ts` if the change touches search, OCR, sets, images, seeding, or market values.
5. Run `npm run lint` and `npm run build` after edits.

## Project folder

Original extracted project path on this machine:

```text
C:\Users\hoogv\Documents\Codex\2026-05-16\files-mentioned-by-the-user-codex\codex-openable-backup-20260516-233158
```
