import { createContext, useContext, useState, useCallback, useEffect, useRef } from 'react';
import { useAuth } from './AuthContext';

/* ═══════════════════════════════════════════════════
   CONSTANTS
═══════════════════════════════════════════════════ */
export const HUB_COORDS  = { lat: 20.00, lng: 73.78, x: 185, y: 150, name: 'Nashik Hub' };
export const DEST_COORDS = { lat: 19.07, lng: 72.87, x: 310, y: 165, name: 'Mumbai' };

/* ═══════════════════════════════════════════════════
   DYNAMIC PRICING ENGINE
═══════════════════════════════════════════════════ */
export const CROP_BASE_PRICES = {
  tomato: 22, onion: 18, potato: 16,
  wheat: 24,  chilli: 55, brinjal: 20,
};

export function calculateRecommendedPrice(cropKey, qty) {
  const base = CROP_BASE_PRICES[cropKey?.toLowerCase()] ?? 22;
  const q    = parseFloat(qty) || 0;
  const mult = q >= 500 ? 1.25 : q >= 200 ? 1.18 : q >= 100 ? 1.12 : q >= 50 ? 1.05 : 1.0;
  return Number((base * mult + 0.5).toFixed(1));
}

/* ═══════════════════════════════════════════════════
   API HELPERS  (token injected from localStorage)
═══════════════════════════════════════════════════ */
function getToken() {
  return localStorage.getItem('hl_token');
}

function authHeaders() {
  const token = getToken();
  return {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

const API = {
  async get(path) {
    const res = await fetch(path, { headers: authHeaders() });
    if (!res.ok) {
      const { error } = await res.json().catch(() => ({ error: res.statusText }));
      throw new Error(error || 'Network error');
    }
    return res.json();
  },

  async post(path, body) {
    const res = await fetch(path, {
      method:  'POST',
      headers: authHeaders(),
      body:    JSON.stringify(body),
    });
    if (!res.ok) {
      const { error } = await res.json().catch(() => ({ error: res.statusText }));
      throw new Error(error || 'Network error');
    }
    return res.json();
  },

  async patch(path, body) {
    const res = await fetch(path, {
      method:  'PATCH',
      headers: authHeaders(),
      body:    JSON.stringify(body),
    });
    if (!res.ok) {
      const { error } = await res.json().catch(() => ({ error: res.statusText }));
      throw new Error(error || 'Network error');
    }
    return res.json();
  },
};

/* ═══════════════════════════════════════════════════
   CONTEXT
═══════════════════════════════════════════════════ */
const AppContext = createContext(null);

export function AppProvider({ children }) {
  const { token } = useAuth();
  // NOTE: activeRole is REMOVED. Role is now from JWT via AuthContext.
  const [produceListings, setListings]    = useState([]);
  const [buyerDemand,     setBuyerDemand] = useState([]);
  const [fleetTelemetry,  setFleetTelemetry] = useState([]);
  const [aiPrice,         setAiPrice]     = useState(25);
  const [toasts,          setToasts]      = useState([]);
  const [routeBadge,      setRouteBadge]  = useState('idle');
  const [routePlan,       setRoutePlan]   = useState(null);
  const [isSolving,       setIsSolving]   = useState(false);
  const [isLoadingData,   setLoadingData] = useState(true);

  const pollRef = useRef(null);
  const serverOfflineRef = useRef(false);

  /* ── Toast System ───────────────────────────────── */
  const addToast = useCallback((msg, type = 'default') => {
    const id = Date.now() + Math.random();
    setToasts(prev => [...prev, { id, msg, type }]);
    setTimeout(() => setToasts(prev => prev.filter(t => t.id !== id)), 4200);
  }, []);

  /* ── Data Fetching (with Bearer token) ─────────── */
  const fetchListings = useCallback(async ({ silent = false } = {}) => {
    try {
      const { listings } = await API.get('/api/listings/active');
      setListings(listings);
      return true;
    } catch (err) {
      console.error('[fetchListings]', err);
      const isAuthMsg = err.message.includes('Access denied') || err.message.includes('No token') || err.message.includes('token');
      if (!silent && !isAuthMsg && !serverOfflineRef.current) {
        serverOfflineRef.current = true;
        addToast('⚠️ Server connection unavailable — waiting for API (port 3001).', 'error');
      }
      return false;
    }
  }, [addToast]);

  const fetchDemand = useCallback(async ({ silent = false } = {}) => {
    try {
      const { demands } = await API.get('/api/demand/active');
      setBuyerDemand(demands);
      return true;
    } catch (err) {
      console.error('[fetchDemand]', err);
      const isAuthMsg = err.message.includes('Access denied') || err.message.includes('No token') || err.message.includes('token');
      if (!silent && !isAuthMsg && !serverOfflineRef.current) {
        serverOfflineRef.current = true;
        addToast('⚠️ Server connection unavailable — waiting for API (port 3001).', 'error');
      }
      return false;
    }
  }, [addToast]);

  const fetchFleetTelemetry = useCallback(async () => {
    try {
      const { fleet } = await API.get('/api/orders/telemetry');
      setFleetTelemetry(Array.isArray(fleet) ? fleet : []);
      return true;
    } catch (err) {
      console.error('[fetchFleetTelemetry]', err);
      return false;
    }
  }, []);

  const refreshAll = useCallback(async () => {
    const [okListings, okDemand] = await Promise.all([
      fetchListings({ silent: true }),
      fetchDemand({ silent: true }),
      fetchFleetTelemetry(),
    ]);
    if (okListings && okDemand) {
      if (serverOfflineRef.current) {
        serverOfflineRef.current = false;
        addToast('Reconnected to HarvestLink server.', 'success');
      }
    } else if (!serverOfflineRef.current) {
      serverOfflineRef.current = true;
      addToast('⚠️ Backend server unreachable — run "npm run dev:all" or wait for reconnect.', 'error');
    }
  }, [fetchListings, fetchDemand, fetchFleetTelemetry, addToast]);

  // Initial load + 12s live polling (only fires if token exists)
  useEffect(() => {
    if (!token) {
      setLoadingData(false);
      setListings([]);
      setBuyerDemand([]);
      setFleetTelemetry([]);
      return;
    }

    setLoadingData(true);
    refreshAll().finally(() => setLoadingData(false));

    pollRef.current = setInterval(() => {
      if (token) refreshAll();
    }, 12_000);
    return () => clearInterval(pollRef.current);
  }, [refreshAll, token]);

  /* ── Add Produce Listing ────────────────────────── */
  const addListing = useCallback(async ({ crop, qty, price, grade, harvestDate, fpoName, memberCount }) => {
    const { listing } = await API.post('/api/listings', { crop, qty, price, grade, harvestDate, fpoName, memberCount });

    setListings(prev => [listing, ...prev]);
    setRouteBadge('idle');
    setRoutePlan(null);
    await fetchDemand();

    addToast(`${qty}kg ${crop} listed. Matched with local demand pool.`, 'match');
    return listing;
  }, [addToast, fetchDemand]);

  /* ── VRP Solver ─────────────────────────────────── */
  const runSolver = useCallback(async () => {
    setIsSolving(true);
    setRouteBadge('solving');
    try {
      const result = await API.post('/api/orders/optimize-deliveries', { capacity: 2000 });
      setRoutePlan(result);
      await fetchFleetTelemetry();
      setRouteBadge('optimized');
      if (result.planned?.length > 0) {
        addToast(`Estimated ${result.planned.length} new delivery route(s).`, 'success');
      } else {
        addToast('No new pending orders — displaying active dispatched route estimates.', 'info');
      }
      return result;
    } catch (error) {
      setRouteBadge('idle');
      addToast(`Route planning failed: ${error.message}`, 'error');
      return null;
    } finally {
      setIsSolving(false);
    }
  }, [addToast, fetchFleetTelemetry]);

  /* ── Join Demand Pool ────────────────────────────── */
  const joinDemand = useCallback(async (demandId) => {
    try {
      const { allocatedQty } = await API.post(`/api/demand/${demandId}/join`, {});
      await fetchDemand();
      addToast(`🏪 Joined pool! ${allocatedQty}kg allocated to this batch.`, 'success');
    } catch (err) {
      addToast(`⚠️ ${err.message}`, 'error');
    }
  }, [addToast, fetchDemand]);

  /* ── Live Vehicle Assignment & GPS Telemetry ─────── */
  const assignDeliveryVehicle = useCallback(async (orderId, payload) => {
    const res = await API.patch(`/api/orders/${orderId}/assign-vehicle`, payload);
    await fetchFleetTelemetry();
    addToast(`🚚 Assigned vehicle ${res.delivery?.vehicleNumber || ''} to Order #${orderId}`, 'success');
    return res.delivery;
  }, [addToast, fetchFleetTelemetry]);

  const postVehicleLocation = useCallback(async (orderId, payload) => {
    const res = await API.post(`/api/orders/${orderId}/location`, payload);
    await fetchFleetTelemetry();
    addToast(
      `📡 GPS ping recorded for Order #${orderId}${res.delivery?.remainingKm !== null && res.delivery?.remainingKm !== undefined ? ` (${res.delivery.remainingKm} km left)` : ''}`,
      'success'
    );
    return res;
  }, [addToast, fetchFleetTelemetry]);

  return (
    <AppContext.Provider value={{
      // activeRole REMOVED — use useAuth().user.role instead
      produceListings, buyerDemand, fleetTelemetry,
      aiPrice, setAiPrice,
      toasts,
      routeBadge, isSolving, routePlan,
      isLoadingData,
      addToast, addListing, runSolver, joinDemand, refreshAll,
      fetchFleetTelemetry, assignDeliveryVehicle, postVehicleLocation,
    }}>
      {children}
    </AppContext.Provider>
  );
}

export function useAppContext() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useAppContext must be used inside <AppProvider>');
  return ctx;
}
