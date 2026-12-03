import { AsyncLocalStorage } from 'node:async_hooks';
import type { BenchmarkProfilePass, BenchmarkProfilingRequest } from '../engine/benchmark-profiling.ts';

export const benchmarkProfilingRequest = new AsyncLocalStorage<BenchmarkProfilingRequest>();
export const benchmarkProfilePass = new AsyncLocalStorage<BenchmarkProfilePass>();
