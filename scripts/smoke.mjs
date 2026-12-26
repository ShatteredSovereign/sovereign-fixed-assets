import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  createStandaloneContext,
  FIXED_ASSETS_MODULE_MANIFEST,
  startFixedAssetsUiServer,
} from '../dist/index.js';

const dir = mkdtempSync(join(tmpdir(), 'sfa-smoke-'));
const bin = resolve('dist/cli/bin.js');

try {
  // 1. Verify sovereign.module.v1 manifest export
  assert.equal(FIXED_ASSETS_MODULE_MANIFEST.contract, 'sovereign.module.v1');
  assert.equal(FIXED_ASSETS_MODULE_MANIFEST.moduleContractTag, 'sovereign.fixed-assets.v1');
  assert.equal(FIXED_ASSETS_MODULE_MANIFEST.id, 'fixed-assets');
  assert.equal(FIXED_ASSETS_MODULE_MANIFEST.standalone, true);

  // 2. Verify standalone CLI binary end-to-end
  execFileSync(process.execPath, [bin, 'init', '--dir', dir], { encoding: 'utf8' });
  execFileSync(
    process.execPath,
    [bin, 'add', '--dir', dir, '--id', 'SMK-1', '--name', 'CNC Router', '--date', '2025-03-01', '--cost', '40000', '--class', '7'],
    { encoding: 'utf8' },
  );
  const f4562Json = execFileSync(
    process.execPath,
    [bin, 'form-4562', '--dir', dir, '--year', '2025', '--json'],
    { encoding: 'utf8' },
  );
  const f4562 = JSON.parse(f4562Json);
  assert.equal(f4562.form, 'IRS Form 4562');
  assert.equal(BigInt(f4562.partIV.line22TotalDeductionCents) > 0n, true);

  const glJson = execFileSync(
    process.execPath,
    [bin, 'gl-export', '--dir', dir, '--year', '2025', '--book', 'gaap'],
    { encoding: 'utf8' },
  );
  assert.equal(JSON.parse(glJson).balanced, true);

  // 3. Verify standalone local Web UI & Crown icon
  const ui = await startFixedAssetsUiServer({
    context: createStandaloneContext({ dataDir: dir, companyName: 'Smoke Test LLC', taxYear: 2025 }),
    port: 0,
  });
  try {
    const home = await fetch(ui.url + '/');
    assert.equal(home.status, 200);
    const crown = await fetch(ui.url + '/assets/crown.png');
    assert.equal(crown.status, 200);
    const health = await (await fetch(ui.url + '/api/health')).json();
    assert.equal(health.ok, true);
  } finally {
    await ui.close();
  }

  console.log('smoke: standalone CLI, local Web UI, crown emblem, and sovereign.module.v1 contract verified');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
