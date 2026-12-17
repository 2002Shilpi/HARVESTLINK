import { validCoordinate } from '../lib/geo.js';

const DEFAULT_ROUTING_API_BASE_URL = 'https://router.project-osrm.org';

export async function getDrivingRoute(from, to, {
  baseUrl = process.env.ROUTING_API_BASE_URL || DEFAULT_ROUTING_API_BASE_URL,
  fetchImpl = globalThis.fetch,
} = {}) {
  const fromLat = validCoordinate(from?.lat, -90, 90);
  const fromLng = validCoordinate(from?.lng, -180, 180);
  const toLat = validCoordinate(to?.lat, -90, 90);
  const toLng = validCoordinate(to?.lng, -180, 180);
  if ([fromLat, fromLng, toLat, toLng].some((value) => value === null)) {
    throw new Error('Valid coordinates are required for road routing.');
  }
  if (typeof fetchImpl !== 'function') throw new Error('This Node.js runtime does not provide fetch().');

  const url = new URL(
    `/route/v1/driving/${fromLng},${fromLat};${toLng},${toLat}`,
    baseUrl
  );
  url.searchParams.set('overview', 'false');
  url.searchParams.set('alternatives', 'false');
  url.searchParams.set('steps', 'false');

  const response = await fetchImpl(url, { signal: AbortSignal.timeout(15000) });
  if (!response.ok) {
    throw new Error(`Road-routing request failed (${response.status} ${response.statusText}).`);
  }
  const payload = await response.json();
  const route = payload.code === 'Ok' && Array.isArray(payload.routes) ? payload.routes[0] : null;
  if (!route || !Number.isFinite(route.distance) || route.distance < 0
    || !Number.isFinite(route.duration) || route.duration < 0) {
    throw new Error(`Road-routing service returned no usable route${payload.code ? ` (${payload.code})` : ''}.`);
  }

  return {
    distanceKm: route.distance / 1000,
    durationMinutes: route.duration / 60,
    source: 'OSRM driving route',
  };
}
