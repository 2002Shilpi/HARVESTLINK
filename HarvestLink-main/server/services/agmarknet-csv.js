import fs from 'node:fs/promises';
import path from 'node:path';
import {
  AGMARKNET_SOURCE,
  HISTORICAL_AGMARKNET_RESOURCE_ID,
  agmarknetSourceLabel,
  normalizeAgmarknetRecord,
  persistAgmarknetRecords,
} from './agmarknet.js';

function parseCsvRows(input) {
  const text = input.replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (quoted) {
      if (character === '"' && text[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (character === '"') {
        quoted = false;
      } else {
        field += character;
      }
    } else if (character === '"' && field.length === 0) {
      quoted = true;
    } else if (character === ',') {
      row.push(field);
      field = '';
    } else if (character === '\n' || character === '\r') {
      if (character === '\r' && text[index + 1] === '\n') index += 1;
      row.push(field);
      if (row.some((value) => value.trim())) rows.push(row);
      row = [];
      field = '';
    } else {
      field += character;
    }
  }

  if (quoted) throw new Error('AGMARKNET CSV contains an unterminated quoted field.');
  if (field.length || row.length) {
    row.push(field);
    if (row.some((value) => value.trim())) rows.push(row);
  }
  return rows;
}

function normalizeHeader(value) {
  return value.replace(/_x0020_/gi, ' ').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function findColumn(headers, aliases, required = true) {
  const index = headers.findIndex((header) => aliases.some((alias) => header === alias || header.startsWith(alias)));
  if (index < 0 && required) throw new Error(`AGMARKNET CSV is missing the required ${aliases[0]} column.`);
  return index;
}

function recordKey(record) {
  return JSON.stringify([
    record.market,
    record.district,
    record.state,
    record.crop,
    record.variety,
    record.grade,
    record.recordedOn,
  ]);
}

export function parseAgmarknetCsv(content, { onConflictingDuplicate = 'throw' } = {}) {
  const rows = parseCsvRows(content);
  if (!rows.length) throw new Error('AGMARKNET CSV is empty.');

  const headers = rows[0].map(normalizeHeader);
  const columns = {
    state: findColumn(headers, ['state']),
    district: findColumn(headers, ['district']),
    market: findColumn(headers, ['market']),
    commodity: findColumn(headers, ['commodity', 'crop']),
    variety: findColumn(headers, ['variety']),
    grade: findColumn(headers, ['grade']),
    arrivalDate: findColumn(headers, ['arrivaldate', 'date']),
    minPrice: findColumn(headers, ['minprice', 'minimumprice']),
    maxPrice: findColumn(headers, ['maxprice', 'maximumprice']),
    modalPrice: findColumn(headers, ['modalprice']),
  };
  const records = new Map();
  const invalidRowNumbers = [];
  let duplicateRowsSkipped = 0;
  let inputRows = 0;

  for (let index = 1; index < rows.length; index += 1) {
    const row = rows[index];
    if (!row.some((value) => value.trim())) continue;
    inputRows += 1;
    const value = (column) => column < 0 ? '' : row[column] ?? '';
    const normalized = normalizeAgmarknetRecord({
      state: value(columns.state),
      district: value(columns.district),
      market: value(columns.market),
      commodity: value(columns.commodity),
      variety: value(columns.variety),
      grade: value(columns.grade),
      arrival_date: value(columns.arrivalDate),
      min_price: value(columns.minPrice),
      max_price: value(columns.maxPrice),
      modal_price: value(columns.modalPrice),
    });

    if (!normalized) {
      invalidRowNumbers.push(index + 1);
      continue;
    }

    const key = recordKey(normalized);
    const existing = records.get(key);
    if (existing) {
      const differs = (
        existing.minPrice !== normalized.minPrice
        || existing.maxPrice !== normalized.maxPrice
        || existing.modalPrice !== normalized.modalPrice
      );
      if (differs) {
        if (onConflictingDuplicate === 'throw') {
          throw new Error(`AGMARKNET CSV has conflicting duplicate prices for ${normalized.market}, ${normalized.crop}, ${normalized.variety}, ${normalized.grade}, ${normalized.recordedOn}.`);
        }
        if (onConflictingDuplicate === 'latest') {
          records.set(key, normalized);
        }
      }
      duplicateRowsSkipped += 1;
      continue;
    }
    records.set(key, normalized);
  }

  if (!records.size) throw new Error('AGMARKNET CSV contains no valid price records.');
  return {
    records: [...records.values()],
    inputRows,
    duplicateRowsSkipped,
    invalidRows: invalidRowNumbers.length,
    invalidRowNumbers,
  };
}

export async function importAgmarknetCsv({
  pool,
  filePath,
  batchSize = 500,
  readFile = fs.readFile,
  createMarkets = false,
  skipUnmatchedMarkets = false,
  onConflictingDuplicate = 'throw',
  source,
}) {
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 1000) {
    throw new Error('AGMARKNET CSV batch size must be an integer from 1 to 1000.');
  }
  const content = await readFile(filePath, 'utf8');
  const parsed = parseAgmarknetCsv(content, { onConflictingDuplicate });
  const fileName = path.basename(filePath);
  const resolvedSource = source || (
    fileName.includes(HISTORICAL_AGMARKNET_RESOURCE_ID)
      ? agmarknetSourceLabel(HISTORICAL_AGMARKNET_RESOURCE_ID)
      : AGMARKNET_SOURCE
  );
  const dates = parsed.records.map((record) => record.recordedOn).sort();
  const { rows: batchRows } = await pool.query(
    `INSERT INTO mandi_price_imports
      (file_name, source, status, input_rows, duplicate_rows_skipped, invalid_rows, date_from, date_to, started_at)
    VALUES ($1, $2, 'running', $3, $4, $5, $6, $7, NOW())
     RETURNING id`,
    [
      fileName,
      resolvedSource,
      parsed.inputRows,
      parsed.duplicateRowsSkipped,
      parsed.invalidRows,
      dates[0],
      dates[dates.length - 1],
    ]
  );
  const importBatchId = batchRows[0].id;
  let importedRows = 0;
  let unmatchedMarketsSkipped = 0;
  const unmatchedMarkets = new Set();
  let batches = 0;

  for (let offset = 0; offset < parsed.records.length; offset += batchSize) {
    const batch = parsed.records.slice(offset, offset + batchSize);
    try {
      const persisted = await persistAgmarknetRecords(pool, batch, {
        importBatchId,
        createMarkets,
        skipUnmatchedMarkets,
        source: resolvedSource,
      });
      importedRows += persisted.imported;
      unmatchedMarketsSkipped += persisted.unmatchedMarketsSkipped;
      for (const marketLabel of persisted.unmatchedMarkets) unmatchedMarkets.add(marketLabel);
      batches += 1;
      await pool.query(
        'UPDATE mandi_price_imports SET rows_processed = $1 WHERE id = $2',
        [importedRows, importBatchId]
      );
    } catch (error) {
      const status = importedRows ? 'partial' : 'failed';
      try {
        await pool.query(
          `UPDATE mandi_price_imports
           SET status = $1, rows_processed = $2, error_message = $3, completed_at = NOW()
           WHERE id = $4`,
          [status, importedRows, error.message.slice(0, 2000), importBatchId]
        );
      } catch (metadataError) {
        throw new Error(
          `AGMARKNET CSV import stopped after ${importedRows} records; recording import failure also failed: ${metadataError.message}`,
          { cause: error }
        );
      }
      throw new Error(`AGMARKNET CSV import stopped after ${importedRows} records were committed; ${error.message}`, { cause: error });
    }
  }

  await pool.query(
    `UPDATE mandi_price_imports
     SET status = 'completed', rows_processed = $1, completed_at = NOW()
     WHERE id = $2`,
    [importedRows, importBatchId]
  );

  return {
    source: resolvedSource,
    fileName,
    importBatchId,
    inputRows: parsed.inputRows,
    importedRows,
    duplicateRowsSkipped: parsed.duplicateRowsSkipped,
    invalidRows: parsed.invalidRows,
    invalidRowNumbers: parsed.invalidRowNumbers,
    unmatchedMarketsSkipped,
    unmatchedMarkets: [...unmatchedMarkets],
    batches,
  };
}
