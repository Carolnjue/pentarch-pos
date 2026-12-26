# Pentarch Local Bridge

*By Pentarch Systems*

The Local Bridge is a small helper for the till computer. Pentarch POS needs it for two things a web browser cannot reach on its own:

- **Network receipt printers**: printers on the shop network (cable or Wi-Fi) that print on port 9100, such as Xprinter, Epson TM-T20 Ethernet and Rongta.
- **KRA VSCU**: KRA's program running on a computer in the shop.

You do **not** need the bridge if your receipt printer is plugged in by USB, or if KRA eTIMS uses the online SCU (OSCU).

The bridge runs in the background. It has no window and no icon, and it starts every time the computer starts.

---

## For shop staff

### Install on Windows (about 3 minutes)

1. Copy the whole `local-bridge` folder to the till computer. A USB stick works, or a download from Pentarch.
2. Open the folder, then the `windows` folder.
3. Double-click **`install.bat`**.
4. When Windows asks *"Do you want to allow this app to make changes?"*, choose **Yes**.
5. Wait until you see **DONE** in green, then press any key to close the window.

If Node.js is missing, the installer installs it first. This step needs the internet.

### Connect the printer in Pentarch POS

1. Find the printer's IP address. Most network printers print it if you hold the **FEED** button while switching the printer on. It looks like `192.168.1.50`.
2. In Pentarch POS, go to **Settings → Printing → Printer connection → Network**.
3. Enter the IP address. Leave the port at **9100**.
4. Press **Save and print test**. A test page should come out.

### Is it working?

Double-click **Pentarch Bridge status** on the desktop. Your browser should show a short line starting with `{"ok":true`.

| What you see | What to do |
|---|---|
| `{"ok":true …}` | The bridge is working. If nothing prints, check the printer's IP address and that the printer is switched on and connected to the shop network. |
| "This site can't be reached" | Restart the computer. If you still see it, run `install.bat` again. |
| "Pentarch Local Bridge is not running on this computer" in Pentarch POS | Same as above: restart, then run `install.bat` again if needed. |

### Remove it

Double-click **`windows\uninstall.bat`** and choose **Yes**.

---

## For technicians

| | Windows | Linux |
|---|---|---|
| Installer | `windows\install.bat`, which calls `install.ps1` | `sudo bash linux/install-linux.sh` |
| Runs as | Scheduled Task **Pentarch Local Bridge** as SYSTEM: starts at boot, restarts every minute if it stops, no time limit | systemd `pentarch-bridge.service` (`DynamicUser`, `Restart=always`) |
| Files | `%ProgramData%\Pentarch\LocalBridge\` (`bridge.mjs`, `run-bridge.cmd`, `bridge.log`) | `/opt/pentarch/local-bridge/bridge.mjs` |
| Log | `bridge.log` in the folder above | `journalctl -u pentarch-bridge` |
| Needs | Node.js 18+ (installed with `winget` if missing) | Node.js 18+ |

Options for `install.ps1`:
- `-Port 9101`
- `-Origins "https://…,https://…"`

On Linux, set `PPB_PORT` and `PPB_ORIGINS` in the service file.

### Security

- **Local only.** The bridge listens on `127.0.0.1`, so other computers cannot connect to it, and Windows shows no firewall prompt.
- **Private targets only.** It forwards only to private network addresses: `10.x`, `172.16–31.x`, `192.168.x`, `169.254.x` and `localhost`. Public addresses are refused.
- **Pentarch POS sites only.** It answers only pages from the Pentarch POS sites:
  - `pentarchsystemssolutions.co.ke`, including `pos.` and `www.`
  - `pentarchcommunications.com`
  - `localhost:4173` and `localhost:5173` (development)

  Change this list with `--origin`.

### Endpoints

| Method | Path | |
|---|---|---|
| GET | `/health` | `{ok, name, version}` |
| POST | `/print?host=192.168.1.50&port=9100` | The body is raw ESC/POS bytes. They are sent to the printer, then the connection closes. |
| POST | `/vscu?target=http://192.168.1.20:8088&path=trnsSales/saveSales` | The body is JSON. It is forwarded to the VSCU, and VSCU's answer is returned. |

### Set up VSCU in Pentarch POS

Go to **Settings → KRA eTIMS → VSCU**. Enter the VSCU address (`http://<computer running VSCU>:8088`), then press **Initialise device**. Pentarch POS is connected to KRA's **sandbox** until KRA certifies it.
