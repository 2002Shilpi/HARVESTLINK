function isTrustedSourceUrl(sourceUrl) {
  try {
    const source = new URL(sourceUrl);
    const host = source.hostname.toLowerCase();
    const trustedHost = host.endsWith('.gov.in')
      || host === 'msamb.com'
      || host.endsWith('.msamb.com')
      || host === 'openstreetmap.org'
      || host.endsWith('.openstreetmap.org');
    return source.protocol === 'https:' && trustedHost;
  } catch {
    return false;
  }
}

function normalizeCoordinateEntry(entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
    throw new Error('Each verified market coordinate entry must be an object.');
  }
  const name = typeof entry.name === 'string' ? entry.name.trim() : '';
  const district = typeof entry.district === 'string' ? entry.district.trim() : '';
  const state = typeof entry.state === 'string' ? entry.state.trim() : '';
  const address = typeof entry.address === 'string' ? entry.address.trim() : '';
  const source = typeof entry.source === 'string' ? entry.source.trim() : '';
  const sourceUrl = typeof entry.sourceUrl === 'string' ? entry.sourceUrl.trim() : '';
  const verifiedBy = typeof entry.verifiedBy === 'string' ? entry.verifiedBy.trim() : '';
  const lat = entry.lat;
  const lng = entry.lng;
  const verifiedAt = typeof entry.verifiedAt === 'string' ? entry.verifiedAt : '';
  const sourceUrlIsHttps = isTrustedSourceUrl(sourceUrl);

  if (!name || !district || !state || !address) {
    throw new Error('Each coordinate entry must include the exact market name, district, state, and verified yard address.');
  }
  if (typeof lat !== 'number' || !Number.isFinite(lat) || lat < -90 || lat > 90) {
    throw new Error(`Invalid latitude for ${name}, ${district}, ${state}.`);
  }
  if (typeof lng !== 'number' || !Number.isFinite(lng) || lng < -180 || lng > 180) {
    throw new Error(`Invalid longitude for ${name}, ${district}, ${state}.`);
  }
  if (!source || !sourceUrlIsHttps || !verifiedBy) {
    throw new Error(`A source from an approved government/MSAMB/OpenStreetMap domain, its HTTPS URL, and verifier are required for ${name}, ${district}, ${state}.`);
  }
  if (!verifiedAt || Number.isNaN(Date.parse(verifiedAt)) || new Date(verifiedAt).toISOString() !== verifiedAt) {
    throw new Error(`verifiedAt must be an ISO timestamp for ${name}, ${district}, ${state}.`);
  }
  if (Date.parse(verifiedAt) > Date.now()) {
    throw new Error(`verifiedAt cannot be in the future for ${name}, ${district}, ${state}.`);
  }

  return { name, district, state, address, lat, lng, source, sourceUrl, verifiedBy, verifiedAt };
}

export async function applyVerifiedMarketCoordinates(pool, entries) {
  if (!Array.isArray(entries)) throw new Error('The verified market coordinate manifest must be a JSON array.');
  const normalized = entries.map(normalizeCoordinateEntry);
  const keys = new Set();
  for (const entry of normalized) {
    const key = [entry.name, entry.district, entry.state].map((part) => part.toLowerCase()).join('\u0000');
    if (keys.has(key)) throw new Error(`Duplicate coordinate manifest entry for ${entry.name}, ${entry.district}, ${entry.state}.`);
    keys.add(key);
  }

  const client = await pool.connect();
  const counts = { submitted: normalized.length, updated: 0, alreadyVerified: 0, unmatched: 0, ambiguous: 0 };
  try {
    await client.query('BEGIN');
    for (const entry of normalized) {
      const { rows } = await client.query(
        `SELECT id, coordinate_status
         FROM markets
         WHERE name = $1 AND district = $2 AND state = $3
         FOR UPDATE`,
        [entry.name, entry.district, entry.state]
      );
      if (rows.length === 0) {
        counts.unmatched += 1;
        continue;
      }
      if (rows.length !== 1) {
        counts.ambiguous += 1;
        continue;
      }
      if (rows[0].coordinate_status === 'verified') {
        counts.alreadyVerified += 1;
        continue;
      }

      const { rows: updated } = await client.query(
        `UPDATE markets
         SET lat = $1, lng = $2, coordinate_status = 'verified',
             coordinate_verified_address = $3, coordinate_source = $4, coordinate_source_url = $5,
             coordinate_verified_at = $6, coordinate_verified_by = $7
         WHERE id = $8 AND coordinate_status IN ('unverified', 'needs_review')
         RETURNING id`,
        [entry.lat, entry.lng, entry.address, entry.source, entry.sourceUrl, entry.verifiedAt, entry.verifiedBy, rows[0].id]
      );
      if (updated.length) counts.updated += 1;
      else counts.alreadyVerified += 1;
    }
    await client.query('COMMIT');
    return counts;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

function normalizeNeedsReviewEntry(entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
    throw new Error('Each needs_review market entry must be an object.');
  }
  const name = typeof entry.name === 'string' ? entry.name.trim() : '';
  const district = typeof entry.district === 'string' ? entry.district.trim() : '';
  const state = typeof entry.state === 'string' ? entry.state.trim() : '';
  const reason = typeof entry.reason === 'string' ? entry.reason.trim() : '';
  const source = typeof entry.source === 'string' ? entry.source.trim() : '';
  const sourceUrl = typeof entry.sourceUrl === 'string' ? entry.sourceUrl.trim() : '';
  const reviewedBy = typeof entry.reviewedBy === 'string' ? entry.reviewedBy.trim() : '';
  const reviewedAt = typeof entry.reviewedAt === 'string' ? entry.reviewedAt : '';
  if (!name || !district || !state || !reason) {
    throw new Error('Each needs_review entry must include name, district, state, and reason.');
  }
  if (sourceUrl && !isTrustedSourceUrl(sourceUrl)) {
    throw new Error(`Invalid review sourceUrl for ${name}, ${district}, ${state}.`);
  }
  return {
    name,
    district,
    state,
    reason,
    source: source || null,
    sourceUrl: sourceUrl || null,
    reviewedBy: reviewedBy || null,
    reviewedAt: reviewedAt || null,
  };
}

export async function applyNeedsReviewMarketStatuses(pool, entries) {
  if (!Array.isArray(entries)) throw new Error('The needs_review market manifest must be a JSON array.');
  const normalized = entries.map(normalizeNeedsReviewEntry);
  const client = await pool.connect();
  const counts = { submitted: normalized.length, markedNeedsReview: 0, skippedVerified: 0, unmatched: 0 };
  try {
    await client.query('BEGIN');
    for (const entry of normalized) {
      const { rows } = await client.query(
        `SELECT id, coordinate_status
         FROM markets
         WHERE name = $1 AND district = $2 AND state = $3
         FOR UPDATE`,
        [entry.name, entry.district, entry.state]
      );
      if (rows.length === 0) {
        counts.unmatched += 1;
        continue;
      }
      if (rows[0].coordinate_status === 'verified') {
        counts.skippedVerified += 1;
        continue;
      }
      await client.query(
        `UPDATE markets
         SET lat = NULL, lng = NULL, coordinate_status = 'needs_review',
             coordinate_verified_address = $1,
             coordinate_source = $2,
             coordinate_source_url = $3,
             coordinate_verified_at = $4,
             coordinate_verified_by = $5
         WHERE id = $6 AND coordinate_status IN ('unverified', 'needs_review')`,
        [entry.reason, entry.source, entry.sourceUrl, entry.reviewedAt, entry.reviewedBy, rows[0].id]
      );
      counts.markedNeedsReview += 1;
    }
    await client.query('COMMIT');
    return counts;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
