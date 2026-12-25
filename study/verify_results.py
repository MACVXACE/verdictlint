"""Re-derives every number in results/census.json from the per-repository records. Shares no code with the tool."""
import json
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent / "results"
load = lambda name: json.loads((ROOT / name).read_text())
census, data, review, comparison = (load(n) for n in ("census.json", "census-records.json", "review.json", "comparison.json"))
records = data["records"]
RULES = ["VL101", "VL102", "VL103", "VL104", "VL105", "VL106", "VL201", "VL202", "VL203", "VL204", "VL206"]
problems = []


def check(path, shown, derived):
    if shown != derived:
        problems.append(f"{path}: census.json has {shown!r}, records give {derived!r}")


def pct(a, b):
    # Half-up on tenths, computed in integers.
    return 0 if b == 0 else (2000 * a + b) // (2 * b) / 10


def verify(name, rows):
    shown = census[name]
    active = [r for r in rows if r["files"] > 0]
    check(f"{name}.repositories", shown["repositories"], len(rows))
    check(f"{name}.withWorkflows", shown["withWorkflows"], len(active))
    check(f"{name}.files", shown["files"], sum(r["files"] for r in active))
    check(f"{name}.coverage", shown["coverage"], {k: sum(r["coverage"][k] for r in active) for k in active[0]["coverage"]})
    cov = shown["coverage"]
    check(f"{name}.scripts partition", cov["scripts"], cov["analyzed"] + cov["inconclusive"] + cov["unsupportedShell"] + cov["unparsed"])
    check(f"{name}.verdict partition", cov["verdictCommands"], cov["reachesStep"] + cov["handled"] + cov["masked"] + cov["undecided"])
    hit = sum(1 for r in active if r["errors"] > 0)
    check(f"{name}.withErrorFinding", shown["withErrorFinding"], hit)
    check(f"{name}.withErrorFindingPct", shown["withErrorFindingPct"], pct(hit, len(active)))
    check(f"{name}.rules", shown["rules"], {
        e: {"findings": sum(r["rules"][e] for r in active), "repositories": sum(1 for r in active if r["rules"][e])} for e in RULES
    })
    piped, masked = sum(r["piped"] for r in active), sum(r["rules"]["VL101"] for r in active)
    check(f"{name}.piped", shown["piped"], {"total": piped, "masked": masked, "maskedPct": pct(masked, piped)})
    gated = [r for r in active if r["requiredMatched"] > 0]
    holes = [r for r in gated if r["holes"] > 0]
    check(f"{name}.gates", shown["gates"], {
        "withRequiredChecks": sum(1 for r in active if r["requiredChecks"] > 0), "withMatchedJobs": len(gated),
        "withHole": len(holes), "withHolePct": pct(len(holes), len(gated)), "jobs": sum(r["holes"] for r in gated),
    })


verify("all", records)
verify("popular", [r for r in records if r["stratum"] == "popular"])
verify("mid", [r for r in records if r["stratum"] == "mid"])


def tally(sample, levels):
    items = [i for i in review["items"] if i["sample"] == sample and i["severity"] in levels]
    correct, worth = sum(i["correct"] for i in items), sum(i["worthFixing"] for i in items)
    return {"reviewed": len(items), "correct": correct, "precisionPct": pct(correct, len(items)), "worthFixing": worth, "worthFixingPct": pct(worth, len(items))}


for name in ("holdout", "unseen", "fresh"):
    check(f"review.{name}", census["review"][name], {
        "before": tally(name, ("error", "warning", "none")), "errors": tally(name, ("error",)),
        "warnings": tally(name, ("warning",)), "both": tally(name, ("error", "warning")),
    })
check("review.firstRun", census["review"]["firstRun"], tally("census", ("error",)))
check("review.firstRunWarnings", census["review"]["firstRunWarnings"], tally("census", ("warning",)))
by_repo = {}
for i in review["items"]:
    if i["sample"] == "holdout" and i["severity"] == "error":
        by_repo.setdefault(i["repo"], []).append(i["worthFixing"])
check("review.holdoutByRepository", census["review"]["holdoutByRepository"], {
    "withErrors": len(by_repo), "withOneWorthFixing": sum(1 for v in by_repo.values() if any(v)), "mostInOne": max(map(len, by_repo.values())),
})
check("review.unique", len({(i["sample"], i["id"]) for i in review["items"]}), len(review["items"]))
for key in ("freshRepositories", "unseenRepositories", "holdoutRepositories", "holdoutFiles"):
    check(f"review.{key}", census["review"][key], review[key])
check("fixes", census["fixes"], load("fixes.json"))
check("fixes covers the final samples", census["fixes"]["errors"] >= sum(1 for i in review["items"] if i["sample"] != "census" and i["severity"] == "error"), True)
check("comparison", census["comparison"], comparison)
check("gateOracle", census["gateOracle"], load("gate-oracle.json"))
check("gateOracle has runs", census["gateOracle"]["runs"] > 0, True)
check("date", census["date"], data["fetched"])
check("engine", census["engine"], data["engine"])
check("truncatedFiles", census["truncatedFiles"], data["truncatedFiles"])
check("unique ids", len({r["id"] for r in records}), len(records))

print("\n".join(problems) or f"OK: census.json matches {len(records)} records")
sys.exit(1 if problems else 0)
