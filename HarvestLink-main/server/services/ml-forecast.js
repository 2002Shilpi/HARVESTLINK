/**
 * Client for HarvestLink's optional Python ML Forecasting Microservice (ml-service/).
 * Fails gracefully when the service is disabled, unconfigured, or unreachable so
 * statistical baselines remain available without breaking core market endpoints.
 */

const DEFAULT_TIMEOUT_MS = 3000;

export function getMlServiceBaseUrl() {
  const configured = process.env.FORECAST_SERVICE_URL;
  if (typeof configured === 'string' && configured.trim()) {
    return configured.trim().replace(/\/+$/, '');
  }
  if (process.env.NODE_ENV === 'test') return '';
  return 'http://127.0.0.1:8000';
}

export async function requestMlSeriesForecast(
  { crop, observations = [], horizon = 4 },
  { fetchImpl = fetch, baseUrl = getMlServiceBaseUrl(), timeoutMs = DEFAULT_TIMEOUT_MS } = {},
) {
  if (!baseUrl || !crop || !Array.isArray(observations) || observations.length < 12) {
    return null;
  }

  try {
    const response = await fetchImpl(`${baseUrl}/forecast/series`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        crop,
        horizon,
        observations: observations.map((item) => ({
          date: String(item.date).slice(0, 10),
          modalPrice: Number(item.modalPrice ?? item.price),
          arrivalTonnes: item.arrivalTonnes ?? null,
        })),
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) return null;
    const body = await response.json().catch(() => null);
    if (!body || typeof body !== 'object') return null;
    return body;
  } catch {
    return null;
  }
}
