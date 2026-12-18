import { useState } from 'react';
import { fromLocalInput, toLocalInput } from '../format.js';

const EMPTY = { feederId: '', causeCode: '', startedAt: '', restoredAt: '', customersInterrupted: '', notes: '' };

/**
 * Check the form before it is sent. The server applies the same rules again,
 * because the browser can never be the only line of defence.
 * @returns {Object<string, string>} message per field; empty when valid
 */
export function validateOutage(values, feeder) {
  const errors = {};
  if (!values.feederId) errors.feeder_id = 'Choose a feeder';
  if (!values.causeCode) errors.cause_code = 'Choose a cause';
  if (!values.startedAt) errors.started_at = 'Enter the start time';
  if (!values.restoredAt) errors.restored_at = 'Enter the restoration time';
  else if (values.startedAt && values.restoredAt <= values.startedAt) {
    errors.restored_at = 'Restoration must be after the start time';
  }
  const customers = Number(values.customersInterrupted);
  if (!Number.isInteger(customers) || customers < 1) {
    errors.customers_interrupted = 'Enter a whole number of 1 or more';
  } else if (feeder && customers > feeder.customersServed) {
    errors.customers_interrupted = `Feeder serves only ${feeder.customersServed} customers`;
  }
  return errors;
}

/**
 * Create or edit an outage. `onSubmit` receives the API payload and may
 * reject with an ApiRequestError; its field details are shown by the inputs.
 */
export default function OutageForm({ feeders, causes, initial = null, onSubmit, onCancel }) {
  const [values, setValues] = useState(
    initial
      ? {
          feederId: String(initial.feederId),
          causeCode: initial.causeCode,
          startedAt: toLocalInput(initial.startedAt),
          restoredAt: toLocalInput(initial.restoredAt),
          customersInterrupted: String(initial.customersInterrupted),
          notes: initial.notes ?? '',
        }
      : EMPTY,
  );
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState(null);
  const [saving, setSaving] = useState(false);

  const feeder = feeders.find((f) => String(f.feederId) === values.feederId);
  const set = (field) => (event) => setValues((v) => ({ ...v, [field]: event.target.value }));

  async function handleSubmit(event) {
    event.preventDefault();
    const problems = validateOutage(values, feeder);
    setErrors(problems);
    setFormError(null);
    if (Object.keys(problems).length) return;

    setSaving(true);
    try {
      await onSubmit({
        feeder_id: Number(values.feederId),
        cause_code: values.causeCode,
        started_at: fromLocalInput(values.startedAt),
        restored_at: fromLocalInput(values.restoredAt),
        customers_interrupted: Number(values.customersInterrupted),
        notes: values.notes.trim() || null,
      });
    } catch (error) {
      setSaving(false);
      if (error.details?.length) {
        setErrors(Object.fromEntries(error.details.map((d) => [d.field, d.message])));
      } else {
        setFormError(error.message);
      }
    }
  }

  // The error sits outside the <label>, so it is not read as part of the
  // field's name; role="alert" announces it to screen readers.
  const field = (name, label, control, className) => (
    <div className={className}>
      <label className="field">
        {label}
        {control}
      </label>
      {errors[name] && (
        <span className="field-error" role="alert">
          {errors[name]}
        </span>
      )}
    </div>
  );

  return (
    <form onSubmit={handleSubmit} noValidate>
      <div className="form-grid">
        {field(
          'feeder_id',
          'Feeder',
          <select value={values.feederId} onChange={set('feederId')} aria-invalid={Boolean(errors.feeder_id)}>
            <option value="">Select…</option>
            {feeders.map((f) => (
              <option key={f.feederId} value={f.feederId}>
                {f.code} · {f.substationName}
              </option>
            ))}
          </select>,
        )}
        {field(
          'cause_code',
          'Cause',
          <select value={values.causeCode} onChange={set('causeCode')} aria-invalid={Boolean(errors.cause_code)}>
            <option value="">Select…</option>
            {causes.map((c) => (
              <option key={c.causeCode} value={c.causeCode}>
                {c.description}
              </option>
            ))}
          </select>,
        )}
        {field(
          'started_at',
          'Started',
          <input type="datetime-local" value={values.startedAt} onChange={set('startedAt')} aria-invalid={Boolean(errors.started_at)} />,
        )}
        {field(
          'restored_at',
          'Restored',
          <input type="datetime-local" value={values.restoredAt} onChange={set('restoredAt')} aria-invalid={Boolean(errors.restored_at)} />,
        )}
        {field(
          'customers_interrupted',
          `Customers interrupted${feeder ? ` (of ${feeder.customersServed})` : ''}`,
          <input
            type="number"
            min="1"
            step="1"
            value={values.customersInterrupted}
            onChange={set('customersInterrupted')}
            aria-invalid={Boolean(errors.customers_interrupted)}
          />,
        )}
        {field(
          'notes',
          'Notes',
          <input type="text" maxLength={500} value={values.notes} onChange={set('notes')} />,
          'full',
        )}
      </div>
      {formError && (
        <div className="notice error" role="alert">
          {formError}
        </div>
      )}
      <div className="form-actions">
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className="primary" disabled={saving}>
          {saving ? 'Saving…' : initial ? 'Save changes' : 'Log outage'}
        </button>
      </div>
    </form>
  );
}
