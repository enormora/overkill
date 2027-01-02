import { table, suite, test } from '@overkill-dev/test';

import { emptyConfigProject } from '../test-support/eslint-config.ts';
import { projectFiles, projectPath, projectText, resolveProjectFiles, trialFiles } from './config-project.ts';

const malformedFilename = 'Project filenames must be nonempty relative paths using forward slashes.';
const escapingFilename = 'Project filenames must stay inside the project root.';
const reservedFilename = 'Project file paths must be unique and must not declare node_modules.';

export const testNode = suite('config project files', [
    test('resolves filenames inside the project root', function (scope) {
        scope.assert.equal(projectPath('/project', 'nested/../input.js'), '/project/input.js');
        return scope.assert.collect();
    }),
    table({
        title: 'rejects unsafe filenames',
        cases: [
            { value: '/absolute.js', message: malformedFilename },
            { value: '../escape.js', message: escapingFilename },
            { value: 'a/../../escape.js', message: escapingFilename },
            { value: String.raw`a\b.js`, message: malformedFilename },
            { value: '', message: malformedFilename }
        ],
        caseTitle({ value }) {
            return JSON.stringify(value);
        },
        test(scope) {
            const { value, message } = scope.parameters;
            scope.assert.throws(function resolveUnsafeFilename() {
                resolveProjectFiles('/project', { [value]: '' });
            }, { message });
            return scope.assert.collect();
        }
    }),
    table({
        title: 'rejects conflicting files',
        cases: [
            { files: { a: '', 'a/b.js': '' }, message: 'Project files must not conflict with directories.' },
            { files: { 'same.js': '', './same.js': '' }, message: reservedFilename },
            { files: { 'node_modules/file.js': '' }, message: reservedFilename },
            { files: { 'NODE_MODULES/file.js': '' }, message: reservedFilename }
        ],
        caseTitle({ files }) {
            return JSON.stringify(files);
        },
        test(scope) {
            const { files, message } = scope.parameters;
            scope.assert.throws(function resolveConflictingFiles() {
                resolveProjectFiles('/project', files);
            }, { message });
            return scope.assert.collect();
        }
    }),
    test('reads authored project text by an equivalent filename', function (scope) {
        const project = { ...emptyConfigProject, files: { 'expected.js': 'text' } };
        scope.assert.equal(projectText(project, './expected.js'), 'text');
        return scope.assert.collect();
    }),
    test('names a missing project file', function (scope) {
        scope.assert.throws(function readMissingFile() {
            projectText(emptyConfigProject, 'missing.js');
        }, { message: 'Project file missing.js does not exist.' });
        return scope.assert.collect();
    }),
    test('overlays companions and source without changing the authored project', function (scope) {
        const project = { ...emptyConfigProject, files: { 'input.js': 'old', 'support.js': 'preserved' } };
        const files = trialFiles(project, { filename: 'input.js', code: 'new', files: { 'other.js': 'support' } });
        scope.assert.deepEqual(Array.from(files.values()), [ 'new', 'preserved', 'support' ]);
        scope.assert.deepEqual(Array.from(projectFiles(project).values()), [ 'old', 'preserved' ]);
        return scope.assert.collect();
    }),
    test('rejects trial sources that conflict with project files', function (scope) {
        scope.assert.throws(function overlayConflictingSource() {
            trialFiles(
                { ...emptyConfigProject, files: { nested: 'file' } },
                { filename: 'nested/input.js', code: 'source', files: {} }
            );
        }, { message: 'Project files must not conflict with directories.' });
        return scope.assert.collect();
    })
]);
