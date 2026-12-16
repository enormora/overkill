import { suite } from '@overkill-dev/test/bench';
import { benchmarkExecution } from '../test-support/performance/execution-benchmark.ts';
import { groupPerformanceScenarios } from './performance-cases.ts';

export const testNode = suite('Engine performance', groupPerformanceScenarios('engine').map(benchmarkExecution));
