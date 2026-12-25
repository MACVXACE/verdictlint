# Security

## Reporting

Please open an [issue](https://github.com/MACVXACE/verdictlint/issues) that says only that you have found a security problem and how to reach you. Leave the details out; they are sorted out in private. Only the latest commit on `main` is supported.

## What to expect from the tool

- It reads workflow files and never runs anything in them.
- It makes no network requests, and needs no token.
- The action hands every input to its script through `env:`, so inputs are not expanded into shell code.
- The page analyses files in the browser. Its content security policy blocks network requests.

Something that breaks one of these is a vulnerability. So is a workflow file that makes the tool hang, or a proposed fix that adds a hole.

A missed or wrong finding is an ordinary bug: please open an issue. If a report names other people's workflows, use `--redact` or leave the names out.
