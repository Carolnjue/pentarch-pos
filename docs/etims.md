# KRA eTIMS in Pentarch POS — OSCU / VSCU integration (SANDBOX)

> **Status: sandbox only.** Pentarch POS talks to KRA's eTIMS **test** server. Every signed receipt prints as a
> **TRAINING** receipt with "THIS IS NOT AN OFFICIAL RECEIPT". Production needs KRA's certification of Pentarch POS as a
> Trader Invoicing System (TIS) and an explicit server switch (below). Until then, nothing in the app, the
> marketing or the sales material may say the POS is "KRA-approved", "eTIMS-certified" or similar.

## Sources

Everything here was built against KRA's published documents (April 2023 versions, downloaded December 2026):

1. KRA, *OSCU Specification Document v2.0* — <https://www.kra.go.ke/images/publications/OSCU_Specification_Document_v2.0.pdf>
   (server addresses §1.2; API list; field tables for `selectInitOsdcInfo`, `selectCodeList`, `selectItemClsList`,
   `saveItem`, `insertStockIO`, `saveStockMaster`, `saveTrnsSalesOsdc`; code tables; result codes).
2. KRA, *VSCU Specification Document v2.0* — <https://www.kra.go.ke/images/publications/VSCU_Specification_Document_v2.0.pdf>
   (the VSCU JAR on the taxpayer's network, default `http://<host>:8088/…`; the same payloads under VSCU paths such as
   `initializer/selectInitInfo`, `items/saveItems`, `trnsSales/saveSales`, `stock/saveStockItems`, `stockMaster/saveStockMaster`).
3. KRA, *TIS for OSCU & VSCU Technical Specifications v2.0* —
   <https://www.kra.go.ke/images/publications/TIS-for-OSCU--VSCU-Technical-Specifications-v2.0.pdf>
   (receipt types and labels §4, data flow §5, §6.23 "SCU Information" block, §10 no receipt before the SCU answers,
   §11 COPY/TRAINING marking, §13–14 NS/NC, §16–18 X/Z/PLU reports).
4. KRA, *eTIMS system-to-system integration* —
   <https://www.kra.go.ke/business/etims-electronic-tax-invoice-management-system/learn-about-etims/etims-system-to-system-integration>
   (who may integrate, sandbox access and the certification route for third-party integrators).

## Architecture

```
            OSCU (online SCU)                                   VSCU (virtual SCU on the shop network)
 Till ──HTTPS──► Pentarch Cloud /etims/send ──► KRA eTIMS API    Till ──► Pentarch Local Bridge :9101 /vscu ──► VSCU JAR :8088 ──► KRA
        device token   op whitelist,                                     localhost only, private targets only,
                       tin/bhfId/cmcKey added server-side                CORS limited to the POS origins
```

| Piece | File | Job |
|---|---|---|
| Payload builders (pure) | `app/src/lib/etims.js` | Dates (EAT), item codes, sale/credit-note/stock payloads, tax-type totals, receipt fields, QR text, back-off |
| Integration layer + queue | `app/src/core/etims.js` | Initialise, register items, submit sales/returns/voids/stock, retry queue, strict signing |
| Settings panel | `app/src/modules/settings/panels/etims.jsx` | Mode Off/OSCU/VSCU, PIN, branch, device serial, initialise, classification, strict printing, queue |
| Cloud proxy (OSCU) | `cloud/pentarch-pos-cloud/includes/class-ppc-etims.php`, routes in `class-ppc-rest.php` | Holds the communication key, forwards whitelisted operations |
| Local Bridge (VSCU + network printers) | `tools/local-bridge/bridge.mjs` | `/vscu` relay to the VSCU JAR, `/print` raw TCP 9100 |
| Fake KRA (tests) | `app/dev/fake-kra.mjs` | Validating stand-in for the sandbox; also inside `app/dev/mock-cloud.mjs` |

### Why the cloud holds the cmcKey

`selectInitOsdcInfo` returns a communication key (`cmcKey`) that must accompany every later call. A browser till is
not a safe place for it, so `PPC_Etims::init` stores it per tenant in the option `ppc_etims_{tenant}` sealed with
AES-256-CBC (key from `wp_salt`) and strips it from the answer the till sees. `PPC_Etims::send` accepts only the
listed operations and overwrites `tin`, `bhfId` and `cmcKey` in both body and headers from the server record, so one
tenant's till cannot sign for another PIN.

### Environment switch

* Sandbox base (default): `https://etims-api-sbx.kra.go.ke/etims-api/` (OSCU spec §1.2).
* Production base: `https://etims-api.kra.go.ke/etims-api/` — used **only** when `define( 'PPC_ETIMS_PRODUCTION', true );`
  is set in `wp-config.php`, which must not happen before KRA certification.
* Tests: `define( 'PPC_ETIMS_SANDBOX_URL', 'http://127.0.0.1:8089/etims-api/' );`.
* VSCU: the till always records `env: 'sandbox'` for VSCU devices; there is no production switch for VSCU yet.

## Flow

1. **Initialise** (Settings → KRA eTIMS): KRA PIN, 2-digit branch ID (`bhfId`, `00` = head office), device serial.
   Result `000` or `902` (device already installed) is accepted; the CU ID (`sdcId`), MRC number and taxpayer name are
   saved in `settings.etims`.
2. **Items**: before the first sale of a product it is registered with `saveItem`. Item code =
   `KE` + item type (2 finished goods, 3 service; the till sells no raw materials) + packaging unit + quantity unit +
   7-digit sequence (OSCU spec §4.19), e.g. `KE2NTU0000012`. The KRA item classification comes from the product or the default set in Settings; with none, the
   sale stops with a permanent `cls` error ("choose a classification") rather than guessing a code.
3. **Sale**: `saveTrnsSalesOsdc` / `trnsSales/saveSales` with receipt type `S`, sales status `02`, payment type from
   the tender (`01` cash, `02` credit, `04` cheque/bank, `05` card, `06` mobile money, `07` other), VAT-inclusive
   taxable amounts per tax type (A exempt, B 16 %, C 0 %, D non-VAT, E 8 %).
4. **Stock**: after signing, `insertStockIO` (type `11`, sale) and `saveStockMaster` with the remaining quantity.
5. **Returns** become credit notes (receipt type `R`, `orgInvcNo` = the original invoice). A **void after signing** is
   sent as a full credit note and stored on `sale.etims.void_cn`.

### Queue and retry rules

* Every completed sale/return made while eTIMS is active gets `etims: {status: 'queued'}` (`core/sales.js`). Demo
  businesses never queue.
* The worker runs 400 ms after a sale, after returns, when the device comes back online, every 60 s, and 3 s after start.
* Sales go **in order of creation**. A network failure stops the run so later sales never overtake earlier ones.
* Temporary failures: `status: 'retry'`, back-off 30 s doubling to a 30-minute cap (`nextRetry`).
* Permanent failures (901, 903, 910, 911, 912, 921, 922, `cls`): `status: 'error'`; shown under "Need attention" with
  **Retry on errors** after the owner fixes the data.
* **Invoice numbers** are fixed on the first attempt and kept for every retry, so a retry of a sale KRA already got
  is recognised. `994` (overlapped data) on a *first* attempt means the number was used before (e.g. a reinstalled
  till): the till moves its offset by 100 000 and renumbers (up to 9 times). `994` on a retry is treated as an error to
  investigate, never silently renumbered.
* Only the last 45 days are retried.

### Receipt (TIS spec §6.23, §10, §11)

Signed receipts carry the **SCU INFORMATION** block: SCU date and time, CU ID, CU invoice number (`sdcId/rcptNo`),
receipt counter `n/N` with the label, internal data and receipt signature in groups of four, and a QR code with
`ddmmyyyy#hhmmss#cuId#rcptNo#internalData#signature`.

Sandbox receipts are **TRAINING** receipts (spec §4 labels TS/TC, §11):

* the label reads `TS` instead of `NS`;
* "TRAINING" is printed below the header and above the items, and as a watermark on the HTML receipt;
* "THIS IS NOT AN OFFICIAL RECEIPT" is printed below the totals;
* both are at least twice the size of the amount text (HTML `3em` against the `1.5em` total; ESC/POS 2×4 against
  the 1×2 TOTAL line). Golden files: `app/test/golden/receipt-58mm.hex`, `receipt-80mm.hex`.

**Strict printing** ("Print only after KRA signs", spec §10) makes the till wait up to 10 s for the signature
before printing. With it off, the receipt prints at once with "Waiting for KRA eTIMS" and the signed copy can be
reprinted from Sales & receipts — convenient during outages but **not compliant with §10**, so strict printing must be
on for production.

## Known gaps before certification

* **KRA certification** of Pentarch POS as a TIS (system-to-system integrator route, source 4) — not started.
* **Production cmcKey handling** has only been tested against the fake KRA; it needs a sandbox run with real
  credentials issued by KRA.
* **Classification codes** must be loaded from KRA (`selectItemClsList`, "Load from KRA" in Settings); the demo list
  is illustrative.
* **X/Z/PLU reports** in the eTIMS format (spec §15–18) are not built; the till's own Z report is not a substitute.
* **Purchases and imports** (`selectTrnsPurchaseSalesList`, `insertTrnsPurchase`, import items) are not built.
* **Copy receipts** of signed sales should be labelled COPY / CS with the same §11 rules; reprints today say "COPY"
  in the title only.
* **Debit notes** and proforma (PS) receipts are not used.

## Testing

* `node --test app/test/etims.test.mjs` — formats, sale payload values, a full round trip against the fake KRA
  (initialise, item, sale, credit note, stock, 994 renumbering, 900 missing key), receipt fields.
* `node --test app/test/bridge-vscu.test.mjs` — VSCU through the Local Bridge; public targets refused.
* `node --test app/test/escpos-golden.test.mjs` — byte-level receipts and test pages, network printing path.
* `node app/qa/scripts/flows-etims.mjs` — browser flow: initialise, sale signed with QR, KRA outage and recovery,
  return → credit note, void → credit note, strict mode.
* `node app/dev/fake-kra.mjs --port 8089 & php cloud/qa/etims-php-test.php` — the WordPress proxy against the fake KRA.
