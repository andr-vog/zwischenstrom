import json, math, time, urllib.parse, urllib.request

BOX = "47.2,5.8,55.1,15.1"
QUERY = "[out:json][timeout:60];(" + "".join(
    f'nwr["{k}"~"serways",i]({BOX});' for k in ("brand", "name", "operator")) + ");out center;"

data = None
for attempt in range(3):
    for host in ("overpass-api.de", "lz4.overpass-api.de"):
        try:
            req = urllib.request.Request(f"https://{host}/api/interpreter",
                urllib.parse.urlencode({"data": QUERY}).encode(), {"User-Agent": "Zwischenstrom/1.0"})
            data = json.load(urllib.request.urlopen(req, timeout=90))
            if data.get("elements") and not data.get("remark"):
                break
            print("incomplete", data.get("remark"))
            data = None
        except Exception as e:
            print(host, e)
    if data:
        break
    time.sleep(30)
if not data:
    raise SystemExit("Overpass did not answer")

osm = [(e.get("lat") or e["center"]["lat"], e.get("lon") or e["center"]["lon"]) for e in data["elements"]]

def metres(a, b):
    return math.hypot((a[0] - b[0]) * 111320, (a[1] - b[1]) * 111320 * math.cos(math.radians(a[0])))

official = json.load(open(".github/osm-check/serways.json", encoding="utf-8"))
near = [(n, min(metres((la, lo), o) for o in osm)) for n, la, lo in official]
missing = [f"{n} ({d:.0f} m)" for n, d in near if d > 400]
extra = sum(1 for o in osm if all(metres(o, (la, lo)) > 400 for _, la, lo in official))
print(f"::notice title=sum::official={len(official)} osm_elements={len(osm)} found={len(official) - len(missing)} missing={len(missing)} osm_elsewhere={extra}")
for i in range(0, min(len(missing), 270), 30):
    print(f"::notice title=missing{i}::" + "; ".join(missing[i:i + 30]))
