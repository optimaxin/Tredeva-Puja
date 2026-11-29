import { csvCell, istIso, settlementCsv, SETTLEMENT_CSV_HEADER } from './csv.js';
import {
  computeSettlementTotals,
  istRange,
  toSettlementLine,
  type SettlementRow,
} from './settlement-totals.js';

const at = new Date('2026-12-02T10:00:00Z');
const chadawa = (over: Partial<SettlementRow> = {}): SettlementRow => ({
  kind: 'chadawa',
  reference: 'TC-AAAAAA',
  status: 'paid',
  capturedAt: at,
  grossPaise: 51_603,
  offeringPaise: 50_100,
  retainedPaise: 1503,
  feeGstPaise: 229,
  transferPaise: 50_100,
  transferStatus: 'processed',
  reversedPaise: 0,
  ...over,
});
const puja = (over: Partial<SettlementRow> = {}): SettlementRow => ({
  kind: 'temple_puja',
  reference: 'TB-AAAAAA',
  status: 'confirmed',
  capturedAt: at,
  grossPaise: 110_000,
  offeringPaise: 0,
  retainedPaise: 11_000,
  feeGstPaise: 0,
  transferPaise: 99_000,
  transferStatus: 'processed',
  reversedPaise: 0,
  ...over,
});

describe('settlement totals (golden)', () => {
  it('is all zero for no rows', () => {
    expect(computeSettlementTotals([])).toEqual({
      chadawaCount: 0,
      offeringsCapturedPaise: 0,
      transferredPaise: 0,
      refundedPaise: 0,
      feesKeptPaise: 0,
      feeGstPaise: 0,
      pujaGrossPaise: 0,
      commissionPaise: 0,
      netTransferredPaise: 0,
    });
  });

  it('adds both products: chadawa offerings / fees / GST inside the fee, puja gross / commission, net transferred', () => {
    const t = computeSettlementTotals([
      chadawa(),
      chadawa({
        reference: 'TC-BBBBBB',
        offeringPaise: 100_000,
        grossPaise: 103_000,
        retainedPaise: 3000,
        feeGstPaise: 458,
        transferPaise: 100_000,
      }),
      puja(),
      puja({ reference: 'TB-BBBBBB', grossPaise: 50_000, retainedPaise: 0, transferPaise: 50_000 }),
    ]);
    expect(t).toEqual({
      chadawaCount: 2,
      offeringsCapturedPaise: 150_100,
      transferredPaise: 50_100 + 100_000 + 99_000 + 50_000,
      refundedPaise: 0,
      feesKeptPaise: 1503 + 3000,
      feeGstPaise: 229 + 458,
      pujaGrossPaise: 160_000,
      commissionPaise: 11_000,
      netTransferredPaise: 299_100,
    });
  });

  it('a refunded chadawa: the offering stays "captured", the fee and its GST are given back, the reversal is subtracted', () => {
    const t = computeSettlementTotals([
      chadawa({ status: 'refunded', transferStatus: 'reversed', reversedPaise: 50_100 }),
      chadawa({ reference: 'TC-BBBBBB' }),
    ]);
    expect(t.chadawaCount).toBe(2);
    expect(t.offeringsCapturedPaise).toBe(100_200);
    expect(t.feesKeptPaise).toBe(1503); // only the paid one
    expect(t.feeGstPaise).toBe(229);
    expect(t.transferredPaise).toBe(100_200);
    expect(t.refundedPaise).toBe(50_100);
    expect(t.netTransferredPaise).toBe(50_100);
  });

  it('a refunded puja booking: no commission kept; a pending or failed transfer was not sent', () => {
    const t = computeSettlementTotals([
      puja({ status: 'refunded', transferStatus: 'reversed', reversedPaise: 99_000 }),
      puja({ reference: 'TB-BBBBBB', transferStatus: 'pending' }),
      puja({ reference: 'TB-CCCCCC', transferStatus: 'failed' }),
    ]);
    expect(t.pujaGrossPaise).toBe(330_000);
    expect(t.commissionPaise).toBe(22_000);
    expect(t.transferredPaise).toBe(99_000);
    expect(t.refundedPaise).toBe(99_000);
    expect(t.netTransferredPaise).toBe(0);
    expect(t.feeGstPaise).toBe(0);
  });

  it('GST is summed over captured, non-refunded chadawa only, and never from temple puja rows', () => {
    const t = computeSettlementTotals([
      chadawa({ feeGstPaise: 100 }),
      chadawa({
        feeGstPaise: 50,
        status: 'refunded',
        transferStatus: 'reversed',
        reversedPaise: 50_100,
      }),
      puja({ feeGstPaise: 999 }),
    ]);
    expect(t.feeGstPaise).toBe(100);
  });

  it('totals equal the sum of the lines (transferred and refunded)', () => {
    const rows = [
      chadawa(),
      puja(),
      puja({
        reference: 'TB-X',
        transferStatus: 'reversed',
        reversedPaise: 99_000,
        status: 'refunded',
      }),
    ];
    const t = computeSettlementTotals(rows);
    const lines = rows.map(toSettlementLine);
    expect(lines.reduce((n, l) => n + l.transferredPaise, 0)).toBe(t.transferredPaise);
    expect(lines.reduce((n, l) => n + l.refundedPaise, 0)).toBe(t.refundedPaise);
  });
});

describe('settlement lines', () => {
  it('chadawa lines carry the GST inside the fee, puja lines do not', () => {
    const c = toSettlementLine(chadawa());
    expect(c).toEqual({
      kind: 'chadawa',
      reference: 'TC-AAAAAA',
      at: '2026-12-02T10:00:00.000Z',
      grossPaise: 51_603,
      retainedPaise: 1503,
      transferredPaise: 50_100,
      refundedPaise: 0,
      transferStatus: 'processed',
      feeGstPaise: 229,
    });
    expect(toSettlementLine(puja())).not.toHaveProperty('feeGstPaise');
  });
});

describe('IST date range', () => {
  it('an inclusive IST day range becomes UTC instants (IST midnight = 18:30Z the day before)', () => {
    const r = istRange('2026-12-01', '2026-12-01')!;
    expect(r.start.toISOString()).toBe('2026-11-30T18:30:00.000Z');
    expect(r.end.toISOString()).toBe('2026-12-01T18:30:00.000Z');
    expect(r.days).toBe(1);
    expect(istRange('2026-12-01', '2026-12-31')!.days).toBe(31);
  });

  it('allows up to 92 days and refuses 93', () => {
    expect(istRange('2026-01-01', '2026-04-02')!.days).toBe(92);
    expect(istRange('2026-01-01', '2026-04-03')).toBeNull();
  });

  it('refuses reversed, unreal and malformed dates', () => {
    expect(istRange('2026-12-02', '2026-12-01')).toBeNull();
    expect(istRange('2026-02-30', '2026-03-01')).toBeNull();
    expect(istRange('2026-13-01', '2026-13-02')).toBeNull();
    expect(istRange('2026-1-1', '2026-1-2')).toBeNull();
    expect(istRange('tomorrow', '2026-12-01')).toBeNull();
    expect(istRange('2026-12-01', '')).toBeNull();
  });

  it('formats an instant as IST', () => {
    expect(istIso(new Date('2026-12-02T18:30:00Z'))).toBe('2026-12-03T00:00:00+05:30');
  });
});

describe('CSV injection', () => {
  it.each([
    ['=1+1', "'=1+1"],
    ['+91 98765', "'+91 98765"],
    ['-2+3', "'-2+3"],
    ['@SUM(A1)', "'@SUM(A1)"],
    ['  =cmd|calc', "'  =cmd|calc"],
    ['\t=1', "'\t=1"],
    ['\r=1', '"\'\r=1"'],
    ['=HYPERLINK("http://evil","x")', `"'=HYPERLINK(""http://evil"",""x"")"`],
  ])('a text cell %j is defanged', (input, out) => {
    expect(csvCell(input)).toBe(out);
  });

  it('plain text is untouched; commas, quotes and line breaks are quoted; null is empty', () => {
    expect(csvCell('TB-ABC123')).toBe('TB-ABC123');
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('line1\nline2')).toBe('"line1\nline2"');
    expect(csvCell(null)).toBe('');
    expect(csvCell(undefined)).toBe('');
    expect(csvCell('a-b+c=d@e')).toBe('a-b+c=d@e');
  });

  it('numbers stay numbers (a negative amount is NOT prefixed)', () => {
    expect(csvCell(0)).toBe('0');
    expect(csvCell(51_603)).toBe('51603');
    expect(csvCell(-5)).toBe('-5');
    expect(() => csvCell(Number.NaN)).toThrow(RangeError);
    expect(() => csvCell(Number.POSITIVE_INFINITY)).toThrow(RangeError);
  });

  it('a hostile reference or status in a line cannot become a formula', () => {
    const csv = settlementCsv([
      { ...toSettlementLine(chadawa()), reference: '=HYPERLINK("http://evil.example")' },
      { ...toSettlementLine(puja()), reference: '@evil', transferStatus: '+1' as never },
    ]);
    for (const row of csv.trimEnd().split('\r\n').slice(1)) {
      for (const cell of row.split(',')) {
        expect(/^"?[=+@-]/.test(cell)).toBe(false);
      }
    }
    expect(csv).toContain("'=HYPERLINK");
    expect(csv).toContain("'@evil");
  });

  it('the CSV has a header with the GST column, then one row per line (GST empty for puja)', () => {
    const csv = settlementCsv([toSettlementLine(chadawa()), toSettlementLine(puja())]);
    const [head, a, b, end] = csv.split('\r\n');
    expect(head).toBe(SETTLEMENT_CSV_HEADER.join(','));
    expect(head).toContain('fee_gst_paise');
    expect(a).toBe('chadawa,TC-AAAAAA,2026-12-02T15:30:00+05:30,51603,1503,229,50100,0,processed');
    expect(b).toBe(
      'temple_puja,TB-AAAAAA,2026-12-02T15:30:00+05:30,110000,11000,,99000,0,processed',
    );
    expect(end).toBe('');
  });
});
