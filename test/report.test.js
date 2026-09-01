import assert from 'node:assert/strict';
import { createReadStream } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { analyzeTrace } from '../src/analyze.js';
import { formatJson, formatText } from '../src/report.js';
import { parseTraceEvents } from '../src/trace-event-stream.js';

const fixture = fileURLToPath(new URL('./fixtures/small-trace.json', import.meta.url));

test('text output is compact and names the important numbers', async () => {
  const report = await analyzeTrace(parseTraceEvents(createReadStream(fixture)));
  const output = formatText(report, { source: 'small-trace.json' });
  assert.match(output, /^janktrace  small-trace\.json/m);
  assert.match(output, /long tasks\s+2 at or above 50\.00 ms/);
  assert.match(output, /worst task\s+80\.00 ms/);
  assert.match(output, /inclusive activity/);
});

test('JSON output uses milliseconds and contains no internal maps', async () => {
  const report = await analyzeTrace(parseTraceEvents(createReadStream(fixture)));
  const output = JSON.parse(formatJson(report));
  assert.equal(output.mainThread.longTaskTimeMs, 140);
  assert.equal(output.mainThread.worstTaskMs, 80);
  assert.equal(output.mainThread.inclusiveActivityMs.scripting, 54);
});
