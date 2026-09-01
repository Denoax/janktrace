import assert from 'node:assert/strict';
import { createReadStream } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { analyzeTrace } from '../src/analyze.js';
import { parseTraceEvents } from '../src/trace-event-stream.js';

const fixture = fileURLToPath(new URL('./fixtures/small-trace.json', import.meta.url));

test('selects the named renderer thread instead of a busier worker', async () => {
  const report = await analyzeTrace(parseTraceEvents(createReadStream(fixture)));
  assert.equal(report.traceEventCount, 12);
  assert.equal(report.mainThread.name, 'CrRendererMain');
  assert.equal(report.mainThread.pid, 1);
  assert.equal(report.mainThread.tid, 10);
  assert.equal(report.mainThread.completeEventCount, 8);
  assert.equal(report.mainThread.taskCount, 3);
  assert.equal(report.mainThread.longTaskCount, 2);
  assert.equal(report.mainThread.longTaskTime, 140000);
  assert.equal(report.mainThread.worstTask.duration, 80000);
  assert.deepEqual(report.mainThread.activity, {
    scripting: 54000,
    'garbage collection': 20000,
    rendering: 10000,
    painting: 5000,
  });
  assert.deepEqual(report.warnings, []);
});

test('uses the configured threshold and top-stall limit', async () => {
  const report = await analyzeTrace(parseTraceEvents(createReadStream(fixture)), {
    thresholdMs: 70,
    top: 1,
  });
  assert.equal(report.mainThread.longTaskCount, 1);
  assert.equal(report.mainThread.topTasks.length, 1);
  assert.equal(report.mainThread.threshold, 70000);
});

test('falls back to the busiest task thread and explains the choice', async () => {
  const events = [
    { ph: 'X', name: 'RunTask', pid: 1, tid: 1, ts: 0, dur: 1000 },
    { ph: 'X', name: 'RunTask', pid: 1, tid: 2, ts: 0, dur: 2000 },
  ];
  const report = await analyzeTrace(events);
  assert.equal(report.mainThread.tid, 2);
  assert.match(report.warnings[0], /selected the busiest task thread/);
});
