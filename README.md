# ⚡ Ortinga Drive

Ein kostenloser, datenschutzfreundlicher **Open-Source-EV-Routenplaner zum Selbst-Hosten** — mit echtem Physikmodell, Live-Wetter & Höhenprofil, dynamischer Ladeplanung, Live-Lade-Assistent, Ladekarten-Optimierung, OBD2/WiCAN-Telemetrie und optionaler **Android-Auto-App**.

> **Self-Host First (Single-User):** Jede Instanz gehört genau dir. Alle API-Keys, Favoriten, Fahrtenbücher und Fahrzeugdaten bleiben in deinem eigenen Cloudflare-Account (Free Tier) oder auf deinem eigenen Docker-/NAS-Server.

---

## Features

- **Echtes EV-Physikmodell:** Luftwiderstand (inkl. Luftdichte nach Temperatur & Höhe + Gegen-/Rückenwindvektor), Rollwiderstand, Höhenprofil inkl. Rekuperation, Wärmepumpen-COP im Winter, Batterie-Vorkonditionierung und Fahrradträger-Modus.
- **Erweiterbarer EV-Fahrzeugkatalog (26+ Modelle):** VW ID.3/ID.4/ID.7, Škoda Enyaq/Elroq, Cupra Born, Tesla Model 3/Y (LFP & NMC), Hyundai IONIQ 5/6 & Kona, Kia EV6/EV3, BMW i4/iX1, Audi Q4 e-tron, Mercedes EQA, Renault Scenic/R5, Volvo EX30, Polestar 2, BYD Dolphin/Seal, MG4, Peugeot e-208, Dacia Spring — plus eigene Fahrzeuge & bearbeitbare DC-Ladekurven.
- **Dynamische Ladeplanung & Live-Lade-Assistent:** Passt Ladestopps unterwegs im Hintergrund an, wenn Live-SoC (OBD2/WiCAN/Home Assistant/EVCC) oder Route vom Plan abweichen; warnt bei voll belegten Ladeparks mit 1-Tap-Alternative und zeigt beim Laden Live-Restzeit sowie „Genug geladen“-Signal.
- **Lernendes Verbrauchsmodell:** Kalibriert dein Fahrzeug automatisch anhand echter Fahrten (inkl. Temperaturbereiche < 5 °C, 5–20 °C, > 20 °C und Segment-Regression).
- **Sofort lauffähig ohne API-Key:** OSRM + Open-Meteo (Wetter & Höhenprofil) + OpenStreetMap Overpass funktionieren direkt ohne Registrierung.
- **Optionale Live-APIs (Free Tier):**
  - **TomTom Free Tier** (2.500 Req/Tag gratis) → Live-Verkehr & Live-Ladestations-Belegung („3/4 frei“).
  - **E-Control Österreich** (gratis) → Gesetzliche Ad-hoc-Livepreise & Live-Status an österreichischen Ladern.
  - **OpenChargeMap** (gratis) → Zusätzliche europäische Lader-Abdeckung.
- **Navigation-Export & PWA:** 1-Klick-Übergabe inkl. aller Ladestopps an **Google Maps**, **Apple Maps** oder **GPX**, sowie installierbare Smartphone-PWA.
- **Native Android-Auto-App (`android/`):** Direkt im Auto-Display mit Live-OBD2 (BLE WiCAN Pro / OBDLink CX), dynamischer Umplanung, Live-Lade-Assistent und optionalem **AAPS / Nightscout CGM-HUD**.

---

## 1. Lokal starten

```bash
npm install
cp .env.example .env   # optional — läuft auch komplett ohne .env
npm run dev
```

Danach `http://localhost:5173` öffnen.

CI-Prüfungen lokal ausführen:

```bash
npm run typecheck && npm run lint && npm run format:check
npm run test:coverage   # Unit- & Architekturtests inkl. Coverage-Ratchet
npm run bench           # Optimizer-Benchmark (Kurz-, Mittel-, Langstrecke)
```

---

## 2. Selbst-Hosten auf Cloudflare Workers (kostenloses Free Tier)

1. Vorlage kopieren und eigenen Worker-Namen (sowie optional Custom Domain) eintragen:
   ```bash
   cp wrangler.example.jsonc wrangler.jsonc
   ```
2. Optional ein Cloudflare KV-Namespace für Profil-Sync, Kalibrierung, Fahrtenbuch & Android-Auto-Übergabe anlegen:
   ```bash
   npx wrangler login
   npx wrangler kv namespace create TELEMETRY_KV
   ```
   Die zurückgegebene `id` in `wrangler.jsonc` unter `kv_namespaces` eintragen.
3. Bauen & deployen:
   ```bash
   npm run deploy:cf
   ```
4. **API-Keys & Zugangsschutz als Cloudflare Secrets setzen** (niemals ins Git committen!):
   ```bash
   npx wrangler secret put API_TOKEN        # Empfohlen, falls ohne Cloudflare Access öffentlich erreichbar
   npx wrangler secret put TOMTOM_API_KEY   # Optional: Live-Verkehr & Belegung
   npx wrangler secret put ECONTROL_API_KEY # Optional (AT): E-Control Ad-hoc-Preise
   npx wrangler secret put WEBHOOK_SECRET   # Optional: Schutz für /api/telemetry/push
   ```

> **Tipp:** Schütze deine Custom Domain zusätzlich kostenlos über **Cloudflare Zero Trust → Access** (E-Mail-OTP / Passkey). Dann brauchst du für dich selbst nicht einmal ein separates Passwort.

---

## 3. Selbst-Hosten mit Docker / Portainer / Synology NAS

Die `docker-compose.yml` nutzt ein persistentes Docker-Volume (`ortinga_data:/data`, Datei-KV via `DATA_DIR=/data`), sodass Profile, Kalibrierung, Fahrtenbuch und Telemetrie Container-Neustarts überleben.

```bash
cp .env.example .env
# .env bei Bedarf mit API_TOKEN / TOMTOM_API_KEY / HA_URL / EVCC_URL ausfüllen
docker compose up -d --build
```

Danach erreichbar unter `http://<server-ip>:8787` (für PWA & GPS auf dem Smartphone über Reverse Proxy oder Cloudflare Tunnel mit HTTPS ausliefern).

---

## Sicherheit & Umgebungsvariablen

Alle Variablen sind in [`.env.example`](.env.example) dokumentiert. Ohne `API_TOKEN` ist die API offen — das ist im lokalen Heimnetz oder hinter Cloudflare Access in Ordnung. **Sobald der Server öffentlich im Internet erreichbar ist, setze zwingend `API_TOKEN` (und `WEBHOOK_SECRET` für Telemetrie-Push).**

| Variable | Wirkung |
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

## Neues E-Auto zum Katalog beitragen

Der Fahrzeugkatalog liegt als sauber typisierte Liste in [`shared/vehicleCatalog.ts`](shared/vehicleCatalog.ts).

1. Neues Modell mit realistischen Werten (Netto-kWh, Zellchemie `LFP`/`NMC`, `cd`, `frontalAreaM2`, `curbWeightKg`, `referenceConsumption110Kwh100`, `chargingCurve`) ergänzen.
2. `npm test` ausführen — `tests/vehicleCatalog.test.ts` validiert automatisch Physik-Plausibilität, Ladekurven-Sortierung und 10→80 %-Ladezeit.
3. Pull Request öffnen!

---

## ⚠️ Wichtiger Hinweis (Straßenverkehr & optionale CGM-/AAPS-Funktionen)

- **Straßenverkehr:** Bediene Einstellungen, Neuplanungen und Auswertungen ausschließlich im Stand. Alle Verbrauchs-, Reichweiten- und Ankunfts-SoC-Werte sind Modellrechnungen ohne Gewähr — prüfe auf langen Etappen immer die tatsächliche Reichweite im Fahrzeug.
- **Medizinischer Haftungsausschluss (Android-Auto-CGM / Bolus-Wizard):** Die optionale CGM-Anzeige (AAPS / xDrip+ / Nightscout) und der experimentelle Bolus-Wizard in `android/` sind ein **reines Open-Source-Community-/DIY-Werkzeug** und **kein zertifiziertes Medizinprodukt**. Die direkte Insulin-Abgabe ist standardmäßig **deaktiviert** (explizites Opt-in mit Sicherheits-Sperren). Therapie- und Dosierungsentscheidungen dürfen niemals blind auf Basis dieser Software getroffen werden. **Nutzung vollständig auf eigene Verantwortung** (siehe [`LICENSE`](LICENSE)).

---

## Lizenz

GNU Affero General Public License v3.0 (**AGPL-3.0**) — siehe [`LICENSE`](LICENSE).
