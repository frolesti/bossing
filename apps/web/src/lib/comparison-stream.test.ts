import type { describe as describeTest, it as itTest } from 'node:test';
import assert from 'node:assert/strict';
import { readComparisonResponse } from './comparison-stream';

declare const describe: typeof describeTest;
declare const it: typeof itTest;

function response(chunks: string[]) {
  const encoder = new TextEncoder();
  const bytes = encoder.encode(chunks.join(''));
  return new Response(new ReadableStream({
    start(controller) {
      for (let index = 0; index < bytes.length; index += 7) controller.enqueue(bytes.slice(index, index + 7));
      controller.close();
    },
  }));
}

describe('Progressive supermarket comparisons', () => {
  it('decodes split UTF-8 messages and delivers partial routes before the final sorted response', async () => {
    const calls: unknown[] = [];
    const routes = [{ stops: [{ supermarket: { name: 'bonÀrea' } }] }];
    await readComparisonResponse(response([
      JSON.stringify({ type: 'routes', routes }) + '\n',
      JSON.stringify({ type: 'complete', routes, meta: { historyStatus: 'scheduled' } }),
    ]), (...args) => { calls.push(args); });
    assert.deepEqual(calls, [[routes, false, undefined], [routes, true, 'scheduled']]);
  });
  for (const data of [
    JSON.stringify({ type: 'routes', routes: [] }) + '\n',
    JSON.stringify({ type: 'error', error: 'Source failed' }) + '\n',
    JSON.stringify({ type: 'routes', routes: null }) + '\n',
  ]) {
    it(`rejects an interrupted or failed stream: ${data.trim()}`, async () => {
      await assert.rejects(readComparisonResponse(response([data]), () => {}));
    });
  }
});
