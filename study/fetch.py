"""Downloads public workflow files and public required-check settings. Read-only; resumable.

Usage: python3 study/fetch.py     (needs an authenticated `gh`; writes study/raw/, which is not committed)

Sampling frame, fixed before any result was seen:
  popular  per language, the most-starred repositories with more than 5000 stars
  mid      per language, repositories with 100 to 1000 stars from seeded random creation months
Both: pushed in the 90 days before the run, not a fork, not archived. The repositories used to tune the rules
(study/raw/tuning.json) are excluded.
"""
import concurrent.futures as cf
import datetime as dt
import gzip
import http.client
import json
import pathlib
import random
import sys
import subprocess
import time
import urllib.error
import urllib.request

RAW = pathlib.Path(__file__).parent / "raw"
LANGUAGES = ["python", "typescript", "javascript", "go", "rust", "java", "c++", "c#", "kotlin", "ruby"]
PER_LANGUAGE = 60
SEED = 20261225
SINCE = "2026-09-26"
TOKEN = subprocess.run(["gh", "auth", "token"], capture_output=True, text=True, check=True).stdout.strip()
QUERY = """query($q:String!,$after:String){search(query:$q,type:REPOSITORY,first:10,after:$after){pageInfo{hasNextPage endCursor}
nodes{... on Repository{nameWithOwner stargazerCount primaryLanguage{name} defaultBranchRef{name target{oid}}
object(expression:"HEAD:.github/workflows"){... on Tree{entries{name object{... on Blob{text byteSize isTruncated}}}}}}}}}"""


def call(path, body=None):
    for attempt in range(5):
        req = urllib.request.Request(
            "https://api.github.com/" + path,
            data=json.dumps(body).encode() if body else None,
            headers={"Authorization": "Bearer " + TOKEN, "User-Agent": "workflow-census", "Accept": "application/vnd.github+json", "Accept-Encoding": "gzip"},
        )
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                raw = r.read()
                out = json.loads(gzip.decompress(raw) if r.headers.get("Content-Encoding") == "gzip" else raw)
            if body and out.get("data") is None:
                raise OSError(str(out.get("errors"))[:200])
            return out
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            time.sleep(5 * (attempt + 1))
        except (OSError, http.client.HTTPException, ValueError):
            time.sleep(3 * (attempt + 1))
    raise SystemExit(f"giving up on {path}")


def search(query, want, skip):
    found, after = [], None
    while len(found) < want:
        page = call("graphql", {"query": QUERY, "variables": {"q": query, "after": after}})["data"]["search"]
        found += [n for n in page["nodes"] if n and n["nameWithOwner"] not in skip]
        if not page["pageInfo"]["hasNextPage"]:
            break
        after = page["pageInfo"]["endCursor"]
    return found[:want]


def stratum(job):
    kind, language, skip = job
    path = RAW / f"{kind}-{language.replace('+', 'p').replace('#', 'sharp')}.json"
    if path.exists():
        return
    base = f"language:{language} pushed:>{SINCE} fork:false archived:false"
    if kind == "popular":
        repos = search(f"{base} stars:>5000 sort:stars", PER_LANGUAGE, skip)
    elif kind in ("confirm", "unseen", "holdout"):
        # Only to measure precision, not part of the census. "confirm" led to fixes and "unseen" to the split into errors
        # and warnings; "holdout" was fetched after both. None holds a repository of a sample fetched before it.
        repos = search(f"{base} stars:1001..4999 sort:updated", 40 if kind == "confirm" else 60, skip)
    else:
        rand = random.Random(f"{SEED}-{language}")
        repos, seen = [], set(skip)
        while len(repos) < PER_LANGUAGE:
            year, month = rand.randint(2014, 2025), rand.randint(1, 12)
            start = dt.date(year, month, 1)
            end = (start + dt.timedelta(days=32)).replace(day=1) - dt.timedelta(days=1)
            got = search(f"{base} stars:100..1000 created:{start}..{end}", 10, seen)
            seen |= {r["nameWithOwner"] for r in got}
            repos += got
        repos = repos[:PER_LANGUAGE]
    path.write_text(json.dumps(repos))
    print(path.name, len(repos), flush=True)


def required(repo):
    """Names of required checks from classic protection and rulesets, both readable without special access."""
    name, ref = repo["nameWithOwner"], repo["defaultBranchRef"]
    if not ref:
        return name, None
    branch = urllib.request.quote(ref["name"], safe="")
    names = set()
    info = call(f"repos/{name}/branches/{branch}")
    names |= set(((info or {}).get("protection") or {}).get("required_status_checks", {}).get("contexts") or [])
    for rule in call(f"repos/{name}/rules/branches/{branch}?per_page=100") or []:
        if rule["type"] == "required_status_checks":
            names |= {c["context"] for c in rule["parameters"]["required_status_checks"]}
    return name, sorted(names)


def main():
    RAW.mkdir(exist_ok=True)
    skip = set(json.loads((RAW / "tuning.json").read_text()))
    later = {"unseen", "holdout"} & set(sys.argv)
    if later:
        skip |= {r["nameWithOwner"] for f in RAW.glob("*-*.json") if f.name.split("-")[0] not in later for r in json.loads(f.read_text()) if isinstance(r, dict) and "nameWithOwner" in r}
    jobs = [(k, lang, skip) for k in (sys.argv[1:] or ("popular", "mid")) for lang in LANGUAGES]
    with cf.ThreadPoolExecutor(5) as pool:
        list(pool.map(stratum, jobs))
    out = RAW / "required.json"
    done = json.loads(out.read_text()) if out.exists() else {}
    repos = {r["nameWithOwner"]: r for f in sorted(RAW.glob("*-*.json")) for r in json.loads(f.read_text()) if isinstance(r, dict) and r.get("object")}
    todo = [r for n, r in repos.items() if n not in done]
    with cf.ThreadPoolExecutor(8) as pool:
        for i, (name, checks) in enumerate(pool.map(required, todo)):
            done[name] = checks
            if i % 200 == 0:
                out.write_text(json.dumps(done))
                print("required checks", i, "/", len(todo), flush=True)
    out.write_text(json.dumps(done))
    (RAW / "fetched.json").write_text(json.dumps({"date": dt.date.today().isoformat()}))
    print("done", len(repos), "repositories with workflows;", sum(1 for v in done.values() if v), "with required checks")


main()
