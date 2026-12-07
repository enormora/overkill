import { mutationCampaignFiles, runtimeProfile, runtimeStateDir } from './overkill.runtime-profile.ts';

const { workDistribution } = runtimeProfile.execution;
const [ expensive, ordinary ] = workDistribution.groups;
const expensiveCaseWeight = 8;

export const config = {
    runtimeStateDir,
    profiles: {
        runtime: {
            ...runtimeProfile,
            files: { sets: { ...runtimeProfile.files.sets, 'mutation-campaigns': mutationCampaignFiles } },
            execution: {
                ...runtimeProfile.execution,
                workDistribution: {
                    ...workDistribution,
                    groups: [
                        { ...expensive, caseWeight: expensiveCaseWeight },
                        {
                            name: 'mutation-campaigns',
                            fileSets: [ 'mutation-campaigns' ],
                            granularity: 'case',
                            caseWeight: expensiveCaseWeight
                        },
                        ordinary
                    ]
                }
            }
        }
    }
};
