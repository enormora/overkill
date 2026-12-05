import { suite, table, test } from '@overkill-dev/test';
import { planRealPathLookupsUsing, type RealPathAccess } from './compiler-file-system.ts';

const directory = '/project/source';
const directFile = '/project/source/first.ts';
const linkedFile = '/project/source/second.ts';
const unlistedFile = '/project/source/third.ts';
const remainingFile = '/project/source/fourth.ts';
const loneFile = '/project/other/first.ts';
const paths = [ directFile, linkedFile, unlistedFile, remainingFile, loneFile ];

function createDirectoryEntry(name: string, linked: boolean): ReturnType<RealPathAccess['listDirectory']>[number] {
    return {
        name,
        isSymbolicLink() {
            return linked;
        }
    };
}

export const testNode = suite('compiler real path lookups', [
    test(
        'resolves sibling entries with one listing and resolves links and unlisted paths individually',
        function (scope) {
            const examined: string[] = [];
            const begin = planRealPathLookupsUsing(paths, {
                realpath(path) {
                    examined.push(path);
                    return path === directory ? '/canonical' : '/individual';
                },
                listDirectory() {
                    return [
                        createDirectoryEntry('first.ts', false),
                        createDirectoryEntry('second.ts', true),
                        createDirectoryEntry('fourth.ts', false)
                    ];
                }
            });
            const lookup = begin();
            scope.assert.deepEqual(paths.map(lookup), [
                '/canonical/first.ts',
                '/individual',
                '/individual',
                '/canonical/fourth.ts',
                '/individual'
            ]);
            scope.assert.deepEqual(examined, [ directory, directory, linkedFile, unlistedFile, loneFile ]);
            return scope.assert.collect();
        }
    ),
    table({
        title: 'falls back to individual resolution when a directory cannot be indexed',
        cases: [ 'directory moves', 'listing fails' ] as const,
        caseTitle(reason) {
            return reason;
        },
        test(scope) {
            let root = '/original';
            const begin = planRealPathLookupsUsing(paths, {
                realpath(path) {
                    return path === directory ? root : '/resolved/first.ts';
                },
                listDirectory() {
                    if (scope.parameters === 'listing fails') {
                        throw new Error('Directory cannot be listed.');
                    }
                    root = '/moved';
                    return [ createDirectoryEntry('first.ts', false) ];
                }
            });
            scope.assert.equal(begin()(directFile), '/resolved/first.ts');
            return scope.assert.collect();
        }
    }),
    test('reads a new canonical parent for each verification pass', function (scope) {
        let root = '/original';
        const begin = planRealPathLookupsUsing(paths, {
            realpath() {
                return root;
            },
            listDirectory() {
                return [ createDirectoryEntry('first.ts', false) ];
            }
        });
        scope.assert.equal(begin()(directFile), '/original/first.ts');
        root = '/moved';
        scope.assert.equal(begin()(directFile), '/moved/first.ts');
        return scope.assert.collect();
    })
]);
