import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ApiRequestError } from '../api.js';
import { DataTable, KpiTile } from './common.jsx';
import OutageForm, { validateOutage } from './OutageForm.jsx';

const feeders = [{ feederId: 1, code: 'A-101', substationName: 'Alpha', customersServed: 1000 }];
const causes = [{ causeCode: 'VEG', description: 'Vegetation' }];

function fill(label, value) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

function fillValidForm() {
  fill('Feeder', '1');
  fill('Cause', 'VEG');
  fill('Started', '2026-12-01T08:00');
  fill('Restored', '2026-12-01T09:30');
  fill(/Customers interrupted/, '120');
}

describe('KpiTile', () => {
  it('marks a fall as good when lower is better', () => {
    render(<KpiTile label="SAIDI" value={90} prior={100} priorLabel="vs 2025" />);
    const delta = screen.getByText(/10\.0%/);
    expect(delta).toHaveClass('good');
    expect(delta).toHaveTextContent('▼');
  });

  it('marks a rise as bad when lower is better, and good when higher is better', () => {
    const { unmount } = render(<KpiTile label="SAIDI" value={120} prior={100} priorLabel="vs 2025" />);
    expect(screen.getByText(/20\.0%/)).toHaveClass('bad');
    unmount();
    render(<KpiTile label="Coverage" value={120} prior={100} priorLabel="vs before" lowerIsBetter={false} />);
    expect(screen.getByText(/20\.0%/)).toHaveClass('good');
  });
});

describe('DataTable', () => {
  const columns = [
    { key: 'name', header: 'Name' },
    { key: 'value', header: 'Value', numeric: true },
  ];
  const rows = [
    { name: 'b', value: 2 },
    { name: 'c', value: 3 },
    { name: 'a', value: 1 },
  ];
  const firstColumn = () => screen.getAllByRole('row').slice(1).map((row) => row.cells[0].textContent);

  it('sorts descending on the first click and ascending on the second', () => {
    render(<DataTable columns={columns} rows={rows} sortable />);
    expect(firstColumn()).toEqual(['b', 'c', 'a']);
    fireEvent.click(screen.getByRole('button', { name: 'Value' }));
    expect(firstColumn()).toEqual(['c', 'b', 'a']);
    fireEvent.click(screen.getByRole('button', { name: /Value/ }));
    expect(firstColumn()).toEqual(['a', 'b', 'c']);
  });

  it('shows the empty message when there are no rows', () => {
    render(<DataTable columns={columns} rows={[]} empty="Nothing here." />);
    expect(screen.getByText('Nothing here.')).toBeInTheDocument();
  });
});

describe('validateOutage', () => {
  const valid = {
    feederId: '1',
    causeCode: 'VEG',
    startedAt: '2026-12-01T08:00',
    restoredAt: '2026-12-01T09:30',
    customersInterrupted: '120',
  };

  it('accepts a complete record', () => {
    expect(validateOutage(valid, feeders[0])).toEqual({});
  });

  it('rejects a restoration before the start and too many customers', () => {
    const errors = validateOutage({ ...valid, restoredAt: '2026-12-01T07:00', customersInterrupted: '5000' }, feeders[0]);
    expect(errors.restored_at).toMatch(/after the start/);
    expect(errors.customers_interrupted).toMatch(/serves only 1000/);
  });
});

describe('OutageForm', () => {
  it('does not submit an empty form and shows what is missing', () => {
    const onSubmit = vi.fn();
    render(<OutageForm feeders={feeders} causes={causes} onSubmit={onSubmit} onCancel={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Log outage' }));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByText('Choose a feeder')).toBeInTheDocument();
    expect(screen.getByLabelText('Feeder')).toHaveAttribute('aria-invalid', 'true');
  });

  it('submits the API payload with ISO timestamps', async () => {
    const onSubmit = vi.fn().mockResolvedValue();
    render(<OutageForm feeders={feeders} causes={causes} onSubmit={onSubmit} onCancel={() => {}} />);
    fillValidForm();
    fireEvent.click(screen.getByRole('button', { name: 'Log outage' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0][0]).toEqual({
      feeder_id: 1,
      cause_code: 'VEG',
      started_at: new Date('2026-12-01T08:00').toISOString(),
      restored_at: new Date('2026-12-01T09:30').toISOString(),
      customers_interrupted: 120,
      notes: null,
    });
  });

  it('shows field errors returned by the server', async () => {
    const error = new ApiRequestError(422, {
      error: { message: 'Request failed validation', details: [{ field: 'restored_at', message: 'Restoration time is in the future' }] },
    });
    render(<OutageForm feeders={feeders} causes={causes} onSubmit={vi.fn().mockRejectedValue(error)} onCancel={() => {}} />);
    fillValidForm();
    fireEvent.click(screen.getByRole('button', { name: 'Log outage' }));
    expect(await screen.findByText('Restoration time is in the future')).toBeInTheDocument();
  });

  it('pre-fills the form when editing', () => {
    const initial = {
      feederId: 1,
      causeCode: 'VEG',
      startedAt: new Date('2026-12-01T08:00').toISOString(),
      restoredAt: new Date('2026-12-01T09:30').toISOString(),
      customersInterrupted: 80,
      notes: 'Limb on line',
    };
    render(<OutageForm feeders={feeders} causes={causes} initial={initial} onSubmit={vi.fn()} onCancel={() => {}} />);
    expect(screen.getByLabelText('Started')).toHaveValue('2026-12-01T08:00');
    expect(screen.getByLabelText('Notes')).toHaveValue('Limb on line');
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeInTheDocument();
  });
});
