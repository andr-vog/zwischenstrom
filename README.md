# ⚡ Ortinga Drive

[![CI](https://github.com/punkueberfall/ortinga-drive/actions/workflows/ci.yml/badge.svg)](https://github.com/punkueberfall/ortinga-drive/actions/workflows/ci.yml)
[![License: AGPL v3](https://img.shields.io/badge/License-AGPL_v3-blue.svg)](LICENSE)
[![Self-Hosted](https://img.shields.io/badge/Self--Hosted-Cloudflare%20%7C%20Docker-10b981.svg)](#-quick-start--self-hosting)

**Free, privacy-first, open-source self-hosted EV route planner** — built with a real-world EV physics engine, live weather & elevation profiling, dynamic in-drive charging stop replanning, live charging assistant, charging-card cost comparison, live OBD2/WiCAN/Home Assistant/EVCC telemetry, and an optional native **Android Auto** companion app.

> **English summary below** · [Zur deutschen Anleitung springen](#-deutsch--funktionen--self-hosting)

---

## Screenshots

![Ortinga Drive — Route overview with smart charging stops, alternative comparison, live weather and arrival SoC range](docs/screenshots/route-overview.png)

| Physics, Elevation & Live Weather | Built-in EV Catalog (31 Models / 16 Brands) |
| :---: | :---: |
| ![Elevation, SoC profile, Open-Meteo weather and physics energy breakdown](docs/screenshots/physics-weather.png) | ![Searchable 31-model European EV catalog across 16 brands](docs/screenshots/vehicle-catalog.png) |

---

## Why Ortinga Drive?

- **100% Self-Hosted & Free:** Runs on Cloudflare Workers Free Tier or a single Docker Compose container — no subscriptions, no tracking, your vehicle telemetry & favorites stay on your own server.
- **Physics-Based Consumption Model:** Models aerodynamic drag (air density by temperature & altitude + real headwind/tailwind vector), rolling resistance, elevation gain & regen, heat-pump COP in winter, battery preconditioning, and bike-rack drag.
- **31+ European EVs Out of the Box:** Searchable catalog across 16 brands (VW, Škoda, Cupra, Tesla, Hyundai, Kia, BMW, Audi, Mercedes-Benz, Renault, Volvo, Polestar, BYD, MG, Peugeot, Dacia) with realistic LFP/NMC DC charging curves + custom vehicle editor.
- **Dynamic Charging Replanning & Live Charging Assistant:** Monitors live GPS + SoC (BLE WiCAN Pro / OBD2 / Home Assistant / EVCC) and automatically adapts charging stops on the fly when consumption drifts, suggests 1-tap alternatives if a station is full, and displays live time-to-continue while charging.
- **Self-Calibrating Consumption:** Learns your real-world efficiency from recorded drives across temperature bands (`< 5 °C`, `5–20 °C`, `> 20 °C`) and segment-level drag/rolling/HVAC regression.
- **Zero-Key Default + Optional Free Live APIs:** Works immediately with OSRM + Open-Meteo + OpenStreetMap Overpass. Optionally add free API keys for **TomTom** (live traffic & live stall availability), **E-Control Austria** (official ad-hoc prices), or **OpenChargeMap**.
- **Export & Android Auto:** 1-click handoff to Google Maps, Apple Maps, GPX, installable PWA, plus a native Kotlin **Android Auto** app (`android/`) with live BLE OBD2, dynamic replanning, and optional AAPS/Nightscout CGM HUD.

---

## Quick Start & Self-Hosting

### Option A — Local Development

```bash
git clone https://github.com/punkueberfall/ortinga-drive.git
cd ortinga-drive
npm install
cp .env.example .env   # optional — works out of the box without any keys
npm run dev
```

Open `http://localhost:5173`.

### Option B — Docker Compose / Portainer / NAS (with persistent storage)

```bash
cp .env.example .env
# Optionally set API_TOKEN, TOMTOM_API_KEY, HA_URL, EVCC_URL in .env
docker compose up -d --build
```

Available on `http://<your-host>:8787` (profiles, calibration, trip logs, active routes, and telemetry persist via `DATA_DIR=/data` on the `ortinga_data` Docker volume). Put behind HTTPS (reverse proxy / Cloudflare Tunnel) for mobile PWA & GPS.

### Option C — Cloudflare Workers (Free Tier)

```bash
cp wrangler.example.jsonc wrangler.jsonc
npx wrangler login
npx wrangler kv namespace create TELEMETRY_KV
# Paste the returned KV namespace id into wrangler.jsonc
npm run deploy:cf
```

Set secrets via Wrangler (never commit keys to Git):

```bash
npx wrangler secret put API_TOKEN        # Strongly recommended if publicly reachable
npx wrangler secret put TOMTOM_API_KEY   # Optional: live traffic & live stall availability
npx wrangler secret put ECONTROL_API_KEY # Optional (Austria): official live ad-hoc prices
npx wrangler secret put WEBHOOK_SECRET   # Optional: protects POST /api/telemetry/push
```

> **Tip:** Put your custom domain behind **Cloudflare Zero Trust Access** (free for up to 50 users) for zero-password login with email OTP / Passkey.

---

## 🇩🇪 Deutsch — Funktionen & Self-Hosting

Ein kostenloser, datenschutzfreundlicher **Open-Source-EV-Routenplaner zum Selbst-Hosten** — mit echtem Physikmodell, Live-Wetter & Höhenprofil, dynamischer Ladeplanung, Live-Lade-Assistent, Ladekarten-Vergleich, OBD2/WiCAN-Telemetrie und optionaler **Android-Auto-App**.

> **Self-Host First (Single-User):** Jede Instanz gehört genau dir. Alle API-Keys, Favoriten, Fahrtenbücher und Fahrzeugdaten bleiben in deinem eigenen Cloudflare-Account (Free Tier) oder auf deinem eigenen Docker-/NAS-Server.

### Highlights

- **Echtes EV-Physikmodell:** Luftwiderstand (inkl. Luftdichte nach Temperatur & Höhe + Gegen-/Rückenwindvektor), Rollwiderstand, Höhenprofil inkl. Rekuperation, Wärmepumpen-COP im Winter, Batterie-Vorkonditionierung und Fahrradträger-Modus.
- **Erweiterbarer EV-Fahrzeugkatalog (31 Modelle / 16 Marken):** VW ID.3/ID.4/ID.7, Škoda Enyaq/Elroq, Cupra Born, Tesla Model 3/Y (LFP & NMC), Hyundai IONIQ 5/6 & Kona, Kia EV6/EV3, BMW i4/iX1, Audi Q4 e-tron, Mercedes EQA, Renault Scenic/R5, Volvo EX30, Polestar 2, BYD Dolphin/Seal, MG4, Peugeot e-208, Dacia Spring — plus eigene Fahrzeuge & bearbeitbare DC-Ladekurven.
- **Dynamische Ladeplanung & Live-Lade-Assistent:** Passt Ladestopps unterwegs im Hintergrund an, wenn Live-SoC (OBD2/WiCAN/Home Assistant/EVCC) oder Route vom Plan abweichen; warnt bei voll belegten Ladeparks mit 1-Tap-Alternative und zeigt beim Laden Live-Restzeit sowie „Genug geladen“-Signal.
- **Lernendes Verbrauchsmodell:** Kalibriert dein Fahrzeug automatisch anhand echter Fahrten (inkl. Temperaturbereiche < 5 °C, 5–20 °C, > 20 °C und Segment-Regression).
- **Sofort lauffähig ohne API-Key:** OSRM + Open-Meteo (Wetter & Höhenprofil) + OpenStreetMap Overpass funktionieren direkt ohne Registrierung.
- **Native Android-Auto-App (`android/`):** Direkt im Auto-Display mit Live-OBD2 (BLE WiCAN Pro / OBDLink CX), dynamischer Umplanung, Live-Lade-Assistent und optionalem **AAPS / Nightscout CGM-HUD** (siehe [`android/README.md`](android/README.md)).

### CI-Checks lokal ausführen

```bash
npm run typecheck && npm run lint && npm run format:check
npm run test:coverage   # Unit- & Architekturtests inkl. Coverage-Ratchet
npm run bench           # Optimizer-Benchmark (Kurz-, Mittel-, Langstrecke)
```

---

## Sicherheit & Umgebungsvariablen / Security & Environment

Alle Variablen sind in [`.env.example`](.env.example) dokumentiert. Ohne `API_TOKEN` ist die API offen — das ist im lokalen Heimnetz oder hinter Cloudflare Access in Ordnung. **Sobald der Server öffentlich im Internet erreichbar ist, setze zwingend `API_TOKEN` (und `WEBHOOK_SECRET` für Telemetrie-Push).**

| Variable | Wirkung / Purpose |
| --- | --- |
| `API_TOKEN` | Alle `/api/*`-Routen außer `/api/health` und `/api/telemetry/push` verlangen `Authorization: Bearer <Token>`. |
| `WEBHOOK_SECRET` | Secret für `POST /api/telemetry/push` über Header `X-Webhook-Secret` (alternativ gilt `API_TOKEN`). |
| `ALLOWED_ORIGINS` | Kommagetrennte erlaubte CORS-Origins (leer = nur Same-Origin). |
| `DATA_DIR` | Node/Docker: Ordner für den persistenten JSON-KV-Speicher (z. B. `/data`). |
| `TOMTOM_API_KEY` | Optional: Kostenloser TomTom Developer Key (Live-Verkehr & Live-Säulenbelegung). |
| `ECONTROL_API_KEY` | Optional (Österreich): E-Control Ladestellen-Key (`ECONTROL_REFERER` nutzt sonst automatisch den Request-Origin). |
| `OCM_API_KEY` | Optional: OpenChargeMap API-Key. |
| `HA_URL`, `HA_TOKEN`, `HA_SOC_ENTITY` | Optional: Live-SoC direkt aus Home Assistant. |
| `EVCC_URL` | Optional: Live-SoC aus lokalem EVCC. |
| `ALLOW_CLIENT_TELEMETRY_URLS` | Nur auf `true` setzen, wenn frei im Browser eingegebene HA/EVCC-URLs ohne `API_TOKEN` erlaubt sein sollen (SSRF-Schutz). |

---

## Contributing — Add a New EV Model

The vehicle catalog lives in [`shared/vehicleCatalog.ts`](shared/vehicleCatalog.ts).

1. Add a new model entry with realistic specs (`batteryUsableKwh`, `chemistry`, `cd`, `frontalAreaM2`, `curbWeightKg`, `referenceConsumption110Kwh100`, `chargingCurve`).
2. Run `npm test` — `tests/vehicleCatalog.test.ts` automatically validates physics bounds, monotonic charging curves, and realistic 10→80% charge times.
3. Open a Pull Request!

---

## ⚠️ Disclaimer (Road Safety & Optional CGM / AAPS Module)

- **Road Safety:** Only operate settings, replanning, and trip reviews while parked. All consumption, range, and arrival SoC numbers are physics estimates without guarantee — always verify actual range and charging options in your vehicle.
- **Medical Disclaimer (Android Auto CGM / Bolus Wizard):** The optional CGM display (AAPS / xDrip+ / Nightscout) and experimental Bolus Wizard in `android/` are a **community open-source DIY tool** and **not a certified medical device**. Direct insulin delivery is **disabled by default** (explicit opt-in with safety guards). Never make therapy or dosing decisions blindly based on this software. **Use entirely at your own risk** (see [`LICENSE`](LICENSE)).

---

## License / Lizenz

GNU Affero General Public License v3.0 (**AGPL-3.0**) — see [`LICENSE`](LICENSE).
