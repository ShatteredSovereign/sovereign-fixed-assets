/**
 * Asset register: list, view, add, edit, and remove fixed assets from the dashboard.
 */
import { formatCents } from '../core/money.ts';
import type { AssetRecord } from '../engine/types.ts';
import { bpsToPercent } from './asset-fields.ts';
import { escapeHtml } from './brand.ts';
import { csrfField, labeledCheckbox, labeledInput, labeledSelect, optionTags } from './form-fields.ts';
import { disposalReasonLabel, listedPropertyLabel, methodLabel } from './labels.ts';

const CLASS_CHOICES: readonly (readonly [string, string])[] = [
  ['3', '3-year MACRS'],
  ['5', '5-year MACRS'],
  ['7', '7-year MACRS'],
  ['10', '10-year MACRS'],
  ['15', '15-year MACRS'],
  ['20', '20-year MACRS'],
  ['27.5', '27.5-year residential rental'],
  ['39', '39-year nonresidential'],
  ['str-39', 'Short-term rental, 39-year'],
];

const LISTED_CHOICES: readonly (readonly [string, string])[] = [
  ['none', 'Not listed property'],
  ['passenger-auto', 'Passenger automobile (Section 280F)'],
  ['heavy-suv', 'Heavy SUV (Section 280F)'],
  ['other-listed', 'Other listed property'],
];

const TAX_METHOD_CHOICES: readonly (readonly [string, string])[] = [
  ['macrs-gds', 'MACRS general depreciation'],
  ['macrs-ads', 'MACRS alternative depreciation'],
];

const GAAP_METHOD_CHOICES: readonly (readonly [string, string])[] = [
  ['sl', 'Straight-line'],
  ['ddb', 'Double-declining balance'],
  ['uop', 'Units of production'],
];

/** Register table plus add/edit forms. */
export function renderRegisterPanel(opts: {
  readonly assets: readonly AssetRecord[];
  readonly readOnly: boolean;
  readonly csrf: string;
  readonly viewId: string;
  readonly editId: string;
}): string {
  const selected = opts.assets.find((a) => a.id === opts.viewId || a.id === opts.editId);
  return [
    '<section class="panel" id="asset-register"><h2>Asset Register</h2>',
    renderRegisterTable(opts.assets, opts.readOnly),
    selected !== undefined ? renderAssetDetail(selected) : '',
    opts.readOnly
      ? '<p class="muted">Read-only seat: asset mutations are disabled.</p>'
      : renderAddOrEditForm(opts.assets, opts.csrf, opts.editId),
    '</section>',
  ].join('');
}

function renderRegisterTable(assets: readonly AssetRecord[], readOnly: boolean): string {
  const rows = assets.length === 0
    ? '<tr><td colspan="8" class="muted">No assets in the register yet. Add an asset below or import a spreadsheet.</td></tr>'
    : assets.map((a) => registerRow(a, readOnly)).join('');
  return '<div class="table-wrap"><table class="data-table"><thead><tr>'
    + '<th class="id-cell">ID</th><th>Asset</th><th>Placed in service</th>'
    + '<th class="num">Cost</th><th>Class</th><th>Listed property</th>'
    + '<th>Status</th><th>Actions</th>'
    + '</tr></thead><tbody>' + rows + '</tbody></table></div>';
}

function registerRow(asset: AssetRecord, readOnly: boolean): string {
  const status = asset.disposal === undefined
    ? 'In service'
    : disposalReasonLabel(asset.disposal.reason) + ' · ' + asset.disposal.disposedDate;
  return '<tr>'
    + '<td class="id-cell">' + escapeHtml(asset.id) + '</td>'
    + '<td>' + escapeHtml(asset.name) + '</td>'
    + '<td class="nowrap">' + escapeHtml(asset.placedInServiceDate) + '</td>'
    + '<td class="num" data-cpa-numeric>' + formatCents(asset.costCents) + '</td>'
    + '<td class="nowrap">' + escapeHtml(classText(asset)) + '</td>'
    + '<td>' + escapeHtml(listedPropertyLabel(asset.listedProperty)) + '</td>'
    + '<td>' + escapeHtml(status) + '</td>'
    + '<td class="actions-cell">' + actionLinks(asset, readOnly) + '</td>'
    + '</tr>';
}

function classText(asset: AssetRecord): string {
  if (asset.isShortTermRental === true || asset.assetClass === 'str-39') return 'STR 39-year';
  return String(asset.propertyClass) + '-year';
}

function actionLinks(asset: AssetRecord, readOnly: boolean): string {
  const view = '<a href="/?view=' + encodeURIComponent(asset.id) + '#asset-register">View</a>';
  if (readOnly) return view;
  const edit = '<a href="/?edit=' + encodeURIComponent(asset.id) + '#asset-register">Edit</a>';
  const dispose = asset.disposal === undefined
    ? '<a href="/?dispose=' + encodeURIComponent(asset.id) + '#dispose-asset">Dispose</a>'
    : '';
  return view + ' · ' + edit + (dispose.length > 0 ? ' · ' + dispose : '');
}

function renderAssetDetail(asset: AssetRecord): string {
  const acquired = asset.acquisitionDate ?? asset.acquiredDate ?? 'Not recorded';
  const disposal = asset.disposal === undefined
    ? 'None'
    : disposalReasonLabel(asset.disposal.reason) + ' on ' + asset.disposal.disposedDate
      + ' · proceeds ' + formatCents(asset.disposal.proceedsCents)
      + ' · portion ' + bpsToPercent(asset.disposal.disposedPortionBps) + '%';
  return '<div class="detail-card" id="asset-detail"><h3>Asset details</h3>'
    + detailLine('ID', asset.id)
    + detailLine('Name', asset.name)
    + detailLine('Placed in service', asset.placedInServiceDate)
    + detailLine('Acquisition date', acquired)
    + detailLine('Cost', formatCents(asset.costCents))
    + detailLine('Section 179 requested', formatCents(asset.sec179RequestedCents))
    + detailLine('Bonus depreciation', asset.bonusOptOut ? 'Elected out' : 'Claim if eligible')
    + detailLine('Listed property', listedPropertyLabel(asset.listedProperty))
    + detailLine('Business use', bpsToPercent(asset.businessUseBps) + '%')
    + detailLine('Tax method', methodLabel(asset.taxMethod))
    + detailLine('GAAP method', methodLabel(asset.gaap.method) + ', ' + String(asset.gaap.usefulLifeYears) + ' years')
    + detailLine('Disposal', disposal)
    + '</div>';
}

function detailLine(label: string, value: string): string {
  return '<div class="detail-line"><span class="detail-label">' + escapeHtml(label)
    + '</span><span>' + escapeHtml(value) + '</span></div>';
}

function renderAddOrEditForm(assets: readonly AssetRecord[], csrf: string, editId: string): string {
  const editing = assets.find((a) => a.id === editId);
  if (editId.length > 0 && editing === undefined) {
    return '<p class="hint err">That asset is not in the register.</p>' + renderAssetForm(csrf, undefined);
  }
  return renderAssetForm(csrf, editing) + (editing !== undefined ? renderRemoveForm(csrf, editing.id) : '');
}

function renderAssetForm(csrf: string, editing: AssetRecord | undefined): string {
  const values = formValues(editing);
  return '<h3>' + escapeHtml(values.title) + '</h3>'
    + '<form class="stack-form" method="POST" action="' + values.action + '">'
    + csrfField(csrf)
    + identityFields(values)
    + taxFields(values)
    + gaapFields(values)
    + '<div class="field field-submit"><button type="submit">' + values.submitLabel + '</button></div>'
    + '</form>';
}

interface FormValues {
  readonly prefix: string;
  readonly action: string;
  readonly title: string;
  readonly submitLabel: string;
  readonly readOnlyId: boolean;
  readonly id: string;
  readonly name: string;
  readonly placedInServiceDate: string;
  readonly acquisitionDate: string;
  readonly cost: string;
  readonly propertyClass: string;
  readonly sec179: string;
  readonly bonusOptOut: boolean;
  readonly listedProperty: string;
  readonly businessUse: string;
  readonly taxMethod: string;
  readonly gaapMethod: string;
  readonly gaapLife: string;
  readonly salvage: string;
}

function formValues(editing: AssetRecord | undefined): FormValues {
  if (editing === undefined) return emptyFormValues();
  return filledFormValues(editing);
}

function emptyFormValues(): FormValues {
  return {
    prefix: 'add', action: '/api/assets', title: 'Add a fixed asset', submitLabel: 'Add asset',
    readOnlyId: false, id: '', name: '', placedInServiceDate: '', acquisitionDate: '', cost: '',
    propertyClass: '5', sec179: '0', bonusOptOut: false, listedProperty: 'none', businessUse: '100',
    taxMethod: 'macrs-gds', gaapMethod: 'sl', gaapLife: '', salvage: '0',
  };
}

function filledFormValues(editing: AssetRecord): FormValues {
  return {
    prefix: 'edit', action: '/api/assets/update', title: 'Edit ' + editing.name, submitLabel: 'Save changes',
    readOnlyId: true, id: editing.id, name: editing.name, placedInServiceDate: editing.placedInServiceDate,
    acquisitionDate: editing.acquisitionDate ?? editing.acquiredDate ?? '',
    cost: centsInput(editing.costCents), propertyClass: classValue(editing),
    sec179: centsInput(editing.sec179RequestedCents), bonusOptOut: editing.bonusOptOut,
    listedProperty: editing.listedProperty, businessUse: bpsToPercent(editing.businessUseBps),
    taxMethod: editing.taxMethod, gaapMethod: editing.gaap.method,
    gaapLife: String(editing.gaap.usefulLifeYears), salvage: centsInput(editing.gaap.salvageValueCents),
  };
}

function identityFields(values: FormValues): string {
  const p = values.prefix;
  return labeledInput({ id: p + '-id', name: 'id', label: 'Asset ID', value: values.id, required: true, hint: 'FA-001', readOnly: values.readOnlyId })
    + labeledInput({ id: p + '-name', name: 'name', label: 'Asset name', value: values.name, required: true })
    + labeledInput({ id: p + '-pis', name: 'placedInServiceDate', label: 'Date placed in service', value: values.placedInServiceDate, required: true, hint: 'Year-month-day' })
    + labeledInput({ id: p + '-acq', name: 'acquisitionDate', label: 'Acquisition date', value: values.acquisitionDate, hint: 'Needed for bonus depreciation after January 19, 2025' })
    + labeledInput({ id: p + '-cost', name: 'cost', label: 'Cost', value: values.cost, required: true, hint: '25000.00', inputMode: 'decimal' })
    + labeledSelect({ id: p + '-class', name: 'propertyClass', label: 'MACRS class', optionsHtml: optionTags(CLASS_CHOICES, values.propertyClass) });
}

function taxFields(values: FormValues): string {
  const p = values.prefix;
  return labeledInput({ id: p + '-179', name: 'sec179', label: 'Section 179 election', value: values.sec179, inputMode: 'decimal' })
    + labeledCheckbox({ id: p + '-bonus', name: 'bonusOptOut', label: 'Elect out of bonus depreciation', checked: values.bonusOptOut })
    + labeledSelect({ id: p + '-listed', name: 'listedProperty', label: 'Listed property / vehicle', optionsHtml: optionTags(LISTED_CHOICES, values.listedProperty) })
    + labeledInput({ id: p + '-biz', name: 'businessUse', label: 'Business-use percentage', value: values.businessUse, inputMode: 'decimal' })
    + labeledSelect({ id: p + '-tax-method', name: 'taxMethod', label: 'Tax depreciation method', optionsHtml: optionTags(TAX_METHOD_CHOICES, values.taxMethod) });
}

function gaapFields(values: FormValues): string {
  const p = values.prefix;
  return labeledSelect({ id: p + '-gaap-method', name: 'gaapMethod', label: 'GAAP book method', optionsHtml: optionTags(GAAP_METHOD_CHOICES, values.gaapMethod) })
    + labeledInput({ id: p + '-gaap-life', name: 'gaapLife', label: 'GAAP useful life (years)', value: values.gaapLife, hint: 'Defaults to the MACRS class' })
    + labeledInput({ id: p + '-salvage', name: 'salvage', label: 'GAAP salvage value', value: values.salvage, inputMode: 'decimal' });
}

function classValue(asset: AssetRecord): string {
  if (asset.isShortTermRental === true || asset.assetClass === 'str-39') return 'str-39';
  return String(asset.propertyClass);
}

function centsInput(cents: bigint): string {
  const whole = cents / 100n;
  const frac = (cents % 100n).toString().padStart(2, '0');
  return whole.toString() + '.' + frac;
}

function renderRemoveForm(csrf: string, assetId: string): string {
  return '<form class="stack-form remove-form" method="POST" action="/api/assets/remove">'
    + csrfField(csrf)
    + '<input type="hidden" name="id" value="' + escapeHtml(assetId) + '"/>'
    + '<p class="hint">Remove this asset from the register. This cannot be undone from this screen.</p>'
    + '<button type="submit" class="btn-danger">Remove asset</button>'
    + '</form>';
}
