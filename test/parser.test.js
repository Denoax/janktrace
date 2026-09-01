import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import test from 'node:test';
import { parseTraceEvents, TraceParseError } from '../src/trace-event-stream.js';

async function collect(input, chunkSize = input.length) {
  const chunks = [];
  for (let index = 0; index < input.length; index += chunkSize) {
    chunks.push(Buffer.from(input.slice(index, index + chunkSize)));
  }
  const events = [];
  for await (const event of parseTraceEvents(Readable.from(chunks))) events.push(event);
  return events;
}

test('parses a wrapped trace across one-character chunks', async () => {
  const input = JSON.stringify({
    note: 'traceEvents is not a key here',
    traceEvents: [
      { name: 'quote: " and brace: }', ph: 'X', ts: 1, dur: 2 },
      { name: 'unicode ✓', ph: 'i', ts: 3 },
    ],
    tail: true,
  });
  const events = await collect(input, 1);
  assert.deepEqual(events.map((event) => event.name), [
    'quote: " and brace: }',
    'unicode ✓',
  ]);
});

test('accepts a raw event array', async () => {
  assert.deepEqual(await collect('[{"name":"one"}, {"name":"two"}]', 3), [
    { name: 'one' },
    { name: 'two' },
  ]);
});

test('accepts streams that emit strings', async () => {
  const events = [];
  for await (const event of parseTraceEvents(Readable.from(['[{"name":"text"}]']))) {
    events.push(event);
  }
  assert.deepEqual(events, [{ name: 'text' }]);
});

test('rejects traces without an event array', async () => {
  await assert.rejects(() => collect('{"metadata":{}}'), TraceParseError);
});

test('rejects a truncated event', async () => {
  await assert.rejects(() => collect('[{"name":"unfinished"'), /inside an event/);
});

test('enforces a per-event memory limit', async () => {
  const input = JSON.stringify([{ name: 'too large' }]);
  const source = Readable.from([Buffer.from(input)]);
  await assert.rejects(
    async () => {
      for await (const _ of parseTraceEvents(source, { maxEventBytes: 8 })) {
        // Consume the generator.
      }
    },
    /safety limit/,
  );
});
