#!/usr/bin/env node
/**
 * Executable CLI entrypoint for sovereign-fixed-assets (sfa).
 */
import { runCli } from './main.ts';

const exitCode = await runCli(process.argv.slice(2), {
  stdout: (t) => { process.stdout.write(t); },
  stderr: (t) => { process.stderr.write(t); },
  holdUi: true,
});
if (exitCode !== 0) process.exitCode = exitCode;
