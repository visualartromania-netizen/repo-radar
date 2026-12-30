"""Pregătește scrierea în Sheet: compară exportul .xlsx cu data/latest.json.

    python3 -I plan_sheet.py lista.xlsx latest.json plan.json import.csv

Nu scrie nimic în Sheet. Se oprește cu eroare dacă datele sunt vechi sau dacă ar dispărea rânduri.
"""
import csv
import json
import sys
from datetime import datetime, timezone

import openpyxl

MAIN, DATA, LOG = "Skill-uri și repo-uri", "Date zilnice", "Jurnal"
DATA_COLS = ["key", "status", "stars", "g7", "g30", "hype", "pushed", "license",
             "release", "releaseDate", "risk", "riskText", "riskUrl", "checked"]
TEXT_COLS = {"license", "release", "riskText"}
HEAD = ["Link", "Status", "Stele", "Creștere 7 zile", "Creștere 30 zile", "Hype", "Ultimul commit", "Licență",
        "Ultima versiune", "Data versiunii", "Nivel risc", "Detaliu risc", "Sursa risc", "Verificat la"]
QUIET = {"Versiune nouă", "Fișiere sensibile"}  # în jurnal doar pentru ce folosești sau ai de testat


def stop(msg):
    print("STOP:", msg)
    sys.exit(1)


def table(ws):
    rows = ws.iter_rows(values_only=True)
    head = [str(c).strip() if c is not None else "" for c in next(rows)]
    return [dict(zip(head, r)) for r in rows if any(c not in (None, "") for c in r)]


def cell(col, v):
    if v is None or v == "":
        return ""
    if col not in TEXT_COLS:
        return v
    # Textele vin de pe internet: nu trebuie citite ca formule, numere sau date.
    v = v.lstrip("=+-@' \t")
    return "v" + v if v[:1].isdigit() else v


def main(xlsx, latest, out, out_csv):
    d = json.load(open(latest, encoding="utf-8"))
    age = (datetime.now(timezone.utc) - datetime.fromisoformat(d["generatedAt"].replace("Z", "+00:00"))).total_seconds() / 3600
    if age > 30:
        stop(f"colectorul nu a mai rulat de {age:.0f} ore")
    wb = openpyxl.load_workbook(xlsx, data_only=True)
    main_rows, old, log = (table(wb[n]) for n in (MAIN, DATA, LOG))
    by_key = {r["key"].lower(): r for r in d["rows"]}
    listed = {str(r["Link GitHub"]).lower(): r for r in main_rows if r.get("Link GitHub")}

    lost = [r["Link"] for r in old if r.get("Link") and str(r["Link"]).lower() not in by_key]
    if lost:
        stop(f"din datele noi lipsesc {len(lost)} repo-uri urmărite: {lost[:5]}")

    used = {k for k, r in listed.items()
            if str(r.get("Verdict") or "")[:1] in "12" and r.get("Verdict") or r.get("Decizia mea") in ("Instalat", "De testat")}
    # Un rând în jurnal pentru fiecare repo, tip și zi; evenimentele de același fel se strâng împreună.
    have = {(str(r.get("Repo")).lower(), str(r.get("Tip")), str(r.get("Data"))[:10]) for r in log}
    groups = {}
    for e in sorted(d["events"], key=lambda e: e["date"], reverse=True):
        k = e["key"].lower()
        if e["kind"] in QUIET and k not in used:
            continue
        repo = by_key[k]["repo"] if k in by_key else e["key"]
        row = listed.get(k, {})
        # Repo-ul poate apărea în jurnal și sub numele de dinainte de mutare.
        names = {repo.lower(), k.replace("https://github.com/", "")}
        if any((n, e["kind"], e["date"]) in have for n in names):
            continue
        g = groups.setdefault((repo, e["kind"], e["date"]), {
            "date": e["date"], "repo": repo, "kind": e["kind"], "url": e["url"], "texts": [],
            "verdict": row.get("Verdict"), "decizia_mea": row.get("Decizia mea")})
        g["texts"].append(e["text"])
    journal = list(groups.values())
    plan = {
        "date": d["date"], "problems": d["problems"], "problemCount": d["problemCount"], "last30days": d["last30days"],
        "main_rows": len(main_rows), "main_last_row": wb[MAIN].max_row,
        "data_range": f"A2:N{len(d['rows']) + 1}",
        "journal_new": journal,
        "add_to_main": [r for r in d["rows"] if r["key"].lower() not in listed],
        "not_tracked": [k for k in listed if k not in by_key],
        "candidates": d["candidates"],
        "mcp_new": d.get("mcpNew", []),
        "status_changes": [
            {"repo": by_key[str(r["Link"]).lower()]["repo"], "din": r.get("Status"), "in": by_key[str(r["Link"]).lower()]["status"]}
            for r in old if r.get("Link") and r.get("Status") != by_key[str(r["Link"]).lower()]["status"]],
    }
    with open(out_csv, "w", encoding="utf-8", newline="") as f:
        w = csv.writer(f)
        w.writerow(HEAD)
        w.writerows([cell(c, r[c]) for c in DATA_COLS] for r in d["rows"])
    json.dump(plan, open(out, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(json.dumps({k: (len(v) if isinstance(v, list) else v) for k, v in plan.items()}, ensure_ascii=False, indent=1))


main(*sys.argv[1:5])
