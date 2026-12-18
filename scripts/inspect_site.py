#!/usr/bin/env python3
"""Compact analyzer for https://off.energy.mk.ua/ schedule structure and API.

Run:
    python scripts/inspect_site.py
    python scripts/inspect_site.py --json
"""

from collections import Counter, defaultdict
import json
import re
import sys
import urllib.request

BASE_URL = "https://off.energy.mk.ua"
KNOWN_TYPES = {"OFF", "SURE_OFF", "PROBABLY_OFF", "POSSIBLE_OUTAGE", "ENABLE"}
USER_AGENT = "energy-widget-inspector/1.0"


def fetch_text(path_or_url: str, timeout: int = 15) -> str:
    url = path_or_url if path_or_url.startswith("http") else BASE_URL + path_or_url
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read().decode("utf-8", errors="replace")


def fetch_json(path_or_url: str):
    return json.loads(fetch_text(path_or_url))


def extract_local_assets(html: str) -> tuple[list[str], list[str]]:
    scripts = [
        s for s in re.findall(r'<script[^>]+src=["\']([^"\']+)["\']', html)
        if s.startswith("/") or s.startswith(BASE_URL)
    ]
    styles = [
        s for s in re.findall(r'<link[^>]+href=["\']([^"\']+\.css[^"\']*)["\']', html)
        if s.startswith("/") or s.startswith(BASE_URL)
    ]
    return scripts, styles


def parse_css_vars(css: str) -> dict[str, str]:
    return dict(re.findall(r"(--schedule-[a-z0-9-]+)\s*:\s*([^;]+);", css))


def parse_clock_statuses(js: str) -> dict[str, dict[str, str]]:
    block = re.search(r"CLOCK_STATUSES\s*=\s*\{(.*?)\};", js, re.S)
    if not block:
        return {}
    out = {}
    pattern = re.compile(
        r"([A-Z_]+)\s*:\s*\{\s*color\s*:\s*['\"]([^'\"]+)['\"]\s*,\s*label\s*:\s*['\"]([^'\"]+)['\"]\s*\}"
    )
    for code, color, label in pattern.findall(block.group(1)):
        out[code] = {"color": color, "label": label}
    return out


def parse_app_js(js: str) -> dict:
    endpoints = sorted(set(re.findall(r"['\"`](/api/[^'\"`]+)['\"`]", js)))
    priority_match = re.search(r"initTable\s*\([^)]*\)\s*\{(.*?)let result", js, re.S)
    priority_rule = None
    if priority_match:
        cond = re.search(r"if\s*\((.*?)\)\s*\{", priority_match.group(1), re.S)
        if cond:
            priority_rule = " ".join(cond.group(1).split())
    return {"endpoints": endpoints, "priority_rule": priority_rule}


def analyze_active_schedule(data: list) -> dict:
    days = []
    type_counts: Counter = Counter()
    collision_pairs: Counter = Counter()

    for item in data:
        series = item.get("series") or []
        by_qs = defaultdict(list)
        for s in series:
            t = str(s.get("type"))
            type_counts[t] += 1
            by_qs[(s.get("outage_queue_id"), s.get("time_series_id"))].append(t)
        day_collisions = 0
        for types in by_qs.values():
            if len(types) > 1:
                day_collisions += 1
                collision_pairs[tuple(sorted(set(types)))] += 1
        days.append({
            "id": item.get("id"),
            "from": item.get("from"),
            "to": item.get("to"),
            "series_count": len(series),
            "collisions": day_collisions,
        })

    unknown_types = sorted(t for t in type_counts if t not in KNOWN_TYPES)
    return {
        "days": days,
        "type_counts": dict(type_counts.most_common()),
        "collision_pairs": {"+".join(k): v for k, v in collision_pairs.most_common()},
        "unknown_types": unknown_types,
    }


def collect_report() -> dict:
    html = fetch_text("/")
    scripts, styles = extract_local_assets(html)

    css_vars: dict[str, str] = {}
    for st in styles:
        css_vars.update(parse_css_vars(fetch_text(st)))

    clock_statuses: dict[str, dict[str, str]] = {}
    app_info: dict = {"endpoints": [], "priority_rule": None}
    for sc in scripts:
        js = fetch_text(sc)
        if "CLOCK_STATUSES" in js:
            clock_statuses.update(parse_clock_statuses(js))
        if "loadActiveSchedule" in js:
            app_info = parse_app_js(js)

    active_raw = fetch_json("/api/v2/schedule/active")
    schedule_info = analyze_active_schedule(active_raw if isinstance(active_raw, list) else [])

    queues = fetch_json("/api/outage-queue/by-type/3")
    gpv_queues = [{"id": q.get("id"), "name": q.get("name")} for q in queues] if isinstance(queues, list) else []

    unknown_clock = sorted(k for k in clock_statuses if k not in KNOWN_TYPES)

    return {
        "site": BASE_URL,
        "assets": {"scripts": scripts, "styles": styles},
        "endpoints": app_info["endpoints"],
        "priority_rule": app_info["priority_rule"],
        "css_vars": css_vars,
        "clock_statuses": clock_statuses,
        "gpv_queues_count": len(gpv_queues),
        "schedule": schedule_info,
        "unknown_types": sorted(set(schedule_info["unknown_types"]) | set(unknown_clock)),
    }


def print_report(rep: dict) -> None:
    print(f"=== {rep['site']} ===")
    print("Assets JS:", ", ".join(rep["assets"]["scripts"]))
    print("Assets CSS:", ", ".join(rep["assets"]["styles"]))
    print("API endpoints:", ", ".join(rep["endpoints"]))
    print("Priority rule (app.js):", rep["priority_rule"])
    print("\nStatuses (CLOCK_STATUSES + CSS):")
    for code, info in rep["clock_statuses"].items():
        var_match = re.search(r"var\((--[^)]+)\)", info["color"])
        hex_col = rep["css_vars"].get(var_match.group(1), info["color"]) if var_match else info["color"]
        marker = " [NEW!]" if code not in KNOWN_TYPES else ""
        print(f"  {code:<16} {hex_col:<10} {info['label']}{marker}")

    sched = rep["schedule"]
    print(f"\nActive schedules ({len(sched['days'])} day(s)), GPV queues: {rep['gpv_queues_count']}")
    for d in sched["days"]:
        print(f"  id={d['id']}  {d['from']} .. {d['to']}  series={d['series_count']}  collisions={d['collisions']}")
    print("Live series[].type counts:", sched["type_counts"])
    if sched["collision_pairs"]:
        print("Live collision pairs:", sched["collision_pairs"])
    if rep["unknown_types"]:
        print("WARNING: Unknown types not handled in KNOWN_TYPES:", rep["unknown_types"])
    else:
        print("Status check: OK (all live/clock types are in KNOWN_TYPES)")


def main() -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    rep = collect_report()
    if "--json" in sys.argv[1:]:
        print(json.dumps(rep, ensure_ascii=False, indent=2))
    else:
        print_report(rep)
    return 2 if rep["unknown_types"] else 0


if __name__ == "__main__":
    raise SystemExit(main())
