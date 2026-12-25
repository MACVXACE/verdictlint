// Synthetic workflows. Each shows one way a check stays green.
export interface Example { name: string; required: string; text: string }

export const EXAMPLES: Example[] = [
  { name: "Piped to tee", required: "", text: `name: CI
on: pull_request
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - name: Unit tests
        run: |
          mkdir -p logs
          pytest -q tests/ 2>&1 | tee logs/pytest.txt
      - name: Upload log
        if: always()
        uses: actions/upload-artifact@v4
        with:
          name: pytest
          path: logs/pytest.txt
` },
  { name: "Gate that cannot block", required: "ci-ok", text: `name: CI
on: pull_request
jobs:
  lint:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: npm ci
      - run: npm run lint
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: npm ci
      - run: npm test
  ci-ok:
    needs: [lint, test]
    runs-on: ubuntu-latest
    steps:
      - run: echo "All checks passed"
` },
  { name: "Windows runner", required: "", text: `name: Build
on: push
jobs:
  build:
    strategy:
      matrix:
        os: [ubuntu-latest, windows-latest]
    runs-on: \${{ matrix.os }}
    steps:
      - uses: actions/checkout@v4
      - name: Test and pack
        run: |
          dotnet test --configuration Release
          dotnet pack --configuration Release
` },
  { name: "&& in the middle", required: "", text: `name: Release
on:
  push:
    tags: ["v*"]
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - name: Build and package
        shell: bash
        run: |
          cargo build --release && strip target/release/app
          tar czf app.tar.gz -C target/release app
      - name: Integration tests
        id: integration
        continue-on-error: true
        run: cargo test --test integration
      - name: Report
        if: steps.integration.conclusion == 'failure'
        run: exit 1
` },
  { name: "Clean", required: "ci-ok", text: `name: CI
on: pull_request
jobs:
  lint:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: npm ci
      - run: npm run lint
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: npm ci
      - name: Tests
        shell: bash
        run: npm test 2>&1 | tee test.log
  ci-ok:
    if: always()
    needs: [lint, test]
    runs-on: ubuntu-latest
    steps:
      - if: \${{ contains(needs.*.result, 'failure') || contains(needs.*.result, 'cancelled') || contains(needs.*.result, 'abandoned') || contains(needs.*.result, 'skipped') }}
        run: exit 1
` },
];
