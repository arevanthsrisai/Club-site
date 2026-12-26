import { test } from 'node:test';
import assert from 'node:assert/strict';
import { publicRead } from '../src/lib/publicRead.ts';

test('500 concurrent reads share one operation, with hard expiry after the start time', async () => {
    let now = 1, reads = 0;
    const read = publicRead(async () => ++reads, 20, () => now);
    assert.deepEqual(await Promise.all(Array.from({length: 500}, () => read())), Array(500).fill(1));
    now = 20;
    assert.equal(await read(), 1);
    now = 21;
    assert.equal(await read(), 2);
});

test('rejections and results arriving after the freshness budget are not reused', async () => {
    let now = 0, reads = 0;
    const read = publicRead(async () => {
        if (++reads === 1) throw new Error('outage');
        now += 50;
        return reads;
    }, 20, () => now);
    await assert.rejects(read, /outage/);
    assert.equal(await read(), 2);
    assert.equal(await read(), 3);
});

test('publication-sensitive readers do not retain settled results', async () => {
    let reads = 0;
    const read = publicRead(async () => ++reads);
    assert.deepEqual(await Promise.all([read(), read(), read()]), [1, 1, 1]);
    assert.equal(await read(), 2);
});
