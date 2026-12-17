import fs from 'node:fs/promises';
import path from 'node:path';

function parseCsvLine(line) {
  const fields = [];
  let current = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else if (ch === '"') {
        quoted = false;
      } else {
        current += ch;
      }
    } else if (ch === '"' && current.length === 0) {
      quoted = true;
    } else if (ch === ',') {
      fields.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  fields.push(current.trim());
  return fields;
}

function parseOptionalMetric(value) {
  const raw = String(value ?? '').replaceAll(',', '').trim();
  if (!raw || raw === '-') return null;
  const num = Number(raw);
  return Number.isFinite(num) && num >= 0 ? num : null;
}

export async function loadOfficialArrivalReports(importsDir = path.resolve('server/db/imports')) {
  let fileNames = [];
  try {
    fileNames = (await fs.readdir(importsDir))
      .filter((name) => /^Market_Wise_Price_Arrival.*\.csv$/i.test(name))
      .sort();
  } catch (error) {
    if (error.code === 'ENOENT') return { files: [], records: [] };
    throw error;
  }

  const records = [];
  for (const fileName of fileNames) {
    const content = await fs.readFile(path.join(importsDir, fileName), 'utf8');
    const lines = content.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim());
    const headerIndex = lines.findIndex((l) => l.startsWith('Commodity Group,Commodity,'));
    if (headerIndex < 0) continue;

    const headers = parseCsvLine(lines[headerIndex]);
    const priceDateCols = headers
      .map((h, idx) => ({ idx, match: h.match(/^Price on (.+)$/i) }))
      .filter((item) => item.match);
    const arrivalDateCols = headers
      .map((h, idx) => ({ idx, match: h.match(/^Arrival on (.+)$/i) }))
      .filter((item) => item.match);
    const mspIdx = headers.findIndex((h) => /^MSP\b/i.test(h));

    for (let i = headerIndex + 1; i < lines.length; i += 1) {
      const cols = parseCsvLine(lines[i]);
      const commodityGroup = cols[0];
      const commodity = cols[1];
      if (!commodityGroup || !commodity) continue;

      const mspPerQuintal = mspIdx >= 0 ? parseOptionalMetric(cols[mspIdx]) : null;
      const prices = priceDateCols.map(({ idx, match }) => {
        const perQuintal = parseOptionalMetric(cols[idx]);
        return {
          dateLabel: match[1],
          pricePerQuintal: perQuintal,
          pricePerKg: perQuintal !== null ? Number((perQuintal / 100).toFixed(2)) : null,
        };
      });
      const arrivals = arrivalDateCols.map(({ idx, match }) => ({
        dateLabel: match[1],
        arrivalTonnes: parseOptionalMetric(cols[idx]),
      }));

      records.push({
        sourceFile: fileName,
        commodityGroup,
        commodity,
        mspPerQuintal,
        mspPerKg: mspPerQuintal !== null ? Number((mspPerQuintal / 100).toFixed(2)) : null,
        prices,
        arrivals,
        latestPricePerKg: prices.find((p) => p.pricePerKg !== null)?.pricePerKg ?? null,
        latestArrivalTonnes: arrivals.find((a) => a.arrivalTonnes !== null)?.arrivalTonnes ?? null,
      });
    }
  }

  return {
    files: fileNames,
    source: 'Official AGMARKNET Marketwise Price & Arrival Report (stored CSV import)',
    records,
  };
}
