"""Checks VL205 against real pull request runs (read-only API). For each flagged job, finds runs in which it failed and
looks at the required checks of that run. Writes only totals to results/gate-oracle.json; details stay in study/raw."""
import base64
import concurrent.futures as cf
import datetime as dt
import hashlib
import json
import pathlib
import re
import subprocess
import sys
import time

ROOT = pathlib.Path(__file__).resolve().parent.parent
RAW = ROOT / "study/raw"
CACHE = RAW / "api"
unreadable = []  # requests GitHub kept answering with a server error
RED = {"failure", "cancelled", "timed_out", "action_required", "startup_failure"}


def gh(path):
    saved = CACHE / hashlib.sha256(path.encode()).hexdigest()[:24]
    if saved.exists():
        return json.loads(saved.read_text())
    for attempt in range(4):
        r = subprocess.run(["gh", "api", path], capture_output=True, text=True)
        if r.returncode == 0:
            saved.write_text(r.stdout)
            return json.loads(r.stdout)
        if "rate limit" in r.stderr:
            raise SystemExit("API rate limit reached. Run again later; finished requests are cached.")
        if "HTTP 404" in r.stderr or "HTTP 410" in r.stderr:
            return {}
        time.sleep(4 * (attempt + 1))
    if re.search(r"HTTP 50\d", r.stderr):
        unreadable.append(path)
        return {}
    raise SystemExit(f"{path}: {r.stderr.strip()}")


def matches(name, finding):
    """Does a reported job name belong to the flagged job (its id, its name, or a matrix leg of either)?"""
    for own in {finding["job"], finding.get("jobName") or finding["job"]}:
        pattern = "".join(".*" if p.startswith("${{") else re.escape(p) for p in re.split(r"(\$\{\{.*?\}\})", own))
        if re.fullmatch(pattern + r"( \(.*\))?( / .*)?", name):
            return True
    return False


def repo_runs(item):
    (repo, path), findings, checks = item
    runs = gh(f"repos/{repo}/actions/workflows/{path.split('/')[-1]}/runs?event=pull_request&status=failure&per_page=12").get("workflow_runs", [])
    rows = []
    # A required check that successful runs of this workflow report, but a failed run does not, would stay pending and block.
    own = set()
    for run in gh(f"repos/{repo}/actions/workflows/{path.split('/')[-1]}/runs?event=pull_request&status=success&per_page=3").get("workflow_runs", []) if runs else []:
        own |= {j["name"] for j in gh(f"repos/{repo}/actions/runs/{run['id']}/jobs?per_page=100").get("jobs", [])}
    for run in runs:
        jobs = gh(f"repos/{repo}/actions/runs/{run['id']}/jobs?per_page=100")
        if jobs.get("total_count", 0) > 100 or not jobs.get("jobs"):
            continue
        state = {j["name"]: j["conclusion"] for j in jobs["jobs"]}
        failed = [n for n, c in state.items() if c == "failure"]
        for f in findings:
            # Only runs in which nothing but the flagged job failed on its own say anything about it.
            if failed and any(matches(n, f) for n in failed):
                others = [n for n in failed if not matches(n, f)]
                mine = {c: state.get(c, "missing") for c in checks if c in state or c in own}
                rows.append({"repo": repo, "job": f["job"], "run": run["id"], "others": others, "required": mine})
    return rows


def main():
    CACHE.mkdir(exist_ok=True)
    findings = json.loads((RAW / "findings.json").read_text()) + json.loads((RAW / "findings-confirm.json").read_text())["findings"]
    required = json.loads((RAW / "required.json").read_text())
    groups = {}
    for f in findings:
        if f["rule"] == "VL205":
            repo, path = f["file"].split("/.github/workflows/")
            groups.setdefault((repo, path), []).append(f)
    items = [(key, fs, required[key[0]]) for key, fs in groups.items()]
    with cf.ThreadPoolExecutor(4) as pool:
        rows = [r for rs in pool.map(repo_runs, items) for r in rs]
    (RAW / "gate-runs.json").write_text(json.dumps(rows, indent=1))
    # Runs where another job failed too, or where no required check was seen, say nothing about the flagged job.
    clear = {r["run"]: r for r in rows if not r["others"] and r["required"]}.values()
    blocked = [r for r in clear if any(c in RED or c == "missing" for c in r["required"].values())]
    # A check missing because that run used an older workflow without the job says nothing about today's file.
    path = {r: p for r, p in groups}
    older = []
    for r in blocked:
        sha = gh(f"repos/{r['repo']}/actions/runs/{r['run']}").get("head_sha")
        body = gh(f"repos/{r['repo']}/contents/{'.github/workflows/' + path[r['repo']]}?ref={sha}").get("content", "")
        text = base64.b64decode(body).decode("utf-8", "replace")
        gone = [c for c, s in r["required"].items() if s == "missing" and c not in text]
        if text and gone and all(c in gone or s not in RED | {"missing"} for c, s in r["required"].items()):
            older.append(r["run"])
    clear = [r for r in clear if r["run"] not in older]
    blocked = [r for r in blocked if r["run"] not in older]
    out = {"date": dt.date.today().isoformat(), "flaggedWorkflows": len(items), "runs": len(clear), "repositories": len({r["repo"] for r in clear}),
           "requiredCheckRedOrMissing": len(blocked), "excludedOlderWorkflow": len(older), "unreadable": len(unreadable)}
    (ROOT / "results/gate-oracle.json").write_text(json.dumps(out, indent=1) + "\n")
    print(json.dumps(out))
    for r in blocked:
        print("BLOCKED", r)


sys.exit(main())
