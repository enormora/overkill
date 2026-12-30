import {
    defineResource,
    defineRuntime,
    defineRuntimeMatrix,
    withResource,
    withRuntime,
    type ResourceTestScope
} from '../../../packages/test/resources.entry-point.ts';
import { suite, table, test } from '../../../packages/test/test.entry-point.ts';
import { isInPage, pageDocument } from './page-globals.ts';
import { definePageRuntime } from './page-runtime.ts';

const pageInput = { name: 'page', dimensions: {}, launch: {}, context: {} } as const;
const pages = {
    chromium: definePageRuntime({ ...pageInput, engine: 'chromium' }),
    firefox: definePageRuntime({ ...pageInput, engine: 'firefox' }),
    webkit: definePageRuntime({ ...pageInput, engine: 'webkit' })
};
const page = defineRuntimeMatrix({ name: 'page', variants: pages });
const anywhere = defineRuntimeMatrix({
    name: 'anywhere',
    variants: {
        ...pages,
        host: defineRuntime({ name: 'page', dimensions: { engine: 'none' }, requirements: [], resources: {} })
    }
});

const greeting = defineResource({
    name: 'greeting',
    scope: 'per-case',
    requirements: [],
    acquire() {
        return { text: 'hello' };
    },
    dispose: null
});
type GreetingScope = ResourceTestScope<{ readonly greeting: typeof greeting; }>;
type TableRowScope = Pick<GreetingScope, 'assert' | 'cleanup' | 'signal'> & { readonly parameters: string; };

function failBody(): undefined {
    throw new RangeError('test body error');
}

function throwUncaughtError(): never {
    throw new RangeError('test uncaught error');
}

const readGreeting = withRuntime<typeof anywhere, GreetingScope>(anywhere, function (scope) {
    scope.assert.equal(scope.resources.greeting.text, 'hello');
    return scope.assert.collect();
});

const portableTests = [
    test(
        'passes',
        withRuntime(anywhere, function (scope) {
            scope.assert.deepEqual({ nested: [ 'value' ] }, { nested: [ 'value' ] });
            return scope.assert.collect();
        })
    ),
    test(
        'fails',
        withRuntime(anywhere, function (scope) {
            scope.assert.equal('actual text', 'expected text');
            return scope.assert.collect();
        })
    ),
    test(
        'stops at a failed requirement',
        withRuntime(anywhere, function (scope) {
            const requirements: GreetingScope['require'] = scope.require;
            requirements.defined(undefined);
            throw new Error('The body continued.');
        })
    ),
    test(
        'reports an error of the body',
        withRuntime(anywhere, function (scope) {
            failBody();
            return scope.assert.collect();
        })
    ),
    test('uses a resource of its own realm', withResource<typeof greeting>(greeting, readGreeting)),
    table({
        title: 'reads a table row',
        cases: [ 'matching', 'other' ],
        caseTitle(value) {
            return `${value} row`;
        },
        test: withRuntime<typeof anywhere, TableRowScope>(anywhere, function (scope) {
            scope.assert.equal(scope.parameters, 'matching');
            return scope.assert.collect();
        })
    })
] as const;

const documentTests = [
    test(
        'loses its page to a navigation',
        withRuntime(page, async function (scope) {
            pageDocument().location.assign('/elsewhere');
            await Promise.withResolvers<undefined>().promise;
            return scope.assert.collect();
        })
    ),
    test(
        'leaves an error uncaught',
        withRuntime(page, async function (scope) {
            queueMicrotask(throwUncaughtError);
            await Promise.withResolvers<undefined>().promise;
            return scope.assert.collect();
        })
    ),
    test(
        isInPage() ? 'known to the page only' : 'known to the host only',
        withRuntime(page, function (scope) {
            return scope.assert.collect();
        })
    ),
    test(
        'uses the globals of the page',
        withRuntime(page, function (scope) {
            const currentDocument = pageDocument();
            currentDocument.body.append(currentDocument.createElement('input'));
            scope.assert.equal(currentDocument.querySelectorAll('input').length, 1);
            return scope.assert.collect();
        })
    )
] as const;

export const testNode = suite('page session', [
    suite('portable', portableTests),
    suite('document', documentTests),
    test(
        'finds what an earlier attempt left behind',
        withRuntime(page, function (scope) {
            const currentDocument = pageDocument();
            const leftBehind = currentDocument.querySelectorAll('main').length;
            currentDocument.body.append(currentDocument.createElement('main'));
            scope.assert.equal(leftBehind, 1);
            return scope.assert.collect();
        })
    ),
    test({
        title: 'waits for its cancellation',
        annotations: {},
        controls: { timeoutMilliseconds: 10_000 },
        body: withRuntime(page, async function (scope) {
            const cancelled = Promise.withResolvers<undefined>();
            scope.signal.addEventListener('abort', function stopWaiting() {
                cancelled.resolve(undefined);
            });
            await cancelled.promise;
            scope.assert.equal(scope.signal.aborted, true);
            return scope.assert.collect();
        })
    })
]);
