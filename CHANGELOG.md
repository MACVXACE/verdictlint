# Changelog

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/). A minor version may report more than the one before; pin an exact version if that must not fail a build.

## 1.0.0 - 2026-12-25

First release.

- Rules `VL101` to `VL106` for exit statuses lost inside a step, and `VL201` to `VL206` for merge gates that cannot block. Triggers and exclusions are in [SPEC.md](SPEC.md).
- Proposed fixes as complete lines to copy. Each is applied and scanned again before it is shown.
- Output as text, JSON and SARIF 2.1.0, with `--redact` for sharing reports.
- A GitHub Action, and a page that analyses a workflow in the browser.
- An error means a lost test, lint, type-check or scan result, a broken merge gate, or a lost build that nothing later in the job uses. Everything else is a warning, and fails the run only with `--strict`. How often errors were worth fixing is measured in the [README](README.md#is-a-finding-worth-acting-on).
- Limits are listed in the [README](README.md#limits). The main one: scripts, Makefiles and package scripts that a workflow calls are not opened.
