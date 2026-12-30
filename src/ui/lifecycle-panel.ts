/**
 * Full and partial disposals, plus Section 1031 real-property exchanges.
 */
import type { AssetRecord } from '../engine/types.ts';
import { csrfField, labeledInput, labeledSelect, optionTags } from './form-fields.ts';
import { escapeHtml } from './brand.ts';

const REASON_CHOICES: readonly (readonly [string, string])[] = [
  ['sale', 'Sale'],
  ['retirement', 'Retirement or abandonment'],
  ['casualty', 'Casualty or theft'],
];

/** Disposal and 1031 forms. Hidden for read-only seats. */
export function renderLifecyclePanel(opts: {
  readonly assets: readonly AssetRecord[];
  readonly readOnly: boolean;
  readonly csrf: string;
  readonly disposeId: string;
}): string {
  if (opts.readOnly) {
    return '<section class="panel" id="dispose-asset"><h2>Disposals and exchanges</h2>'
      + '<p class="muted">Read-only seat: disposals and exchanges are disabled.</p></section>';
  }
  return renderDisposeCard(opts.assets, opts.csrf, opts.disposeId) + renderExchangeCard(opts.assets, opts.csrf);
}

function renderDisposeCard(assets: readonly AssetRecord[], csrf: string, disposeId: string): string {
  const open = assets.filter((a) => a.disposal === undefined);
  if (open.length === 0) {
    return '<section class="panel" id="dispose-asset"><h2>Dispose of an asset</h2>'
      + '<p class="hint">Add an asset that is still in service before recording a sale, retirement, or partial disposition.</p></section>';
  }
  const selected = open.some((a) => a.id === disposeId) ? disposeId : (open[0]?.id ?? '');
  const choices = open.map((a) => [a.id, a.id + ' · ' + a.name] as const);
  return '<section class="panel" id="dispose-asset"><h2>Dispose of an asset</h2>'
    + '<p class="hint">Record a full sale or retirement, or a partial disposition. Use a portion of 100 for a full disposal. The Form 4797 summary updates after you save.</p>'
    + '<form class="stack-form" method="POST" action="/api/dispose">'
    + csrfField(csrf)
    + labeledSelect({ id: 'dispose-id', name: 'id', label: 'Asset', optionsHtml: optionTags(choices, selected) })
    + labeledInput({ id: 'dispose-date', name: 'disposedDate', label: 'Disposal date', required: true, hint: 'Year-month-day' })
    + labeledInput({ id: 'dispose-proceeds', name: 'proceeds', label: 'Sale proceeds', value: '0', inputMode: 'decimal' })
    + labeledInput({ id: 'dispose-expenses', name: 'sellingExpenses', label: 'Selling expenses', value: '0', inputMode: 'decimal' })
    + labeledInput({ id: 'dispose-portion', name: 'portion', label: 'Portion disposed (percent)', value: '100', inputMode: 'decimal' })
    + labeledSelect({ id: 'dispose-reason', name: 'reason', label: 'Reason', optionsHtml: optionTags(REASON_CHOICES, 'sale') })
    + labeledInput({ id: 'dispose-notes', name: 'notes', label: 'Notes (optional)' })
    + '<div class="field field-submit"><button type="submit">Record disposal</button></div>'
    + '</form></section>';
}

function renderExchangeCard(assets: readonly AssetRecord[], csrf: string): string {
  const real = assets.filter((a) => a.disposal === undefined && (a.propertyClass === 27.5 || a.propertyClass === 39));
  if (real.length === 0) {
    return '<section class="panel" id="exchange-1031"><h2>Section 1031 exchange</h2>'
      + '<p class="hint">Like-kind exchanges apply to 27.5-year residential and 39-year nonresidential real property that is still in service. Personal property is not eligible after 2017.</p></section>';
  }
  const choices = real.map((a) => [a.id, a.id + ' · ' + a.name] as const);
  return '<section class="panel" id="exchange-1031"><h2>Section 1031 exchange</h2>'
    + '<p class="hint">Relinquish real property and add the replacement with carryover basis. Boot received can create recognized gain.</p>'
    + '<form class="stack-form" method="POST" action="/api/exchange-1031">'
    + csrfField(csrf)
    + labeledSelect({
      id: 'ex-id',
      name: 'relinquishedAssetId',
      label: 'Property given up',
      optionsHtml: optionTags(choices, real[0]?.id ?? ''),
    })
    + labeledInput({ id: 'ex-date', name: 'exchangeDate', label: 'Exchange date', required: true, hint: 'Year-month-day' })
    + labeledInput({ id: 'ex-fmv', name: 'fmv', label: 'Fair market value received', required: true, inputMode: 'decimal' })
    + labeledInput({ id: 'ex-boot-rec', name: 'bootReceived', label: 'Boot received', value: '0', inputMode: 'decimal' })
    + labeledInput({ id: 'ex-boot-paid', name: 'bootPaid', label: 'Boot paid', value: '0', inputMode: 'decimal' })
    + labeledInput({ id: 'ex-rid', name: 'replacementAssetId', label: 'Replacement asset ID', required: true, hint: 'RE-002' })
    + labeledInput({ id: 'ex-rname', name: 'replacementName', label: 'Replacement asset name', required: true })
    + '<div class="field field-submit"><button type="submit">Record exchange</button></div>'
    + '</form>'
    + priorExchangeNote(assets)
    + '</section>';
}

function priorExchangeNote(assets: readonly AssetRecord[]): string {
  const exchanged = assets.filter((a) => a.disposal?.reason === 'exchange-1031');
  if (exchanged.length === 0) return '';
  const items = exchanged.map((a) => escapeHtml(a.id) + ' → ' + escapeHtml(a.disposal?.notes ?? 'replacement')).join('; ');
  return '<p class="hint">Recorded exchanges: ' + items + '</p>';
}
