import { csvCell, csvRow, csvStart, exportFilename } from './csv.js';

describe('CSV export safety', () => {
  it('prefixes every cell that a spreadsheet would run as a formula with a single quote', () => {
    for (const evil of ['=1+1', '+SUM(A1)', '-2+3', '@cmd', '\t=1', '\r=1', '  =HYPERLINK("x")']) {
      expect(csvCell(evil).replace(/^"/, '')).toMatch(/^'/);
    }
    expect(csvCell('=1+1')).toBe("'=1+1");
    expect(csvCell('Asha =Verma')).toBe('Asha =Verma');
  });

  it('keeps numbers as numbers (a negative amount is not a formula), nulls empty, and quotes commas, quotes and breaks', () => {
    expect(csvRow([501, -5, null, undefined, 'a,b', 'say "hi"', 'two\nlines'])).toBe(
      '501,-5,,,"a,b","say ""hi""","two\nlines"\r\n',
    );
  });

  it('starts with a UTF-8 BOM and a CRLF header, and Devanagari survives', () => {
    const start = csvStart(['reference', 'devotee_name']);
    expect(start.startsWith('﻿')).toBe(true);
    expect(start).toBe('﻿reference,devotee_name\r\n');
    expect(csvRow(['TC-ABC123', 'आशा वर्मा'])).toBe('TC-ABC123,आशा वर्मा\r\n');
  });

  it('names the file tredeva-<slug>-<what>-<from>_<to>.csv and strips anything odd', () => {
    expect(exportFilename('kashi-vishwanath', 'chadawa', '2026-12-01', '2026-12-31')).toBe(
      'tredeva-kashi-vishwanath-chadawa-2026-12-01_2026-12-31.csv',
    );
    expect(exportFilename('a"/../b', 'x y', '2026-12-01', '2026-12-31')).toBe(
      'tredeva-ab-xy-2026-12-01_2026-12-31.csv',
    );
  });
});
