function milliseconds(microseconds) {
  return microseconds / 1000;
}

function formatDuration(microseconds) {
  const value = milliseconds(microseconds);
  if (value >= 1000) return `${(value / 1000).toFixed(2)} s`;
  if (value >= 100) return `${value.toFixed(1)} ms`;
  return `${value.toFixed(2)} ms`;
}

function plainReport(report) {
  if (!report.mainThread) return report;
  const main = report.mainThread;
  return {
    traceEventCount: report.traceEventCount,
    mainThread: {
      pid: main.pid,
      tid: main.tid,
      name: main.name,
      spanMs: milliseconds(main.span),
      completeEventCount: main.completeEventCount,
      taskCount: main.taskCount,
      taskTimeMs: milliseconds(main.taskTime),
      thresholdMs: milliseconds(main.threshold),
      longTaskCount: main.longTaskCount,
      longTaskTimeMs: milliseconds(main.longTaskTime),
      worstTaskMs: main.worstTask ? milliseconds(main.worstTask.duration) : null,
      topTasks: main.topTasks.map((task) => ({
        name: task.name,
        atMs: milliseconds(task.timestamp - main.startTimestamp),
        durationMs: milliseconds(task.duration),
      })),
      inclusiveActivityMs: Object.fromEntries(
        Object.entries(main.activity).map(([name, duration]) => [
          name,
          milliseconds(duration),
        ]),
      ),
    },
    warnings: report.warnings,
  };
}

export function formatJson(report) {
  return `${JSON.stringify(plainReport(report), null, 2)}\n`;
}

export function formatText(report, { source = 'trace' } = {}) {
  const lines = [`janktrace  ${source}`];
  const main = report.mainThread;
  if (!main) {
    lines.push('no complete trace events found');
    for (const warning of report.warnings) lines.push(`warning: ${warning}`);
    return `${lines.join('\n')}\n`;
  }

  const label = main.name ?? 'unknown';
  lines.push(`main thread  ${label} (pid ${main.pid}, tid ${main.tid})`);
  lines.push(
    `trace span   ${formatDuration(main.span)} · ${main.completeEventCount} complete events · ${main.taskCount} tasks`,
  );
  lines.push(
    `long tasks   ${main.longTaskCount} at or above ${formatDuration(main.threshold)} · ${formatDuration(main.longTaskTime)} blocked`,
  );
  lines.push(
    `worst task   ${main.worstTask ? formatDuration(main.worstTask.duration) : 'none'}`,
  );

  if (main.topTasks.length > 0) {
    lines.push('', 'top stalls');
    for (const task of main.topTasks) {
      const relative = task.timestamp - main.startTimestamp;
      lines.push(
        `  ${formatDuration(task.duration).padStart(10)}  at +${formatDuration(relative).padEnd(10)}  ${task.name}`,
      );
    }
  }

  const activity = Object.entries(main.activity);
  if (activity.length > 0) {
    lines.push('', 'inclusive activity');
    for (const [name, duration] of activity) {
      lines.push(`  ${formatDuration(duration).padStart(10)}  ${name}`);
    }
  }

  for (const warning of report.warnings) lines.push('', `warning: ${warning}`);
  return `${lines.join('\n')}\n`;
}
