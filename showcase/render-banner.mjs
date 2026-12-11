import { createReadStream } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { analyzeTrace, formatJson, parseTraceEvents } from '../src/index.js';

const fixture = new URL('../test/fixtures/small-trace.json', import.meta.url);
const readTrace = () => parseTraceEvents(createReadStream(fixture));
const reports = await Promise.all([
  analyzeTrace(readTrace()),
  analyzeTrace(readTrace(), { thresholdMs: 0 }),
]);
const [longTaskReport, allTaskReport] = reports.map((report) => JSON.parse(formatJson(report)));

const { spanMs, thresholdMs } = longTaskReport.mainThread;
const tasks = allTaskReport.mainThread.topTasks.toSorted((a, b) => a.atMs - b.atMs);
const [first, second] = longTaskReport.mainThread.topTasks.toSorted((a, b) => a.atMs - b.atMs);

const fps = 30;
const duration = 5.6;

function cursorAt(time) {
  // The still already tells the story. Playback moves to the next stall,
  // finishes the timeline, and settles at the same first stall.
  const cue = [
    [0, first.atMs, 1],
    [1.0, first.atMs, 1],
    [2.15, second.atMs, 1],
    [3.45, second.atMs, 1],
    [4.34, spanMs, 1],
    [4.61, spanMs, 0],
    [4.62, 0, 0],
    [4.86, 0, 1],
    [5.18, first.atMs, 1],
    [duration, first.atMs, 1],
  ];
  const end = Math.max(1, cue.findIndex(([at]) => time <= at));
  const [startTime, startValue, startOpacity] = cue[end - 1];
  const [endTime, endValue, endOpacity] = cue[end];
  const fraction = (time - startTime) / (endTime - startTime);
  const ease = fraction * fraction * (3 - 2 * fraction);

  return {
    atMs: startValue + (endValue - startValue) * ease,
    opacity: startOpacity + (endOpacity - startOpacity) * ease,
  };
}

function banner(portrait, time) {
  const margin = portrait ? 64 : 105;
  const lastX = 1280 - margin;
  const trackY = portrait ? 340 : 355;
  const laneHeight = portrait ? 146 : 124;
  const laneBottom = trackY + laneHeight;
  const axisY = laneBottom + 61;
  const axisFont = portrait ? 52 : 32;
  const labelSize = portrait ? 55 : 35;
  const end = (ms) => margin + (lastX - margin) * ms / spanMs;
  const cursor = cursorAt(time);
  const cursorX = end(cursor.atMs);
  const labelColor = '#25351c';
  const subdued = '#4d5847';
  const milestones = portrait ? [0, spanMs] : [0, 50, 100, 150, spanMs];
  const titleY = portrait ? 204 : 196;
  const markCenterY = portrait ? 155 : 151;

  const lanes = tasks.map(({ atMs, durationMs }) => {
    const left = end(atMs);
    const width = end(atMs + durationMs) - left;
    const long = durationMs >= thresholdMs;
    const fill = long ? '#dceabc' : '#cfdbbf';
    const emphasis = cursor.opacity * Math.max(0, 1 - Math.abs(cursor.atMs - atMs) / 9);

    return `<rect x="${left}" y="${trackY}" width="${width}" height="${laneHeight}"
      rx="${long ? 9 : 5}" fill="${fill}"/>${long ? `
    <rect x="${left}" y="${trackY}" width="${width}" height="${laneHeight}"
      rx="9" fill="#c3df83" opacity="${emphasis}"/>
    <g fill="${labelColor}" text-anchor="middle">
      <text x="${left + width / 2}" y="${trackY + laneHeight * .47}" font-size="${portrait ? 64 : 58}" font-weight="700">${durationMs} ms</text>
      <text x="${left + width / 2}" y="${trackY + laneHeight * .79}" font-size="${portrait ? 50 : 31}">+${atMs} ms</text>
    </g>` : ''}`;
  }).join('\n');

  const ticks = milestones.map((ms) => {
    const x = end(ms);
    const anchor = ms === 0 ? 'start' : ms === spanMs ? 'end' : 'middle';
    const suffix = ms === spanMs ? ' ms' : '';
    return `<path d="M${x} ${axisY}v13"/>
    <text x="${x}" y="${axisY + (portrait ? 57 : 48)}" fill="${subdued}" stroke="none"
      font-size="${axisFont}" text-anchor="${anchor}">${ms}${suffix}</text>`;
  }).join('\n');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720" role="img">
  <title>janktrace fixture timeline</title>
  <desc>Renderer main thread, ${spanMs} milliseconds. Long tasks are ${first.durationMs} milliseconds at plus ${first.atMs} and ${second.durationMs} milliseconds at plus ${second.atMs}.</desc>
  <rect width="1280" height="720" fill="#f7f8f2"/>
  <g font-family="Liberation Sans, sans-serif">
    <g transform="translate(${margin + 48} ${markCenterY})" stroke="#25351c" fill="none" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <circle r="46"/>
      <path d="M-24 12h10V-10H4v22h19"/>
      <path d="M5-18v-9" stroke="#709344"/>
    </g>
    <text x="${margin + 130}" y="${titleY}" font-size="${portrait ? 133 : 125}" letter-spacing="-4" font-weight="700" fill="#1b241b">janktrace</text>
    ${portrait ? '' : `<text x="${lastX}" y="179" text-anchor="end" fill="${subdued}" font-family="Liberation Mono, monospace" font-size="32">small-trace.json</text>`}
    <text x="${margin}" y="${trackY - 48}" font-size="${labelSize}" font-weight="600" fill="${subdued}">Renderer main thread</text>
    <rect x="${margin}" y="${trackY}" width="${lastX - margin}" height="${laneHeight}" rx="9" fill="#eef1e6"/>
    ${lanes}
    <g stroke="#7e8b6e" stroke-width="3">
      <path d="M${margin} ${axisY}H${lastX}"/>
      ${ticks}
    </g>
    <g opacity="${cursor.opacity}" fill="#344c21" aria-hidden="true">
      <path d="M${cursorX - 10} ${trackY - 28}h20l-10 13z"/>
      <path d="M${cursorX} ${trackY - 17}V${axisY}" fill="none" stroke="#344c21" stroke-width="${portrait ? 5 : 4}"/>
    </g>
  </g>
</svg>\n`;
}

const [layout = 'desktop', target] = process.argv.slice(2);
if (!['desktop', 'portrait'].includes(layout)) {
  throw new Error('Use desktop or portrait as the first argument.');
}

if (target) {
  await mkdir(target, { recursive: true });
  for (let index = 0; index < duration * fps; index++) {
    const file = join(target, `${String(index).padStart(3, '0')}.svg`);
    await writeFile(file, banner(layout === 'portrait', index / fps));
  }
} else {
  process.stdout.write(banner(layout === 'portrait', 0));
}
