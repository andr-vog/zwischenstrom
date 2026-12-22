# Ortinga Drive — Android Auto Companion App

Native Kotlin Android-Auto-App (`androidx.car.app`, Kategorie `NAVIGATION`) als Begleiter für deine selbst gehostete **Ortinga Drive** Instanz:

- **Dynamische EV-Ladeplanung direkt im Auto-Display:** Liest Live-GPS + BLE-OBD2 (z. B. WiCAN Pro / OBDLink CX) oder Server-Telemetrie und plant Ladestopps automatisch über `POST /api/active-route/replan` um, wenn der Live-SoC deutlich vom Plan abweicht.
- **Live-Lade-Assistent:** Zeigt während des Ladens Fortschritt, Restzeit (inkl. Ladekurven-Taper) und ein Android-Auto-Alert-Banner, sobald genug geladen ist.
- **Optionales CGM-HUD (AAPS / xDrip+ / GlucoDataHandler / Nightscout):** Dauerhaftes Blutzucker-HUD direkt auf der `NavigationTemplate`-Zeichenfläche (läuft parallel zu Musik/Radio im Coolwalk-Split-Screen) + Hypo-Banner + optionaler Bolus-Wizard (direkte Insulin-Abgabe ist standardmäßig **aus**).
- **Experimenteller Cockpit-/HUD-Sync:** Speist Infos über `NavigationManager.updateTrip()` in den Kombiinstrument-/HUD-Kanal ein (am Auto-Screen jederzeit umschaltbar).

> **⚠️ Medizinischer Hinweis:** Die optionalen CGM-/AAPS-Funktionen sind ein nicht-zertifiziertes Open-Source-DIY-Projekt ohne Gewährleistung. Nutzung vollständig auf eigene Verantwortung (siehe [`../LICENSE`](../LICENSE)).

---

## 1. Am PC mit Google Desktop Head Unit (DHU) testen

1. Ordner `android/` in **Android Studio** öffnen und Gradle syncen.
2. Im SDK Manager **Android Auto Desktop Head Unit Emulator** installieren.
3. App auf dein Android-Handy deployen (`Run 'app'`).
4. Am Handy in **Android Auto → Einstellungen → Version** 10× tippen (Entwicklermodus) → 3-Punkte-Menü → **Head Unit Server starten**.
5. Im Terminal auf dem PC:
   ```bash
   adb forward tcp:5277 tcp:5277
   desktop-head-unit
   ```

---

## 2. Auf dein eigenes Handy bringen (Google Play Internal Testing)

Da Android Auto Navigations-Apps nur akzeptiert, wenn sie über Google Play installiert wurden:

1. In `android/app/build.gradle.kts` eine eigene `applicationId` setzen (falls du ein eigenes Play-Console-Projekt anlegst).
2. In Android Studio: **Build → Generate Signed App Bundle (`.aab`)** (oder per GitHub Actions mit deinen eigenen Keystore-Secrets).
3. In der **Google Play Console** unter **Testen → Interner Test** die `.aab` hochladen und dich selbst als Tester eintragen (bleibt privat, muss nicht öffentlich erscheinen).
4. Über den Play-Store-Einladungslink installieren → **Ortinga Drive** erscheint dauerhaft in Android Auto.

---

## 3. Verbindung zu deiner Ortinga-Drive-Instanz

In der Handy-App unter **Einstellungen** eintragen:

- **Backend URL:** z. B. `https://drive.example.com`
- **API-Token** (wenn auf dem Server `API_TOKEN` gesetzt ist)
- Optional **Cloudflare Access Service Token** (`Client ID` + `Client Secret`), falls deine Instanz hinter Cloudflare Zero Trust Access liegt.
