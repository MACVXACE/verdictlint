// Synthetic workflows. Each shows one way a check stays green.
export interface Example { name: string; required: string; text: string }

export const EXAMPLES: Example[] = [
  { name: "Piped to tee", required: "", text: `name: CI
on: pull_request
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - name: Unit tests
        run: |
          mkdir -p logs
          pytest -q tests/ 2>&1 | tee logs/pytest.txt
      - name: Upload log
        if: always()
        uses: actions/upload-artifact@v7
        with:
          name: pytest
          path: logs/pytest.txt
` },
  { name: "Skipped required job", required: "ci-ok", text: `name: CI
on: pull_request
jobs:
  lint:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - run: npm ci
      - run: npm run lint
  test:
    strategy:
      matrix:
        os: [ubuntu-latest, macos-latest, windows-latest]
    runs-on: \${{ matrix.os }}
    steps:
      - uses: actions/checkout@v7
      - run: npm ci
      - run: npm test
  ci-ok:
    needs: [lint, test]
    runs-on: ubuntu-latest
    steps:
      - run: echo "All checks passed"
` },
  { name: "Runner never came", required: "ci-ok", text: `name: CI
on: pull_request
jobs:
  test:
    strategy:
      matrix:
        os: [ubuntu-latest, macos-latest]
    runs-on: \${{ matrix.os }}
    steps:
      - uses: actions/checkout@v7
      - run: npm ci
      - run: npm test
  ci-ok:
    if: always()
    needs: [test]
    runs-on: ubuntu-latest
    steps:
      - name: Fail if any needed job failed
        if: contains(needs.*.result, 'failure') || contains(needs.*.result, 'cancelled')
        run: exit 1
` },
  { name: "Multi-line script", required: "", text: `name: Checks
on: pull_request
jobs:
  checks:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - name: Lint and test
        run: |
          npm ci
          npm run lint && echo "Lint passed"
          npm test && echo "Tests passed"
          echo "Finished at $(date)"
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
      - uses: actions/checkout@v7
      - name: Test and pack
        run: |
          dotnet test --configuration Release
          dotnet pack --configuration Release
` },
  { name: "Clean", required: "ci-ok", text: `name: CI
on: pull_request
jobs:
  lint:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - run: npm ci
      - run: npm run lint
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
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
