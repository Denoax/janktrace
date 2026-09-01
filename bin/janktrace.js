#!/usr/bin/env node

import { createReadStream } from 'node:fs';
import { extname } from 'node:path';
import { createGunzip } from 'node:zlib';
import { analyzeTrace } from '../src/analyze.js';
import { formatJson, formatText } from '../src/report.js';
import { parseTraceEvents } from '../src/trace-event-stream.js';

const HELP = `Usage: janktrace [options] <trace.json|trace.json.gz|->

Stream a Chrome performance trace and report main-thread stalls.

Options:
  --threshold <ms>  Long-task threshold (default: 50)
  --budget <ms>     Exit 1 when the worst task exceeds this duration
  --top <count>     Number of stalls to print (default: 8)
  --json            Write machine-readable JSON
  -h, --help        Show this help
  -v, --version     Show the version
`;

function fail(message, code = 2) {
  process.stderr.write(`janktrace: ${message}\n`);
  process.exitCode = code;
}

function numericOption(value, option) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) {
    throw new Error(`${option} expects a non-negative number`);
  }
  return number;
}

function parseArguments(argv) {
  const options = { source: null, thresholdMs: 50, budgetMs: null, top: 8, json: false };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '-h' || argument === '--help') return { help: true };
    if (argument === '-v' || argument === '--version') return { version: true };
    if (argument === '--json') {
      options.json = true;
      continue;
    }
    if (argument === '--threshold' || argument === '--budget' || argument === '--top') {
      const value = argv[index + 1];
      if (value === undefined) throw new Error(`${argument} needs a value`);
      index += 1;
      if (argument === '--threshold') options.thresholdMs = numericOption(value, argument);
      if (argument === '--budget') options.budgetMs = numericOption(value, argument);
      if (argument === '--top') {
        options.top = numericOption(value, argument);
        if (!Number.isInteger(options.top) || options.top > 100) {
          throw new Error('--top expects an integer from 0 to 100');
        }
      }
      continue;
    }
    if (argument.startsWith('-') && argument !== '-') {
      throw new Error(`unknown option ${argument}`);
    }
    if (options.source !== null) throw new Error('only one trace can be analyzed at a time');
    options.source = argument;
  }
  if (options.source === null) throw new Error('missing trace path');
  return options;
}

function openTrace(source) {
  if (source === '-') return process.stdin;
  const stream = createReadStream(source);
  if (extname(source).toLowerCase() === '.gz') return stream.pipe(createGunzip());
  return stream;
}

async function main() {
  let options;
  try {
    options = parseArguments(process.argv.slice(2));
  } catch (error) {
    fail(error.message);
    process.stderr.write('Run janktrace --help for usage.\n');
    return;
  }

  if (options.help) {
    process.stdout.write(HELP);
    return;
  }
  if (options.version) {
    process.stdout.write('0.1.0\n');
    return;
  }

  try {
    const report = await analyzeTrace(parseTraceEvents(openTrace(options.source)), options);
    process.stdout.write(
      options.json ? formatJson(report) : formatText(report, { source: options.source }),
    );
    const worstMs = report.mainThread?.worstTask?.duration / 1000;
    if (options.budgetMs !== null && worstMs > options.budgetMs) process.exitCode = 1;
  } catch (error) {
    fail(error.message, 1);
  }
}

await main();
