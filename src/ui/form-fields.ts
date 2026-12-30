/**
 * Labeled form controls for the Fixed Assets screens. Every field has a visible
 * label tied to the control; placeholders are hints only.
 */
import { escapeHtml } from './brand.ts';

/** Render a labeled text, date, or number input. */
export function labeledInput(opts: {
  readonly id: string;
  readonly name: string;
  readonly label: string;
  readonly value?: string;
  readonly required?: boolean;
  readonly hint?: string;
  readonly inputMode?: string;
  readonly readOnly?: boolean;
}): string {
  const required = opts.required === true ? ' required' : '';
  const value = opts.value !== undefined ? ' value="' + escapeHtml(opts.value) + '"' : '';
  const hint = opts.hint !== undefined ? ' placeholder="' + escapeHtml(opts.hint) + '"' : '';
  const mode = opts.inputMode !== undefined ? ' inputmode="' + escapeHtml(opts.inputMode) + '"' : '';
  const readOnly = opts.readOnly === true ? ' readonly' : '';
  return '<div class="field"><label for="' + escapeHtml(opts.id) + '">' + escapeHtml(opts.label)
    + '</label><input id="' + escapeHtml(opts.id) + '" name="' + escapeHtml(opts.name) + '"'
    + value + hint + mode + required + readOnly + '/></div>';
}

/** Render a labeled select. */
export function labeledSelect(opts: {
  readonly id: string;
  readonly name: string;
  readonly label: string;
  readonly optionsHtml: string;
}): string {
  return '<div class="field"><label for="' + escapeHtml(opts.id) + '">' + escapeHtml(opts.label)
    + '</label><select id="' + escapeHtml(opts.id) + '" name="' + escapeHtml(opts.name) + '">'
    + opts.optionsHtml + '</select></div>';
}

/** Render a labeled checkbox. Unchecked boxes omit the field on submit. */
export function labeledCheckbox(opts: {
  readonly id: string;
  readonly name: string;
  readonly label: string;
  readonly checked?: boolean;
}): string {
  const checked = opts.checked === true ? ' checked' : '';
  return '<div class="field field-check"><label for="' + escapeHtml(opts.id) + '">'
    + '<input id="' + escapeHtml(opts.id) + '" name="' + escapeHtml(opts.name)
    + '" type="checkbox" value="true"' + checked + '/> '
    + escapeHtml(opts.label) + '</label></div>';
}

/** Hidden CSRF field. */
export function csrfField(csrf: string): string {
  return '<input type="hidden" name="csrf" value="' + escapeHtml(csrf) + '"/>';
}

/** Build `<option>` tags, marking the selected value. */
export function optionTags(
  choices: readonly (readonly [string, string])[],
  selected: string,
): string {
  return choices.map(([value, label]) => {
    const sel = value === selected ? ' selected' : '';
    return '<option value="' + escapeHtml(value) + '"' + sel + '>' + escapeHtml(label) + '</option>';
  }).join('');
}
