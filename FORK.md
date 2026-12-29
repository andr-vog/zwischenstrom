# About this fork

Zwischenstrom is a fork of [Ortinga Drive](https://github.com/punkueberfall/ortinga-drive), adapted for the Škoda Elroq 85 and for running on a small private server. License as in the original: AGPL-3.0.

## Differences to the original

- Charge level per stop: choose for each charging stop how far to charge, for example to 80 or 90 %. Charging time follows the charging curve, and the other stops are planned around it.
- Every stop charges to a standard level, 80 % by default. It can be changed or set to "as needed". The last stop only charges what the arrival level needs.
- The arrival level (20 % by default) can be changed directly in the planned route.
- IONITY, EnBW and Aral pulse are preferred by default. Other networks can be preferred or avoided, and further operators can be added by name.
- Tailored to Germany: German networks, place search, tunnel tolls and quick starts. Notes for Austria and Switzerland no longer appear for trips in southern Germany.
- Live status of the planned stops from [MobiData BW](https://www.mobidata-bw.de/) (OCPDB, licence dl-de/by-2-0), no key needed. Sites that are out of order are replaced, full ones only when they come up soon. Delayed data is marked, TomTom fills in if a key is set.
- When TomTom does not answer (or no key is set), fast chargers along the route come from MobiData BW first, which covers Germany. OpenStreetMap is asked when that returns nothing or leaves a long stretch empty. When the service is slow, a long route can be incomplete at first; the app says so, and planning again loads the rest.
- The self-hosted server records the status of favourite chargers every 15 minutes and shows how busy they usually are at the time of arrival. This does not run on Cloudflare Workers.
- The blood glucose and insulin features of the original are removed, in the web app and in the Android app.
- The battery level of the parked car is taken over when the app is opened. Any automation can push it to `POST /api/telemetry/push`, for example n8n with the official MyŠkoda API. `updatedAt` says when the level was valid; it is used for planning for 45 minutes. A level set by hand, a planned route and a departure more than an hour away stay as they are.
- Route, travel time and traffic can come from Google Maps, see below.
- On motorways the plan uses the preferred speed wherever the limit allows it. The original used lower speeds from the routing service, so consumption came out too low.
- Travel times use the typical traffic at the chosen departure (needs a TomTom key). Instead of a departure, a latest arrival can be given; the plan then says when to leave. On a round trip that is the arrival at the turning point.
- Stays: a waypoint, or the turning point of a round trip, can have a duration and a socket or wallbox to charge at. Traffic and weather behind it are those of the later time.
- Fast charge at a waypoint: choose the network and the level before planning. The charger there becomes a fixed stop, and a stop before it only charges what reaching it needs.
- Pick a charger on the map: zoomed in, every fast charger in view (MobiData BW) can be planned as a stop, not only the few the route search shows.
- Every charging stop names a backup charger that can still be reached with the battery level at that stop. Chargers out of reach are no longer offered.
- Prices and charging cards are hidden by default and then do not influence the choice of chargers. One switch in the options brings them back.
- Škoda Elroq 85 (77 kWh) in the vehicle catalog and as the first vehicle. Its charging curve is taken from the Enyaq 85.
- Overpass queries only go to `overpass-api.de` servers.
- The Docker build uses `--legacy-peer-deps`, because `npm ci` fails otherwise with npm 10.
- GitHub Actions publishes a Docker image; `docker-compose.proxy.yml` runs it behind a reverse proxy.
- Settings have an "Update" tab instead of "Live SoC": it shows the changes since the running version and installs the newest one. The battery level always comes from `POST /api/telemetry/push`; Home Assistant and EVCC can no longer be chosen in the web app.
- Home Assistant and EVCC addresses sent by the client are only used when the server allows them.

## Google Maps routing

With `GOOGLE_MAPS_API_KEY` in the `.env` of the server, route, travel time and traffic come from the Google Routes API. Without it, or when Google does not answer, TomTom and OSRM stand in and the plan says so.

- Google Cloud: a project with billing, the "Routes API" enabled, and an API key restricted to that API.
- Cost: requests with traffic are billed as "Compute Routes Pro", 5,000 free a month, then 10 USD per 1,000. The server sends at most 150 a day (`GOOGLE_ROUTES_DAILY_LIMIT`).
- The map stays OpenStreetMap. The EEA terms of Google Maps Platform allow that for billing accounts in the EEA, except for the route description and steps, which are not requested. Outside the EEA the terms forbid it.
- Google gives no speed limits, so they are looked up in OSRM along the line of Google's route.
- The compose file passes the key on. A server set up before this needs the new `docker-compose.proxy.yml`.

## Updating the server from the app

Needs `docker-compose.proxy.yml` as the compose file in `/opt/zwischenstrom`, systemd and `API_TOKEN`. Set up once on the server:

    curl -fsSLO https://raw.githubusercontent.com/andr-vog/zwischenstrom/main/deploy/zwischenstrom-update
    sudo bash zwischenstrom-update install

This installs the newest version and from then on waits for the button in the app.

- The app has no access to Docker or to the host. The button creates an empty file in the data folder; systemd then starts `/usr/local/sbin/zwischenstrom-update`. The script reads nothing the app wrote. Whoever gets into the app can at most install the newest published version.
- The script takes the newest image, pins its commit as `ZWISCHENSTROM_TAG` in `.env` and restarts only this service. If the new version does not answer within about a minute, the previous one is started again.
- It changes neither the compose file nor itself. When one of them changes, it has to be replaced by hand; for the script, run the two commands again.
- Log: `journalctl -u zwischenstrom-update`. Old images stay on the disk.
- Remove: `sudo systemctl disable --now zwischenstrom-update.path`, then delete `/etc/systemd/system/zwischenstrom-update.*`, `/usr/local/sbin/zwischenstrom-update` and `data/update`.

## Planned

- Watch a planned route and notify when traffic, weather or battery level change it
- Ad-hoc prices from MobiData BW

## Rules for changes

- Tests come first; `npm run typecheck`, `npm run lint`, `npm run format:check` and `npm test` have to pass.
- One topic per pull request, with a short English title.
- No real addresses, vehicle identification numbers, tokens or server names in code, tests or descriptions. They belong into environment variables on the server.
- Stay close to the original, so that updates can be merged. Internal names such as the Kotlin package and storage keys keep the old name for that reason.
- GitHub Actions are pinned by commit SHA.

AI tools are used in the development of this fork.

## Merging updates of the original

    git remote add upstream https://github.com/punkueberfall/ortinga-drive.git
    git fetch upstream
    git merge upstream/main
