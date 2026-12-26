# Pentarch POS — till and interface redesign, 2027

Status: built and tested (December 2026). Owner feedback this answers: the till looked "too AI-like" and the product cards were too busy.

This note records what we looked at, what we decided, and how it is built, so the next person can change it without guessing.

## 1. What was wrong

Screenshots of the 2026 till are in `/home/claude/out/pos/before/`.

- **Product cards carried five signals each.** There was a thick coloured left bar, a tinted icon bubble, the name, the price and a "71 left" count on every card. With 40 cards on screen, nothing stood out, so the cashier's eye had no resting place.
- **The look itself.** The look itself came from the generic AI-generated template:
  - gradient strips on the sidebar, lock screen, wizard and tender;
  - blurred colour "glow" blobs on the welcome screen;
  - a row of three identical rounded cards with icon and blurb on the welcome screen;
  - the same card grid on Reports and Stock;
  - radii of 14–22 px everywhere;
  - a coral primary button with a coloured drop shadow.
- **Categories were a horizontally scrolling chip row.** On a phone, half the categories were off-screen, which also broke our no-sideways-scroll rule.
- **Keyboard and scanner support worked but was invisible.** The F-keys existed, but only the F1 sheet showed them. There was no camera scanning and no visible quantity multiplier.
- **Printing always went through the browser dialog.** So there was no drawer kick and no silent printing without Chrome kiosk flags.

## 2. What the established products do

| Product | What we took | Source |
|---|---|---|
| Square | The grid is a pinned subset of the catalogue that the owner arranges ("Edit" mode, add, rearrange, remove). Stock-tracked tiles show stock. The checkout has three views: keypad, item library and favourites. | [Set up item grid](https://squareup.com/help/article/8334-set-up-item-grid), [Square POS redesign](https://squareup.com/us/en/the-bottom-line/inside-square/square-pos-redesign) |
| Lightspeed X-Series | It is keyboard first. There is a focus-search key, a park-sale key, keys for payment types 1–9 on the pay screen, and an on-screen list of shortcuts. | [Sell screen keyboard shortcuts](https://x-series-support.lightspeedhq.com/hc/en-us/articles/25534134339867-Sell-screen-keyboard-shortcuts-on-desktop), [Keyboard shortcuts (R-Series)](https://retail-support.lightspeedhq.com/hc/en-us/articles/228839547-Keyboard-shortcuts) |
| Odoo POS | Barcode nomenclature: `21` + 5-digit product + 5-digit weight (3 decimals). Price barcodes use their own prefix. | [Default barcode nomenclature](https://www.odoo.com/documentation/17.0/applications/inventory_and_mrp/barcode/operations/barcode_nomenclature.html) |
| Toast | Embedded weight/price barcodes. Weight × base price, or price ÷ base price = quantity. | [Configure embedded barcodes](https://support.toasttab.com/en/article/Configure-Embedded-Barcodes) |
| Loyverse, Zoho POS, OSPOS | Same pattern of embedded barcodes, configurable per shop. | [Loyverse barcodes](https://help.loyverse.com/help/barcodes), [Zoho embedded barcode](https://www.zoho.com/en-in/pos/resources/help/embedded-barcode.html), [OSPOS weighted barcodes](https://github.com/opensourcepos/opensourcepos/wiki/Weighted-Barcodes/Configuration) |
| Shopify POS, Clover | A smart grid of tiles the owner arranges, a list view of the catalogue, and a quiet white tile with name and price. | Product walkthroughs |

What all of them share:

- The till screen is a work surface, not a dashboard.
- Search and scan are the main input.
- The tap grid is the owner's own short list.
- Colour is used to find things, not to decorate.
- The money action (Pay) is the one loud thing on screen.

## 3. Decisions

### Identity: "Pentarch Till"

- **Typeface.** Instrument Sans for interface and headings, and JetBrains Mono for every figure (tabular). Both are self-hosted, so they work offline. Bricolage Grotesque and DM Sans are retired from the app.
- **Colour roles** (tokens are in `app/src/styles.css`, `:root`):
  - Ink `#0B1324` is for structure and primary actions.
  - Teal `#08766F` means money comes in: Pay, success, change due.
  - Coral appears only as the brand mark, the active-nav tick and danger.
  - Sun is for warnings and the "Exact cash" key.
  - The workspace is warm-neutral paper `#F3F2EE` with white surfaces.
- **Shape.** Radii are 6, 8, 10 and 14 px. Cards have hairline borders and no drop shadow. The only shadows are on menus and dialogs.
- **Removed.** All gradient strips, glow blobs, coloured button shadows, icon bubbles on product tiles, and the card grids on Welcome, Reports and Stock.
- **Theme.** It is light by default. All colours now come from tokens (`--surface`, `--surface-2`, `--line-soft`, `--line-strong`), so a dark theme becomes a token swap later.

### The till (Sell screen)

**Layout at 1440 px.** From left to right:

- the main navigation;
- a 184 px **category rail** (Quick keys, Top sellers, All products, then each category with its count);
- the product area;
- a 400 px cart.

A full-width **function-key bar** runs along the bottom. At ≤1100 px the rail becomes a category button. At 390 px the cart becomes a full-screen sheet opened from a bottom bar.

- **Search first.** The search box takes focus on open and takes it back after every tile tap, cart click or closed dialog. Touch devices are left alone, so no keyboard pops up.
- **Quiet tiles.** A tile shows:
  - the name (two lines);
  - the price in mono;
  - a 2 px category hairline;
  - a stock word only when the item is low ("5 left", amber) or out (red);
  - one line of grey context only when it changes what happens on tap ("Choose size / colour", "Sold by kg", "45 min").
- **List mode.** A grid/list toggle, remembered per device, gives rows of name, SKU and barcode, stock and price. Wholesale, hardware and pharmacy staff who work by code prefer it.
- **Quick keys.** The owner arranges them: Edit quick keys → add (product picker), move earlier or later, remove.
  - **Pages** (like Square's grid pages): + Page, rename, delete. Pages show as tabs above the keys, and Alt+1…9 switches between them.
  - Storage: `business.settings.quick_key_pages` `[{id, name, ids}]`, plus `quick_keys` (all ids) for older tills. Both sync to every till.
  - The product's "Quick key on the till" switch and the till stay in step both ways (`modules/sell/quickkeys.js`).
  - Shops that never set quick keys fall back to products marked favourite.
- **Quantity multiplier.** Type `3*` (or `3x`) and the box turns it into a "3 ×" chip. The next scan or tap gets that quantity, and Backspace or Esc clears it. F5 asks for the quantity directly. The old inline form `3*jogoo` still works.
- **Function keys**, shown on the bar and in the F1 sheet:

  | Key | Action |
  |---|---|
  | F2 | Search |
  | F3 | Camera |
  | F4 | Pay |
  | F5 | Quantity |
  | F6 | Discount |
  | F7 | Recall |
  | F8 | Hold |
  | F9 | Customer |
  | F10 | Drawer |
  | F12 | Returns |
  | F1 | Help |
  | `*` | Edit line |
  | Del | Remove line |
  | Ctrl+Del | Clear cart |
  | ↑/↓ | Select a line |
  | Enter on an empty search | Pay |

- **Cart.** Each line has a quantity chip on the left, the name, the line total, and an "@ unit price" row with promo, price-change, serial, batch and modifier tags. Tapping a line opens a stepper with unit-of-measure and Edit/Remove. Hold, Recall (with count), Discount and Edit line sit above one teal **Pay** button that shows the total.

### Scanning

- **Keyboard-wedge** (`lib/scanner.js`, unchanged contract): ≥4 characters each within 50 ms, ending in Enter or Tab.
  - It works with focus anywhere on the till, including on a cart line or a tile.
  - On pages without their own scanner use (Home, Customers, Reports, Shifts, Expenses, Sales, Help), a scan opens Sell and rings the item up.
  - Fixed while testing: an Enter that ended a scan in the search box used to fall through to "Enter = Pay" and open the tender.
- **Camera** (`ui/camera.jsx`, F3 or the camera button in the search box):
  - It uses the native `BarcodeDetector` where Chrome has it, with ZXing (`@zxing/library`) as the fallback. ZXing is code-split and precached, so it works offline.
  - It decodes the centre band behind the guide box and stays open for continuous scanning, with a count, the last code, torch on/off, and beep plus vibrate on each read.
- **Scale barcodes.** EAN-13 with prefix `21` carries the weight in grams, and prefix `22` carries the price (both prefixes are configurable in settings), followed by the 5-digit PLU. This is tested: `2108001012508` adds 1.25 kg of "Beef with bones".
- **Unit-of-measure barcodes.** A carton or tray barcode adds the pack, not the piece (tested with "Tray (30)").

### Payments, receipts, printing

- **Vouchers** are a payment method with a reference. They are off by default and switched on in Settings → Payments & M-Pesa. Split tender across cash, M-Pesa, card, bank, credit, voucher and points is unchanged.
- **SMS e-receipt** sits next to the WhatsApp receipt on the sale-complete screen and in Sales & receipts. It opens the phone's messages app with a short receipt.
- **Direct ESC/POS** (`print/escpos.js`): Settings → Printing → Printer connection gives the options Print dialog, USB (WebUSB) and Serial / Bluetooth (Web Serial).
  - Pair once; after that the till reconnects without asking.
  - Receipts are laid out for 32 columns (58 mm) or 48 columns (80 mm), with a native QR. The drawer pulse can be sent with cash sales or on F10.
  - If the printer does not answer, the till falls back to the print dialog and says so.
  - Note for installers: on Windows, a printer that has a vendor driver installed is claimed by the driver, and WebUSB cannot open it. Use Serial (USB-serial or Bluetooth SPP), or swap the driver for WinUSB.
- **eTIMS fields** on the receipt:
  - seller PIN, CU serial, CU invoice and signed time.
  - They print "KRA eTIMS — DEMO, not submitted to KRA" until a real integration signs the sale (`sale.etims.signed_at`).
  - The setting is labelled "(demo)".
- **Warranty.** Serial-tracked products have "Warranty (months)". The receipt prints the warranty and its end date next to the IMEI or serial. The electronics demo now includes solar panels, batteries, inverters and installation.

### Reports and Excel

- The report catalogue is now a two-column directory per group (name, one-line description, chevron) with a "Quick answers" row. The icon-card grid is gone.
- **Excel export** (`lib/xlsx.js`, no dependency; `reports/format.js#exportXlsx`):
  - a Summary sheet (business, period, sentence, KPIs);
  - one sheet per table with a frozen header;
  - numbers stored as numbers (KES with 2 decimals, quantities, percentages, real Excel dates);
  - totals as `=SUBTOTAL(9, …)`, which still works when the accountant filters;
  - margins as `=IF(net=0, 0, profit/net)` per row and for the total.

  The "Sales excl. VAT" column is included so the formula matches the app's own margin (profit ÷ sales net of VAT). CSV stays as a secondary button.

### Business presets

These were added to the 18 existing presets. The new type key is also registered in the cloud plugin (`class-ppc-tenants.php`) and the agent portal.

- **Car wash & detailing**: wash, detailing and car-care services with commission per washer, plus drinks.
- **Electronics, phones & solar** (renamed): a Solar category with serials and warranty.

The rest were already in place and are kept:

| Type | Features |
|---|---|
| Restaurant / bar / café | Tables, KOT, KDS, modifiers |
| Salon | Services, staff and commission, appointments |
| Pharmacy | Batches and expiry, FEFO |
| Hardware / wholesale | Units of measure, bulk and wholesale tiers, quotes |
| Butchery | Weighed items and scale barcodes |
| Boutique | Variants |
| Agrovet | Batches |

### Other screens

- **Welcome**: light, like the till. The headline and a numbered list of three actions (free trial first) sit on the left; a real screenshot of the till (`public/brand/till-preview.webp`, precached for offline) sits on the right, and the footer sits at the bottom. At 1440×900 the screen is balanced, with no empty lower half. Below 1100 px it becomes one column without the picture.
- **Lock screen, setup wizard, boot screen and kitchen display** are light as well. The rule is light by default everywhere; only the navigation sidebar keeps the ink brand colour.
- **Dashboard headline**: a white card with a teal rule. The dark bar and the sparkle icon are gone.
- **Stock**: the action tiles have plain mono icons; the coloured bubbles are gone.
- **Tabs, settings navigation, wizard steps, tender methods and report period pickers** now wrap instead of scrolling sideways on phones.
- **Printed documents** (invoice, quote, PO, GRN): the gradient strip is replaced by a 2 px ink rule.

## 4. What we did not change

- The data and sync contract in `SPEC.md`. There are no new entities. `quick_keys`, `printer_mode`, `printer_baud`, `drawer_on_cash` and `pay_voucher` are business settings, and `warranty_months` is an optional product field copied onto sale lines.
- Permissions, the audit trail, the licence rules, offline behaviour and the sync pill.

## 5. How it was checked

`app/qa/scripts/redesign.mjs` runs Playwright against `vite preview` and the mock cloud at 1440×900 and 390×844, and covers:

- the welcome screen;
- the till: focus, rail, list mode, wedge bursts with focus on a tile and on a cart line, the multiplier, search, unknown barcode, quick-key editing saved to settings, and the camera dialog with a fake camera;
- tender: split cash + M-Pesa, the SMS receipt button, hold/recall with F8/F7;
- scan-anywhere from Home;
- the Excel file: unzipped, checked for `SUBTOTAL` and `IF` formulas, zip integrity;
- the lock screen and PIN;
- presets: a butchery scale barcode, car wash, solar serial and warranty, pharmacy, restaurant, salon, and a minimart carton barcode;
- a no-sideways-scroll sweep over 19 phone routes.

The existing suite (`qa/scripts/run-all.sh`: unit tests, i18n, and all earlier flows) was re-run.

Screenshots: `/home/claude/out/pos/` (`d*` desktop, `m*` phone, `p-*` presets).

## 6. Second review

**As a cashier**

- *Do I ever lose a scan?*
  - Bursts land with focus on tiles, lines or the search box.
  - Dialogs do not steal scans.
  - Enter after a scan no longer opens Pay.
- *Can I see what I am about to charge?* The quantity chip and line total are on the left and right edge of every line, and the total sits directly above Pay.

**As the owner**

- *Can I make it mine?* Quick keys and list or tile view.
- *Will my accountant accept the export?* Yes: real formulas, real dates, per-table sheets.
- *Is the eTIMS block honest?* Yes: it says DEMO until it is signed.

**As a rival vendor looking for weaknesses**

- **Gap:** there is no real KRA eTIMS signing yet.
  - Mitigation: it is clearly labelled.
  - Next step: an eTIMS OSCU/VSCU integration (cloud side). *Third pass: built against KRA's sandbox — see §7.*
- **Gap:** WebUSB on Windows needs WinUSB or a serial port.
  - Mitigation: the print dialog fallback always works.
- **Gap:** M-Pesa STK needs Daraja keys per business; without them the till asks for the code.
  - Mitigation: none in the app; this is unchanged from 2026.
- **Closed in the second pass:** quick-key pages; dead-stock report about 3× faster (reads only the moves of items that did not sell); a code-split screen could hang on its loading skeleton if a background preload finished between render and effect (`lib/lazy.jsx` now re-renders and retries); phone top bar truncated page titles (the shift and language chips moved into the user menu on phones); phone tables could be cut off (pixel column widths become proportional on phones).

## 7. Third pass — depth and polish (1.3.0)

No new product areas. What changed, by persona:

**Supermarket cashier at peak** (10 customers × 6 items, scans 90 ms apart, F4 + Enter to pay)
- Enter pays the exact cash amount even when focus is still behind the Pay window.
- Scanning on the sale-complete screen starts the next sale with that item — no "New sale" press.
- No scan is lost: bursts split by a busy CPU are re-joined, scans are handled one at a time, and a scan that lands
  while a window is closing is added when it closes (this race dropped about one scan in 36 before). If a window
  stays open, the till says "Scan not added" instead of dropping it silently.
- Price check (Ctrl+I, also in More) answers without touching the sale.

**Hardware store owner, 4,000 SKUs**
- Sell opens in about 60 ms and search answers in about 135 ms; the list says when only the best 40 of more matches
  are shown and how to narrow it.
- Duplicate clear button in the search box removed.

**Bar manager closing a shift**
- Close shift lists open tables, tabs and held sales with their value, links to the tables, and asks before closing
  with orders open; it shows voids, discounts and returns; a cash difference needs a note.
- It also warns when sales of the shift are still waiting for KRA eTIMS.

**Pharmacist (batch and expiry)**
- The cart line shows the batch that will be sold and its expiry ("expires in 12 days").
- FEFO skips expired batches; an item whose stock has all expired cannot be sold and the message says where to
  write it off.

**eTIMS and printing**
- KRA eTIMS OSCU/VSCU layer, sandbox only, TRAINING receipts — `docs/etims.md`.
- Printer test page and byte-level golden receipts for 58 and 80 mm; network printers (TCP 9100) through the Pentarch
  Local Bridge alongside WebUSB and Web Serial.

## 8. Fourth pass: closing the eTIMS gaps (1.4.0)

No new product areas. This pass closes the gaps listed in `docs/etims.md` and fixes friction found in three reviews.

**Minimart owner at month-end**
- Reports home now has a **Month-end pack** (last month or this month). One Excel workbook holds:
  - P&L, sales, payments, VAT, expenses and stock;
  - debtors, creditors, purchases and voids;
  - and, once eTIMS is connected, the eTIMS reconciliation and Z history.

  It builds in well under a second on the demo's month of sales.
- The demo's Licence page no longer shows Pentarch prices. Nothing public or on the welcome screen does. Real customers still see billing.

**Accountant reconciling eTIMS against the books**
- The **eTIMS reconciliation** report lists, for each document:
  - its amount in the books and the amount KRA signed;
  - its CU number and status;
  - a list of everything still to follow up, ready for Excel.
- X/Z/PLU reports in KRA's format. The Z is numbered per till and kept as a record.
- An accountant cannot run the Z; owners and managers can.
- *New sale* is hidden on Sales & receipts for roles that cannot sell.

**New cashier on her first day, in Kiswahili**
- Shift open, scan, F4 + Enter, reprint (marked COPY), price check and close shift all run in Kiswahili. No English string is left on screen.
- The close-shift summary now says "Discounts given: KES …" instead of a bare number.

**eTIMS and printing**
- **Supplier invoices and customs imports** sent to the business's KRA PIN appear under Purchases → From KRA eTIMS. Staff confirm them into stock, or approve or reject import lines.
- **Deliveries and returns to suppliers** are reported to KRA as purchases.
- **Reprints and extra copies** are marked COPY (CS/CC) under TIS §11.
- **Credit-note slips** carry their own SCU block and can be reprinted.
- **Local Bridge installer** for Windows: a double-click `install.bat` sets it up as a service that starts with Windows, with no tray icon and a plain-language README for shop staff.
- **Local Bridge origins:** the bridge's default allowed sites now include the real Pentarch POS addresses.

