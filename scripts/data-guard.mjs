import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const files = new Set(
  [
    ...execFileSync('git', ['ls-files'], { encoding: 'utf8' }).split('\n'),
    ...execFileSync('git', ['diff', '--cached', '--name-only'], { encoding: 'utf8' }).split('\n'),
  ].filter(Boolean),
);

const BAD_PATHS = [
  /\.(sqlite|sqlite3|db)(-wal|-shm|-journal)?$/i,
  /(^|\/)\.env(\.|$)/,
];
const BAD_CONTENT = [
  { name: 'SSN or ITIN-shaped number', re: /\b[0-9]{3}-[0-9]{2}-[0-9]{4}\b/ },
  { name: 'EIN-shaped number', re: /\b[0-9]{2}-[0-9]{7}\b/ },
];
const SKIP = new Set(['package-lock.json', 'scripts/data-guard.mjs']);

const findings = [];
for (const file of files) {
  if (BAD_PATHS.some((re) => re.test(file))) findings.push(`${file}: disallowed file type`);
  if (SKIP.has(file)) continue;
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    continue;
  }
  text.split('\n').forEach((line, i) => {
    if (line.includes('data-guard: allow')) return;
    for (const { name, re } of BAD_CONTENT) if (re.test(line)) findings.push(`${file}:${i + 1}: ${name}`);
  });
}

if (findings.length > 0) {
  console.error('data-guard: possible real data found:\n  ' + findings.join('\n  '));
  process.exit(1);
}
console.log(`data-guard: ${files.size} files checked, nothing found`);
