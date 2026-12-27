/**
 * Workspace-oriented CLI commands: CSV import/export and the local Web UI.
 */
import { resolve } from 'node:path';
import {
  exportAssetsToCsv,
  importAssetsFromCsvDetailed,
  readRegularFileSafe,
  startFixedAssetsUiServer,
  writeFileAtomic,
  type CsvImportFormat,
} from '../index.ts';
import { openWorkspaceContext } from '../store/workspace-context.ts';
import { resolveLicensePublicKey } from '../support/license-public-key.ts';
import { flagStr, openStore, toJson, type FlagMap } from './commands.ts';
import { LICENSE_HELP, runLicenseFromCli } from './license-command.ts';
import { openUiInBrowser, parseUiLaunchOptions, type UiLaunchHooks } from './ui-launch.ts';

export { LICENSE_HELP, runLicenseFromCli };

/** Import fixed assets from CSV (Sovereign, Asset Keeper Pro, Fixed Assets CS, or QuickBooks). */
export function cmdImportCsv(flags: FlagMap): string {
  const store = openStore(flags);
  const file = flagStr(flags, 'file');
  const format = flagStr(flags, 'format', 'auto') as CsvImportFormat;
  const result = importAssetsFromCsvDetailed(readRegularFileSafe(resolve(file)), format);
  const count = store.importAssets(result.assets);
  if (flags.has('json')) return toJson({ imported: count, warnings: result.warnings });
  const warn = result.warnings.length > 0 ? ` (${String(result.warnings.length)} review warning(s))` : '';
  return `Imported ${count} fixed assets from ${file}${warn}`;
}

/** Export fixed assets to formula-safe Sovereign CSV. */
export function cmdExportCsv(flags: FlagMap): string {
  const store = openStore(flags);
  const csv = exportAssetsToCsv(store.listAssets());
  const out = flags.get('out');
  if (out !== undefined) {
    writeFileAtomic(resolve(out), csv);
    return `Exported CSV to ${out}`;
  }
  return csv;
}

let activeUiServer: { close(): Promise<void> } | null = null;

/** Start the local loopback Web UI server. */
export async function cmdUi(flags: FlagMap, hooks: UiLaunchHooks = {}): Promise<string> {
  const dir = resolve(flagStr(flags, 'dir', process.cwd()));
  const launch = parseUiLaunchOptions(flags);
  const year = flags.has('year') ? Number(flagStr(flags, 'year')) : undefined;
  const context = openWorkspaceContext({ dataDir: dir, ...(year !== undefined ? { taxYear: year } : {}) });
  const licensePublicKey = resolveLicensePublicKey(flags.get('public-key-file'), process.env['SOVEREIGN_LICENSE_PUBLIC_KEY']);
  const server = await startFixedAssetsUiServer({
    context,
    port: launch.port,
    host: launch.host,
    licensePublicKey,
  });
  activeUiServer = server;
  if (launch.open) await openUiInBrowser(server.url, hooks);
  return `Sovereign Fixed Assets UI running at ${server.url} (Data: ${dir}/fixed-assets)`;
}

/** Close the UI server started by `cmdUi`, if one is running. */
export async function closeActiveUiServer(): Promise<void> {
  if (activeUiServer === null) return;
  const server = activeUiServer;
  activeUiServer = null;
  await server.close();
}
