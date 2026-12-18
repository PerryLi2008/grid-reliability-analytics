import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseOutageCsv, validateOutageRows } from '../src/etl/outageCsv.js';

const HEADER = 'feeder_code,cause_code,started_at,restored_at,customers_interrupted,notes';
const ref = () => ({
  feeders: new Map([['A-101', { feederId: 1, customersServed: 1000 }]]),
  causes: new Set(['VEG', 'EQP']),
  existingKeys: new Set([`1|${new Date('2025-01-05T10:00:00Z').getTime()}`]),
  now: new Date('2025-06-01T00:00:00Z'),
});
const run = (lines) => validateOutageRows(parseOutageCsv([HEADER, ...lines].join('\n')), ref());

describe('parseOutageCsv', () => {
  it('normalises header case and whitespace', () => {
    const rows = parseOutageCsv(
      ' Feeder_Code ,CAUSE_CODE,started_at,restored_at,customers_interrupted\nA-101,VEG,x,y,5\n',
    );
    assert.equal(rows[0].feeder_code, 'A-101');
  });

  it('rejects a file with a missing column', () => {
    assert.throws(() => parseOutageCsv('feeder_code,cause_code\nA-101,VEG\n'), /missing column/);
  });

  it('rejects an empty file', () => {
    assert.throws(() => parseOutageCsv(`${HEADER}\n`), /no data rows/);
  });
});

describe('validateOutageRows', () => {
  it('accepts a clean row and normalises codes', () => {
    const { valid, rejects } = run(['a-101,veg,2025-02-01T08:00:00-05:00,2025-02-01T09:30:00-05:00,120,tree on line']);
    assert.equal(rejects.length, 0);
    assert.equal(valid.length, 1);
    assert.equal(valid[0].feederId, 1);
    assert.equal(valid[0].causeCode, 'VEG');
    assert.equal(valid[0].startedAt.toISOString(), '2025-02-01T13:00:00.000Z');
    assert.equal(valid[0].notes, 'tree on line');
  });

  it('reports every problem on a row, with its spreadsheet row number', () => {
    const { valid, rejects } = run([
      'A-101,VEG,2025-02-01T08:00:00Z,2025-02-01T09:00:00Z,10,',
      'Z-999,XXX,2025-02-01 08:00,2025-02-01T09:00:00Z,-4,',
    ]);
    assert.equal(valid.length, 1);
    assert.equal(rejects.length, 1);
    assert.equal(rejects[0].rowNumber, 3);
    assert.equal(rejects[0].reasons.length, 4);
    assert.match(rejects[0].reasons[0], /Unknown feeder/);
    assert.match(rejects[0].reasons[1], /Unknown cause/);
    assert.match(rejects[0].reasons[2], /started_at must be ISO 8601/);
    assert.match(rejects[0].reasons[3], /whole number/);
  });

  it('applies the shared business rules', () => {
    const { rejects } = run([
      'A-101,VEG,2025-02-01T09:00:00Z,2025-02-01T08:00:00Z,10,',
      'A-101,VEG,2025-02-02T09:00:00Z,2025-02-02T10:00:00Z,5000,',
      'A-101,VEG,2025-07-01T09:00:00Z,2025-07-01T10:00:00Z,10,',
    ]);
    assert.match(rejects[0].reasons[0], /after the start/);
    assert.match(rejects[1].reasons[0], /serves only 1000/);
    assert.match(rejects[2].reasons[0], /future/);
  });

  it('rejects duplicates of stored rows and of earlier rows in the file', () => {
    const { valid, rejects } = run([
      'A-101,EQP,2025-01-05T10:00:00Z,2025-01-05T11:00:00Z,10,',
      'A-101,EQP,2025-03-01T10:00:00Z,2025-03-01T11:00:00Z,10,',
      'A-101,VEG,2025-03-01T05:00:00-05:00,2025-03-01T12:00:00Z,20,',
    ]);
    assert.equal(valid.length, 1);
    assert.match(rejects[0].reasons[0], /already loaded/);
    assert.match(rejects[1].reasons[0], /earlier in the file/);
  });
});
