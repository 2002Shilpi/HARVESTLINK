import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { useAppContext } from '../context/AppContext';
import { useI18n } from '../context/I18nContext';
import { downloadCsv } from '../lib/csv-export';
import OrderReceiptModal from './modals/OrderReceiptModal';
import {
  NetReturnComparisonChart,
  PriceHistoryChart,
  ForecastFanChart,
  SeasonalProfileChart,
} from './MarketCharts';

const CROPS = ['Tomato', 'Onion', 'Potato', 'Wheat', 'Green Chilli', 'Brinjal', 'Soyabean', 'Cabbage', 'Banana', 'Maize', 'Ginger(Green)'];

function formatInr(value) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return 'Unavailable';
  return `₹${Number(value).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const api = {
  async request(path, token, options = {}) {
    const response = await fetch(path, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        ...options.headers,
      },
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || response.statusText);
    return body;
  },
};

function Section({ title, subtitle, badge, children }) {
  return (
    <section className="hl-surface rounded-2xl p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3.5 mb-4 border-b border-slate-100">
        <div>
          <h2 className="text-base sm:text-lg font-extrabold text-slate-900 leading-tight">{title}</h2>
          {subtitle && <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>}
        </div>
        {badge}
      </div>
      {children}
    </section>
  );
}

function Field({ label, ...props }) {
  return (
    <label className="flex flex-col gap-1.5 text-xs font-semibold text-slate-600">
      <span>{label}</span>
      <input
        {...props}
        className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 outline-none focus:bg-white focus:border-[#0D7A51] focus:ring-2 focus:ring-[#0D7A51]/15 transition-all"
      />
    </label>
  );
}

export default function MarketWorkflowPanel() {
  const { token, user, updateCredentials } = useAuth();
  const { produceListings, buyerDemand, addToast, refreshAll } = useAppContext();
  const { t } = useI18n();
  const [crop, setCrop] = useState('Tomato');
  const [quantity, setQuantity] = useState('100');
  const [prices, setPrices] = useState([]);
  const [sourceStatus, setSourceStatus] = useState(null);
  const [trend, setTrend] = useState(null);
  const [history, setHistory] = useState(null);
  const [historyError, setHistoryError] = useState(null);
  const [historyInterval, setHistoryInterval] = useState('daily');
  const [seasonality, setSeasonality] = useState(null);
  const [seasonalityError, setSeasonalityError] = useState(null);
  const [evaluation, setEvaluation] = useState(null);
  const [evaluationUnavailable, setEvaluationUnavailable] = useState(false);
  const [marketDemand, setMarketDemand] = useState([]);
  const [arrivals, setArrivals] = useState(null);
  const [storageFacilities, setStorageFacilities] = useState([]);
  const [saleWindow, setSaleWindow] = useState(null);
  const [holdMonths, setHoldMonths] = useState('2');
  const [storageRate, setStorageRate] = useState('120');
  const [spoilageRate, setSpoilageRate] = useState('2');
  const [storageForm, setStorageForm] = useState({ name: '', facilityType: 'cold_storage', district: 'Nashik', costPerQuintalPerMonth: '120', capacityTonnes: '' });
  const [recommendation, setRecommendation] = useState(null);
  const [recommendationError, setRecommendationError] = useState(null);
  const [transportRate, setTransportRate] = useState('');
  const [customLocation, setCustomLocation] = useState(null);
  const [locating, setLocating] = useState(false);
  const [marketLoading, setMarketLoading] = useState(true);
  const [marketError, setMarketError] = useState(null);
  const [offers, setOffers] = useState([]);
  const [orders, setOrders] = useState([]);
  const [disputes, setDisputes] = useState([]);
  const [disputeForm, setDisputeForm] = useState({ orderId: '', category: 'quality_mismatch', description: '' });
  const [credentialForm, setCredentialForm] = useState({
    organizationType: user?.organizationType || 'individual',
    organizationName: user?.organizationName || '',
    credentialId: user?.credentialId || '',
  });
  const [verificationQueue, setVerificationQueue] = useState([]);
  const [selectedDemand, setSelectedDemand] = useState('');
  const [selectedListing, setSelectedListing] = useState('');
  const [offerQuantity, setOfferQuantity] = useState('25');
  const [offerPrice, setOfferPrice] = useState('');
  const [demandForm, setDemandForm] = useState({ crop: 'Tomato', quantity: '100', price: '25', grade: 'processing', distance: '' });
  const [capacity, setCapacity] = useState('2000');
  const [routePlan, setRoutePlan] = useState(null);
  const [busy, setBusy] = useState(false);
  const role = user?.role || 'farmer';
  const isFarmer = role === 'farmer';
  const isBuyer = role === 'buyer';
  const isLogistics = role === 'logistics';
  const [activeTab, setActiveTab] = useState(() => (role === 'farmer' ? 'overview' : 'trade'));
  const [priceSearch, setPriceSearch] = useState('');
  const [storageSearch, setStorageSearch] = useState('');
  const [storageTypeFilter, setStorageTypeFilter] = useState('all');
  const [showAllStorage, setShowAllStorage] = useState(false);
  const [offerHistoryFilter, setOfferHistoryFilter] = useState('all');
  const [alerts, setAlerts] = useState([]);
  const [alertForm, setAlertForm] = useState({ crop: 'Onion', targetPricePerKg: '25', direction: 'above', district: '' });
  const [selectedReceiptOrder, setSelectedReceiptOrder] = useState(null);

  const reload = useCallback(async () => {
    const requests = [
      api.request('/api/offers', token),
      api.request('/api/orders', token),
      api.request('/api/disputes', token),
      api.request('/api/alerts', token).catch(() => ({ alerts: [] })),
    ];
    if (user?.role === 'logistics') {
      requests.push(api.request('/api/auth/verifications', token));
    }
    const [offerData, orderData, disputeData, alertData, verificationsData] = await Promise.all(requests);
    setOffers(offerData.offers);
    setOrders(orderData.orders);
    setDisputes(disputeData.disputes);
    setAlerts(alertData?.alerts ?? []);
    if (verificationsData) setVerificationQueue(verificationsData.users);
  }, [token, user?.role]);

  const loadMarket = useCallback(async () => {
    const params = new URLSearchParams({ crop, qty: quantity });
    if (transportRate !== '') params.set('transportRate', transportRate);
    if (customLocation) {
      params.set('lat', String(customLocation.lat));
      params.set('lng', String(customLocation.lng));
    }
    const saleParams = new URLSearchParams({
      crop,
      qty: quantity,
      holdMonths,
      storageCostPerQuintalPerMonth: storageRate,
      spoilagePercentPerMonth: spoilageRate,
    });
    setMarketLoading(true);
    setMarketError(null);
    try {
      const [priceData, trendData, historyResult, evaluationData, recommendationResult, demandData, sourceData, seasonalityResult, arrivalData, storageData, saleWindowData] = await Promise.all([
        api.request(`/api/markets/prices?${new URLSearchParams({ crop })}`, token),
        api.request(`/api/markets/trends?${new URLSearchParams({ crop })}`, token),
        api.request(`/api/markets/history?${new URLSearchParams({ crop, interval: historyInterval })}`, token)
          .then((data) => ({ data }))
          .catch((error) => ({ error })),
        api.request(`/api/markets/evaluation?${new URLSearchParams({ crop })}`, token).catch(() => null),
        api.request(`/api/markets/recommendation?${params}`, token)
          .then((data) => ({ data }))
          .catch((error) => ({ error })),
        api.request('/api/markets/demand', token),
        api.request('/api/markets/source-status', token),
        api.request(`/api/markets/seasonality?${new URLSearchParams({ crop })}`, token)
          .then((data) => ({ data }))
          .catch((error) => ({ error })),
        api.request(`/api/markets/arrivals?${new URLSearchParams({ crop })}`, token).catch(() => null),
        api.request('/api/markets/storage', token).catch(() => ({ facilities: [] })),
        api.request(`/api/markets/sale-window?${saleParams}`, token).catch(() => null),
      ]);
      setPrices(priceData.prices);
      setTrend(trendData);
      setHistory(historyResult.data ?? null);
      setHistoryError(historyResult.error?.message ?? null);
      setEvaluation(evaluationData);
      setEvaluationUnavailable(evaluationData === null);
      setRecommendation(recommendationResult.data ?? null);
      setRecommendationError(recommendationResult.error?.message ?? null);
      setSeasonality(seasonalityResult.data ?? null);
      setSeasonalityError(seasonalityResult.error?.message ?? null);
      setMarketDemand(demandData.demand);
      setSourceStatus(sourceData);
      setArrivals(arrivalData);
      setStorageFacilities(storageData?.facilities ?? []);
      setSaleWindow(saleWindowData);
    } catch (error) {
      setMarketError(error.message);
      throw error;
    } finally {
      setMarketLoading(false);
    }
  }, [crop, quantity, token, transportRate, historyInterval, customLocation, holdMonths, storageRate, spoilageRate]);

  const useCurrentLocation = useCallback(() => {
    if (!navigator.geolocation) {
      addToast('Browser geolocation is not supported on this device.', 'error');
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setCustomLocation({
          lat: Number(position.coords.latitude.toFixed(6)),
          lng: Number(position.coords.longitude.toFixed(6)),
        });
        setLocating(false);
        addToast('Using your current authorized location for net-return distances.', 'success');
      },
      (error) => {
        setLocating(false);
        addToast(`Location permission unavailable (${error.message}); using saved account location if set.`, 'error');
      },
      { enableHighAccuracy: false, timeout: 8000 }
    );
  }, [addToast]);

  useEffect(() => {
    reload().catch((error) => addToast(`Could not load offers/orders: ${error.message}`, 'error'));
  }, [reload, addToast]);

  useEffect(() => {
    loadMarket().catch((error) => addToast(`Could not load market comparison: ${error.message}`, 'error'));
  }, [loadMarket, addToast]);

  useEffect(() => {
    setActiveTab(role === 'farmer' ? 'overview' : 'trade');
  }, [role]);

  useEffect(() => {
    const onOpenTab = (event) => {
      if (event?.detail) setActiveTab(event.detail);
    };
    window.addEventListener('hl:open-tab', onOpenTab);
    return () => window.removeEventListener('hl:open-tab', onOpenTab);
  }, []);

  const myDemands = useMemo(
    () => buyerDemand.filter((demand) => Number(demand.buyerId) === Number(user?.id)),
    [buyerDemand, user?.id],
  );
  const myListings = useMemo(
    () => produceListings.filter((listing) => Number(listing.farmerId ?? listing.farmer_id) === Number(user?.id)),
    [produceListings, user?.id],
  );

  const submitDemand = async (event) => {
    event.preventDefault();
    setBusy(true);
    try {
      await api.request('/api/demand', token, {
        method: 'POST',
        body: JSON.stringify({
          crop: demandForm.crop,
          requested_qty: Number(demandForm.quantity),
          target_price: Number(demandForm.price),
          minGrade: demandForm.grade,
          maxDistanceKm: demandForm.distance || undefined,
        }),
      });
      await refreshAll();
      addToast('Buyer demand created and eligible supply allocated.', 'success');
    } catch (error) {
      addToast(`Demand creation failed: ${error.message}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const submitOffer = async (event) => {
    event.preventDefault();
    setBusy(true);
    try {
      await api.request('/api/offers', token, {
        method: 'POST',
        body: JSON.stringify({
          demandId: Number(selectedDemand),
          listingId: Number(selectedListing),
          quantity: Number(offerQuantity),
          unitPrice: Number(offerPrice),
        }),
      });
      await reload();
      addToast('Offer submitted.', 'success');
    } catch (error) {
      addToast(`Offer failed: ${error.message}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const respondToOffer = async (offer, action) => {
    setBusy(true);
    try {
      const body = { action };
      if (action === 'counter') {
        const quantity = window.prompt('Counter quantity (kg)', String(offer.quantity));
        if (quantity === null) return;
        const unitPrice = window.prompt('Counter price per kg (₹)', String(offer.unitPrice));
        if (unitPrice === null) return;
        Object.assign(body, { quantity: Number(quantity), unitPrice: Number(unitPrice) });
      }
      await api.request(`/api/offers/${offer.id}/respond`, token, { method: 'POST', body: JSON.stringify(body) });
      await Promise.all([reload(), refreshAll()]);
      addToast(action === 'accept' ? 'Offer accepted; order confirmed.' : `Offer ${action}ed.`, 'success');
    } catch (error) {
      addToast(`Offer action failed: ${error.message}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const optimizeDeliveries = async () => {
    setBusy(true);
    try {
      const result = await api.request('/api/orders/optimize-deliveries', token, {
        method: 'POST',
        body: JSON.stringify({ capacity: Number(capacity) }),
      });
      setRoutePlan(result);
      await reload();
      addToast(`Planned ${result.planned.length} delivery route(s).`, 'success');
    } catch (error) {
      addToast(`Route planning failed: ${error.message}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const updateOrder = async (orderId, patch) => {
    setBusy(true);
    try {
      await api.request(`/api/orders/${orderId}/status`, token, { method: 'PATCH', body: JSON.stringify(patch) });
      await reload();
    } catch (error) {
      addToast(`Order update failed: ${error.message}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const submitStorage = async (event) => {
    event.preventDefault();
    setBusy(true);
    try {
      await api.request('/api/markets/storage', token, {
        method: 'POST',
        body: JSON.stringify({
          ...storageForm,
          costPerQuintalPerMonth: Number(storageForm.costPerQuintalPerMonth),
          capacityTonnes: storageForm.capacityTonnes ? Number(storageForm.capacityTonnes) : undefined,
        }),
      });
      setStorageForm({ name: '', facilityType: 'cold_storage', district: 'Nashik', costPerQuintalPerMonth: '120', capacityTonnes: '' });
      await loadMarket();
      addToast('Storage facility saved.', 'success');
    } catch (error) {
      addToast(`Storage registration failed: ${error.message}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const submitDispute = async (event) => {
    event.preventDefault();
    setBusy(true);
    try {
      await api.request('/api/disputes', token, {
        method: 'POST',
        body: JSON.stringify({
          orderId: Number(disputeForm.orderId),
          category: disputeForm.category,
          description: disputeForm.description,
        }),
      });
      setDisputeForm({ orderId: '', category: 'quality_mismatch', description: '' });
      await reload();
      addToast('Dispute / grievance submitted.', 'success');
    } catch (error) {
      addToast(`Dispute submission failed: ${error.message}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const resolveDispute = async (disputeId, status) => {
    const resolutionNotes = window.prompt(`Enter ${status} resolution notes`, 'Reviewed and resolved with buyer/farmer');
    if (resolutionNotes === null) return;
    setBusy(true);
    try {
      await api.request(`/api/disputes/${disputeId}/resolve`, token, {
        method: 'PATCH',
        body: JSON.stringify({ status, resolutionNotes }),
      });
      await reload();
      addToast(`Dispute #${disputeId} updated to ${status}.`, 'success');
    } catch (error) {
      addToast(`Dispute resolution failed: ${error.message}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const submitCredentials = async (event) => {
    event.preventDefault();
    setBusy(true);
    try {
      await updateCredentials(credentialForm);
      addToast('Credentials submitted for verification.', 'success');
    } catch (error) {
      addToast(`Credential update failed: ${error.message}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const updateUserVerification = async (targetUserId, verificationStatus) => {
    setBusy(true);
    try {
      await api.request(`/api/auth/users/${targetUserId}/verification`, token, {
        method: 'PATCH',
        body: JSON.stringify({ verificationStatus }),
      });
      await reload();
      addToast(`User #${targetUserId} marked ${verificationStatus}.`, 'success');
    } catch (error) {
      addToast(`Verification update failed: ${error.message}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const submitAlert = async (event) => {
    event.preventDefault();
    setBusy(true);
    try {
      await api.request('/api/alerts', token, {
        method: 'POST',
        body: JSON.stringify({
          crop: alertForm.crop,
          targetPricePerKg: Number(alertForm.targetPricePerKg),
          direction: alertForm.direction,
          district: alertForm.district.trim() || undefined,
        }),
      });
      setAlertForm({ ...alertForm, targetPricePerKg: '', district: '' });
      await reload();
      addToast('Price alert saved to your watchlist.', 'success');
    } catch (error) {
      addToast(`Alert failed: ${error.message}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const deleteAlert = async (alertId) => {
    setBusy(true);
    try {
      await api.request(`/api/alerts/${alertId}`, token, { method: 'DELETE' });
      await reload();
      addToast('Alert removed.', 'success');
    } catch (error) {
      addToast(`Could not remove alert: ${error.message}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const openOffers = offers.filter((offer) => offer.status === 'proposed');
  const officialTrend = useMemo(() => {
    if (!history?.available) return [];
    const dates = new Map();
    for (const series of history.series) {
      for (const observation of series.observations) {
        const bucket = dates.get(observation.date) ?? { total: 0, markets: 0 };
        bucket.total += Number(observation.averagePrice);
        bucket.markets += 1;
        dates.set(observation.date, bucket);
      }
    }
    return [...dates.entries()]
      .sort(([dateA], [dateB]) => dateA.localeCompare(dateB))
      .slice(-30)
      .map(([date, bucket]) => ({ date, average: bucket.total / bucket.markets }));
  }, [history]);
  const filteredPrices = useMemo(() => {
    const q = priceSearch.trim().toLowerCase();
    if (!q) return prices;
    return prices.filter((p) =>
      `${p.market} ${p.district} ${p.state} ${p.variety} ${p.grade}`.toLowerCase().includes(q)
    );
  }, [prices, priceSearch]);

  const filteredStorage = useMemo(() => {
    const q = storageSearch.trim().toLowerCase();
    return storageFacilities.filter((f) => {
      if (storageTypeFilter !== 'all' && f.facilityType !== storageTypeFilter) return false;
      if (!q) return true;
      return `${f.name} ${f.district} ${f.state}`.toLowerCase().includes(q);
    });
  }, [storageFacilities, storageSearch, storageTypeFilter]);

  const visibleStorage = showAllStorage ? filteredStorage : filteredStorage.slice(0, 10);
  const myVisibleOffers = openOffers.filter(
    (offer) => Number(user?.id) === Number(user?.role === 'farmer' ? offer.farmerId : offer.buyerId)
  );
  const dealHistory = offers.filter((offer) => offer.status !== 'proposed');
  const filteredDealHistory = dealHistory.filter(
    (offer) => offerHistoryFilter === 'all' || offer.status === offerHistoryFilter
  );
  const openDisputesCount = disputes.filter((d) => ['open', 'under_review'].includes(d.status)).length;
  const topMarket = recommendation?.recommendation ?? null;

  const tabs = isFarmer
    ? [
        { id: 'overview', label: t('tabOverview'), count: recommendation?.markets?.length || null },
        { id: 'analytics', label: t('tabAnalytics'), count: null },
        { id: 'storage', label: t('tabStorage'), count: storageFacilities.length || null },
        { id: 'trade', label: t('tabTrade'), count: (myVisibleOffers.length + orders.length) || null },
        { id: 'governance', label: t('tabGovernance'), count: openDisputesCount || null },
      ]
    : isBuyer
      ? [
          { id: 'trade', label: t('tabTrade'), count: (myVisibleOffers.length + orders.length) || null },
          { id: 'overview', label: 'Market Price Benchmarks', count: prices.length || null },
          { id: 'analytics', label: t('tabAnalytics'), count: null },
          { id: 'governance', label: t('tabGovernance'), count: openDisputesCount || null },
        ]
      : [
          { id: 'trade', label: 'Deliveries & Orders', count: orders.length || null },
          { id: 'governance', label: t('tabGovernance'), count: (verificationQueue.length + openDisputesCount) || null },
          { id: 'storage', label: 'Storage Directory', count: storageFacilities.length || null },
        ];

  return (
    <div id="market-workflows" className="mt-6 flex flex-col gap-5">
      {/* Executive Market Intelligence Header + Controls */}
      <section className="hl-surface rounded-2xl p-5 sm:p-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-100">
          <div>
            <div className="inline-flex items-center gap-2 px-2.5 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-[0.68rem] font-bold uppercase tracking-wider text-[#0D7A51] mb-1.5">
              {t('hubTagline')}
            </div>
            <h2 className="text-lg sm:text-xl font-extrabold text-slate-900">{t('hubTitle')}</h2>
          </div>

          {sourceStatus && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div className="rounded-xl bg-slate-50 border border-slate-200/80 px-3 py-2">
                <p className="text-[0.65rem] font-semibold text-slate-500 uppercase">Official Records</p>
                <p className="text-sm font-extrabold text-slate-900 tabular-nums">
                  {Number(sourceStatus.officialRecords || 0).toLocaleString('en-IN')}
                </p>
              </div>
              <div className="rounded-xl bg-slate-50 border border-slate-200/80 px-3 py-2">
                <p className="text-[0.65rem] font-semibold text-slate-500 uppercase">Latest Arrival</p>
                <p className="text-sm font-extrabold text-slate-900 tabular-nums">
                  {sourceStatus.latestOfficialDate ? String(sourceStatus.latestOfficialDate).slice(0, 10) : 'None'}
                </p>
              </div>
              <div className="rounded-xl bg-slate-50 border border-slate-200/80 px-3 py-2">
                <p className="text-[0.65rem] font-semibold text-slate-500 uppercase">Verified Yards</p>
                <p className="text-sm font-extrabold text-[#0D7A51] tabular-nums">
                  {sourceStatus.verifiedMarkets} / {sourceStatus.totalMarkets}
                </p>
              </div>
              <div className="rounded-xl bg-slate-50 border border-slate-200/80 px-3 py-2">
                <p className="text-[0.65rem] font-semibold text-slate-500 uppercase">Verified Storage</p>
                <p className="text-sm font-extrabold text-indigo-700 tabular-nums">
                  {storageFacilities.length}
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Status Banner */}
        <div className={`mt-4 rounded-xl border px-4 py-3 text-xs leading-relaxed ${
          sourceStatus?.officialRecords
            ? 'border-blue-200/80 bg-blue-50/70 text-blue-950'
            : 'border-amber-200 bg-amber-50 text-amber-950'
        }`}>
          {sourceStatus?.officialRecords ? (
            <>
              <strong>Official AGMARKNET data via data.gov.in · INR/kg:</strong> Latest arrival {String(sourceStatus.latestOfficialDate).slice(0, 10)} across {sourceStatus.officialDateCount} distinct date(s).{' '}
              {sourceStatus.sampleRecords
                ? 'Illustrative sample rows may appear only where official records are missing.'
                : '0 sample rows stored in active analytics.'}{' '}
              {sourceStatus.legacyTargetMarkets && (
                <span>
                  Legacy Maharashtra yards: {sourceStatus.legacyTargetMarkets.verified}/{sourceStatus.legacyTargetMarkets.total} verified, {sourceStatus.legacyTargetMarkets.needsReview} needs review (excluded from net-return estimates).
                </span>
              )}
            </>
          ) : (
            'No official mandi prices have been synced. Any visible prices are illustrative samples, not live trading prices.'
          )}
        </div>

        {/* Role-aware Filter Controls */}
        {!isLogistics && (
          <div className={`mt-4 grid grid-cols-1 sm:grid-cols-2 ${isFarmer ? 'lg:grid-cols-4' : 'lg:grid-cols-2'} gap-3`}>
            <label className="flex flex-col gap-1.5 text-xs font-semibold text-slate-600">
              <span>{t('commodity')}</span>
              <select
                value={crop}
                onChange={(event) => setCrop(event.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm font-semibold text-slate-900 outline-none focus:bg-white focus:border-[#0D7A51] focus:ring-2 focus:ring-[#0D7A51]/15"
              >
                {CROPS.map((item) => <option key={item}>{item}</option>)}
              </select>
            </label>
            {isFarmer && (
              <>
                <Field label={t('qtyNetReturn')} type="number" min="1" value={quantity} onChange={(event) => setQuantity(event.target.value)} />
                <Field
                  label={`${t('transportRate')} (₹/km${sourceStatus?.defaultTransportRate != null ? ` · default ₹${sourceStatus.defaultTransportRate}` : ''})`}
                  type="number"
                  min="0"
                  step="0.01"
                  placeholder={sourceStatus?.defaultTransportRate != null ? String(sourceStatus.defaultTransportRate) : 'Enter ₹/km'}
                  value={transportRate}
                  onChange={(event) => setTransportRate(event.target.value)}
                />
              </>
            )}
            <label className="flex flex-col gap-1.5 text-xs font-semibold text-slate-600">
              <span>{t('historicalInterval')}</span>
              <select
                value={historyInterval}
                onChange={(event) => setHistoryInterval(event.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm font-semibold text-slate-900 outline-none focus:bg-white focus:border-[#0D7A51] focus:ring-2 focus:ring-[#0D7A51]/15"
              >
                <option value="daily">Daily</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option>
              </select>
            </label>
          </div>
        )}

        {/* Location Pill Row (Farmer Net-Return Origin) */}
        {isFarmer && (
          <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2.5 pt-3 border-t border-slate-100 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={useCurrentLocation}
                disabled={locating}
                className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-3.5 py-1.5 font-bold text-emerald-900 hover:bg-emerald-100 transition-colors disabled:opacity-50"
              >
                <span>📍</span>
                {locating ? 'Detecting location…' : t('useLocation')}
              </button>
              {customLocation && (
                <>
                  <span className="text-slate-600 tabular-nums">Browser GPS: ({customLocation.lat}, {customLocation.lng})</span>
                  <button type="button" onClick={() => setCustomLocation(null)} className="text-blue-700 font-semibold hover:underline">Reset</button>
                </>
              )}
              {!customLocation && recommendation?.origin && (
                <span className="text-slate-500 tabular-nums">Origin coordinates: ({recommendation.origin.lat}, {recommendation.origin.lng})</span>
              )}
            </div>
            {marketLoading && (
              <span role="status" className="inline-flex items-center gap-1.5 font-semibold text-[#0D7A51]">
                <svg className="solver-ring w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>
                Updating live market data…
              </span>
            )}
          </div>
        )}

        {marketError && <p role="alert" className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2 text-xs font-medium text-red-700">Could not load market data: {marketError}</p>}

        {/* Scrollable Tab Bar */}
        <div role="tablist" aria-label="Market Intelligence Sections" className="mt-5 flex items-center gap-2 overflow-x-auto pb-1">
          {tabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                role="tab"
                aria-selected={active}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold whitespace-nowrap transition-all border ${
                  active
                    ? 'bg-[#0D7A51] text-white border-[#0D7A51] shadow-sm'
                    : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-white hover:text-slate-900'
                }`}
              >
                <span>{tab.label}</span>
                {tab.count !== null && (
                  <span className={`px-2 py-0.5 rounded-full text-[0.68rem] font-extrabold tabular-nums ${
                    active ? 'bg-white/20 text-white' : 'bg-slate-200/80 text-slate-700'
                  }`}>
                    {tab.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </section>

      {/* TAB 1: PRICES & NET RETURN */}
      {activeTab === 'overview' && (
        <div className="flex flex-col gap-5">
          {/* Highlighted Top Recommendation (Farmer Net Return) */}
          {isFarmer && topMarket && (
            <div className="rounded-2xl border border-emerald-300/80 bg-gradient-to-br from-[#064E3B] via-[#0A6845] to-[#0D7A51] text-white p-5 sm:p-6 shadow-md">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div>
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-400/20 border border-emerald-300/30 text-[0.68rem] font-bold uppercase tracking-wider text-emerald-100">
                    ★ Top Estimated Net Return · {recommendation.quantity} kg {recommendation.crop}
                  </span>
                  <h3 className="text-xl sm:text-2xl font-extrabold mt-2">{topMarket.market}</h3>
                  <p className="text-xs sm:text-sm text-emerald-100/90 mt-0.5">
                    {topMarket.district}, {topMarket.state} · Verified yard ({topMarket.distanceSource}{topMarket.durationMinutes != null ? `, ~${topMarket.durationMinutes} min` : ''}) · Latest date {topMarket.recordedOn}
                  </p>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 shrink-0">
                  <div className="rounded-xl bg-white/10 border border-white/15 px-3.5 py-2.5">
                    <p className="text-[0.65rem] text-emerald-100 uppercase">Modal Price</p>
                    <p className="text-base font-extrabold tabular-nums">{formatInr(topMarket.modalPrice)}/kg</p>
                  </div>
                  <div className="rounded-xl bg-white/10 border border-white/15 px-3.5 py-2.5">
                    <p className="text-[0.65rem] text-emerald-100 uppercase">Distance</p>
                    <p className="text-base font-extrabold tabular-nums">{topMarket.distanceKm} km</p>
                  </div>
                  <div className="rounded-xl bg-white/10 border border-white/15 px-3.5 py-2.5">
                    <p className="text-[0.65rem] text-emerald-100 uppercase">Est. Transport</p>
                    <p className="text-base font-extrabold tabular-nums">{formatInr(topMarket.transportCost)}</p>
                  </div>
                  <div className="rounded-xl bg-emerald-400/25 border border-emerald-300/40 px-3.5 py-2.5">
                    <p className="text-[0.65rem] text-emerald-50 uppercase font-bold">Est. Net Return</p>
                    <p className="text-lg font-extrabold tabular-nums text-white">{formatInr(topMarket.estimatedNetReturn)}</p>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Market-wise Net-Return Comparison Table (Farmer Net Return) */}
          {isFarmer && recommendation?.markets?.length > 0 && (
            <Section
              title={`Verified Mandi Net-Return Rankings (${recommendation.markets.length} eligible yards)`}
              subtitle={`Ranked by (Modal Price × ${recommendation.quantity} kg) minus estimated road transport cost`}
              badge={
                <button
                  type="button"
                  onClick={() => downloadCsv(
                    `net-return-${crop.toLowerCase()}-${recommendation.quantity}kg.csv`,
                    [
                      { label: 'Rank', key: 'Rank' },
                      { label: 'Market', key: 'market' },
                      { label: 'District', key: 'district' },
                      { label: 'State', key: 'state' },
                      { label: 'Modal_Price_INR_kg', key: 'modalPrice' },
                      { label: 'Distance_km', key: 'distanceKm' },
                      { label: 'Transport_Cost_INR', key: 'transportCost' },
                      { label: 'Est_Net_Return_INR', key: 'estimatedNetReturn' },
                      { label: 'Data_Date', key: 'recordedOn' },
                    ],
                    recommendation.markets.map((m, i) => ({ ...m, Rank: i + 1 }))
                  )}
                  className="rounded-xl border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 px-3 py-1.5 text-xs font-bold text-[#0D7A51] transition-colors"
                >
                  ⬇ {t('exportCsv')}
                </button>
              }
            >
              <NetReturnComparisonChart markets={recommendation.markets} quantity={recommendation.quantity} />
              <div className="overflow-x-auto -mx-2 px-2">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 uppercase tracking-wider text-[0.68rem]">
                      <th className="py-2.5 px-2.5">Rank &amp; Market</th>
                      <th className="py-2.5 px-2.5">Modal Price</th>
                      <th className="py-2.5 px-2.5">Route Distance</th>
                      <th className="py-2.5 px-2.5">Est. Transport</th>
                      <th className="py-2.5 px-2.5">Est. Net Return</th>
                      <th className="py-2.5 px-2.5">Data Date</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {recommendation.markets.slice(0, 15).map((item, idx) => (
                      <tr key={item.marketId} className={`transition-colors hover:bg-slate-50 ${idx === 0 ? 'bg-emerald-50/70' : ''}`}>
                        <td className="py-3 px-2.5">
                          <div className="flex items-start gap-2">
                            <span className={`inline-flex items-center justify-center w-5 h-5 rounded-full text-[0.68rem] font-extrabold shrink-0 ${
                              idx === 0 ? 'bg-[#0D7A51] text-white' : 'bg-slate-200 text-slate-700'
                            }`}>
                              {idx + 1}
                            </span>
                            <div>
                              <p className="font-bold text-slate-900">{item.market}, {item.district}</p>
                              <p className="text-[11px] text-slate-500">
                                {item.state} · {item.distanceSource}{item.durationMinutes != null ? ` · ~${item.durationMinutes} min` : ''}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-2.5 font-semibold tabular-nums">{formatInr(item.modalPrice)}/kg</td>
                        <td className="py-3 px-2.5 tabular-nums">
                          {item.distanceKm} km <span className="block text-[11px] text-slate-400">straight {item.straightLineDistanceKm} km</span>
                        </td>
                        <td className="py-3 px-2.5 tabular-nums">{formatInr(item.transportCost)}</td>
                        <td className="py-3 px-2.5 font-extrabold text-[#0D7A51] tabular-nums">{formatInr(item.estimatedNetReturn)}</td>
                        <td className="py-3 px-2.5 tabular-nums text-slate-600">{item.recordedOn}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="mt-4 rounded-xl bg-slate-50 border border-slate-200/80 p-3 text-[11px] text-slate-600 space-y-1">
                <p><strong>Calculation assumptions:</strong> Rate ₹{recommendation.assumptions.transportCostPerKm}/km · {recommendation.assumptions.distance} · {recommendation.assumptions.transportCost}</p>
                <p><strong>Important:</strong> {recommendation.assumptions.netReturnNote ?? recommendation.warning}</p>
              </div>
            </Section>
          )}

          {isFarmer && recommendationError && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs font-medium text-amber-900">
              Net-return comparison is unavailable: {recommendationError}. Stored price records remain visible below.
            </div>
          )}
          {isFarmer && recommendation && !recommendation.recommendation && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs font-medium text-amber-900">
              {recommendation.warning} {recommendation.missingRequirements?.length ? `Missing: ${recommendation.missingRequirements.join(', ')}.` : ''}
            </div>
          )}

          {/* Price Target Watchlist & Alerts */}
          <Section
            title={t('watchlistTitle')}
            subtitle="Checked automatically against latest official AGMARKNET mandi records"
            badge={
              <span className="text-[0.68rem] font-bold px-2.5 py-1 rounded-full bg-amber-50 text-amber-800 border border-amber-200 tabular-nums">
                {alerts.filter((a) => a.triggered).length} triggered · {alerts.length} active
              </span>
            }
          >
            <form onSubmit={submitAlert} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 mb-4">
              <select
                value={alertForm.crop}
                onChange={(e) => setAlertForm({ ...alertForm, crop: e.target.value })}
                className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-900"
              >
                {CROPS.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
              <select
                value={alertForm.direction}
                onChange={(e) => setAlertForm({ ...alertForm, direction: e.target.value })}
                className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-900"
              >
                <option value="above">Price ≥ Target (₹/kg)</option>
                <option value="below">Price ≤ Target (₹/kg)</option>
              </select>
              <input
                type="number"
                step="0.5"
                min="1"
                required
                value={alertForm.targetPricePerKg}
                onChange={(e) => setAlertForm({ ...alertForm, targetPricePerKg: e.target.value })}
                placeholder="Target ₹/kg (e.g. 30)"
                className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-mono"
              />
              <input
                type="text"
                value={alertForm.district}
                onChange={(e) => setAlertForm({ ...alertForm, district: e.target.value })}
                placeholder="District (optional, e.g. Pune)"
                className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs"
              />
              <button
                type="submit"
                disabled={busy}
                className="rounded-xl bg-[#0D7A51] hover:bg-[#0A6845] px-3.5 py-2 text-xs font-bold text-white transition-colors disabled:opacity-50"
              >
                🔔 {t('addAlert')}
              </button>
            </form>

            {!alerts.length ? (
              <p className="text-xs text-slate-500">No price alerts configured yet. Add a crop target above.</p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
                {alerts.map((al) => (
                  <div
                    key={al.id}
                    className={`flex items-center justify-between gap-3 rounded-xl border p-3 ${
                      al.triggered ? 'border-emerald-300 bg-emerald-50/70' : 'border-slate-200 bg-slate-50/60'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <strong className="text-slate-900">{al.crop}</strong>
                        <span className="font-mono text-slate-700">
                          {al.direction === 'below' ? '≤' : '≥'} ₹{al.targetPricePerKg}/kg
                        </span>
                        {al.district && <span className="text-slate-500">· {al.district}</span>}
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                          al.triggered ? 'bg-[#0D7A51] text-white' : 'bg-slate-200 text-slate-700'
                        }`}>
                          {al.triggered ? t('alertTriggered') : t('alertWatching')}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-600 mt-1 tabular-nums truncate">
                        {al.latestModalPrice !== null
                          ? `Latest ${al.latestDate}: ₹${al.latestModalPrice}/kg @ ${al.latestMarket}${al.matchingMarketsCount > 0 ? ` (${al.matchingMarketsCount} mandi hit)` : ''}`
                          : 'No official records matching filter yet'}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => deleteAlert(al.id)}
                      className="rounded-lg border border-slate-200 bg-white hover:bg-red-50 hover:text-red-700 px-2 py-1 text-[11px] font-bold text-slate-500 shrink-0"
                      title="Delete alert"
                    >
                      ✕
                    </button>
                  </div>
                ))}
              </div>
            )}
          </Section>

          {/* Latest Stored Prices Table with Live Search */}
          <Section
            title={`Official Stored Mandi Prices · ${crop}`}
            subtitle={`Showing ${Math.min(filteredPrices.length, 50)} of ${filteredPrices.length} matching records (${prices.length} total)`}
            badge={
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="search"
                  value={priceSearch}
                  onChange={(e) => setPriceSearch(e.target.value)}
                  placeholder="Filter market, district, state…"
                  className="w-full sm:w-56 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-900 outline-none focus:bg-white focus:border-[#0D7A51]"
                />
                {filteredPrices.length > 0 && (
                  <button
                    type="button"
                    onClick={() => downloadCsv(
                      `mandi-prices-${crop.toLowerCase()}.csv`,
                      [
                        { label: 'Market', key: 'market' },
                        { label: 'District', key: 'district' },
                        { label: 'State', key: 'state' },
                        { label: 'Variety', key: 'variety' },
                        { label: 'Grade', key: 'grade' },
                        { label: 'Min_Price_INR_kg', key: 'minPrice' },
                        { label: 'Modal_Price_INR_kg', key: 'modalPrice' },
                        { label: 'Max_Price_INR_kg', key: 'maxPrice' },
                        { label: 'Recorded_On', get: (r) => String(r.recordedOn).slice(0, 10) },
                        { label: 'Coord_Status', key: 'coordinateStatus' },
                        { label: 'Source', key: 'source' },
                      ],
                      filteredPrices
                    )}
                    className="rounded-xl border border-slate-200 bg-white hover:bg-slate-100 px-3 py-1.5 text-xs font-bold text-slate-700"
                  >
                    ⬇ {t('exportCsv')}
                  </button>
                )}
              </div>
            }
          >
            {filteredPrices.length > 0 ? (
              <div className="overflow-x-auto -mx-2 px-2">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 uppercase tracking-wider text-[0.68rem]">
                      <th className="py-2 px-2">Market</th>
                      <th className="py-2 px-2">Variety / Grade</th>
                      <th className="py-2 px-2">Min</th>
                      <th className="py-2 px-2">Modal</th>
                      <th className="py-2 px-2">Max</th>
                      <th className="py-2 px-2">Date</th>
                      <th className="py-2 px-2">Coordinates</th>
                      <th className="py-2 px-2">Source</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredPrices.slice(0, 50).map((price) => (
                      <tr key={`${price.marketId}-${price.crop}-${price.variety}-${price.grade}`} className="hover:bg-slate-50 transition-colors">
                        <td className="py-2.5 px-2 font-semibold text-slate-900">
                          {price.market}
                          <span className="block text-[11px] font-normal text-slate-500">{price.district}, {price.state}</span>
                        </td>
                        <td className="py-2.5 px-2 text-slate-600">{price.variety} · {price.grade}</td>
                        <td className="py-2.5 px-2 tabular-nums">{formatInr(price.minPrice)}</td>
                        <td className="py-2.5 px-2 font-bold text-slate-900 tabular-nums">{formatInr(price.modalPrice)}</td>
                        <td className="py-2.5 px-2 tabular-nums">{formatInr(price.maxPrice)}</td>
                        <td className="py-2.5 px-2 tabular-nums text-slate-600">{String(price.recordedOn).slice(0, 10)}</td>
                        <td className="py-2.5 px-2">
                          <span className={`inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            price.coordinateStatus === 'verified'
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              : 'bg-slate-100 text-slate-500'
                          }`}>
                            {price.coordinateStatus === 'verified' ? '✓ Verified' : price.coordinateStatus === 'needs_review' ? 'Needs review' : 'Unverified'}
                          </span>
                        </td>
                        <td className="py-2.5 px-2 text-[11px] text-slate-500">{price.isSample ? 'Illustrative sample' : price.source}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="py-4 text-sm text-slate-500">
                {prices.length
                  ? `No markets match "${priceSearch}".`
                  : `No stored price records are available for ${crop}. Sync official data or seed sample data for a demo.`}
              </p>
            )}
          </Section>
        </div>
      )}

      {/* TAB 2: TRENDS, SEASONALITY & ARRIVALS */}
      {activeTab === 'analytics' && (
        <div className="flex flex-col gap-5">
          {historyError && <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">Could not load official historical analysis: {historyError}</p>}

          {history && (
            <Section
              title={`Historical Price Trends · ${crop}`}
              subtitle={history.historicalPeriod
                ? `Official coverage: ${history.historicalPeriod.startDate} to ${history.historicalPeriod.endDate} · ${history.distinctDates} distinct dates · ${history.observationCount.toLocaleString('en-IN')} records`
                : 'No official price dates recorded yet'}
              badge={
                <span className="text-[0.7rem] font-bold px-2.5 py-1 rounded-full bg-emerald-50 text-[#0D7A51] border border-emerald-200">
                  {history.latestOfficialDate ? `Latest: ${history.latestOfficialDate} (${history.freshnessDays}d ago)` : 'No official data'}
                </span>
              }
            >
              {history.available ? (
                <>
                  <PriceHistoryChart crop={crop} points={officialTrend} interval={historyInterval} />

                  <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
                    {history.series.slice(0, 10).map((series) => (
                      <div key={`${series.marketId}-${series.crop}`} className="rounded-xl border border-slate-200/80 bg-slate-50/60 p-3">
                        <div className="flex items-center justify-between gap-2">
                          <strong className="text-slate-900">{series.market}</strong>
                          <span className="font-bold text-[#0D7A51] tabular-nums">Latest {formatInr(series.statistics.latestModalPrice)}/kg</span>
                        </div>
                        <p className="text-slate-600 mt-1 tabular-nums">
                          Avg {formatInr(series.statistics.averagePrice)}/kg · Range {formatInr(series.statistics.reportedMinPrice)}–{formatInr(series.statistics.reportedMaxPrice)}/kg
                        </p>
                        <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                          {series.statistics.available
                            ? `Volatility ₹${series.statistics.volatility}/kg · Change ${series.statistics.priceChangePercent ?? 'N/A'}% · Coverage ${series.statistics.coveragePercent}% (${series.statistics.periodCount}/${series.statistics.expectedPeriods})`
                            : `Insufficient coverage for volatility (${series.statistics.periodCount} period)`}
                        </p>
                      </div>
                    ))}
                  </div>
                  {history.series.length > 10 && <p className="mt-2 text-xs text-slate-500">Showing top 10 of {history.series.length} markets with official history for {crop}.</p>}
                  {history.truncated && <p className="mt-1 text-xs text-amber-800">Displayed history reached the 100,000 daily-market record limit.</p>}
                </>
              ) : (
                <p className="text-xs text-slate-600">{history.reason}</p>
              )}
            </Section>
          )}

          {/* Month-wise & Season-wise Seasonality */}
          {seasonality?.available ? (
            <Section
              title={`Seasonal & Month-Wise Analysis · ${crop}`}
              subtitle={`${seasonality.observationCount.toLocaleString('en-IN')} official observations (${seasonality.historicalPeriod?.startDate} to ${seasonality.historicalPeriod?.endDate}) across years ${seasonality.years.join(', ')}`}
            >
              {!!seasonality.seasons?.length && (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-4">
                  {seasonality.seasons.map((season) => (
                    <div key={season.seasonKey} className="rounded-xl border border-blue-200 bg-gradient-to-br from-blue-50/80 to-white p-3.5 text-xs">
                      <p className="font-extrabold text-blue-950">{season.season}</p>
                      {season.available ? (
                        <div className="mt-1.5 space-y-1 tabular-nums">
                          <p className="text-sm font-extrabold text-blue-700">{formatInr(season.averageModalPrice)}/kg avg</p>
                          <p className="text-slate-600">Min {formatInr(season.minPrice)} · Max {formatInr(season.maxPrice)}</p>
                          <p className="text-[11px] text-slate-500">{season.observationCount} obs · {season.yearsObserved} season-year(s)</p>
                          {season.yearAverages?.length >= 2 && (
                            <p className="text-[11px] text-blue-800 font-medium pt-1 border-t border-blue-100">
                              {season.yearAverages.map((ya) => `${ya.year}: ₹${ya.averageModalPrice}`).join(' · ')}
                            </p>
                          )}
                        </div>
                      ) : (
                        <p className="text-slate-500 mt-1">Insufficient data for this season.</p>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {!!seasonality.monthly?.length && (
                <div className="mb-4">
                  <SeasonalProfileChart monthly={seasonality.monthly} />
                  <p className="text-xs font-bold text-slate-700 mb-2">Month-wise modal averages (12-month profile)</p>
                  <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2">
                    {seasonality.monthly.map((m) => (
                      <div key={m.month} className="rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 text-xs tabular-nums">
                        <p className="font-extrabold text-slate-900">{MONTH_NAMES[m.month - 1] ?? `M${m.month}`}</p>
                        <p className="font-bold text-blue-700 mt-0.5">{formatInr(m.averageModalPrice)}</p>
                        {m.yearAverages?.length >= 2 && (
                          <p className="text-[10px] text-slate-500 mt-1">{m.yearAverages.map((ya) => `${String(ya.year).slice(-2)}:₹${ya.averageModalPrice}`).join(' · ')}</p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {seasonality.markets?.filter((item) => item.available).slice(0, 6).map((item) => {
                  const maximum = Math.max(...item.monthly.map((month) => month.averageModalPrice));
                  return (
                    <div key={item.marketId} className="rounded-xl border border-slate-200/80 p-3 text-xs">
                      <p className="font-bold text-slate-900">{item.market}</p>
                      <p className="text-[11px] text-slate-600 mt-0.5 tabular-nums">
                        Peak: <strong>{MONTH_NAMES[item.highPricePeriod.month - 1]}</strong> ({formatInr(item.highPricePeriod.averageModalPrice)}) · Low: <strong>{MONTH_NAMES[item.lowPricePeriod.month - 1]}</strong> ({formatInr(item.lowPricePeriod.averageModalPrice)})
                      </p>
                      <div className="mt-2 flex h-12 items-end gap-1" role="img" aria-label={`${crop} monthly price profile for ${item.market}`}>
                        {item.monthly.map((month) => {
                          const height = maximum > 0 ? Math.max(10, (month.averageModalPrice / maximum) * 100) : 10;
                          return <div key={month.month} title={`${MONTH_NAMES[month.month - 1]}: ₹${month.averageModalPrice}/kg`} className="min-w-1 flex-1 rounded-t bg-blue-500" style={{ height: `${height}%` }} />;
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
              <p className="mt-3 text-[11px] text-slate-500">{seasonality.warning}</p>
            </Section>
          ) : seasonality ? (
            <Section title={`Seasonal Analysis · ${crop}`}>
              <p className="text-xs text-slate-600">
                Historical price seasonality is unavailable: {seasonality.reason} ({seasonality.observationCount} observations from {seasonality.historicalPeriod?.startDate ?? 'N/A'} to {seasonality.historicalPeriod?.endDate ?? 'N/A'}).
              </p>
            </Section>
          ) : null}
          {seasonalityError && <p className="text-xs text-amber-800">Could not load seasonality: {seasonalityError}</p>}

          {/* Python ML + Baseline Evaluation + Demand Signal + Arrivals & MSP */}
          {trend?.mlForecast?.available && (
            <Section
              title={`Python ML Price Forecast · ${crop}`}
              subtitle={trend.mlForecast.selectedModelLabel}
              badge={
                <span className="text-[0.68rem] font-bold px-2.5 py-1 rounded-full bg-violet-50 text-violet-700 border border-violet-200">
                  {trend.mlForecast.engine}
                </span>
              }
            >
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 text-xs">
                {/* Multi-step forecast trajectory */}
                <div className="lg:col-span-7 space-y-3">
                  <ForecastFanChart
                    crop={crop}
                    historyPoints={officialTrend}
                    trajectory={trend.mlForecast.trajectory}
                    modelLabel={trend.mlForecast.selectedModelLabel}
                  />
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 tabular-nums">
                    {trend.mlForecast.trajectory.map((step) => (
                      <div key={step.step} className={`rounded-xl border p-3 ${step.step === 1 ? 'border-emerald-300 bg-emerald-50/70' : 'border-slate-200 bg-slate-50/70'}`}>
                        <p className="text-[11px] font-bold text-slate-500">Step +{step.step} ({step.targetDate})</p>
                        <p className="text-base font-extrabold text-slate-900 mt-0.5">{formatInr(step.estimate)}/kg</p>
                        <p className="text-[10px] text-slate-500 mt-0.5">{formatInr(step.lower)}–{formatInr(step.upper)}</p>
                      </div>
                    ))}
                  </div>
                  {!!trend.mlForecast.topDrivers?.length && (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-slate-700">Top model signals:</span>
                      {trend.mlForecast.topDrivers.map((d) => (
                        <span key={d.feature} className="px-2.5 py-1 rounded-full bg-slate-100 border border-slate-200 text-[11px] font-semibold text-slate-700 tabular-nums">
                          {d.feature.replace(/_/g, ' ')} ({Math.round(d.importance * 100)}%)
                        </span>
                      ))}
                    </div>
                  )}
                  <p className="text-[11px] text-slate-500">{trend.mlForecast.warning}</p>
                </div>

                {/* Chronological Holdout Leaderboard */}
                {trend.mlForecast.evaluation?.metricsByModel && (
                  <div className="lg:col-span-5 rounded-xl border border-slate-200 bg-slate-50/60 p-3">
                    <p className="font-bold text-slate-800 mb-2">
                      Out-of-sample Holdout ({trend.mlForecast.evaluation.split.trainSamples} train / {trend.mlForecast.evaluation.split.testSamples} test)
                    </p>
                    <table className="w-full text-left text-[11px] tabular-nums">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-500">
                          <th className="py-1">Model</th>
                          <th className="py-1 text-right">MAE</th>
                          <th className="py-1 text-right">RMSE</th>
                          <th className="py-1 text-right">sMAPE</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200/70">
                        {[
                          ['meanBaseline', 'Mean Baseline'],
                          ['linearTrend', 'Linear Trend'],
                          ['seasonalRidge', 'Seasonal Ridge'],
                          ['randomForest', 'Random Forest'],
                          ['hybridEnsemble', 'Hybrid Ensemble'],
                        ].map(([key, label]) => {
                          const m = trend.mlForecast.evaluation.metricsByModel[key];
                          if (!m) return null;
                          const isWinner = trend.mlForecast.selectedModel === key;
                          return (
                            <tr key={key} className={isWinner ? 'font-bold text-[#0D7A51] bg-emerald-50/70' : 'text-slate-700'}>
                              <td className="py-1.5 pr-2">{label}{isWinner ? ' ★' : ''}</td>
                              <td className="py-1.5 text-right">₹{m.mae}</td>
                              <td className="py-1.5 text-right">₹{m.rmse}</td>
                              <td className="py-1.5 text-right">{m.smapePercent}%</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </Section>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {trend?.forecast && (
              <Section title="Baseline Forecast & Holdout Check" subtitle="Exploratory statistical baselines alongside ML comparison">
                <div className="space-y-3 text-xs text-slate-700">
                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 tabular-nums">
                      <p className="text-[11px] text-slate-500">Mean Baseline Estimate</p>
                      <p className="text-base font-extrabold text-slate-900 mt-0.5">{formatInr(trend.forecast.estimate)}/kg</p>
                      <p className="text-[11px] text-slate-500">Band: {formatInr(trend.forecast.lower)}–{formatInr(trend.forecast.upper)}</p>
                    </div>
                    {trend.trendProjection && (
                      <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 tabular-nums">
                        <p className="text-[11px] text-slate-500">Linear One-Step Projection</p>
                        <p className="text-base font-extrabold text-slate-900 mt-0.5">{formatInr(trend.trendProjection.estimate)}/kg</p>
                        <p className="text-[11px] text-slate-500">Band: {formatInr(trend.trendProjection.lower)}–{formatInr(trend.trendProjection.upper)}</p>
                      </div>
                    )}
                  </div>
                  {evaluation && (
                    <div className="rounded-xl border border-slate-200/80 p-3 space-y-1 tabular-nums">
                      <p><strong>80/20 Holdout ({evaluation.split.trainDays} train / {evaluation.split.testDays} test days):</strong></p>
                      <p>Mean baseline: MAE ₹{evaluation.metrics.mae} · RMSE ₹{evaluation.metrics.rmse} · sMAPE {evaluation.metrics.smapePercent}%</p>
                      <p>Linear trend: MAE ₹{evaluation.modelComparison.linearTrend.mae} · RMSE ₹{evaluation.modelComparison.linearTrend.rmse} · sMAPE {evaluation.modelComparison.linearTrend.smapePercent}%</p>
                    </div>
                  )}
                  {evaluationUnavailable && <p className="text-slate-500">Chronological evaluation needs at least 3 distinct official price dates.</p>}
                  <p className="text-[11px] text-slate-500">{trend.forecast.warning}</p>
                </div>
              </Section>
            )}

            <Section title="Arrivals, MSP &amp; Platform Demand" subtitle="AGMARKNET reported volumes, government MSP &amp; HarvestLink demand">
              <div className="space-y-3 text-xs">
                {!!arrivals?.commodities?.length && (
                  <div className="space-y-2">
                    <p className="font-bold text-slate-800">Official AGMARKNET arrivals &amp; MSP</p>
                    {arrivals.commodities.slice(0, 4).map((item) => (
                      <div key={item.commodity} className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-2.5 flex flex-wrap justify-between gap-2 tabular-nums">
                        <div>
                          <strong className="text-slate-900">{item.commodity}</strong> <span className="text-slate-500">({item.commodityGroup})</span>
                          {item.mspPerKg !== null && <span className="block text-[11px] text-emerald-700 font-semibold">MSP ₹{item.mspPerKg}/kg (₹{item.mspPerQuintal}/qtl)</span>}
                        </div>
                        <div className="text-right">
                          {item.latestPricePerKg !== null && <span className="font-bold text-slate-900 block">Avg ₹{item.latestPricePerKg}/kg</span>}
                          <span className="text-[11px] text-slate-500">{item.latestArrivalTonnes !== null ? `${item.latestArrivalTonnes.toLocaleString('en-IN')} MT arrival` : 'Arrival N/A'}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                {!!marketDemand.length && (
                  <div className="space-y-1.5 pt-2 border-t border-slate-100">
                    <p className="font-bold text-slate-800">User-submitted HarvestLink buyer demand</p>
                    {marketDemand.slice(0, 4).map((item) => (
                      <p key={item.crop} className="text-slate-600 tabular-nums">
                        <strong>{item.crop}:</strong> {Number(item.unmatchedQuantity).toLocaleString('en-IN')} kg open · avg target ₹{Number(item.averageTargetPrice).toFixed(2)}/kg
                      </p>
                    ))}
                  </div>
                )}
              </div>
            </Section>
          </div>
        </div>
      )}

      {/* TAB 3: STORAGE & SALE WINDOW */}
      {activeTab === 'storage' && (
        <div className="flex flex-col gap-5">
          <Section
            title={isFarmer ? 'Sale-Window Simulation &amp; MSWC Verified Storage' : 'MSWC Verified Storage &amp; Warehouse Directory'}
            subtitle={isFarmer ? 'Compare selling today vs holding with storage &amp; spoilage assumptions' : 'Manage registered and verified Maharashtra storage facilities'}
          >
            {isFarmer && (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-4">
                  <Field label="Hold duration (months)" type="number" min="1" max="12" value={holdMonths} onChange={(e) => setHoldMonths(e.target.value)} />
                  <Field label="Storage cost (₹/quintal/mo)" type="number" min="0" value={storageRate} onChange={(e) => setStorageRate(e.target.value)} />
                  <Field label="Est. loss / spoilage (%/mo)" type="number" min="0" max="49" step="0.5" value={spoilageRate} onChange={(e) => setSpoilageRate(e.target.value)} />
                </div>

                {saleWindow?.available ? (
                  <div className="rounded-2xl border border-indigo-200 bg-gradient-to-br from-indigo-50/80 to-white p-4 text-xs text-indigo-950 mb-5">
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3 tabular-nums">
                      <div className="rounded-xl bg-white border border-indigo-100 p-3">
                        <p className="text-[11px] text-slate-500">Sell Now ({saleWindow.quantityKg} kg)</p>
                        <p className="text-lg font-extrabold text-slate-900 mt-0.5">{formatInr(saleWindow.comparison.sellNowGrossInr)}</p>
                        <p className="text-[11px] text-slate-500">Latest avg {formatInr(saleWindow.latestOfficialPrice)}/kg</p>
                      </div>
                      <div className="rounded-xl bg-white border border-indigo-200 p-3">
                        <p className="text-[11px] text-indigo-700 font-semibold">Hold {saleWindow.holdMonths} mo ({MONTH_NAMES[saleWindow.targetMonth - 1]})</p>
                        <p className="text-lg font-extrabold text-indigo-700 mt-0.5">{formatInr(saleWindow.comparison.holdProjectedNetAfterStorageInr)}</p>
                        <p className="text-[11px] text-slate-500">After {formatInr(saleWindow.assumptions.totalStorageCostInr)} cost &amp; {saleWindow.assumptions.retainedQuantityKg} kg retained</p>
                      </div>
                      <div className="rounded-xl bg-indigo-900 text-white p-3">
                        <p className="text-[11px] text-indigo-200">Estimated Spread</p>
                        <p className="text-lg font-extrabold mt-0.5">
                          {saleWindow.comparison.estimatedDifferenceInr >= 0 ? `+${formatInr(saleWindow.comparison.estimatedDifferenceInr)}` : formatInr(saleWindow.comparison.estimatedDifferenceInr)}
                        </p>
                        <p className="text-[11px] text-indigo-200">
                          Peak {MONTH_NAMES[saleWindow.historicalPeakMonth.month - 1]} ({formatInr(saleWindow.historicalPeakMonth.historicalAvgModalPrice)}) · Low {MONTH_NAMES[saleWindow.historicalLowMonth.month - 1]}
                        </p>
                      </div>
                    </div>
                    <p className="mt-2.5 text-[11px] text-indigo-900">{saleWindow.warning}</p>
                  </div>
                ) : (
                  saleWindow && <p className="mb-4 text-xs text-slate-600">{saleWindow.reason}</p>
                )}
              </>
            )}

            {/* Filterable & Paginated Storage Directory */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 mb-3">
              <p className="text-sm font-extrabold text-slate-900">
                Registered &amp; MSWC Storage Facilities ({filteredStorage.length})
              </p>
              <div className="flex flex-wrap gap-2">
                <input
                  type="search"
                  value={storageSearch}
                  onChange={(e) => { setStorageSearch(e.target.value); setShowAllStorage(false); }}
                  placeholder="Search warehouse, district…"
                  className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-900 outline-none focus:bg-white focus:border-indigo-500"
                />
                <select
                  value={storageTypeFilter}
                  onChange={(e) => { setStorageTypeFilter(e.target.value); setShowAllStorage(false); }}
                  className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-800"
                >
                  <option value="all">All types</option>
                  <option value="warehouse">Warehouse</option>
                  <option value="cold_storage">Cold Storage</option>
                  <option value="fpo_godown">FPO Godown</option>
                  <option value="packhouse">Packhouse</option>
                </select>
              </div>
            </div>

            {visibleStorage.length ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 mb-3 text-xs">
                {visibleStorage.map((f) => (
                  <div key={f.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-slate-50/60 p-3 hover:border-indigo-300 transition-colors">
                    <div className="min-w-0">
                      <p className="font-bold text-slate-900 truncate">
                        {f.name}
                        {f.isVerified && <span className="ml-1.5 inline-flex px-1.5 py-px rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold">✓ Verified</span>}
                      </p>
                      <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                        {f.facilityType.replace('_', ' ')} · {f.district}, {f.state}
                        {f.capacityTonnes ? ` · ${Number(f.capacityTonnes).toLocaleString('en-IN')} MT` : ''}
                        {f.straightLineDistanceKm !== null ? ` · ~${f.straightLineDistanceKm} km` : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-bold text-slate-800 tabular-nums">₹{f.costPerQuintalPerMonth}/qtl/mo</span>
                      {isFarmer && (
                        <button type="button" onClick={() => setStorageRate(String(f.costPerQuintalPerMonth))} className="rounded-lg border border-indigo-200 bg-white px-2.5 py-1 text-[11px] font-bold text-indigo-700 hover:bg-indigo-50">
                          Use rate
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-slate-500 py-3">No matching storage facilities found.</p>
            )}

            {filteredStorage.length > 10 && (
              <button
                type="button"
                onClick={() => setShowAllStorage((v) => !v)}
                className="mb-4 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100"
              >
                {showAllStorage ? 'Show fewer facilities (top 10)' : `Show all ${filteredStorage.length} facilities`}
              </button>
            )}

            <form onSubmit={submitStorage} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 border-t border-slate-100 pt-4">
              <Field label="Facility name" required value={storageForm.name} onChange={(e) => setStorageForm({ ...storageForm, name: e.target.value })} placeholder="e.g. Lasalgaon FPO Godown" />
              <label className="flex flex-col gap-1.5 text-xs font-semibold text-slate-600">
                <span>Facility type</span>
                <select value={storageForm.facilityType} onChange={(e) => setStorageForm({ ...storageForm, facilityType: e.target.value })} className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900">
                  <option value="cold_storage">Cold Storage</option>
                  <option value="warehouse">Warehouse</option>
                  <option value="packhouse">Packhouse</option>
                  <option value="fpo_godown">FPO Godown</option>
                </select>
              </label>
              <Field label="District" required value={storageForm.district} onChange={(e) => setStorageForm({ ...storageForm, district: e.target.value })} />
              <Field label="Cost (₹/quintal/month)" type="number" min="0" required value={storageForm.costPerQuintalPerMonth} onChange={(e) => setStorageForm({ ...storageForm, costPerQuintalPerMonth: e.target.value })} />
              <Field label="Capacity (MT, optional)" type="number" min="1" value={storageForm.capacityTonnes} onChange={(e) => setStorageForm({ ...storageForm, capacityTonnes: e.target.value })} />
              <button disabled={busy} className="self-end rounded-xl bg-indigo-700 hover:bg-indigo-800 px-4 py-2.5 text-sm font-bold text-white transition-colors disabled:opacity-50">
                Register storage
              </button>
            </form>
          </Section>
        </div>
      )}

      {/* TAB 4: TRADE, OFFERS & ORDERS */}
      {activeTab === 'trade' && (
        <div className="flex flex-col gap-5">
          {user?.role === 'buyer' && (
            <Section title="Create Demand &amp; Send Offer" subtitle="Publish quality-graded buyer requests and negotiate on farmer lots">
              <form onSubmit={submitDemand} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                <label className="flex flex-col gap-1.5 text-xs font-semibold text-slate-600">
                  <span>Crop</span>
                  <select value={demandForm.crop} onChange={(e) => setDemandForm({ ...demandForm, crop: e.target.value })} className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm">
                    {CROPS.map((item) => <option key={item}>{item}</option>)}
                  </select>
                </label>
                <Field label="Requested quantity (kg)" type="number" min="1" required value={demandForm.quantity} onChange={(e) => setDemandForm({ ...demandForm, quantity: e.target.value })} />
                <Field label="Target price (₹/kg)" type="number" min="0.01" step="0.01" required value={demandForm.price} onChange={(e) => setDemandForm({ ...demandForm, price: e.target.value })} />
                <label className="flex flex-col gap-1.5 text-xs font-semibold text-slate-600">
                  <span>Minimum quality</span>
                  <select value={demandForm.grade} onChange={(e) => setDemandForm({ ...demandForm, grade: e.target.value })} className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm">
                    <option value="A">Grade A</option><option value="B">Grade B or better</option><option value="processing">Processing grade allowed</option>
                  </select>
                </label>
                <Field label="Max distance (km, optional)" type="number" min="1" value={demandForm.distance} onChange={(e) => setDemandForm({ ...demandForm, distance: e.target.value })} />
                <button disabled={busy} className="self-end rounded-xl bg-blue-600 hover:bg-blue-700 px-4 py-2.5 text-sm font-bold text-white transition-colors disabled:opacity-50">
                  Create demand
                </button>
              </form>

              <form onSubmit={submitOffer} className="mt-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 border-t border-slate-100 pt-5">
                <label className="flex flex-col gap-1.5 text-xs font-semibold text-slate-600">
                  <span>Your demand</span>
                  <select required value={selectedDemand} onChange={(e) => setSelectedDemand(e.target.value)} className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm">
                    <option value="">Select demand</option>
                    {myDemands.map((d) => <option key={d.id} value={d.id}>#{d.id} {d.crop} · {d.requestedQty} kg</option>)}
                  </select>
                </label>
                <label className="flex flex-col gap-1.5 text-xs font-semibold text-slate-600">
                  <span>Farmer listing</span>
                  <select required value={selectedListing} onChange={(e) => setSelectedListing(e.target.value)} className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm">
                    <option value="">Select listing</option>
                    {produceListings.map((item) => <option key={item.id} value={item.id}>#{item.id} {item.crop} · {item.qty} kg · Grade {item.grade ?? 'B'}</option>)}
                  </select>
                </label>
                <Field label="Offer quantity (kg)" type="number" min="0.01" step="0.01" required value={offerQuantity} onChange={(e) => setOfferQuantity(e.target.value)} />
                <Field label="Offer price (₹/kg)" type="number" min="0.01" step="0.01" required value={offerPrice} onChange={(e) => setOfferPrice(e.target.value)} />
                <button disabled={busy} className="self-end rounded-xl bg-blue-600 hover:bg-blue-700 px-4 py-2.5 text-sm font-bold text-white transition-colors disabled:opacity-50">
                  Send offer
                </button>
              </form>
            </Section>
          )}

          <Section title={user?.role === 'logistics' ? 'Delivery Routes &amp; Order Tracking' : 'Negotiations &amp; Orders'}>
            {user?.role === 'logistics' && (
              <div className="mb-4 flex flex-wrap items-end gap-3">
                <div className="w-48">
                  <Field label="Vehicle capacity (kg)" type="number" min="1" value={capacity} onChange={(e) => setCapacity(e.target.value)} />
                </div>
                <button disabled={busy} onClick={optimizeDeliveries} className="rounded-xl bg-purple-700 hover:bg-purple-800 px-4 py-2.5 text-sm font-bold text-white transition-colors disabled:opacity-50">
                  Plan eligible deliveries
                </button>
              </div>
            )}
            {routePlan && (
              <div className="mb-4 rounded-xl border border-purple-200 bg-purple-50/70 p-3.5 text-xs text-slate-700 space-y-1">
                <p className="font-bold text-purple-950">Planned route schedule (OSRM driving router / configured multiplier):</p>
                {routePlan.planned.map((route) => <p key={route.orderId}>Order #{route.orderId}: {route.estimatedRoadKm} km · ₹{route.estimatedCost} est. · {route.estimatedMinutes} min</p>)}
                {routePlan.skipped.map((route) => <p key={route.orderId} className="text-red-700">Order #{route.orderId} skipped: {route.reason}</p>)}
              </div>
            )}

            {user?.role !== 'logistics' && (
              <div className="mb-5 space-y-2.5">
                <p className="text-xs font-bold uppercase tracking-wider text-slate-500">Open offers ({myVisibleOffers.length})</p>
                {!myVisibleOffers.length && <p className="text-sm text-slate-500">No open offers right now.</p>}
                {myVisibleOffers.map((offer) => (
                  <div key={offer.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/60 p-3.5 text-sm">
                    <span className="font-medium text-slate-900">
                      Offer #{offer.id} · <strong>{offer.crop}</strong> · {offer.quantity} kg @ <strong>₹{offer.unitPrice}/kg</strong> · {offer.otherParty}
                    </span>
                    {offer.createdByRole === user?.role ? (
                      <span className="px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-xs font-semibold text-amber-800">
                        Awaiting {user?.role === 'farmer' ? 'buyer' : 'farmer'} response
                      </span>
                    ) : (
                      <div className="flex gap-2">
                        <button disabled={busy} onClick={() => respondToOffer(offer, 'accept')} className="rounded-lg bg-[#0D7A51] hover:bg-[#0A6845] px-3 py-1.5 text-xs font-bold text-white">Accept</button>
                        <button disabled={busy} onClick={() => respondToOffer(offer, 'counter')} className="rounded-lg border border-slate-300 bg-white hover:bg-slate-100 px-3 py-1.5 text-xs font-bold text-slate-700">Counter</button>
                        <button disabled={busy} onClick={() => respondToOffer(offer, 'reject')} className="rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 px-3 py-1.5 text-xs font-bold text-red-700">Reject</button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            {dealHistory.length > 0 && (
              <div className="mb-5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Deal History · Accepted / Rejected / Countered ({filteredDealHistory.length})
                  </p>
                  <div className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 p-0.5 text-[11px] font-bold">
                    {[
                      ['all', `All (${dealHistory.length})`],
                      ['accepted', `Accepted (${dealHistory.filter((o) => o.status === 'accepted').length})`],
                      ['rejected', `Rejected (${dealHistory.filter((o) => o.status === 'rejected').length})`],
                      ['countered', `Countered (${dealHistory.filter((o) => o.status === 'countered').length})`],
                    ].map(([statusKey, label]) => (
                      <button
                        key={statusKey}
                        type="button"
                        onClick={() => setOfferHistoryFilter(statusKey)}
                        className={`px-2 py-1 rounded-lg transition-colors ${
                          offerHistoryFilter === statusKey ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500 hover:text-slate-800'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
                {!filteredDealHistory.length ? (
                  <p className="text-xs text-slate-500">No {offerHistoryFilter} offers yet.</p>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    {filteredDealHistory.map((offer) => {
                      const badgeCls = offer.status === 'accepted'
                        ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                        : offer.status === 'rejected'
                          ? 'bg-red-100 text-red-700 border-red-200'
                          : 'bg-blue-100 text-blue-700 border-blue-200';
                      return (
                        <div key={offer.id} className="rounded-xl border border-slate-200/80 bg-white p-3 text-xs flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <p className="font-bold text-slate-900">
                              Offer #{offer.id} · {offer.crop} ({offer.quantity} kg @ ₹{offer.unitPrice}/kg)
                            </p>
                            <p className="text-[11px] text-slate-500 mt-0.5">
                              With {offer.otherParty}{offer.message ? ` · "${offer.message}"` : ''}
                            </p>
                          </div>
                          <span className={`px-2.5 py-0.5 rounded-full border text-[10px] font-extrabold uppercase ${badgeCls}`}>
                            {offer.status}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <p className="text-xs font-bold uppercase tracking-wider text-slate-500">Confirmed orders ({orders.length})</p>
              {orders.length > 0 && (
                <button
                  type="button"
                  onClick={() => downloadCsv(
                    'harvestlink-confirmed-orders.csv',
                    [
                      { label: 'Order_ID', key: 'id' },
                      { label: 'Crop', key: 'crop' },
                      { label: 'Grade', key: 'cropGrade' },
                      { label: 'Qty_kg', key: 'quantity' },
                      { label: 'Unit_Price_INR', key: 'unitPrice' },
                      { label: 'Total_INR', key: 'totalAmount' },
                      { label: 'Farmer', key: 'farmerName' },
                      { label: 'Buyer', key: 'buyerName' },
                      { label: 'Payment_Status', key: 'paymentStatus' },
                      { label: 'Delivery_Status', key: 'deliveryStatus' },
                      { label: 'Vehicle', key: 'vehicleNumber' },
                    ],
                    orders
                  )}
                  className="rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 px-2.5 py-1 text-[11px] font-bold text-slate-700"
                >
                  ⬇ {t('exportCsv')}
                </button>
              )}
            </div>
            {!orders.length && <p className="text-sm text-slate-500">No confirmed orders yet.</p>}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {orders.map((order) => (
                <div key={order.id} className="rounded-xl border border-slate-200 bg-white p-4 text-sm shadow-sm">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-extrabold text-slate-900">Order #{order.id} · {order.crop}</p>
                    <span className="font-extrabold text-[#0D7A51] tabular-nums">₹{Number(order.totalAmount).toLocaleString('en-IN')}</span>
                  </div>
                  <p className="text-xs text-slate-600 mt-1">{order.quantity} kg · {order.farmerName} → {order.buyerName}</p>
                  <div className="flex flex-wrap gap-1.5 mt-2.5 text-[11px] font-bold">
                    <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">Order: {order.status}</span>
                    <span className={`px-2 py-0.5 rounded-full ${order.paymentStatus === 'paid' ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-800'}`}>Payment: {order.paymentStatus}</span>
                    <span className="px-2 py-0.5 rounded-full bg-purple-50 text-purple-700">Delivery: {order.deliveryStatus}</span>
                  </div>
                  {(order.vehicleNumber || (order.currentLat !== null && order.currentLat !== undefined)) && (
                    <div className="mt-2.5 rounded-lg border border-slate-200/80 bg-slate-50/80 px-2.5 py-2 text-[11px] text-slate-700 flex flex-wrap items-center justify-between gap-2">
                      <span>
                        🚚 <strong className="font-mono text-slate-900">{order.vehicleNumber || 'Assigned'}</strong>
                        {order.driverName ? ` · ${order.driverName}` : ''}
                        {order.speedKmph !== null && order.speedKmph !== undefined ? ` · ${Number(order.speedKmph).toFixed(0)} km/h` : ''}
                      </span>
                      <span className="font-mono text-[10px] text-slate-600 tabular-nums">
                        {order.currentLat !== null && order.currentLat !== undefined
                          ? `${Number(order.currentLat).toFixed(4)}, ${Number(order.currentLng).toFixed(4)}`
                          : 'Awaiting GPS ping'}
                        {order.remainingKm !== null && order.remainingKm !== undefined ? ` · ${order.remainingKm} km to drop` : ''}
                        {order.telemetrySource ? ` (${order.telemetrySource})` : ''}
                      </span>
                    </div>
                  )}
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => setSelectedReceiptOrder(order)}
                      className="rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 px-2.5 py-1 text-xs font-bold text-[#0D7A51]"
                    >
                      🧾 {t('viewReceipt')}
                    </button>
                    {user?.role === 'logistics' && (
                      <div className="flex flex-wrap gap-2">
                        {order.paymentStatus === 'pending' && <button disabled={busy} onClick={() => updateOrder(order.id, { paymentStatus: 'paid' })} className="rounded-lg border border-slate-200 bg-slate-50 hover:bg-emerald-50 px-2.5 py-1 text-xs font-semibold">Mark payment paid</button>}
                        {order.deliveryStatus === 'assigned' && <button disabled={busy} onClick={() => updateOrder(order.id, { deliveryStatus: 'picked_up' })} className="rounded-lg border border-slate-200 bg-slate-50 hover:bg-purple-50 px-2.5 py-1 text-xs font-semibold">Mark picked up</button>}
                        {order.deliveryStatus === 'picked_up' && <button disabled={busy} onClick={() => updateOrder(order.id, { deliveryStatus: 'in_transit' })} className="rounded-lg border border-slate-200 bg-slate-50 hover:bg-purple-50 px-2.5 py-1 text-xs font-semibold">Mark in transit</button>}
                        {order.deliveryStatus === 'in_transit' && <button disabled={busy} onClick={() => updateOrder(order.id, { deliveryStatus: 'delivered' })} className="rounded-lg border border-slate-200 bg-slate-50 hover:bg-emerald-50 px-2.5 py-1 text-xs font-semibold">Mark delivered</button>}
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
            {user?.role === 'farmer' && <p className="mt-3 text-xs text-slate-500">Your active listings: {myListings.length}. Payment status reflects manual records (no external payment gateway connected).</p>}
          </Section>
        </div>
      )}

      {/* TAB 5: VERIFICATION & DISPUTES */}
      {activeTab === 'governance' && (
        <div className="flex flex-col gap-5">
          <Section title="Account Credentials &amp; Verification" subtitle="FPO, processor &amp; licensed buyer identity credentials">
            <div className="mb-4 inline-flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs text-slate-700">
              <span>Status:</span>
              <span className={`px-2 py-0.5 rounded-full font-extrabold uppercase ${
                user?.verificationStatus === 'verified' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
              }`}>
                {user?.verificationStatus || 'unverified'}
              </span>
              {user?.organizationName && <span>· {user.organizationName}</span>}
              {user?.credentialId && <span>· ID: {user.credentialId}</span>}
            </div>

            {user?.role !== 'logistics' && (
              <form onSubmit={submitCredentials} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <label className="flex flex-col gap-1.5 text-xs font-semibold text-slate-600">
                  <span>Organization type</span>
                  <select value={credentialForm.organizationType} onChange={(e) => setCredentialForm({ ...credentialForm, organizationType: e.target.value })} className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm">
                    <option value="individual">Individual</option>
                    <option value="fpo">FPO / Producer Group</option>
                    <option value="processor">Processor</option>
                    <option value="institutional_buyer">Institutional Buyer</option>
                    <option value="mandi_trader">Licensed Mandi Trader</option>
                  </select>
                </label>
                <Field label="Organization / FPO name" value={credentialForm.organizationName} onChange={(e) => setCredentialForm({ ...credentialForm, organizationName: e.target.value })} placeholder="Organization name" />
                <Field label="License / Reg ID" required value={credentialForm.credentialId} onChange={(e) => setCredentialForm({ ...credentialForm, credentialId: e.target.value })} placeholder="APMC / FPO / GSTIN" />
                <button disabled={busy} className="self-end rounded-xl bg-[#0D7A51] hover:bg-[#0A6845] px-4 py-2.5 text-sm font-bold text-white transition-colors disabled:opacity-50">
                  Submit for verification
                </button>
              </form>
            )}
            {user?.role === 'logistics' && (
              <div className="space-y-2.5 text-xs">
                {!verificationQueue.length && <p className="text-slate-500">No credential verification requests submitted.</p>}
                {verificationQueue.map((item) => (
                  <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 p-3">
                    <span><strong>{item.name}</strong> ({item.role} · {item.organizationType}{item.organizationName ? ` · ${item.organizationName}` : ''}) · ID: {item.credentialId || 'none'} · Status: <strong>{item.verificationStatus}</strong></span>
                    <div className="flex gap-2">
                      <button disabled={busy} onClick={() => updateUserVerification(item.id, 'verified')} className="rounded-lg bg-[#0D7A51] px-3 py-1.5 font-bold text-white">Verify</button>
                      <button disabled={busy} onClick={() => updateUserVerification(item.id, 'rejected')} className="rounded-lg border border-red-200 px-3 py-1.5 font-bold text-red-700">Reject</button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Section>

          <Section title="Disputes &amp; Grievance Redressal" subtitle="Raise and track quality, quantity, payment, or delivery disputes">
            {!!orders.length && (
              <form onSubmit={submitDispute} className="mb-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <label className="flex flex-col gap-1.5 text-xs font-semibold text-slate-600">
                  <span>Order</span>
                  <select required value={disputeForm.orderId} onChange={(e) => setDisputeForm({ ...disputeForm, orderId: e.target.value })} className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm">
                    <option value="">Select order</option>
                    {orders.map((o) => <option key={o.id} value={o.id}>Order #{o.id} · {o.crop} · ₹{o.totalAmount}</option>)}
                  </select>
                </label>
                <label className="flex flex-col gap-1.5 text-xs font-semibold text-slate-600">
                  <span>Category</span>
                  <select value={disputeForm.category} onChange={(e) => setDisputeForm({ ...disputeForm, category: e.target.value })} className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm">
                    <option value="quality_mismatch">Quality mismatch</option>
                    <option value="quantity_shortage">Quantity shortage</option>
                    <option value="payment_delay">Payment delay</option>
                    <option value="delivery_delay">Delivery delay</option>
                    <option value="pricing_dispute">Pricing dispute</option>
                    <option value="other">Other</option>
                  </select>
                </label>
                <Field label="Description" required minLength={5} value={disputeForm.description} onChange={(e) => setDisputeForm({ ...disputeForm, description: e.target.value })} placeholder="Describe the issue clearly" />
                <button disabled={busy} className="self-end rounded-xl bg-amber-600 hover:bg-amber-700 px-4 py-2.5 text-sm font-bold text-white transition-colors disabled:opacity-50">
                  Raise dispute
                </button>
              </form>
            )}
            {!disputes.length ? (
              <p className="text-xs text-slate-500">No disputes raised.</p>
            ) : (
              <div className="space-y-2.5 text-xs">
                {disputes.map((d) => (
                  <div key={d.id} className="rounded-xl border border-slate-200 p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold text-slate-900">
                        Dispute #{d.id} · Order #{d.orderId} ({d.crop}) · {d.category.replace('_', ' ')} · [{d.status}]
                      </span>
                      {user?.role === 'logistics' && ['open', 'under_review'].includes(d.status) && (
                        <div className="flex gap-2">
                          <button disabled={busy} onClick={() => resolveDispute(d.id, 'resolved')} className="rounded-lg bg-[#0D7A51] px-2.5 py-1 font-bold text-white">Resolve</button>
                          <button disabled={busy} onClick={() => resolveDispute(d.id, 'rejected')} className="rounded-lg border border-red-200 px-2.5 py-1 font-bold text-red-700">Reject</button>
                        </div>
                      )}
                    </div>
                    <p className="mt-1.5 text-slate-700">{d.description} (raised by {d.raisedByName})</p>
                    {d.resolutionNotes && <p className="mt-1 font-medium text-emerald-800">Resolution: {d.resolutionNotes}</p>}
                  </div>
                ))}
              </div>
            )}
          </Section>
        </div>
      )}
      {selectedReceiptOrder && (
        <OrderReceiptModal order={selectedReceiptOrder} onClose={() => setSelectedReceiptOrder(null)} />
      )}
    </div>
  );
}
