export async function getMarketCoordinateReport(pool) {
  const { rows: overallRows } = await pool.query(
    `SELECT COUNT(*)::int AS "totalMarkets",
            COALESCE(SUM(CASE WHEN coordinate_status = 'verified' THEN 1 ELSE 0 END), 0)::int AS verified,
            COALESCE(SUM(CASE WHEN coordinate_status = 'unverified' THEN 1 ELSE 0 END), 0)::int AS unverified,
            COALESCE(SUM(CASE WHEN coordinate_status = 'needs_review' THEN 1 ELSE 0 END), 0)::int AS "needsReview"
     FROM markets`
  );
  const { rows: eligibleRows } = await pool.query(
    `SELECT COUNT(DISTINCT m.id)::int AS "eligibleNetReturnMarkets"
     FROM markets m
     JOIN mandi_prices p ON p.market_id = m.id AND p.is_sample = FALSE
     WHERE m.coordinate_status = 'verified' AND m.lat IS NOT NULL AND m.lng IS NOT NULL`
  );
  const { rows: legacyRows } = await pool.query(
    `SELECT COUNT(*)::int AS total,
            COALESCE(SUM(CASE WHEN m.coordinate_status = 'verified' THEN 1 ELSE 0 END), 0)::int AS verified,
            COALESCE(SUM(CASE WHEN m.coordinate_status = 'unverified' THEN 1 ELSE 0 END), 0)::int AS unverified,
            COALESCE(SUM(CASE WHEN m.coordinate_status = 'needs_review' THEN 1 ELSE 0 END), 0)::int AS "needsReview"
     FROM phase2_legacy_market_targets t
     JOIN markets m ON m.id = t.market_id`
  );
  const { rows: targets } = await pool.query(
    `SELECT m.id, m.name, m.district, m.state, m.coordinate_status AS status,
            m.coordinate_verified_address AS address,
            m.coordinate_source AS source, m.coordinate_source_url AS "sourceUrl",
            m.coordinate_verified_at AS "verifiedAt", m.coordinate_verified_by AS "verifiedBy"
     FROM phase2_legacy_market_targets t
     JOIN markets m ON m.id = t.market_id
     ORDER BY m.state, m.district, m.name`
  );

  return {
    overall: { ...overallRows[0], ...eligibleRows[0] },
    legacyTargets: legacyRows[0],
    targetMarkets: targets,
  };
}
