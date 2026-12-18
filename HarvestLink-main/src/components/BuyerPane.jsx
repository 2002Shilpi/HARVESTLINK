import { useState, useMemo, useCallback } from 'react';
import { useAppContext } from '../context/AppContext';
import DemandCard from './DemandCard';

const CROP_META = {
  Tomato:  { emoji: '🍅', buyerIcon: '👥' },
  Onion:   { emoji: '🧅', buyerIcon: '🏢' },
  Potato:  { emoji: '🥔', buyerIcon: '🏨' },
  Wheat:   { emoji: '🌾', buyerIcon: '🏪' },
  Chilli:  { emoji: '🌶', buyerIcon: '🏬' },
  Brinjal: { emoji: '🍆', buyerIcon: '🛒' },
  Banana:  { emoji: '🍌', buyerIcon: '🏢' },
  Maize:   { emoji: '🌽', buyerIcon: '🏭' },
  Soyabean:{ emoji: '🫘', buyerIcon: '🏭' },
  Cabbage: { emoji: '🥬', buyerIcon: '🛒' },
  'Ginger(Green)': { emoji: '🫚', buyerIcon: '🏬' },
};

const toCardData = (d) => {
  const meta = CROP_META[d.crop] || { emoji: '🌿', buyerIcon: '👤' };
  const verifiedBadge = d.buyerVerified ? ' · ✓ Verified Buyer' : '';
  return {
    id:         d.id,
    emoji:      meta.emoji,
    title:      d.crop,
    qty:        `${d.requestedQty} kg`,
    subtitle:   `${d.buyerOrgName || d.buyerLabel}${verifiedBadge}`,
    buyerIcon:  meta.buyerIcon,
    price:      `₹${d.targetPrice}`,
    location:   d.location || (d.lat != null && d.lng != null ? `${Number(d.lat).toFixed(2)}, ${Number(d.lng).toFixed(2)}` : 'Location not set'),
    time:       d.time,
    filled:     d.matchedQty,
    total:      d.requestedQty,
    status:     d.status,
    isPriority: d.isPriority,
    buyerVerified: Boolean(d.buyerVerified),
  };
};

export default function BuyerPane() {
  const { buyerDemand, addToast } = useAppContext();

  const [search,    setSearch]    = useState('');
  const [verifiedOnly, setVerifiedOnly] = useState(false);

  // ── Optimized: Memoize Aggregated Stats ──
  const { totalDemand, totalMatched, avgPrice } = useMemo(() => {
    if (!buyerDemand.length) return { totalDemand: 0, totalMatched: 0, avgPrice: '0.0' };
    const tDemand  = buyerDemand.reduce((sum, demand) => sum + Number(demand.requestedQty || 0), 0);
    const tMatched = buyerDemand.reduce((sum, demand) => sum + Number(demand.matchedQty || 0), 0);
    const average  = (buyerDemand.reduce((sum, demand) => sum + Number(demand.targetPrice || 0), 0) / buyerDemand.length).toFixed(1);
    return { totalDemand: tDemand, totalMatched: tMatched, avgPrice: average };
  }, [buyerDemand]);

  // ── Optimized: Memoize Filtered Cards List ──
  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    return buyerDemand
      .map(toCardData)
      .filter(d =>
        (!verifiedOnly || d.buyerVerified) &&
        (!query ||
          d.title.toLowerCase().includes(query) ||
          d.subtitle.toLowerCase().includes(query))
      );
  }, [buyerDemand, search, verifiedOnly]);

  // ── Optimized: Stable Handlers ──
  const handleRadiusClick = useCallback(() => {
    addToast('Distance limits are set on each buyer demand and use approximate straight-line coordinates.', 'info');
  }, [addToast]);

  const handleOpenPoolClick = useCallback(() => {
    window.dispatchEvent(new CustomEvent('hl:open-tab', { detail: 'trade' }));
    document.getElementById('market-workflows')?.scrollIntoView({ behavior: 'smooth' });
  }, []);

  return (
    <div className="hl-surface rounded-2xl p-5 sm:p-6 flex flex-col gap-5">

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-blue-600 to-blue-700 flex items-center justify-center shrink-0 shadow-sm">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.3" strokeLinecap="round"><path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><line x1="3" y1="6" x2="21" y2="6"/><path d="M16 10a4 4 0 0 1-8 0"/></svg>
          </div>
          <div>
            <h2 className="text-base sm:text-lg font-extrabold text-slate-900 leading-tight">Aggregated Buyer Demand Pool</h2>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
              Verified institutional &amp; trader requests · <span className="text-[#0D7A51] font-bold">{totalMatched.toLocaleString('en-IN')} kg allocated of {totalDemand.toLocaleString('en-IN')} kg</span>
            </p>
          </div>
        </div>
        <span className="text-[0.68rem] font-bold uppercase tracking-wider px-3 py-1 rounded-full bg-blue-50 text-blue-700 border border-blue-200">
          Live Matching
        </span>
      </div>

      {/* Search + Filters + Agg Stats */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-stretch">
        <div className="lg:col-span-8 flex flex-col sm:flex-row gap-2.5">
          <div className="flex-1 relative">
            <svg className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
            <input
              type="search"
              id="demand-search"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search by crop, location, buyer…"
              className="w-full h-full bg-slate-50 border border-slate-200 rounded-xl pl-10 pr-3.5 py-2.5 text-sm text-slate-900 placeholder-slate-400 outline-none focus:bg-white focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15 transition-all"
            />
          </div>
          <div className="flex flex-wrap sm:flex-nowrap gap-2">
            <button
              id="verified-buyers-filter"
              type="button"
              onClick={() => setVerifiedOnly((v) => !v)}
              className={`flex-1 sm:flex-none px-3.5 py-2.5 text-xs font-bold rounded-xl border transition-all whitespace-nowrap ${
                verifiedOnly ? 'bg-emerald-50 border-[#0D7A51] text-[#0D7A51]' : 'bg-white border-slate-200 text-slate-700 hover:border-blue-400'
              }`}
            >
              {verifiedOnly ? '✓ Verified only' : 'All buyers'}
            </button>
            <button
              id="radius-btn"
              onClick={handleRadiusClick}
              className="flex-1 sm:flex-none flex items-center justify-center gap-1.5 px-3.5 py-2.5 text-xs font-bold text-slate-700 bg-white border border-slate-200 rounded-xl hover:border-blue-400 hover:text-blue-600 transition-all whitespace-nowrap"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3"><circle cx="12" cy="12" r="3"/><path d="M12 1v4m0 14v4M1 12h4m14 0h4"/></svg>
              Distance filter
            </button>
          </div>
        </div>

        {/* Agg Stats */}
        <div className="lg:col-span-4 grid grid-cols-2 rounded-xl border border-blue-200/80 overflow-hidden bg-gradient-to-br from-blue-50 to-sky-50/50">
          {[
            { val:`${totalDemand.toLocaleString('en-IN')} kg`, label:'Total requested' },
            { val:`₹${avgPrice}`, label:'Mean target/kg' },
          ].map((s, i) => (
            <div key={s.label} className={`flex flex-col items-center justify-center py-2.5 px-3 ${i === 0 ? 'border-r border-blue-200/70' : ''}`}>
              <span className="text-base font-extrabold text-blue-700 tabular-nums">{s.val}</span>
              <span className="text-[0.68rem] text-slate-600 text-center">{s.label}</span>
            </div>
          ))}
        </div>
      </div>

      {/* Demand Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
        {filtered.length ? filtered.map(d => (
          <DemandCard key={d.id} data={d} onJoin={handleOpenPoolClick} actionLabel="Review offers →" addToast={addToast} />
        )) : (
          <div className="md:col-span-2 rounded-xl border border-dashed border-slate-200 bg-slate-50/60 py-8 text-center">
            <p className="text-sm font-medium text-slate-500">No matching demand requests found.</p>
          </div>
        )}
      </div>

      {/* Pool CTA */}
      <button
        id="pool-btn"
        onClick={handleOpenPoolClick}
        className="w-full rounded-xl py-3 text-sm font-bold text-blue-700 flex items-center justify-center gap-2 transition-all active:scale-[0.98] bg-blue-50/60 border border-blue-200 hover:bg-blue-100/70"
      >
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><line x1="23" y1="11" x2="17" y2="11"/><line x1="20" y1="8" x2="20" y2="14"/></svg>
        Create demand or review offers below
      </button>

    </div>
  );
}
