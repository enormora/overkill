import type { CallSite } from './platform.ts';

const chromiumFramePattern = /^\s*at (?:.* \()?(?<file>[^\s()]+):(?<line>\d+):(?<column>\d+)\)?$/u;
const geckoOrWebkitFramePattern = /^(?:[^@]*@)?(?<file>[^\s@]\S*):(?<line>\d+):(?<column>\d+)$/u;

function readFrame(line: string): readonly CallSite[] {
    const groups = (chromiumFramePattern.exec(line) ?? geckoOrWebkitFramePattern.exec(line))?.groups;
    return groups?.file === undefined
        ? []
        : [ { scriptName: groups.file, lineNumber: Number(groups.line), columnNumber: Number(groups.column) } ];
}

export function readPageStack(stack: string): readonly CallSite[] {
    return stack.split('\n').flatMap(readFrame);
}
