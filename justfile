export PATH := './node_modules/.bin:' + env_var('PATH')
packtory-node-options := '--max-old-space-size-percentage=75'
eslint-node-options := '--max-old-space-size-percentage=75'

default:
    @just --list

compile: _build-packages
    node node_modules/typescript/bin/tsc --build

_build-packages: benchmark-html-browser
    node node_modules/typescript/bin/tsc --project source/tsconfig.sources.json --outDir target/package-build --tsBuildInfoFile target/buildcache/package-sources.tsbuildinfo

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
    depcruise source eslint.config.js overkill.config.ts --config dependency-cruiser.config.js

lint-duplication *OPTIONS:
    jscpd source --config jscpd.json {{OPTIONS}}

lint: eslint lint-filename lint-unused-code lint-dependencies lint-duplication

lint-fix: eslint-fix

test-microtests: benchmark-html-browser
    overkill run --profile microtests

test-integration: benchmark-html-browser
    overkill run --profile runtime

test-properties:
    overkill run --profile properties --seed 42

test-native-process-integration: benchmark-html-browser
    overkill run --profile native-process

test-microtests-with-coverage: benchmark-html-browser
    overkill run --profile microtests --coverage

test-types:
    overkill run --profile types

test-package-smoke: _build-packages
    NODE_OPTIONS="${NODE_OPTIONS:-} {{packtory-node-options}}" node source/integration-tests/package-smoke/support/pack-packages.ts
    overkill run --profile package-smoke

publish-dry-run: _build-packages
    NODE_OPTIONS="${NODE_OPTIONS:-} {{packtory-node-options}}" packtory publish

benchmark mode="compare" output="target/performance/full" reference="source/benchmarks/baselines/shared.json" compiler="cc": _build-packages
    node node_modules/typescript/bin/tsc --build source/tsconfig.tests.json
    node source/benchmarks/run-performance.entry-point.ts {{mode}} "{{output}}" all "{{reference}}" "{{compiler}}"
