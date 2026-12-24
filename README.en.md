[Lietuvių](README.md) | [Русский](README.ru.md) | [English](README.en.md)

# kontas.download

Website and download: https://kontas.download

A free accounting program for Lithuanian companies that runs on your own server. All data stays with you: it is stored in a single SQLite database on your computer or server, and the program does not send it to any external service unless you connect one yourself (for example document recognition, a bank connection or sending to VMI). The interface works fully in three languages: Lithuanian, Russian and English.

The program is packaged to run in a Docker container (Next.js 16, React 19, TypeScript, SQLite).

## Features

- **Sales:** sales invoices (SF), credit notes (KS) and debit notes (DS), recurring invoices, quotes, orders and proforma invoices, a Peppol BIS (UBL) XML e-invoice file.
- **Purchases:** purchase documents, VAT (PVM) deduction, supplier credit notes, supplier e-invoice (UBL XML) import. One purchase can have several originals (invoice and payment receipt); lists show the last 12 months by default with a period filter. Purchase approval in several steps and internal comments.
- **Received documents:** purchase drafts from photos and PDFs (recognition always confirmed by a person; the recognition provider is selectable), intake by e-mail (in the cloud installation, directly to a per-company address) and a "Check mail now" button.
- **PVM modes:** PVM payer, non-payer and SVS; the seller and the customer can be PVM payers independently of each other. The tax status of historical invoices is preserved.
- **PDF and e-mail:** invoice PDF in the customer's language (Lithuanian, Russian or English); e-mail delivery through the seller company's own SMTP; archive of sent PDFs. The customer PDF contains no internal payment statuses or notes.
- **Bank:** bank statement import (CSV including Swedbank CSV, camt.053, MT940) or automatic loading through a bank connection service that you connect yourself, rules for the second account, matching payments to documents, settlements outside the bank.
- **Cash desk:** cash book, cash receipt and cash payment orders (PDF).
- **Receivables:** an overview of outstanding amounts and reminders.
- **Taxes:** i.SAF 1.2 XML export, FR0600, FR0564, GPM313, GPM312 and PLN204 drafts and EDS `.ffdata` file export, year-versioned tax and rate rules, tax codes, tax calendar. VIES check of a counterparty VAT number.
- **Accounting:** general ledger (journal), trial balance, income statement and balance sheet, the set of annual financial statements in the official forms (MB under 38 VAS or a very small company, PDF for the Register of Legal Entities), chart of accounts, counterparty reconciliation statements, locked periods and change history. Opening balances, revaluation of foreign-currency debts, year closing, cost objects.
- **Other:** counterparties, stock and inventory costing (FIFO or weighted average), fixed assets register and monthly depreciation, payroll runs (NPD, progressive GPM rates, Sodra ceilings). Leave and holiday pay accruals, business trips, trip sheets and a fuel report, Sodra SAM, 1-SD and 2-SD files.
- **Multi-company:** an unlimited number of companies in one installation, with the data of each kept separate. An overview of all companies for accounting firms.
- **Data:** company package export and import, a copy of the whole database (for the administrator). Export of the main lists and reports to Excel, actions on several selected documents.
- **Users:** several users, the "administrator" and "accountant" roles, disabling an account, limiting sign-in attempts. Two-factor sign-in.

Detailed instructions are in the program's own help (the "Help" menu).

## Limits

The program is not tax or legal advice; the user and their accountant are responsible for declarations, accounting policy and the correctness of the data.

- Nothing is **submitted to VMI or Sodra automatically**: with sending switched on, a prepared file can be sent to VMI EDS or Sodra EDAS with a button, but you confirm or sign it in that system yourself. The i.SAF registers are uploaded to and filed with i.MAS by buttons, given an i.MAS certificate of the company (not yet tried with the real i.MAS).
- Payroll results are provisional until verified by an accountant; Sodra SAM, 1-SD and 2-SD files are prepared; you sign and submit them in EDAS yourself.
- GPM313, GPM312, FR0564 and PLN204 are prepared as drafts and EDS `.ffdata` files with a list of unfilled fields (GPM313 fields 6 and 7 are split by payout date; GPM312 `.ffdata` supports the L9/U9 rate and the non-resident appendix GPM312U; FR0564 `.ffdata` supports appendices FR0564P/R/T/TP; PLN204 `.ffdata` supports appendices PLN204S and PLN204Z, while special variants PLN204A/N/U are not prepared). The tax calendar reminds you of deadlines.
- In the FR0600 panel and `.ffdata` file, fields 26–28 (import VAT and deduction %) can be entered manually; the margin scheme and some special i.SAF codes are filled manually in EDS. A reverse-charge notice is printed on the customer PDF when an invoice line is assigned code PVM15, PVM34 or PVM25–PVM27.
- Cost of goods sold write-off is disabled by default (`NONE`); inventory costing (FIFO or weighted average) and fixed asset depreciation must be checked by an accountant.
- There is no built-in OCR: supplier PDFs and photos are recognised only through a recognition service that you connect; without it only XML (UBL / Peppol) is imported.
- Automatic issuing of recurring invoices and sending of reminders are off by default; you switch them on (Settings → Automation).

More: the help page "Limitations: what the application does not do" and [docs/VMI-EDS-AUTOMATION.en.md](docs/VMI-EDS-AUTOMATION.en.md).

## Quick start (Docker)

You need Docker with Compose v2.

```bash
docker compose up -d --build
```

The program is available at **http://localhost:3200** (container `kontas-app`; the port is open on 127.0.0.1 only).

On the first start with an empty database the program creates the standard Lithuanian chart of accounts and an administrator. The default e-mail is `admin@kontas.local` and **there is no default password**: a random one-time password is printed once in the container log:

```bash
docker logs kontas-app
```

Sign in and change the password immediately (the key button at the bottom of the sidebar). A different administrator e-mail and password (at least 10 characters) can be set with the `ADMIN_EMAIL` and `ADMIN_PASSWORD` variables before the first start. If you forget the password:

```bash
docker exec -it kontas-app node scripts/set-password.cjs email@example.com
```

If the phone with two-factor sign-in is lost and no recovery codes are left, add `--reset-2fa` to the command.

To store SMTP passwords (for sending invoices), set `SMTP_ENCRYPTION_KEY` (64 hexadecimal characters; the generation command is in `web/.env.example`) before starting, and keep this key separate from database copies.

The database is stored in the `web/prisma` folder (a Docker volume), so the data survives recreating the container. A server with HTTPS: see [deploy/README.en.md](deploy/README.en.md).

### Updating

When a new version is published, the administrator sees it in **Settings** and in the sidebar (every 12 h the program checks `https://kontas.download/latest.json`; no data is sent; turn off with `UPDATE_CHECK=off`). Updating is one command in the program folder:

```bash
powershell -ExecutionPolicy Bypass -File .\update.ps1   # Windows
bash update.sh                                          # Linux / macOS
```

The command verifies the archive SHA-256, stops the program, backs up the database to `backups/database/`, moves the old program files to `backups/previous-<version>-<time>/`, rebuilds the container and checks that the program responds; on failure it restores the previous version and database. `web/prisma`, `.env` and `docker-compose.override.yml` are left untouched. New tables and columns are created automatically the first time the new version starts; existing records, companies and settings are not changed. `-Check` / `--check` only reports whether a new version exists.

## Local development

You need Node.js 22 (the same version as in the Dockerfile).

```bash
cd web
npm install
cp .env.example .env        # DATABASE_URL, APP_ORIGIN
node scripts/bootstrap.cjs  # creates an empty database and an administrator (the password is printed to the console)
npm run dev
npm test
```

More about development: [web/README.en.md](web/README.en.md).

## Project structure

- `web/` - the application (Next.js, SQLite, Dockerfile, tests, helper scripts in `web/scripts`).
- `deploy/` - server deployment with HTTPS (Caddy): [deploy/README.en.md](deploy/README.en.md).
- `docs/` - documentation, for example [notes on VMI / EDS automation](docs/VMI-EDS-AUTOMATION.en.md).
- `docker-compose.yml` - local run (container `kontas-app`, port 3200).
- `README.md`, `README.ru.md`, `README.en.md` - this description.

## Language policy

The main language of the project documentation is **Lithuanian**. The Russian and English versions (`*.ru.md`, `*.en.md`) are translations that live next to the original; if they differ, the Lithuanian version prevails. The program interface and help always exist in three languages (lt, ru, en).

## Documentation

- [Server deployment](deploy/README.en.md)
- [Security and sign-in](web/SECURITY.en.md)
- [Customer invoices and e-mail](web/DOCUMENTS.en.md)
- [Developer guide](web/README.en.md)
- [VMI / EDS automation](docs/VMI-EDS-AUTOMATION.en.md)

## License

The program is used under the [LICENSE](LICENSE) (kontas.download licence: **free to use, not to be redistributed**; translations: [EN](LICENSE.en.md), [RU](LICENSE.ru.md); the Lithuanian text prevails). Third-party components: [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md). The licence text is a draft that a lawyer reviews before publication.

## Supporting the project

The program is free. If you would like to support its authors, information will be published on the project website once it is live. Support is optional and does not affect any features.

## Reporting vulnerabilities

Do not report security issues in a public bug report. See [web/SECURITY.en.md](web/SECURITY.en.md).
