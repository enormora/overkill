import { property, gen } from '@overkill-dev/test/property';

export const testNode = property({
    title: 'hangs after confirming the original failure',
    generator: gen.integer({ min: 0, max: 100 }),
    examples: [ () => 100 ],
    test(value, sample) {
        if (value === 0) {
            Atomics.wait(new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT)), 0, 0);
        }
        sample.assert.fail({ message: 'original failure before shrinking' });
        return sample.assert.collect();
    }
});
