import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFile, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import test from 'node:test';

const exec = promisify(execFile);
const gzipAsync = promisify(gzip);
const cli = fileURLToPath(new URL('../bin/janktrace.js', import.meta.url));
const fixture = fileURLToPath(new URL('./fixtures/small-trace.json', import.meta.url));

test('CLI analyzes a trace', async () => {
  const { stdout, stderr } = await exec(process.execPath, [cli, fixture]);
  assert.equal(stderr, '');
  assert.match(stdout, /CrRendererMain/);
  assert.match(stdout, /80\.00 ms/);
});

test('CLI reads gzipped traces', async (context) => {
  const target = join(tmpdir(), `janktrace-${process.pid}-${Date.now()}.json.gz`);
  context.after(() => unlink(target).catch(() => {}));
  await writeFile(target, await gzipAsync(await readFile(fixture)));
  const { stdout } = await exec(process.execPath, [cli, target]);
  assert.match(stdout, /CrRendererMain/);
});

test('CLI budget mode exits 1 after writing the report', async () => {
  await assert.rejects(
    exec(process.execPath, [cli, '--budget', '70', '--json', fixture]),
    (error) => {
      assert.equal(error.code, 1);
      assert.equal(JSON.parse(error.stdout).mainThread.worstTaskMs, 80);
      return true;
    },
  );
});

test('CLI returns usage errors separately', async () => {
  await assert.rejects(exec(process.execPath, [cli, '--wat']), (error) => {
    assert.equal(error.code, 2);
    assert.match(error.stderr, /unknown option/);
    return true;
  });
});
