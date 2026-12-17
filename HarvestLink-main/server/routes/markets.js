import { Router } from 'express';
import pool from '../db/database.js';
import { distanceKm, validCoordinate } from '../lib/geo.js';
import { formatDateOnly } from '../lib/date.js';
import { getDrivingRoute } from '../services/road-routing.js';
import { loadOfficialArrivalReports } from '../services/market-arrivals.js';
import { requestMlSeriesForecast } from '../services/ml-forecast.js';

const router = Router();

const SEASON_DEFINITIONS = [
  { key: 'kharif', name: 'Kharif (Jun-Oct)', months: [6, 7, 8, 9, 10] },
  { key: 'rabi', name: 'Rabi (Nov-Mar)', months: [11, 12, 1, 2, 3] },
  { key: 'zaid', name: 'Zaid / Summer (Apr-May)', months: [4, 5] },
];

function seasonForMonth(month) {
  return SEASON_DEFINITIONS.find((season) => season.months.includes(month)) ?? SEASON_DEFINITIONS[0];
}

function fitLinearTrend(values) {
  const meanX = (values.length - 1) / 2;
  const meanY = values.reduce((sum, value) => sum + value, 0) / values.length;
  const numerator = values.reduce((sum, value, index) => sum + (index - meanX) * (value - meanY), 0);
  const denominator = values.reduce((sum, _value, index) => sum + (index - meanX) ** 2, 0);
  const slope = denominator ? numerator / denominator : 0;
  return {
    slope,
    intercept: meanY - slope * meanX,
    predict: (index) => meanY + slope * (index - meanX),
  };
}

function calculateMetrics(actual, predicted) {
  const errors = actual.map((value, index) => value - predicted[index]);
  const mae = errors.reduce((sum, error) => sum + Math.abs(error), 0) / errors.length;
  const rmse = Math.sqrt(errors.reduce((sum, error) => sum + error ** 2, 0) / errors.length);
  const smapePercent = errors.reduce((sum, error, index) => {
    const denominator = (Math.abs(actual[index]) + Math.abs(predicted[index])) / 2;
    return sum + (denominator ? Math.abs(error) / denominator : 0);
  }, 0) / errors.length * 100;
  return {
    mae: Number(mae.toFixed(2)),
    rmse: Number(rmse.toFixed(2)),
    smapePercent: Number(smapePercent.toFixed(2)),
  };
}

function validDateQuery(value) {
  if (value === undefined) return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(date.valueOf()) || date.toISOString().slice(0, 10) !== value ? false : value;
}

function periodDate(date, interval) {
  if (interval === 'daily') return date;
  const [year, month, day] = date.split('-').map(Number);
  if (interval === 'monthly') return `${year}-${String(month).padStart(2, '0')}-01`;
  const utcDate = new Date(Date.UTC(year, month - 1, day));
  const mondayOffset = (utcDate.getUTCDay() + 6) % 7;
  utcDate.setUTCDate(utcDate.getUTCDate() - mondayOffset);
  return utcDate.toISOString().slice(0, 10);
}

function countExpectedPeriods(firstDate, lastDate, interval) {
  if (!firstDate || !lastDate) return 0;
  if (interval === 'daily') {
    const start = new Date(`${firstDate}T00:00:00.000Z`).valueOf();
    const end = new Date(`${lastDate}T00:00:00.000Z`).valueOf();
    return Math.max(1, Math.floor((end - start) / 86400000) + 1);
  }
  if (interval === 'monthly') {
    const [sy, sm] = firstDate.split('-').map(Number);
    const [ey, em] = lastDate.split('-').map(Number);
    return Math.max(1, (ey - sy) * 12 + (em - sm) + 1);
  }
  const start = new Date(`${firstDate}T00:00:00.000Z`).valueOf();
  const end = new Date(`${lastDate}T00:00:00.000Z`).valueOf();
  return Math.max(1, Math.floor((end - start) / (7 * 86400000)) + 1);
}

function summarizeHistory(observations, interval = 'daily') {
  const values = observations.map((item) => item.averagePrice);
  const average = values.reduce((sum, value) => sum + value, 0) / values.length;
  const variance = values.reduce((sum, value) => sum + (value - average) ** 2, 0) / values.length;
  const first = values[0];
  const last = values.at(-1);
  const enoughHistory = values.length >= 2;
  const firstPeriod = observations[0].date;
  const lastPeriod = observations.at(-1).date;
  const expectedPeriods = countExpectedPeriods(firstPeriod, lastPeriod, interval);
  const missingPeriods = Math.max(0, expectedPeriods - observations.length);
  return {
    averagePrice: Number(average.toFixed(2)),
    latestModalPrice: last !== null && last !== undefined ? Number(last.toFixed(2)) : null,
    minPrice: Number(Math.min(...observations.map((item) => item.minPrice)).toFixed(2)),
    maxPrice: Number(Math.max(...observations.map((item) => item.maxPrice)).toFixed(2)),
    reportedMinPrice: Number(Math.min(...observations.map((item) => item.reportedMinPrice ?? item.minPrice)).toFixed(2)),
    reportedMaxPrice: Number(Math.max(...observations.map((item) => item.reportedMaxPrice ?? item.maxPrice)).toFixed(2)),
    volatility: enoughHistory ? Number(Math.sqrt(variance).toFixed(2)) : null,
    volatilityPercent: enoughHistory && average > 0 ? Number((Math.sqrt(variance) / average * 100).toFixed(2)) : null,
    priceChange: enoughHistory ? Number((last - first).toFixed(2)) : null,
    priceChangePercent: enoughHistory && first !== null && first > 0 ? Number(((last - first) / first * 100).toFixed(2)) : null,
    periodCount: observations.length,
    expectedPeriods,
    missingPeriods,
    coveragePercent: expectedPeriods > 0 ? Number(((observations.length / expectedPeriods) * 100).toFixed(1)) : null,
    available: enoughHistory,
    reason: enoughHistory ? null : 'At least two periods are required to calculate price changes and volatility.',
    firstPeriod,
    lastPeriod,
  };
}

router.get('/history', async (req, res, next) => {
  try {
    const crop = typeof req.query.crop === 'string' ? req.query.crop.trim() : '';
    const interval = typeof req.query.interval === 'string' ? req.query.interval : 'daily';
    const startDate = validDateQuery(req.query.startDate);
    const endDate = validDateQuery(req.query.endDate);
    if (!['daily', 'weekly', 'monthly'].includes(interval)) {
      return res.status(400).json({ error: 'interval must be daily, weekly, or monthly.' });
    }
    if (startDate === false || endDate === false || (startDate && endDate && startDate > endDate)) {
      return res.status(400).json({ error: 'startDate and endDate must be valid ISO dates in ascending order.' });
    }
    const marketId = req.query.marketId === undefined ? null : Number(req.query.marketId);
    if (marketId !== null && (!Number.isSafeInteger(marketId) || marketId < 1)) {
      return res.status(400).json({ error: 'marketId must be a positive integer.' });
    }

    const filters = ['mp.is_sample = FALSE'];
    const parameters = [];
    if (crop) {
      parameters.push(crop);
      filters.push(`LOWER(mp.crop) = LOWER($${parameters.length})`);
    }
    if (marketId !== null) {
      parameters.push(marketId);
      filters.push(`m.id = $${parameters.length}`);
    }
    if (startDate) {
      parameters.push(startDate);
      filters.push(`mp.recorded_on >= $${parameters.length}::date`);
    }
    if (endDate) {
      parameters.push(endDate);
      filters.push(`mp.recorded_on <= $${parameters.length}::date`);
    }

    const { rows } = await pool.query(
      `SELECT mp.crop, m.id AS "marketId", m.name AS market, mp.recorded_on AS date,
              AVG(mp.modal_price)::float AS "averagePrice",
              MIN(mp.modal_price)::float AS "minPrice", MAX(mp.modal_price)::float AS "maxPrice",
              MIN(mp.min_price)::float AS "reportedMinPrice", MAX(mp.max_price)::float AS "reportedMaxPrice",
              COUNT(*)::int AS "recordCount"
       FROM mandi_prices mp
       JOIN markets m ON m.id = mp.market_id
       WHERE ${filters.join(' AND ')}
       GROUP BY mp.crop, m.id, m.name, mp.recorded_on
       ORDER BY mp.crop, m.name, mp.recorded_on
       LIMIT 100000`,
      parameters
    );

    const grouped = new Map();
    const allDates = [];
    for (const row of rows) {
      const sourceDate = formatDateOnly(row.date);
      allDates.push(sourceDate);
      const key = `${row.crop}\u0000${row.marketId}`;
      const series = grouped.get(key) ?? {
        crop: row.crop,
        marketId: row.marketId,
        market: row.market,
        buckets: new Map(),
      };
      const date = periodDate(sourceDate, interval);
      const bucket = series.buckets.get(date) ?? {
        date,
        priceTotal: 0,
        minPrice: Number(row.minPrice),
        maxPrice: Number(row.maxPrice),
        reportedMinPrice: Number(row.reportedMinPrice),
        reportedMaxPrice: Number(row.reportedMaxPrice),
        recordCount: 0,
        sourceDates: new Set(),
      };
      const recordCount = Number(row.recordCount);
      bucket.priceTotal += Number(row.averagePrice) * recordCount;
      bucket.recordCount += recordCount;
      bucket.minPrice = Math.min(bucket.minPrice, Number(row.minPrice));
      bucket.maxPrice = Math.max(bucket.maxPrice, Number(row.maxPrice));
      bucket.reportedMinPrice = Math.min(bucket.reportedMinPrice, Number(row.reportedMinPrice));
      bucket.reportedMaxPrice = Math.max(bucket.reportedMaxPrice, Number(row.reportedMaxPrice));
      bucket.sourceDates.add(sourceDate);
      series.buckets.set(date, bucket);
      grouped.set(key, series);
    }

    const series = [...grouped.values()].map((item) => {
      const observations = [...item.buckets.values()]
        .sort((a, b) => a.date.localeCompare(b.date))
        .map((bucket) => {
          const avg = Number((bucket.priceTotal / bucket.recordCount).toFixed(2));
          return {
            date: bucket.date,
            averagePrice: avg,
            modalPrice: avg,
            minPrice: Number(bucket.minPrice.toFixed(2)),
            maxPrice: Number(bucket.maxPrice.toFixed(2)),
            reportedMinPrice: Number(bucket.reportedMinPrice.toFixed(2)),
            reportedMaxPrice: Number(bucket.reportedMaxPrice.toFixed(2)),
            recordCount: bucket.recordCount,
            distinctDates: bucket.sourceDates.size,
          };
        });
      return { crop: item.crop, marketId: item.marketId, market: item.market, observations, statistics: summarizeHistory(observations, interval) };
    });
    const uniqueDates = [...new Set(allDates)].sort();
    const latestOfficialDate = uniqueDates.at(-1) ?? null;
    const freshnessDays = latestOfficialDate
      ? Math.floor((Date.now() - new Date(`${latestOfficialDate}T00:00:00.000Z`).valueOf()) / 86400000)
      : null;
    res.json({
      available: uniqueDates.length >= 2,
      reason: uniqueDates.length >= 2 ? null : 'At least two distinct official price dates are required for historical price changes and volatility.',
      source: 'Official stored AGMARKNET records only; sample records excluded.',
      interval,
      historicalPeriod: uniqueDates.length ? { startDate: uniqueDates[0], endDate: latestOfficialDate } : null,
      distinctDates: uniqueDates.length,
      observationCount: rows.reduce((total, row) => total + Number(row.recordCount), 0),
      latestOfficialDate,
      freshnessDays,
      truncated: rows.length === 100000,
      series,
    });
  } catch (err) {
    next(err);
  }
});

router.get('/source-status', async (_req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT
         COALESCE(SUM(CASE WHEN is_sample THEN 1 ELSE 0 END), 0)::int AS "sampleRecords",
         COALESCE(SUM(CASE WHEN NOT is_sample THEN 1 ELSE 0 END), 0)::int AS "officialRecords",
         MAX(CASE WHEN NOT is_sample THEN recorded_on END) AS "latestOfficialDate",
         COUNT(DISTINCT CASE WHEN NOT is_sample THEN recorded_on END)::int AS "officialDateCount"
       FROM mandi_prices`,
    );
    const { rows: coordinateRows } = await pool.query(
      `SELECT COUNT(*)::int AS "totalMarkets",
              COUNT(*) FILTER (WHERE coordinate_status = 'verified')::int AS "verifiedMarkets",
              COUNT(*) FILTER (WHERE coordinate_status = 'unverified')::int AS "unverifiedMarkets",
              COUNT(*) FILTER (WHERE coordinate_status = 'needs_review')::int AS "needsReviewMarkets"
       FROM markets`
    );
    const { rows: legacyRows } = await pool.query(
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE m.coordinate_status = 'verified')::int AS verified,
              COUNT(*) FILTER (WHERE m.coordinate_status = 'unverified')::int AS unverified,
              COUNT(*) FILTER (WHERE m.coordinate_status = 'needs_review')::int AS "needsReview"
       FROM phase2_legacy_market_targets t
       JOIN markets m ON m.id = t.market_id`
    );
    const defaultTransportRate = process.env.TRANSPORT_COST_PER_KM_INR !== undefined && process.env.TRANSPORT_COST_PER_KM_INR !== ''
      ? Number(process.env.TRANSPORT_COST_PER_KM_INR)
      : null;
    res.json({
      source: 'AGMARKNET daily mandi prices distributed through data.gov.in',
      apiConfigured: Boolean(process.env.DATA_GOV_IN_API_KEY),
      ...rows[0],
      latestOfficialDate: formatDateOnly(rows[0].latestOfficialDate),
      ...coordinateRows[0],
      legacyTargetMarkets: legacyRows[0],
      defaultTransportRate: Number.isFinite(defaultTransportRate) ? defaultTransportRate : null,
      syncCommand: 'npm run db:sync:mandi-prices',
      priceUnit: 'INR/kg',
    });
  } catch (err) {
    next(err);
  }
});

router.get('/prices', async (req, res, next) => {
  try {
    const crop = typeof req.query.crop === 'string' ? req.query.crop.trim() : '';
    const { rows } = await pool.query(
      `SELECT mp.crop, mp.variety, mp.grade, m.id AS "marketId", m.name AS market, m.district, m.state, m.lat, m.lng,
              m.coordinate_status AS "coordinateStatus",
              m.coordinate_verified_address AS "coordinateVerifiedAddress",
              m.coordinate_source AS "coordinateSource",
              m.coordinate_source_url AS "coordinateSourceUrl",
              mp.recorded_on AS "recordedOn",
              mp.min_price AS "minPrice", mp.max_price AS "maxPrice",
              mp.modal_price AS "modalPrice", mp.price_unit AS "priceUnit",
              mp.source, mp.is_sample AS "isSample"
       FROM mandi_prices mp
       JOIN markets m ON m.id = mp.market_id
       JOIN (
         SELECT market_id, LOWER(crop) AS crop_key, LOWER(variety) AS variety_key, LOWER(grade) AS grade_key,
                CASE WHEN SUM(CASE WHEN is_sample THEN 0 ELSE 1 END) > 0
                     THEN MAX(CASE WHEN NOT is_sample THEN recorded_on END)
                     ELSE MAX(recorded_on) END AS latest_date,
                SUM(CASE WHEN NOT is_sample THEN 1 ELSE 0 END)::int AS official_count
         FROM mandi_prices
         GROUP BY market_id, LOWER(crop), LOWER(variety), LOWER(grade)
       ) latest ON latest.market_id = mp.market_id
               AND latest.crop_key = LOWER(mp.crop)
               AND latest.variety_key = LOWER(mp.variety)
               AND latest.grade_key = LOWER(mp.grade)
               AND latest.latest_date = mp.recorded_on
               AND (latest.official_count = 0 OR mp.is_sample = FALSE)
       WHERE ($1 = '' OR LOWER(mp.crop) = LOWER($1))
       ORDER BY mp.crop, m.name`,
      [crop]
    );
    res.json({ prices: rows.map((row) => ({ ...row, recordedOn: formatDateOnly(row.recordedOn) })) });
  } catch (err) {
    next(err);
  }
});

router.get('/trends', async (req, res, next) => {
  try {
    const crop = typeof req.query.crop === 'string' ? req.query.crop.trim() : '';
    if (!crop) return res.status(400).json({ error: 'Crop is required.' });
    const { rows: officialRows } = await pool.query(
      'SELECT 1 FROM mandi_prices WHERE LOWER(crop) = LOWER($1) AND is_sample = FALSE LIMIT 1',
      [crop]
    );
    const sampleFilter = officialRows.length ? 'AND mp.is_sample = FALSE' : '';
    const { rows } = await pool.query(
      `SELECT mp.crop, m.name AS market, mp.recorded_on AS date,
              mp.modal_price AS "modalPrice", mp.arrival_tonnes AS "arrivalTonnes",
              mp.source, mp.is_sample AS "isSample"
       FROM mandi_prices mp
       JOIN markets m ON m.id = mp.market_id
       WHERE LOWER(mp.crop) = LOWER($1)
         ${sampleFilter}
       ORDER BY mp.recorded_on ASC, m.name ASC`,
      [crop]
    );
    const observations = rows.map((row) => ({ ...row, date: formatDateOnly(row.date) }));
    const isSample = observations.some((row) => row.isSample);
    const byDate = new Map();
    for (const row of observations) {
      const date = row.date;
      const group = byDate.get(date) ?? { total: 0, count: 0, arrivalTotal: 0, arrivalCount: 0 };
      group.total += Number(row.modalPrice);
      group.count += 1;
      if (row.arrivalTonnes !== null && row.arrivalTonnes !== undefined) {
        group.arrivalTotal += Number(row.arrivalTonnes);
        group.arrivalCount += 1;
      }
      byDate.set(date, group);
    }
    const dailySeries = [...byDate.entries()].map(([date, group]) => ({
      date,
      modalPrice: group.total / group.count,
      arrivalTonnes: group.arrivalCount > 0 ? group.arrivalTotal : null,
    }));
    const values = dailySeries.map((item) => item.modalPrice);
    const mean = values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
    const variance = mean === null ? null : values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length;
    const standardDeviation = variance === null ? null : Math.sqrt(variance);
    const first = values[0];
    const last = values.at(-1);
    const trendPercent = first && last !== undefined ? ((last - first) / first) * 100 : null;
    const forecast = mean === null ? null : {
      method: 'historical mean ± 1 standard deviation',
      estimate: Number(mean.toFixed(2)),
      lower: Number(Math.max(0, mean - (standardDeviation ?? 0)).toFixed(2)),
      upper: Number((mean + (standardDeviation ?? 0)).toFixed(2)),
      warning: isSample
        ? 'Illustrative sample data only; not a validated production forecast.'
        : 'Exploratory baseline only; not a validated production forecast.',
    };
    let trendProjection = null;
    if (values.length >= 7) {
      const model = fitLinearTrend(values);
      const fitted = values.map((_value, index) => model.predict(index));
      const residualStandardDeviation = Math.sqrt(
        values.reduce((sum, value, index) => sum + (value - fitted[index]) ** 2, 0) / Math.max(1, values.length - 2)
      );
      const estimate = Math.max(0, model.predict(values.length));
      trendProjection = {
        method: 'one-step linear trend projection',
        estimate: Number(estimate.toFixed(2)),
        lower: Number(Math.max(0, estimate - residualStandardDeviation).toFixed(2)),
        upper: Number((estimate + residualStandardDeviation).toFixed(2)),
        observations: values.length,
        warning: 'Exploratory one-step projection using stored history; the residual range is not a calibrated prediction interval.',
      };
    }
    const mlForecast = !isSample
      ? await requestMlSeriesForecast({ crop, observations: dailySeries, horizon: 4 })
      : null;
    res.json({
      crop,
      observations,
      trendPercent: trendPercent === null ? null : Number(trendPercent.toFixed(2)),
      forecast,
      trendProjection,
      mlForecast: mlForecast?.available ? mlForecast : null,
      source: isSample ? 'Illustrative sample dataset (not official mandi data)' : 'Stored market records',
    });
  } catch (err) {
    next(err);
  }
});

router.get('/seasonality', async (req, res, next) => {
  try {
    const crop = typeof req.query.crop === 'string' ? req.query.crop.trim() : '';
    if (!crop) return res.status(400).json({ error: 'Crop is required.' });
    const marketId = req.query.marketId === undefined ? null : Number(req.query.marketId);
    if (marketId !== null && (!Number.isSafeInteger(marketId) || marketId < 1)) {
      return res.status(400).json({ error: 'marketId must be a positive integer.' });
    }

    const { rows } = await pool.query(
      `SELECT m.id AS "marketId", m.name AS market, mp.recorded_on AS date,
              AVG(mp.modal_price)::float AS "dailyAverage",
              MIN(mp.min_price)::float AS "dailyMin",
              MAX(mp.max_price)::float AS "dailyMax"
       FROM mandi_prices mp
       JOIN markets m ON m.id = mp.market_id
       WHERE LOWER(mp.crop) = LOWER($1) AND mp.is_sample = FALSE
         AND ($2::bigint IS NULL OR m.id = $2)
       GROUP BY m.id, m.name, mp.recorded_on
       ORDER BY m.name, mp.recorded_on`,
      [crop, marketId]
    );
    const byMarket = new Map();
    for (const row of rows) {
      const market = byMarket.get(row.marketId) ?? { marketId: row.marketId, market: row.market, observations: [] };
      market.observations.push({
        date: formatDateOnly(row.date),
        price: Number(row.dailyAverage),
        minPrice: Number(row.dailyMin),
        maxPrice: Number(row.dailyMax),
      });
      byMarket.set(row.marketId, market);
    }
    const summarizeMarket = ({ marketId: id, market, observations }) => {
      const yearMonths = new Map();
      const yearSeasons = new Map();
      const years = new Set();
      for (const observation of observations) {
        const [year, month] = observation.date.split('-').map(Number);
        const key = `${year}-${month}`;
        const period = yearMonths.get(key) ?? {
          year,
          month,
          total: 0,
          days: 0,
          minPrice: observation.minPrice,
          maxPrice: observation.maxPrice,
        };
        period.total += observation.price;
        period.days += 1;
        period.minPrice = Math.min(period.minPrice, observation.minPrice);
        period.maxPrice = Math.max(period.maxPrice, observation.maxPrice);
        years.add(year);
        yearMonths.set(key, period);

        const season = seasonForMonth(month);
        const seasonYear = month >= 11 ? year : month <= 3 ? year - 1 : year;
        const seasonKey = `${season.key}-${seasonYear}`;
        const sPeriod = yearSeasons.get(seasonKey) ?? {
          season: season.name,
          seasonKey: season.key,
          months: season.months,
          seasonYear,
          total: 0,
          days: 0,
          minPrice: observation.minPrice,
          maxPrice: observation.maxPrice,
        };
        sPeriod.total += observation.price;
        sPeriod.days += 1;
        sPeriod.minPrice = Math.min(sPeriod.minPrice, observation.minPrice);
        sPeriod.maxPrice = Math.max(sPeriod.maxPrice, observation.maxPrice);
        yearSeasons.set(seasonKey, sPeriod);
      }
      const monthlyPeriods = new Map();
      for (const period of yearMonths.values()) {
        const values = monthlyPeriods.get(period.month) ?? [];
        values.push({
          year: period.year,
          price: period.total / period.days,
          minPrice: period.minPrice,
          maxPrice: period.maxPrice,
          days: period.days,
        });
        monthlyPeriods.set(period.month, values);
      }
      const comparableMonths = [...monthlyPeriods.values()]
        .filter((values) => values.length >= 2).length;
      const available = years.size >= 2 && comparableMonths >= 6 && observations.length >= 24;
      const monthly = [...monthlyPeriods.entries()]
        .sort(([monthA], [monthB]) => monthA - monthB)
        .map(([month, values]) => ({
          month,
          averageModalPrice: Number((values.reduce((sum, item) => sum + item.price, 0) / values.length).toFixed(2)),
          minPrice: Number(Math.min(...values.map((item) => item.minPrice)).toFixed(2)),
          maxPrice: Number(Math.max(...values.map((item) => item.maxPrice)).toFixed(2)),
          observationCount: values.reduce((sum, item) => sum + item.days, 0),
          yearsObserved: values.length,
          yearAverages: values.length >= 2
            ? values.sort((a, b) => a.year - b.year).map(({ year, price }) => ({ year, averageModalPrice: Number(price.toFixed(2)) }))
            : [],
        }));
      const orderedMonths = [...monthly].sort((a, b) => a.averageModalPrice - b.averageModalPrice);
      const yearOverYearChanges = monthly.flatMap((item) => item.yearAverages.slice(1).map((current, index) => {
        const previous = item.yearAverages[index];
        return {
          month: item.month,
          fromYear: previous.year,
          toYear: current.year,
          changePercent: previous.averageModalPrice !== null && previous.averageModalPrice > 0
            ? Number(((current.averageModalPrice - previous.averageModalPrice) / previous.averageModalPrice * 100).toFixed(2))
            : null,
        };
      }));

      const seasons = SEASON_DEFINITIONS.map((def) => {
        const seasonEntries = [...yearSeasons.values()]
          .filter((entry) => entry.seasonKey === def.key)
          .sort((a, b) => a.seasonYear - b.seasonYear);
        if (!seasonEntries.length) {
          return {
            season: def.name,
            seasonKey: def.key,
            months: def.months,
            available: false,
            averageModalPrice: null,
            minPrice: null,
            maxPrice: null,
            observationCount: 0,
            yearsObserved: 0,
            yearAverages: [],
          };
        }
        const totalDays = seasonEntries.reduce((sum, item) => sum + item.days, 0);
        const weightedTotal = seasonEntries.reduce((sum, item) => sum + item.total, 0);
        return {
          season: def.name,
          seasonKey: def.key,
          months: def.months,
          available: true,
          averageModalPrice: Number((weightedTotal / totalDays).toFixed(2)),
          minPrice: Number(Math.min(...seasonEntries.map((item) => item.minPrice)).toFixed(2)),
          maxPrice: Number(Math.max(...seasonEntries.map((item) => item.maxPrice)).toFixed(2)),
          observationCount: totalDays,
          yearsObserved: seasonEntries.length,
          yearAverages: seasonEntries.length >= 2
            ? seasonEntries.map((entry) => ({
              year: entry.seasonYear,
              averageModalPrice: Number((entry.total / entry.days).toFixed(2)),
            }))
            : [],
        };
      });

      return {
        marketId: id,
        market,
        available,
        multiYearComparisonAvailable: years.size >= 2 && comparableMonths >= 6,
        reason: available
          ? null
          : 'At least 24 official daily observations, two years, and six calendar months observed in multiple years are required for this market.',
        years: [...years].sort((a, b) => a - b),
        historicalPeriod: observations.length
          ? { startDate: observations[0].date, endDate: observations.at(-1).date }
          : null,
        observationCount: observations.length,
        monthly,
        seasons,
        highPricePeriod: orderedMonths.length ? orderedMonths.at(-1) : null,
        lowPricePeriod: orderedMonths[0] ?? null,
        yearOverYearChanges,
      };
    };
    const marketAnalyses = [...byMarket.values()].map(summarizeMarket);
    const availableMarkets = marketAnalyses.filter((item) => item.available);
    const rootMonthly = (() => {
      if (!availableMarkets.length) return [];
      if (availableMarkets.length === 1) return availableMarkets[0].monthly;
      const byMonth = new Map();
      for (const market of availableMarkets) {
        for (const m of market.monthly) {
          const list = byMonth.get(m.month) ?? [];
          list.push(m);
          byMonth.set(m.month, list);
        }
      }
      return [...byMonth.entries()]
        .sort(([a], [b]) => a - b)
        .map(([month, items]) => {
          const yearMap = new Map();
          for (const item of items) {
            for (const ya of item.yearAverages) {
              const bucket = yearMap.get(ya.year) ?? { total: 0, count: 0 };
              bucket.total += ya.averageModalPrice;
              bucket.count += 1;
              yearMap.set(ya.year, bucket);
            }
          }
          const yearAverages = [...yearMap.entries()]
            .sort(([a], [b]) => a - b)
            .map(([year, b]) => ({ year, averageModalPrice: Number((b.total / b.count).toFixed(2)) }));
          return {
            month,
            averageModalPrice: Number((items.reduce((sum, item) => sum + item.averageModalPrice, 0) / items.length).toFixed(2)),
            minPrice: Number(Math.min(...items.map((item) => item.minPrice)).toFixed(2)),
            maxPrice: Number(Math.max(...items.map((item) => item.maxPrice)).toFixed(2)),
            observationCount: items.reduce((sum, item) => sum + item.observationCount, 0),
            yearsObserved: Math.max(...items.map((item) => item.yearsObserved)),
            yearAverages: yearAverages.length >= 2 ? yearAverages : [],
          };
        });
    })();
    const rootSeasons = (() => {
      if (!availableMarkets.length) return [];
      return SEASON_DEFINITIONS.map((def) => {
        const entries = availableMarkets
          .map((m) => m.seasons.find((s) => s.seasonKey === def.key))
          .filter((s) => s && s.available);
        if (!entries.length) {
          return {
            season: def.name,
            seasonKey: def.key,
            months: def.months,
            available: false,
            averageModalPrice: null,
            minPrice: null,
            maxPrice: null,
            observationCount: 0,
            yearsObserved: 0,
            yearAverages: [],
          };
        }
        const yearMap = new Map();
        for (const entry of entries) {
          for (const ya of entry.yearAverages) {
            const bucket = yearMap.get(ya.year) ?? { total: 0, count: 0 };
            bucket.total += ya.averageModalPrice;
            bucket.count += 1;
            yearMap.set(ya.year, bucket);
          }
        }
        const yearAverages = [...yearMap.entries()]
          .sort(([a], [b]) => a - b)
          .map(([year, b]) => ({ year, averageModalPrice: Number((b.total / b.count).toFixed(2)) }));
        return {
          season: def.name,
          seasonKey: def.key,
          months: def.months,
          available: true,
          averageModalPrice: Number((entries.reduce((sum, s) => sum + s.averageModalPrice, 0) / entries.length).toFixed(2)),
          minPrice: Number(Math.min(...entries.map((s) => s.minPrice)).toFixed(2)),
          maxPrice: Number(Math.max(...entries.map((s) => s.maxPrice)).toFixed(2)),
          observationCount: entries.reduce((sum, s) => sum + s.observationCount, 0),
          yearsObserved: Math.max(...entries.map((s) => s.yearsObserved)),
          yearAverages: yearAverages.length >= 2 ? yearAverages : [],
        };
      });
    })();
    const years = [...new Set(marketAnalyses.flatMap((item) => item.years))].sort((a, b) => a - b);
    const observationCount = marketAnalyses.reduce((sum, item) => sum + item.observationCount, 0);
    const allDates = rows.map((row) => formatDateOnly(row.date)).sort();
    res.json({
      crop,
      available: availableMarkets.length > 0,
      multiYearComparisonAvailable: years.length >= 2 && availableMarkets.length > 0,
      reason: availableMarkets.length
        ? null
        : 'No market has sufficient official history: at least 24 daily observations, two years, and six months observed in multiple years are required.',
      years,
      historicalPeriod: allDates.length
        ? { startDate: allDates[0], endDate: allDates.at(-1) }
        : null,
      observationCount,
      availableMarketCount: availableMarkets.length,
      monthly: rootMonthly,
      seasons: rootSeasons,
      markets: marketAnalyses,
      warning: availableMarkets.length
        ? 'Exploratory historical price pattern only; it is not a crop-growing calendar, planting recommendation, or price forecast.'
        : null,
    });
  } catch (err) {
    next(err);
  }
});

router.get('/evaluation', async (req, res, next) => {
  try {
    const crop = typeof req.query.crop === 'string' ? req.query.crop.trim() : '';
    if (!crop) return res.status(400).json({ error: 'Crop is required.' });
    const { rows: officialRows } = await pool.query(
      'SELECT 1 FROM mandi_prices WHERE LOWER(crop) = LOWER($1) AND is_sample = FALSE LIMIT 1',
      [crop]
    );
    const sampleFilter = officialRows.length ? 'AND is_sample = FALSE' : '';
    const { rows } = await pool.query(
      `SELECT mp.recorded_on AS date, mp.modal_price AS "modalPrice",
              mp.arrival_tonnes AS "arrivalTonnes", mp.is_sample AS "isSample"
       FROM mandi_prices mp
       WHERE LOWER(mp.crop) = LOWER($1)
         ${sampleFilter}
       ORDER BY mp.recorded_on ASC`,
      [crop]
    );
    const daily = new Map();
    for (const row of rows) {
      const date = formatDateOnly(row.date);
      const day = daily.get(date) ?? { total: 0, count: 0, arrivalTotal: 0, arrivalCount: 0, isSample: false };
      day.total += Number(row.modalPrice);
      day.count += 1;
      if (row.arrivalTonnes !== null && row.arrivalTonnes !== undefined) {
        day.arrivalTotal += Number(row.arrivalTonnes);
        day.arrivalCount += 1;
      }
      day.isSample ||= row.isSample;
      daily.set(date, day);
    }
    const observations = [...daily.entries()].map(([date, value]) => ({
      date,
      price: value.total / value.count,
      arrivalTonnes: value.arrivalCount > 0 ? value.arrivalTotal : null,
      isSample: value.isSample,
    }));
    if (observations.length < 3) {
      return res.status(422).json({ error: 'At least three distinct dates are required for chronological evaluation.' });
    }
    const splitIndex = Math.max(2, Math.floor(observations.length * 0.8));
    const training = observations.slice(0, splitIndex);
    const test = observations.slice(splitIndex);
    const baseline = training.reduce((sum, item) => sum + item.price, 0) / training.length;
    const actual = test.map((item) => item.price);
    const baselineMetrics = calculateMetrics(actual, test.map(() => baseline));
    const trendModel = fitLinearTrend(training.map((item) => item.price));
    const trendPredictions = test.map((_item, index) => trendModel.predict(training.length + index));
    const actualMean = test.reduce((sum, item) => sum + item.price, 0) / test.length;
    const isSample = observations.some((item) => item.isSample);
    const mlResult = !isSample
      ? await requestMlSeriesForecast({ crop, observations, horizon: 4 })
      : null;
    res.json({
      crop,
      method: 'chronological holdout; training-period mean baseline and linear trend comparison',
      split: {
        trainStart: training[0].date,
        trainEnd: training.at(-1).date,
        testStart: test[0].date,
        testEnd: test.at(-1).date,
        trainDays: training.length,
        testDays: test.length,
      },
      metrics: baselineMetrics,
      modelComparison: {
        meanBaseline: baselineMetrics,
        linearTrend: calculateMetrics(actual, trendPredictions),
        warning: 'Holdout metrics are exploratory; a short history is not evidence of production forecasting accuracy.',
      },
      mlComparison: mlResult?.available
        ? {
            engine: mlResult.engine,
            selectedModel: mlResult.selectedModel,
            selectedModelLabel: mlResult.selectedModelLabel,
            split: mlResult.evaluation.split,
            testActualMean: mlResult.evaluation.testActualMean,
            metricsByModel: mlResult.evaluation.metricsByModel,
          }
        : null,
      testActualMean: Number(actualMean.toFixed(2)),
      isSample,
      warning: isSample
        ? 'Evaluation only demonstrates the method on generated sample data; it is not evidence of real-world forecast accuracy.'
        : 'Small chronological holdout; results do not establish production forecast accuracy.',
    });
  } catch (err) {
    next(err);
  }
});

router.get('/demand', async (_req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT crop, COUNT(*)::int AS "openRequests",
              SUM(GREATEST(requested_qty - matched_qty, 0)) AS "unmatchedQuantity",
              AVG(target_price) AS "averageTargetPrice",
              MIN(created_at) AS "oldestOpenRequest"
       FROM demand_pool
       WHERE status != 'fulfilled'
       GROUP BY crop
       ORDER BY crop`
    );
    res.json({
      demand: rows,
      source: 'User-submitted buyer demand in HarvestLink; not government or market-wide demand statistics.',
    });
  } catch (err) {
    next(err);
  }
});

router.get('/recommendation', async (req, res, next) => {
  try {
    const crop = typeof req.query.crop === 'string' ? req.query.crop.trim() : '';
    const quantity = Number(req.query.qty);
    if (!crop || !Number.isFinite(quantity) || quantity <= 0) {
      return res.status(400).json({ error: 'Crop and a positive quantity are required.' });
    }
    const configuredRate = req.query.transportRate ?? process.env.TRANSPORT_COST_PER_KM_INR;
    const transportCostPerKm = configuredRate === undefined || configuredRate === ''
      ? null
      : Number(configuredRate);
    if (transportCostPerKm !== null && (!Number.isFinite(transportCostPerKm) || transportCostPerKm < 0)) {
      return res.status(400).json({ error: 'transportRate must be a non-negative INR-per-kilometre estimate.' });
    }
    const roadDistanceMultiplier = Number(process.env.ROAD_DISTANCE_MULTIPLIER || 1.3);
    if (!Number.isFinite(roadDistanceMultiplier) || roadDistanceMultiplier < 1) {
      return res.status(500).json({ error: 'ROAD_DISTANCE_MULTIPLIER must be a number greater than or equal to 1.' });
    }

    const { rows: userRows } = await pool.query('SELECT lat, lng FROM users WHERE id = $1', [req.user.id]);
    const fromLat = validCoordinate(req.query.lat ?? userRows[0]?.lat, -90, 90);
    const fromLng = validCoordinate(req.query.lng ?? userRows[0]?.lng, -180, 180);
    if (fromLat === null || fromLng === null) {
      return res.status(400).json({ error: 'A valid user location is required to compare net returns.' });
    }

    const { rows } = await pool.query(
      `SELECT
              m.id AS "marketId", m.name AS market, m.district, m.state, m.lat, m.lng,
              m.coordinate_source AS "coordinateSource",
              m.coordinate_verified_address AS "coordinateVerifiedAddress",
              m.coordinate_source_url AS "coordinateSourceUrl",
              mp.crop, mp.variety, mp.grade, mp.recorded_on AS "recordedOn", mp.modal_price AS "modalPrice",
              mp.source, mp.is_sample AS "isSample"
       FROM mandi_prices mp
       JOIN markets m ON m.id = mp.market_id
       JOIN (
         SELECT market_id, LOWER(crop) AS crop_key, LOWER(variety) AS variety_key, LOWER(grade) AS grade_key,
                MAX(recorded_on) AS latest_date
         FROM mandi_prices
         WHERE is_sample = FALSE
         GROUP BY market_id, LOWER(crop), LOWER(variety), LOWER(grade)
       ) latest ON latest.market_id = mp.market_id
               AND latest.crop_key = LOWER(mp.crop)
               AND latest.variety_key = LOWER(mp.variety)
               AND latest.grade_key = LOWER(mp.grade)
               AND latest.latest_date = mp.recorded_on
       WHERE LOWER(mp.crop) = LOWER($1)
         AND mp.is_sample = FALSE
         AND m.coordinate_status = 'verified'
         AND m.lat IS NOT NULL AND m.lng IS NOT NULL
       ORDER BY m.id`,
      [crop]
    );
    const marketPrices = new Map();
    for (const row of rows) {
      const key = String(row.marketId);
      const market = marketPrices.get(key) ?? {
        marketId: row.marketId,
        market: row.market,
        district: row.district,
        state: row.state,
        coordinatesVerified: true,
        crop: row.crop,
        recordedOn: formatDateOnly(row.recordedOn),
        modalPriceTotal: 0,
        priceEntryCount: 0,
        varieties: [],
        grades: [],
        source: row.source,
        coordinateSource: row.coordinateSource,
        coordinateSourceUrl: row.coordinateSourceUrl,
        isSample: false,
        lat: Number(row.lat),
        lng: Number(row.lng),
      };
      market.modalPriceTotal += Number(row.modalPrice);
      market.priceEntryCount += 1;
      if (!market.varieties.includes(row.variety)) market.varieties.push(row.variety);
      if (!market.grades.includes(row.grade)) market.grades.push(row.grade);
      const rowDate = formatDateOnly(row.recordedOn);
      market.recordedOn = rowDate > market.recordedOn ? rowDate : market.recordedOn;
      market.isSample ||= row.isSample;
      marketPrices.set(key, market);
    }
    const candidateMarkets = [...marketPrices.values()]
      .map((row) => ({
        ...row,
        straightLineKm: distanceKm(fromLat, fromLng, Number(row.lat), Number(row.lng)),
      }))
      .sort((a, b) => a.straightLineKm - b.straightLineKm);

    const useRoadRouting = process.env.NODE_ENV !== 'test' && req.query.routeMode !== 'estimate';
    const maxRoutedCandidates = 12;
    const options = transportCostPerKm === null ? [] : (await Promise.all(
      candidateMarkets.map(async (row, index) => {
        let roadKm = row.straightLineKm * roadDistanceMultiplier;
        let durationMinutes = null;
        let distanceSource = `Haversine straight-line × ${roadDistanceMultiplier} road-distance factor`;
        if (useRoadRouting && index < maxRoutedCandidates) {
          try {
            const route = await getDrivingRoute(
              { lat: fromLat, lng: fromLng },
              { lat: Number(row.lat), lng: Number(row.lng) }
            );
            roadKm = route.distanceKm;
            durationMinutes = Math.round(route.durationMinutes);
            distanceSource = route.source;
          } catch {
            distanceSource = `Haversine straight-line × ${roadDistanceMultiplier} (routing fallback)`;
          }
        }
        const estimatedTransportCost = roadKm * transportCostPerKm;
        const modalPrice = row.modalPriceTotal / row.priceEntryCount;
        const gross = modalPrice * quantity;
        return {
          marketId: row.marketId,
          market: row.market,
          district: row.district,
          state: row.state,
          coordinatesVerified: true,
          coordinateVerifiedAddress: row.coordinateVerifiedAddress,
          crop: row.crop,
          recordedOn: row.recordedOn,
          modalPrice: Number(modalPrice.toFixed(2)),
          varieties: row.varieties,
          grades: row.grades,
          priceEntries: row.priceEntryCount,
          straightLineDistanceKm: Number(row.straightLineKm.toFixed(1)),
          distanceKm: Number(roadKm.toFixed(1)),
          durationMinutes,
          distanceSource,
          transportCost: Number(estimatedTransportCost.toFixed(2)),
          estimatedNetReturn: Number((gross - estimatedTransportCost).toFixed(2)),
          source: row.source,
          coordinateSource: row.coordinateSource,
          coordinateSourceUrl: row.coordinateSourceUrl,
          isSample: row.isSample,
        };
      })
    )).sort((a, b) => b.estimatedNetReturn - a.estimatedNetReturn);

    const usedRouting = options.some((option) => option.distanceSource === 'OSRM driving route');
    res.json({
      crop,
      quantity,
      origin: { lat: fromLat, lng: fromLng },
      assumptions: {
        distance: usedRouting
          ? `Driving distance via OSRM for nearest verified markets (with Haversine × ${roadDistanceMultiplier} fallback when routing is unavailable).`
          : `Haversine straight-line distance multiplied by configured ${roadDistanceMultiplier} road-distance factor; this is not a routed road distance.`,
        transportCostPerKm,
        currency: 'INR',
        transportCost: 'Estimated total trip cost; not a carrier quote. No extra per-kg or per-tonne cost is assumed.',
        netReturnNote: 'Estimated net return = (Modal Price × Quantity) − Estimated Transport Cost. Excludes mandi fees, commissions, loading/unloading, taxes, and price volatility; not guaranteed farmer earnings.',
      },
      recommendation: options[0] ?? null,
      markets: options,
      missingRequirements: [
        ...(transportCostPerKm === null ? ['transportRate (INR per estimated road kilometre)'] : []),
        ...(!marketPrices.size ? ['official prices at markets with verified coordinates'] : []),
      ],
      warning: transportCostPerKm === null
        ? 'Provide a transportRate query value or configure TRANSPORT_COST_PER_KM_INR; no transport estimate is generated without a rate.'
        : options.length
        ? options.some((option) => option.isSample)
          ? 'Illustrative sample prices; do not use for real trading decisions.'
          : 'Estimated net return excludes handling, mandi commissions, taxes, and other costs. This estimate is not an actual carrier quote or guaranteed farmer earnings.'
        : 'No price records for this crop are linked to a market with verified coordinates. Unverified or missing coordinates are excluded from net-return estimates.',
    });
  } catch (err) {
    next(err);
  }
});

router.get('/arrivals', async (req, res, next) => {
  try {
    const crop = typeof req.query.crop === 'string' ? req.query.crop.trim().toLowerCase() : '';
    const report = await loadOfficialArrivalReports();
    const filtered = crop
      ? report.records.filter((r) => r.commodity.toLowerCase().includes(crop))
      : report.records;
    const { rows: marketArrivalRows } = await pool.query(
      `SELECT mp.crop, COUNT(*)::int AS "recordsWithArrivals",
              SUM(mp.arrival_tonnes)::float AS "totalArrivalTonnes"
       FROM mandi_prices mp
       WHERE mp.is_sample = FALSE AND mp.arrival_tonnes IS NOT NULL
         AND ($1 = '' OR LOWER(mp.crop) = LOWER($1))
       GROUP BY mp.crop
       ORDER BY mp.crop`,
      [crop]
    );
    res.json({
      source: report.source,
      files: report.files,
      commodities: filtered,
      marketLevelArrivals: marketArrivalRows,
      note: marketArrivalRows.length
        ? 'Includes both commodity-level AGMARKNET arrival/MSP reports and stored market-level arrivals.'
        : 'Commodity-level arrival volumes and MSP come from stored AGMARKNET Marketwise Price & Arrival CSV reports; market-level daily records from data.gov.in API do not include arrival tonnage.',
    });
  } catch (err) {
    next(err);
  }
});

router.get('/storage', async (req, res, next) => {
  try {
    const state = typeof req.query.state === 'string' ? req.query.state.trim() : '';
    const district = typeof req.query.district === 'string' ? req.query.district.trim() : '';
    const { rows: userRows } = await pool.query('SELECT lat, lng FROM users WHERE id = $1', [req.user.id]);
    const fromLat = validCoordinate(req.query.lat ?? userRows[0]?.lat, -90, 90);
    const fromLng = validCoordinate(req.query.lng ?? userRows[0]?.lng, -180, 180);

    const { rows } = await pool.query(
      `SELECT id, name, facility_type AS "facilityType", district, state, address, lat, lng,
              capacity_tonnes AS "capacityTonnes",
              cost_per_quintal_per_month AS "costPerQuintalPerMonth",
              source, is_verified AS "isVerified", created_at AS "createdAt"
       FROM storage_facilities
       WHERE ($1 = '' OR LOWER(state) = LOWER($1))
         AND ($2 = '' OR LOWER(district) = LOWER($2))
       ORDER BY is_verified DESC, state, district, name`,
      [state, district]
    );

    const facilities = rows.map((row) => {
      const hasCoords = row.lat !== null && row.lng !== null && fromLat !== null && fromLng !== null;
      const straightKm = hasCoords ? distanceKm(fromLat, fromLng, Number(row.lat), Number(row.lng)) : null;
      return {
        ...row,
        costPerQuintalPerMonth: Number(row.costPerQuintalPerMonth),
        capacityTonnes: row.capacityTonnes !== null ? Number(row.capacityTonnes) : null,
        straightLineDistanceKm: straightKm !== null ? Number(straightKm.toFixed(1)) : null,
      };
    });

    res.json({
      facilities,
      note: facilities.length
        ? 'Storage costs are quoted in INR per quintal (100 kg) per month; verify availability directly with the warehouse/FPO operator.'
        : 'No storage facilities are currently registered for this filter. Farmers, FPOs, or logistics operators can register verified cold storages or godowns.',
    });
  } catch (err) {
    next(err);
  }
});

router.post('/storage', async (req, res, next) => {
  try {
    const name = typeof req.body.name === 'string' ? req.body.name.trim().replace(/[<>]/g, '') : '';
    const facilityType = typeof req.body.facilityType === 'string' ? req.body.facilityType.trim() : '';
    const district = typeof req.body.district === 'string' ? req.body.district.trim().replace(/[<>]/g, '') : '';
    const state = typeof req.body.state === 'string' && req.body.state.trim()
      ? req.body.state.trim().replace(/[<>]/g, '')
      : 'Maharashtra';
    const address = typeof req.body.address === 'string' ? req.body.address.trim().replace(/[<>]/g, '') || null : null;
    const source = typeof req.body.source === 'string' && req.body.source.trim()
      ? req.body.source.trim().replace(/[<>]/g, '')
      : `Registered by ${req.user.role} (${req.user.name})`;
    const costPerQuintalPerMonth = Number(req.body.costPerQuintalPerMonth);
    const capacityTonnes = req.body.capacityTonnes === undefined || req.body.capacityTonnes === '' || req.body.capacityTonnes === null
      ? null
      : Number(req.body.capacityTonnes);
    const lat = req.body.lat === undefined || req.body.lat === '' || req.body.lat === null ? null : Number(req.body.lat);
    const lng = req.body.lng === undefined || req.body.lng === '' || req.body.lng === null ? null : Number(req.body.lng);

    if (!name || !district || !['cold_storage', 'warehouse', 'packhouse', 'fpo_godown'].includes(facilityType)) {
      return res.status(400).json({ error: 'Name, district, and valid facilityType (cold_storage, warehouse, packhouse, fpo_godown) are required.' });
    }
    if (!Number.isFinite(costPerQuintalPerMonth) || costPerQuintalPerMonth < 0) {
      return res.status(400).json({ error: 'costPerQuintalPerMonth must be a non-negative number.' });
    }
    if (capacityTonnes !== null && (!Number.isFinite(capacityTonnes) || capacityTonnes <= 0)) {
      return res.status(400).json({ error: 'capacityTonnes must be a positive number.' });
    }
    if ((lat !== null && validCoordinate(lat, -90, 90) === null) || (lng !== null && validCoordinate(lng, -180, 180) === null)) {
      return res.status(400).json({ error: 'Invalid storage coordinates.' });
    }

    const isVerified = req.user.role === 'logistics' && Boolean(req.body.isVerified);
    const { rows } = await pool.query(
      `INSERT INTO storage_facilities
         (name, facility_type, district, state, address, lat, lng, capacity_tonnes, cost_per_quintal_per_month, source, is_verified, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       ON CONFLICT (name, district, state) DO UPDATE
       SET facility_type = EXCLUDED.facility_type,
           address = COALESCE(EXCLUDED.address, storage_facilities.address),
           cost_per_quintal_per_month = EXCLUDED.cost_per_quintal_per_month,
           capacity_tonnes = COALESCE(EXCLUDED.capacity_tonnes, storage_facilities.capacity_tonnes)
       RETURNING id, name, facility_type AS "facilityType", district, state, address, lat, lng,
                 capacity_tonnes AS "capacityTonnes",
                 cost_per_quintal_per_month AS "costPerQuintalPerMonth",
                 source, is_verified AS "isVerified"`,
      [name, facilityType, district, state, address, lat, lng, capacityTonnes, costPerQuintalPerMonth, source, isVerified, req.user.id]
    );
    return res.status(201).json({ facility: rows[0] });
  } catch (err) {
    next(err);
  }
});

router.get('/sale-window', async (req, res, next) => {
  try {
    const crop = typeof req.query.crop === 'string' ? req.query.crop.trim() : '';
    const quantity = Number(req.query.qty ?? 100);
    const holdMonths = Number(req.query.holdMonths ?? 2);
    const storageCostPerQuintalPerMonth = Number(req.query.storageCostPerQuintalPerMonth ?? 120);
    const spoilagePercentPerMonth = Number(req.query.spoilagePercentPerMonth ?? 2);

    if (!crop || !Number.isFinite(quantity) || quantity <= 0) {
      return res.status(400).json({ error: 'Crop and a positive quantity are required.' });
    }
    if (!Number.isInteger(holdMonths) || holdMonths < 1 || holdMonths > 12) {
      return res.status(400).json({ error: 'holdMonths must be an integer between 1 and 12.' });
    }
    if (!Number.isFinite(storageCostPerQuintalPerMonth) || storageCostPerQuintalPerMonth < 0
      || !Number.isFinite(spoilagePercentPerMonth) || spoilagePercentPerMonth < 0 || spoilagePercentPerMonth >= 50) {
      return res.status(400).json({ error: 'Storage cost and spoilage percentage must be valid non-negative numbers (<50% spoilage/month).' });
    }

    const { rows } = await pool.query(
      `SELECT EXTRACT(MONTH FROM recorded_on)::int AS month,
              EXTRACT(YEAR FROM recorded_on)::int AS year,
              AVG(modal_price)::float AS "avgModalPrice",
              COUNT(*)::int AS records
       FROM mandi_prices
       WHERE LOWER(crop) = LOWER($1) AND is_sample = FALSE
       GROUP BY EXTRACT(YEAR FROM recorded_on), EXTRACT(MONTH FROM recorded_on)
       ORDER BY year, month`,
      [crop]
    );
    const { rows: latestRows } = await pool.query(
      `SELECT AVG(modal_price)::float AS "latestModalPrice", MAX(recorded_on) AS "latestDate"
       FROM mandi_prices
       WHERE LOWER(crop) = LOWER($1) AND is_sample = FALSE
         AND recorded_on = (SELECT MAX(recorded_on) FROM mandi_prices WHERE LOWER(crop) = LOWER($1) AND is_sample = FALSE)`,
      [crop]
    );

    const years = new Set(rows.map((r) => Number(r.year)));
    const byMonth = new Map();
    for (const row of rows) {
      const month = Number(row.month);
      const list = byMonth.get(month) ?? [];
      list.push(Number(row.avgModalPrice));
      byMonth.set(month, list);
    }
    const comparableMonths = [...byMonth.values()].filter((list) => list.length >= 2).length;
    if (years.size < 2 || comparableMonths < 6 || !latestRows[0]?.latestModalPrice) {
      return res.json({
        crop,
        available: false,
        reason: 'Insufficient multi-year official price history (requires >= 2 years and >= 6 months observed across years) to compute a historical sale-window comparison.',
      });
    }

    const monthlyProfile = [...byMonth.entries()]
      .sort(([a], [b]) => a - b)
      .map(([month, prices]) => ({
        month,
        historicalAvgModalPrice: Number((prices.reduce((s, v) => s + v, 0) / prices.length).toFixed(2)),
        yearsObserved: prices.length,
      }));

    const latestModalPrice = Number(latestRows[0].latestModalPrice);
    const latestDate = formatDateOnly(latestRows[0].latestDate);
    const currentMonth = Number(latestDate.split('-')[1]);
    const targetMonth = ((currentMonth - 1 + holdMonths) % 12) + 1;
    const targetProfile = monthlyProfile.find((m) => m.month === targetMonth);
    const peakMonth = [...monthlyProfile].sort((a, b) => b.historicalAvgModalPrice - a.historicalAvgModalPrice)[0];
    const troughMonth = [...monthlyProfile].sort((a, b) => a.historicalAvgModalPrice - b.historicalAvgModalPrice)[0];

    const sellNowGross = latestModalPrice * quantity;
    const quintals = quantity / 100;
    const totalStorageCost = quintals * storageCostPerQuintalPerMonth * holdMonths;
    const retainedFactor = Math.max(0, 1 - (spoilagePercentPerMonth / 100) * holdMonths);
    const effectiveQuantity = quantity * retainedFactor;
    const targetPrice = targetProfile ? targetProfile.historicalAvgModalPrice : latestModalPrice;
    const holdProjectedGross = targetPrice * effectiveQuantity;
    const holdNetAfterStorage = holdProjectedGross - totalStorageCost;
    const netDifference = holdNetAfterStorage - sellNowGross;

    res.json({
      crop,
      available: true,
      quantityKg: quantity,
      latestOfficialPrice: Number(latestModalPrice.toFixed(2)),
      latestOfficialDate: latestDate,
      currentMonth,
      holdMonths,
      targetMonth,
      targetMonthHistoricalAvgPrice: targetProfile?.historicalAvgModalPrice ?? null,
      historicalPeakMonth: peakMonth,
      historicalLowMonth: troughMonth,
      assumptions: {
        storageCostPerQuintalPerMonth,
        spoilagePercentPerMonth,
        retainedQuantityKg: Number(effectiveQuantity.toFixed(2)),
        totalStorageCostInr: Number(totalStorageCost.toFixed(2)),
      },
      comparison: {
        sellNowGrossInr: Number(sellNowGross.toFixed(2)),
        holdProjectedNetAfterStorageInr: Number(holdNetAfterStorage.toFixed(2)),
        estimatedDifferenceInr: Number(netDifference.toFixed(2)),
        historicalSignal: netDifference > 0 ? 'hold_window_historically_higher' : 'sell_now_or_avoid_storage_cost',
      },
      warning: 'Based on historical monthly AGMARKNET averages and user-configured storage/spoilage assumptions; future mandi prices are uncertain and this is not a guaranteed return.',
    });
  } catch (err) {
    next(err);
  }
});

export default router;
