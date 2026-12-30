export PATH := './node_modules/.bin:' + env_var('PATH')
packtory-node-options := '--max-old-space-size-percentage=75'
eslint-node-options := '--max-old-space-size-percentage=75'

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

lint-dependencies: lint-in-page-dependencies
    depcruise source eslint.config.js overkill.config.ts dependency-cruiser.in-page.config.js --config dependency-cruiser.config.js

lint-in-page-dependencies:
    depcruise \
        source/in-page \
        source/test-backbone \
        source/packages/assert/assert.entry-point.ts \
        source/browser/page-runtime.ts \
        source/packages/browser/in-page.entry-point.ts \
        source/packages/doubles/doubles.entry-point.ts \
        source/packages/resources/in-page.entry-point.ts \
        source/packages/test/assert.entry-point.ts \
        source/packages/test/in-page.entry-point.ts \
        source/packages/test/resources-in-page.entry-point.ts \
        --exclude '\.(test|type-test)\.ts$' \
        --config dependency-cruiser.in-page.config.js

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

install-browsers *OPTIONS:
    playwright-core install {{OPTIONS}} chromium firefox webkit

test-browser:
    overkill run --profile browser

test-microtests-with-coverage: benchmark-html-browser
    overkill run --profile microtests --coverage

test-types:
    overkill run --profile types

test-package-smoke: _build-packages
    NODE_OPTIONS="${NODE_OPTIONS:-} {{packtory-node-options}}" node source/integration-tests/package-smoke/support/pack-packages.ts
    overkill run --profile package-smoke

publish-dry-run: _build-packages
    NODE_OPTIONS="${NODE_OPTIONS:-} {{packtory-node-options}}" packtory publish

publish:
    packtory publish --no-dry-run

release-gate:
    github-release-gate

benchmark:
    npx --no-install overkill bench run --profile performance --seed 42 --order lexical
