# Security

## Reporting

Please report privately with GitHub's [security advisory form](https://github.com/MACVXACE/verdictlint/security/advisories/new), not in a public issue. Fixes go into the latest 1.x release.

## What to expect from the tool

- It reads workflow files and never runs anything in them.
- It makes no network requests, and needs no token.
- The action hands every input to its script through `env:`, so inputs are not expanded into shell code.
- The page analyses files in the browser. Its content security policy blocks network requests.

Something that breaks one of these is a vulnerability. So is a workflow file that makes the tool hang, or a proposed fix that adds a hole.

A missed or wrong finding is an ordinary bug: please open an issue. If a report names other people's workflows, use `--redact` or leave the names out.
