# Pentarch Local Bridge

A small helper that runs on the till computer and lets Pentarch POS reach two things a web browser cannot open by itself:

- **Network receipt printers.** Raw ESC/POS on TCP port 9100: Xprinter, Epson TM-T20 Ethernet, Rongta and similar.
- **KRA's VSCU program** on the shop's network (default port 8088).

It listens on `127.0.0.1` only. It forwards only to private network addresses (10.x, 172.16–31.x, 192.168.x and localhost), and it only answers requests from the Pentarch POS site.

## Install (Windows, Linux or macOS)

1. Install Node.js 18 or newer.
2. Copy `bridge.mjs` to the till, for example to `C:\Pentarch\bridge.mjs`.
3. Run `node C:\Pentarch\bridge.mjs`.

To start the bridge automatically on Windows, put a shortcut to `node C:\Pentarch\bridge.mjs` in the Startup folder (`shell:startup`).

## Set up in Pentarch POS

- **Network printer:** go to Settings → Printing → Printer connection → **Network**. Enter the printer's IP address and port (9100), then press **Test**.
- **VSCU:** go to Settings → KRA eTIMS → **VSCU**. Enter the VSCU address (`http://<pc running VSCU>:8088`), then press **Initialise device**.

## Options

| Option | Default | What it does |
|---|---|---|
| `--port 9101` | 9101 | The port the bridge listens on (`PPB_PORT`). |
| `--origin <comma-separated list>` | `https://pos.pentarchsystemssolutions.co.ke`, `http://localhost:4173`, `http://localhost:5173` | The sites allowed to use the bridge (`PPB_ORIGINS`). |

Health check: open `http://127.0.0.1:9101/health` in a browser.
