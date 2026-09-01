const TASK_NAMES = new Set([
  'RunTask',
  'ThreadControllerImpl::RunTask',
  'ThreadPool_RunTask',
  'TaskGraphRunner::RunTask',
]);

const MAIN_THREAD_PATTERN = /^(CrRendererMain|RendererMain)$/i;

const CATEGORIES = [
  {
    name: 'garbage collection',
    test: (event) => /(^|[._:])gc($|[._:])|garbagecollect/i.test(event.name),
  },
  {
    name: 'scripting',
    test: (event) =>
      /EvaluateScript|FunctionCall|EventDispatch|TimerFire|RunMicrotasks|v8\.execute/i.test(
        event.name,
      ),
  },
  {
    name: 'rendering',
    test: (event) => /UpdateLayoutTree|Layout|PrePaint|HitTest/i.test(event.name),
  },
  {
    name: 'painting',
    test: (event) => /Paint|Raster|Composite|Commit/i.test(event.name),
  },
];

function threadKey(pid, tid) {
  return `${pid}:${tid}`;
}

function newThread(pid, tid) {
  return {
    pid,
    tid,
    name: null,
    eventCount: 0,
    completeEventCount: 0,
    firstTimestamp: Infinity,
    lastTimestamp: -Infinity,
    taskCount: 0,
    taskTime: 0,
    longTaskCount: 0,
    longTaskTime: 0,
    worstTask: null,
    topTasks: [],
    activity: new Map(),
  };
}

function insertTopTask(tasks, task, limit) {
  if (limit === 0) return;
  const index = tasks.findIndex((entry) => entry.duration < task.duration);
  if (index === -1) tasks.push(task);
  else tasks.splice(index, 0, task);
  if (tasks.length > limit) tasks.length = limit;
}

function classify(event) {
  for (const category of CATEGORIES) {
    if (category.test(event)) return category.name;
  }
  return null;
}

function chooseMainThread(threads) {
  const values = [...threads.values()];
  const named = values.filter((thread) => MAIN_THREAD_PATTERN.test(thread.name ?? ''));
  const candidates = named.length > 0 ? named : values;
  return candidates
    .filter((thread) => thread.taskCount > 0 || thread.completeEventCount > 0)
    .sort(
      (left, right) =>
        right.taskTime - left.taskTime ||
        right.completeEventCount - left.completeEventCount,
    )[0];
}

/** Analyze an async iterable of Chrome trace events. Durations are microseconds. */
export async function analyzeTrace(
  events,
  { thresholdMs = 50, top = 8 } = {},
) {
  if (!Number.isFinite(thresholdMs) || thresholdMs < 0) {
    throw new RangeError('thresholdMs must be a non-negative number');
  }
  if (!Number.isInteger(top) || top < 0 || top > 100) {
    throw new RangeError('top must be an integer between 0 and 100');
  }

  const threshold = thresholdMs * 1000;
  const threads = new Map();
  const threadNames = new Map();
  let traceEventCount = 0;

  const getThread = (pid, tid) => {
    const key = threadKey(pid, tid);
    if (!threads.has(key)) threads.set(key, newThread(pid, tid));
    return threads.get(key);
  };

  for await (const event of events) {
    traceEventCount += 1;
    if (!event || typeof event !== 'object') continue;

    if (
      event.ph === 'M' &&
      event.name === 'thread_name' &&
      event.args &&
      typeof event.args.name === 'string'
    ) {
      const key = threadKey(event.pid, event.tid);
      threadNames.set(key, event.args.name);
      if (threads.has(key)) threads.get(key).name = event.args.name;
      continue;
    }

    if (
      event.ph !== 'X' ||
      !Number.isFinite(event.ts) ||
      !Number.isFinite(event.dur) ||
      event.dur < 0
    ) {
      continue;
    }

    const thread = getThread(event.pid, event.tid);
    thread.name ??= threadNames.get(threadKey(event.pid, event.tid)) ?? null;
    thread.eventCount += 1;
    thread.completeEventCount += 1;
    thread.firstTimestamp = Math.min(thread.firstTimestamp, event.ts);
    thread.lastTimestamp = Math.max(thread.lastTimestamp, event.ts + event.dur);

    if (TASK_NAMES.has(event.name)) {
      thread.taskCount += 1;
      thread.taskTime += event.dur;
      if (event.dur >= threshold) {
        const task = {
          name: event.name,
          timestamp: event.ts,
          duration: event.dur,
        };
        thread.longTaskCount += 1;
        thread.longTaskTime += event.dur;
        if (!thread.worstTask || event.dur > thread.worstTask.duration) {
          thread.worstTask = task;
        }
        insertTopTask(thread.topTasks, task, top);
      }
      continue;
    }

    const category = classify(event);
    if (category) {
      thread.activity.set(category, (thread.activity.get(category) ?? 0) + event.dur);
    }
  }

  const main = chooseMainThread(threads);
  if (!main) {
    return {
      traceEventCount,
      mainThread: null,
      warnings: ['No complete events were found in the trace.'],
    };
  }

  const warnings = [];
  if (!main.name || !MAIN_THREAD_PATTERN.test(main.name)) {
    warnings.push(
      'No renderer-main thread metadata was found; selected the busiest task thread.',
    );
  }
  if (main.taskCount === 0) {
    warnings.push('No recognized top-level task events were found on the selected thread.');
  }

  return {
    traceEventCount,
    mainThread: {
      pid: main.pid,
      tid: main.tid,
      name: main.name,
      span: Math.max(0, main.lastTimestamp - main.firstTimestamp),
      startTimestamp: main.firstTimestamp,
      completeEventCount: main.completeEventCount,
      taskCount: main.taskCount,
      taskTime: main.taskTime,
      threshold: threshold,
      longTaskCount: main.longTaskCount,
      longTaskTime: main.longTaskTime,
      worstTask: main.worstTask,
      topTasks: main.topTasks,
      activity: Object.fromEntries(
        [...main.activity.entries()].sort((left, right) => right[1] - left[1]),
      ),
    },
    warnings,
  };
}
