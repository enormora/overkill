import { suite, table, test, type TestScope } from '@overkill-dev/test';
import { normalizeConfig } from '../config/config.ts';
import { defaultIntegrationProfile, defaultMicrotestProfile } from '../test-support/run-command-factory.ts';
import { bindReplayProfilePaths } from './replay-profile-paths.ts';

const location = { original: '/origin', current: '/current' };

export const testNode = suite('replay profile paths', [
    test('binds historical baseline directories inside the selected project', function (scope) {
        const profile = defaultIntegrationProfile({});
        const saved = { ...profile, baselines: { ...profile.baselines, directory: '/origin/baselines' } };
        scope.assert.deepEqual(bindReplayProfilePaths(saved, undefined, location), {
            ...profile,
            baselines: { ...profile.baselines, directory: '/current/baselines' }
        });
        return scope.assert.collect();
    }),
    table({
        title: 'rejects baseline directories outside the selected project',
        cases: [
            { directory: '../foreign-baselines', message: 'Recorded profile path is outside the selected project.' },
            {
                directory: '/foreign-baselines',
                message: 'Recorded profile path requires compatible current configuration.'
            }
        ],
        caseTitle(example) {
            return example.directory;
        },
        test(scope) {
            const { directory, message } = scope.parameters;
            const profile = defaultMicrotestProfile();
            const saved = { ...profile, baselines: { ...profile.baselines, directory } };
            scope.assert.throws(function bindBaselines() {
                bindReplayProfilePaths(saved, undefined, location);
            }, { message });
            return scope.assert.collect();
        }
    }),
    test('rebinds checked-in corpus inputs without substituting other configured files', function (scope: TestScope) {
        const { profiles } = normalizeConfig({
            profiles: {
                laws: {
                    testFamily: 'property',
                    files: { include: [ 'laws.ts' ] },
                    corpus: { checkedIn: [ '/origin/corpus/regression.json', 'corpus/portable.json' ] }
                }
            }
        });
        const saved = profiles.laws;
        scope.require.defined(saved);
        const selected = bindReplayProfilePaths(saved, undefined, location);
        scope.assert.partialDeepEqual(selected, {
            corpus: { checkedIn: [ '/current/corpus/regression.json', 'corpus/portable.json' ] }
        });
        return scope.assert.collect();
    })
]);
