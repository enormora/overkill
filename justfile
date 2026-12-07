export PATH := './node_modules/.bin:' + env_var('PATH')
packtory-node-options := '--max-old-space-size-percentage=75'
eslint-node-options := '--max-old-space-size-percentage=75'
integration-build := 'target/integration-build'

default:
    @just --list

compile: _build-packages
    tsc --build

_build-packages: benchmark-html-browser
    tsc --project source/tsconfig.sources.json --outDir target/package-build --tsBuildInfoFile target/buildcache/package-sources.tsbuildinfo

benchmark-html-browser:
    node build-benchmark-html.js

eslint *OPTIONS:
    NODE_OPTIONS="${NODE_OPTIONS:-} {{eslint-node-options}}" eslint . --cache --cache-location './target/.eslintcache' --cache-strategy content --max-warnings 0 {{OPTIONS}}

eslint-fix: (eslint '--fix')

lint-filename:
    ls-lint

lint-unused-code:
    knip

lint-dependencies:
    depcruise source eslint.config.js overkill.config.ts overkill.integration.config.ts --config dependency-cruiser.config.js

lint-duplication *OPTIONS:
    jscpd source --config jscpd.json {{OPTIONS}}

lint: eslint lint-filename lint-unused-code lint-dependencies lint-duplication

lint-fix: eslint-fix

test-microtests: benchmark-html-browser
    overkill run --profile microtests

_emit-integration-sdk:
    tsc --project source/tsconfig.integration-emit.json --noCheck --outDir {{integration-build}} --tsBuildInfoFile target/buildcache/integration-sources.tsbuildinfo

[parallel]
test-integration workers="": benchmark-html-browser _emit-integration-sdk
    OVERKILL_INTEGRATION_BUILD={{integration-build}} node --permission-audit --allow-inspector --disable-warning=PERM0004 {{integration-build}}/source/packages/test/overkill.entry-point.js run --config overkill.integration.config.ts --profile runtime {{ if workers == "" { "" } else { "--workers " + quote(workers) } }}

test-mutation-campaigns-extended: benchmark-html-browser
    overkill run --profile mutation-campaigns-extended

test-cli-integration: benchmark-html-browser
    overkill run --profile cli

test-microtests-with-coverage: benchmark-html-browser
    overkill run --profile microtests --coverage

test-types:
    overkill run --profile types

test-package-smoke: _build-packages
    NODE_OPTIONS="${NODE_OPTIONS:-} {{packtory-node-options}}" node source/integration-tests/package-smoke/support/pack-packages.ts
    overkill run --profile package-smoke

publish-dry-run: _build-packages
    NODE_OPTIONS="${NODE_OPTIONS:-} {{packtory-node-options}}" packtory publish

[positional-arguments]
benchmark-mutation-cost *OPTIONS: benchmark-html-browser
    tsc --build source/tsconfig.tests.json
    overkill bench run --profile mutation-cost --seed 42 --order lexical "$@"

benchmark-runner-regressions:
    overkill bench run --profile runner-planning --seed 42 --order lexical
    overkill bench run --profile runner-coverage-reporting --seed 42 --order lexical

benchmark mode="compare" output="target/performance/full" reference="source/benchmarks/baselines/shared.json" compiler="cc": _build-packages
    node source/benchmarks/run-performance.entry-point.ts {{mode}} "{{output}}" all "{{reference}}" "{{compiler}}"
