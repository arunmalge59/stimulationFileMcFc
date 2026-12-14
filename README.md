# Stimulation File Builder  (Angular + Node.js + MySQL)

The same tool as the Python/Flask version, converted to

| Layer | Technology | Folder |
|---|---|---|
| Frontend | Angular 22 (standalone components, signals) | `frontend/` |
| Backend  | Node.js + Express (same routes, same JSON) | `backend/` |
| Database | MySQL (Workbench), database **`stimulationMcFc`** | `database/schema.sql` |

**No business logic was changed.** Every rule (Monday rule, FC / PO rows, Oct/Nov month columns, unit + style matching,
Selection Qty / PCD / Sel GAP, "newer file replaces older", messages, Excel layout with the Weekly plan on top) was
moved line by line from `stim/*.py` to `backend/src/*.js`.

## 1. Database (MySQL Workbench)
1. Open MySQL Workbench, connect to your server.
2. `File > Open SQL Script...` > choose `database/schema.sql` > press the lightning button (Run).
   This creates the database `stimulationMcFc`, all tables and the 56 merchants.
   (The backend also does this by itself when it starts and the tables are missing.)

Working tables (`uploads`, `po_lines`, `fc_weekly`, `plan_rows`, ...) are cleared every time the backend starts and every
time the web page is opened - like the old `work.db`. Only **`merchants`** is kept.

## 2. Backend
```
cd backend
npm install
copy .env.example .env      (Linux/Mac: cp .env.example .env)   then edit DB_USER / DB_PASSWORD
npm start                   -> http://localhost:5000
```
Node.js 18 or newer is needed. `npm test` runs the unit tests (they use a separate database `stimulationMcFc_test`,
created automatically).

## 3. Frontend
Development (hot reload, uses the proxy to the backend on port 5000):
```
cd frontend
npm install
npm start                   -> http://localhost:4200
```
Production: `npm run build` once, then the backend serves the app itself on **http://localhost:5000**.

## Weekly use
Exactly as before: upload the Line plan (WEEKLYPLAN), the Forecast (type the tab number, e.g. 47), all MC files and the
Selection Qty / PCD file; check *Messages* and *Styles*; keep *Merchants* up to date; *Download*.
The downloaded workbook starts with the Weekly plan rows, followed by the style blocks.

## How the old code maps to the new code
| Python | Node.js |
|---|---|
| `app.py` (Flask) | `backend/src/server.js` (Express) |
| `stim/db.py` (SQLite) | `backend/src/db.js` (MySQL) + `database/schema.sql` |
| `stim/parsers.py` (openpyxl) | `backend/src/parsers.js` + `backend/src/xlsxReader.js` |
| `stim/service.py` | `backend/src/service.js` |
| `stim/engine.py` | `backend/src/engine.js` |
| `stim/generator.py` (openpyxl) | `backend/src/generator.js` (ExcelJS) |
| `stim/util.py` | `backend/src/util.js` |
| `static/index.html`, `app.js`, `style.css` | `frontend/src/app/**`, `frontend/src/styles.css` |
| `tests/*.py` | `backend/tests/*.test.js` |

### API (unchanged)
`POST /api/upload` · `GET /api/status` · `DELETE /api/uploads/:id` · `POST /api/settings` · `GET|PUT /api/blocks/:style` ·
`GET|POST /api/adjustments` · `DELETE /api/adjustments/:id` · `GET /api/download` · `GET|POST /api/merchants` ·
`DELETE /api/merchants/:style` · `POST /api/reset`

## Small technical differences (no effect on the numbers)
* `settings` columns are called `setting_key` / `setting_value` (`key` is a reserved word in MySQL).
* The line tables (`po_lines`, `fc_weekly`, `plan_qty`, `selection`, ...) got an `id` primary key so Workbench can edit them.
* Dates are real `DATE` columns (the SQLite version stored text).
* `merchants` is a table of the same database (it was a separate `master.db` file).
* The old `parse_stimulation` / `store_plan` functions were not converted: the app has not used them since the
  "Stimulation file is not needed any more" change.
* Excel files are read with a built-in streaming reader (`xlsxReader.js`) that follows openpyxl's rules
  (cached formula values, date formats, stops early on huge sheets).

## How it was checked
The Python app and the Node app were run on the same input files (Weekly plan 47, Forecast, 13 MC files, Selection file):
the `/api/status` JSON (all messages and numbers) and the style preview are identical, and the two downloaded workbooks have
0 differences in values, formulas, number formats, colours, fonts and column widths
(`python tools/compare_xlsx.py old.xlsx new.xlsx` does this comparison). `npm test`: 12 tests pass.
