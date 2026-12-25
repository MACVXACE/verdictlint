# Changelog

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Nothing has been released yet.

## Unreleased

### Added

- Rules `VL101` to `VL106` for exit statuses lost inside a step, and `VL201` to `VL206` for merge gates that cannot block. Triggers and exclusions are in [SPEC.md](SPEC.md).
- Proposed fixes as complete lines to copy. Each is applied and scanned again before it is shown.
- Output as text, JSON and SARIF 2.1.0, with `--redact` for sharing reports.
- A GitHub Action, and a page that analyses a workflow in the browser.

### Changed

- A lost build is an error only when nothing later in the job uses its output. Otherwise it is a warning. The README shows what this did to the findings worth fixing.
- Commands that start a server are no longer treated as checks.
