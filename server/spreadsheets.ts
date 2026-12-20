import ExcelJS from 'exceljs';

export const MAX_SPREADSHEET_BYTES = 5 * 1024 * 1024; // 5 MiB
export const MAX_SPREADSHEET_ROWS = 5000;
export const MAX_SPREADSHEET_COLS = 50;

export async function buildXlsxBuffer(
  sheetName: string,
  rows: (string | number)[][]
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const safeSheetName = (sheetName || 'Listado').replace(/[\\/*?:[\]]/g, ' ').trim().slice(0, 31) || 'Listado';
  const ws = wb.addWorksheet(safeSheetName);
  for (const row of rows) {
    ws.addRow(row);
  }
  const arrayBuf = await wb.xlsx.writeBuffer();
  return Buffer.from(arrayBuf as ArrayBuffer);
}

function cellValueToString(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'string') return val.trim().slice(0, 300);
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  if (val instanceof Date) return val.toISOString();
  if (typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    if (Array.isArray(obj.richText)) {
      return obj.richText
        .map((part) => (part && typeof part === 'object' ? String((part as { text?: unknown }).text ?? '') : ''))
        .join('')
        .trim()
        .slice(0, 300);
    }
    if (typeof obj.text === 'string') return obj.text.trim().slice(0, 300);
    if (obj.result !== undefined && obj.result !== null) return cellValueToString(obj.result);
  }
  return String(val).trim().slice(0, 300);
}

function parseCsvText(rawText: string): string[][] {
  const text = rawText.replace(/^\uFEFF/, '');
  const firstLine = text.split(/\r?\n/, 1)[0] || '';
  const semicolonCount = (firstLine.match(/;/g) || []).length;
  const commaCount = (firstLine.match(/,/g) || []).length;
  const delimiter = semicolonCount > commaCount ? ';' : ',';

  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        if (field.length < 300) field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      if (row.length < MAX_SPREADSHEET_COLS) row.push(field.trim());
      field = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      if (row.length < MAX_SPREADSHEET_COLS) row.push(field.trim());
      field = '';
      if (row.some((c) => c.length > 0)) {
        rows.push(row);
        if (rows.length > MAX_SPREADSHEET_ROWS + 1) break;
      }
      row = [];
    } else {
      if (field.length < 300) field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    if (row.length < MAX_SPREADSHEET_COLS) row.push(field.trim());
    if (row.some((c) => c.length > 0) && rows.length <= MAX_SPREADSHEET_ROWS + 1) {
      rows.push(row);
    }
  }

  return rows;
}

function matrixToRecords(matrix: string[][]): Record<string, string>[] {
  if (matrix.length < 2) return [];
  const headerRow = matrix[0].map((h, idx) => h.trim() || `col_${idx + 1}`);
  const records: Record<string, string>[] = [];
  for (let r = 1; r < matrix.length && records.length < MAX_SPREADSHEET_ROWS; r++) {
    const row = matrix[r];
    const rec: Record<string, string> = {};
    for (let c = 0; c < headerRow.length && c < MAX_SPREADSHEET_COLS; c++) {
      rec[headerRow[c]] = (row[c] ?? '').trim();
    }
    records.push(rec);
  }
  return records;
}

export async function parseSpreadsheetBuffer(
  buf: Buffer,
  originalName: string
): Promise<Record<string, string>[]> {
  if (buf.length === 0) {
    throw new Error('El archivo está vacío.');
  }
  if (buf.length > MAX_SPREADSHEET_BYTES) {
    throw new Error('La planilla supera el límite permitido de 5 MB.');
  }

  // Reject legacy OLE2 binary .xls format (D0 CF 11 E0)
  if (
    buf.length >= 4 &&
    buf[0] === 0xd0 &&
    buf[1] === 0xcf &&
    buf[2] === 0x11 &&
    buf[3] === 0xe0
  ) {
    throw new Error(
      'El formato antiguo .xls no está soportado por seguridad. Guardá la planilla como .xlsx o .csv y volvé a subirla.'
    );
  }

  const isZipXlsx =
    buf.length >= 4 &&
    buf[0] === 0x50 &&
    buf[1] === 0x4b &&
    (buf[2] === 0x03 || buf[2] === 0x05 || buf[2] === 0x07);
  const lowerName = (originalName || '').toLowerCase();

  if (isZipXlsx || lowerName.endsWith('.xlsx')) {
    if (!isZipXlsx) {
      throw new Error('El archivo .xlsx no tiene un formato válido.');
    }
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
    const ws = wb.worksheets[0];
    if (!ws) return [];
    const matrix: string[][] = [];
    ws.eachRow({ includeEmpty: false }, (row) => {
      if (matrix.length > MAX_SPREADSHEET_ROWS + 1) return;
      const values: string[] = [];
      const colLimit = Math.min(row.cellCount, MAX_SPREADSHEET_COLS);
      for (let c = 1; c <= colLimit; c++) {
        values.push(cellValueToString(row.getCell(c).value));
      }
      if (values.some((v) => v.length > 0)) {
        matrix.push(values);
      }
    });
    return matrixToRecords(matrix);
  }

  if (lowerName.endsWith('.csv') || lowerName.endsWith('.txt')) {
    const text = buf.toString('utf8');
    if (text.includes('\u0000')) {
      throw new Error('El archivo CSV contiene datos binarios no válidos.');
    }
    const matrix = parseCsvText(text);
    return matrixToRecords(matrix);
  }

  throw new Error('Formato no soportado. Usá un archivo Excel (.xlsx), CSV (.csv) o PDF válido.');
}
