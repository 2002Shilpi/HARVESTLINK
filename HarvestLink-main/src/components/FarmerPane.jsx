import { useState, useEffect, useMemo, useCallback } from 'react';
import { useAppContext, calculateRecommendedPrice } from '../context/AppContext';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../context/I18nContext';
import { summarizeOfficialMarketPrices } from '../lib/market-chat';

const CROPS = [
  { value: 'tomato',  label: '🍅 Tomato',        name: 'Tomato'  },
  { value: 'onion',   label: '🧅 Onion',         name: 'Onion'   },
  { value: 'potato',  label: '🥔 Potato',        name: 'Potato'  },
  { value: 'wheat',   label: '🌾 Wheat',         name: 'Wheat'   },
  { value: 'chilli',  label: '🌶 Chilli',        name: 'Chilli'  },
  { value: 'brinjal', label: '🍆 Brinjal',       name: 'Brinjal' },
  { value: 'banana',  label: '🍌 Banana',        name: 'Banana'  },
  { value: 'maize',   label: '🌽 Maize',         name: 'Maize'   },
  { value: 'ginger',  label: '🫚 Ginger(Green)', name: 'Ginger(Green)' },
  { value: 'cabbage', label: '🥬 Cabbage',       name: 'Cabbage' },
];

export default function FarmerPane({ voiceCrop, voiceQty, clearVoice, onVoice, onEdit }) {
  const { addListing, addToast, aiPrice, setAiPrice, produceListings } = useAppContext();
  const { user, token } = useAuth();
  const { t } = useI18n();

  // ── Local form state ──
  const [crop,        setCrop]        = useState('tomato');
  const [qty,         setQty]         = useState('50');
  const [isListing,   setListing]     = useState(false);
  const [editingPrice, setEditingPrice] = useState(false);
  const [flashInput,  setFlashInput]  = useState(false);
  const [priceFlash,  setPriceFlash]  = useState(false);
  const [grade, setGrade] = useState('B');
  const [harvestDate, setHarvestDate] = useState('');
  const [fpoName, setFpoName] = useState(user?.organizationType === 'fpo' ? (user?.organizationName || '') : '');
  const [memberCount, setMemberCount] = useState('');
  const [officialPriceReference, setOfficialPriceReference] = useState(null);

  // Keep the editable fallback price in sync with crop and quantity changes.
  useEffect(() => {
    const newPrice = calculateRecommendedPrice(crop, qty);
    setAiPrice(newPrice);
    setPriceFlash(true);
    const t = setTimeout(() => setPriceFlash(false), 700);
    return () => clearTimeout(t);
  }, [crop, qty, setAiPrice]);

  useEffect(() => {
    const controller = new AbortController();
    const cropName = CROPS.find((item) => item.value === crop)?.name ?? crop;
    const loadOfficialPriceReference = async () => {
      setOfficialPriceReference({ status: 'loading' });
      try {
        const response = await fetch(`/api/markets/prices?crop=${encodeURIComponent(cropName)}`, {
          signal: controller.signal,
          headers: { Authorization: `Bearer ${token}` },
        });
        const body = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(body.error || response.statusText);
        const priceReference = summarizeOfficialMarketPrices(body.prices);
        if (!priceReference) {
          setOfficialPriceReference({ status: 'unavailable' });
          return;
        }
        setOfficialPriceReference({ status: 'available', ...priceReference });
      } catch (error) {
        if (error.name !== 'AbortError') {
          setOfficialPriceReference({ status: 'error', message: error.message });
        }
      }
    };

    loadOfficialPriceReference();
    return () => controller.abort();
  }, [crop, token]);

  // Apply voice props if passed from parent
  useEffect(() => {
    if (voiceCrop) setCrop(voiceCrop);
    if (voiceQty)  setQty(String(voiceQty));
    if (voiceCrop || voiceQty) clearVoice();
  }, [voiceCrop, voiceQty, clearVoice]);

  // ── Optimized: Memoized Crop metadata ──
  const selectedCrop = useMemo(() => {
    return CROPS.find(c => c.value === crop) || CROPS[0];
  }, [crop]);

  const cropEmoji = useMemo(() => {
    return selectedCrop.label.split(' ')[0];
  }, [selectedCrop]);

  // ── Optimized: Memoized Active Lots & Earnings ──
  const myLots = useMemo(() => {
    return produceListings.filter((listing) => Number(listing.farmerId ?? listing.farmer_id) === Number(user?.id));
  }, [produceListings, user?.id]);

  const recentListedValue = useMemo(() => {
    const total = myLots.slice(0, 2).reduce((sum, listing) =>
      sum + (Number(listing.qty) || 0) * (Number(listing.price) || 0), 0);
    return total.toLocaleString('en-IN', { maximumFractionDigits: 2 });
  }, [myLots]);

  // ── Optimized: Stable Handlers ──
  const handleVoiceClick = useCallback(() => onVoice?.(), [onVoice]);

  const handleList = useCallback(async () => {
    const qtyNum = parseFloat(qty);
    if (!qty || isNaN(qtyNum) || qtyNum < 1) {
      addToast('⚠️ Please enter a valid quantity', 'error');
      return;
    }

    setListing(true);
    try {
      await addListing({
        crop: selectedCrop.name,
        qty: qtyNum,
        price: aiPrice,
        grade,
        harvestDate,
        fpoName: fpoName.trim() || undefined,
        memberCount: memberCount ? Number(memberCount) : undefined,
      });
      setQty('');
      setFlashInput(true);
      setTimeout(() => setFlashInput(false), 800);
    } catch (err) {
      console.error('[handleList]', err);
      addToast(`❌ Failed to list produce: ${err.message}`, 'error');
    } finally {
      setListing(false);
    }
  }, [qty, selectedCrop.name, aiPrice, grade, harvestDate, fpoName, memberCount, addListing, addToast]);

  return (
    <div className="hl-surface rounded-2xl p-5 sm:p-6 flex flex-col gap-5">

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-[#0F9361] to-[#0D7A51] flex items-center justify-center shrink-0 shadow-sm">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.3" strokeLinecap="round">
              <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/>
            </svg>
          </div>
          <div>
            <h2 className="text-base sm:text-lg font-extrabold text-slate-900 leading-tight">{t('farmerHeading')}</h2>
            <p className="text-xs text-slate-500 mt-0.5">Publish graded supply lots, aggregate FPO produce, or use voice entry</p>
          </div>
        </div>
        <span className="text-[0.68rem] font-bold uppercase tracking-wider px-3 py-1 rounded-full bg-emerald-50 text-[#0D7A51] border border-emerald-200">
          Direct Supply
        </span>
      </div>

      {/* Top Grid: Voice Entry + Reference & Active Summary */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left: Form Inputs */}
        <div className="lg:col-span-8 flex flex-col gap-4">
          {/* Voice-to-Text Compact Card */}
          <div className="rounded-2xl border border-[#0D7A51]/15 bg-gradient-to-r from-[#E6F4EF] via-[#F2FBF7] to-white p-4 flex flex-col sm:flex-row items-center gap-4">
            <button
              id="voice-btn"
              type="button"
              onClick={handleVoiceClick}
              className="relative w-16 h-16 flex items-center justify-center cursor-pointer shrink-0"
              aria-label="Open browser speech recognition"
            >
              <span className="voice-ring voice-ring-1" />
              <span className="voice-ring voice-ring-2" />
              <span className="voice-ring voice-ring-3" />
              <div className="relative z-10 w-12 h-12 rounded-full flex items-center justify-center bg-gradient-to-br from-[#0F9361] to-[#0D7A51] shadow-[0_6px_18px_rgba(13,122,81,0.35)] hover:scale-105 transition-transform">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="white">
                  <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/>
                  <path d="M19 10v2a7 7 0 0 1-14 0v-2" stroke="white" strokeWidth="2" fill="none" strokeLinecap="round"/>
                  <line x1="12" y1="19" x2="12" y2="23" stroke="white" strokeWidth="2" strokeLinecap="round"/>
                  <line x1="8" y1="23" x2="16" y2="23" stroke="white" strokeWidth="2" strokeLinecap="round"/>
                </svg>
              </div>
            </button>
            <div className="text-center sm:text-left">
              <p className="text-sm font-bold text-[#0D7A51]">{t('voiceBtn')}</p>
              <p className="text-xs text-slate-600 mt-0.5">Browser speech recognition · Supported languages: हिंदी, English, मराठी</p>
            </div>
          </div>

          {/* Crop + Qty + Grade + Harvest Date */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-semibold text-slate-600" htmlFor="crop-select">{t('cropLabel')}</label>
              <div className="relative">
                <span className="absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none text-sm">{cropEmoji}</span>
                <select
                  id="crop-select"
                  value={crop}
                  onChange={e => setCrop(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-8 pr-8 py-2.5 text-sm font-semibold text-slate-900 appearance-none outline-none focus:bg-white focus:border-[#0D7A51] focus:ring-2 focus:ring-[#0D7A51]/15 transition-all cursor-pointer"
                >
                  {CROPS.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
                </select>
                <svg className="absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none text-slate-400" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><polyline points="6 9 12 15 18 9"/></svg>
              </div>
            </div>
            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-semibold text-slate-600" htmlFor="qty-input">{t('qtyLabel')}</label>
              <div className="relative">
                <input
                  id="qty-input"
                  type="number" min="1"
                  value={qty}
                  onChange={e => setQty(e.target.value)}
                  className={`w-full border rounded-xl pl-3 pr-10 py-2.5 text-sm font-semibold text-slate-900 tabular-nums outline-none focus:bg-white focus:border-[#0D7A51] focus:ring-2 focus:ring-[#0D7A51]/15 transition-all [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none ${
                    flashInput ? 'bg-[#E6F4EF] border-[#0D7A51]' : 'bg-slate-50 border-slate-200'
                  }`}
                  placeholder="kg"
                />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-slate-400">kg</span>
              </div>
            </div>
            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-semibold text-slate-600" htmlFor="grade-select">Quality grade</label>
              <select id="grade-select" value={grade} onChange={(event) => setGrade(event.target.value)} className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm font-semibold text-slate-900 outline-none focus:bg-white focus:border-[#0D7A51] focus:ring-2 focus:ring-[#0D7A51]/15">
                <option value="A">Grade A</option>
                <option value="B">Grade B</option>
                <option value="processing">Processing grade</option>
              </select>
            </div>
            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-semibold text-slate-600" htmlFor="harvest-date">Harvest date</label>
              <input id="harvest-date" type="date" value={harvestDate} onChange={(event) => setHarvestDate(event.target.value)} className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-900 outline-none focus:bg-white focus:border-[#0D7A51] focus:ring-2 focus:ring-[#0D7A51]/15" />
            </div>
          </div>

          {/* Optional FPO Collective Lot Aggregation */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="flex flex-col gap-1">
              <label className="text-xs font-semibold text-slate-600" htmlFor="fpo-name">FPO / Producer Group (optional)</label>
              <input id="fpo-name" type="text" value={fpoName} onChange={(e) => setFpoName(e.target.value)} placeholder="Collective FPO name" className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs sm:text-sm text-slate-900 outline-none focus:bg-white focus:border-[#0D7A51]" />
            </div>
            <div className="flex flex-col gap-1">
              <label className="text-xs font-semibold text-slate-600" htmlFor="member-count">Contributing farmers (optional)</label>
              <input id="member-count" type="number" min="1" value={memberCount} onChange={(e) => setMemberCount(e.target.value)} placeholder="e.g. 12" className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs sm:text-sm text-slate-900 outline-none focus:bg-white focus:border-[#0D7A51]" />
            </div>
          </div>

          {/* Official price reference */}
          <div className="rounded-xl border border-blue-200/80 bg-blue-50/70 p-3.5 text-xs text-blue-950">
            {officialPriceReference?.status === 'available' ? (
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <p className="leading-relaxed">
                  <strong>Official reference:</strong> median <span className="font-bold tabular-nums">₹{officialPriceReference.median}/kg</span> across {officialPriceReference.count} record(s) · latest {officialPriceReference.latestDate} ({officialPriceReference.sources.join(', ') || 'recorded'}). Advisory only, not a guaranteed sale price.
                </p>
                <button type="button" onClick={() => setAiPrice(officialPriceReference.median)} className="rounded-lg border border-blue-300 bg-white px-3 py-1.5 font-bold text-blue-800 hover:bg-blue-100 transition-colors shrink-0">
                  Apply ₹{officialPriceReference.median}/kg
                </button>
              </div>
            ) : officialPriceReference?.status === 'loading' ? (
              'Loading official stored mandi-price reference…'
            ) : officialPriceReference?.status === 'error' ? (
              `Could not load official mandi-price reference: ${officialPriceReference.message}.`
            ) : (
              `No official stored mandi-price records are available for ${selectedCrop.name}.`
            )}
          </div>
        </div>

        {/* Right: Price Card + CTA + Active Lots */}
        <div className="lg:col-span-4 flex flex-col gap-3.5">
          {/* Listing Price Card */}
          <div className={`rounded-2xl border p-4 flex items-center justify-between transition-all duration-300 ${
            priceFlash
              ? 'bg-emerald-100 border-[#0D7A51] scale-[1.01] shadow-md ring-2 ring-[#0D7A51]/20'
              : 'bg-gradient-to-br from-[#F0FDF4] to-white border-[#0D7A51]/20'
          }`}>
            <div>
              <p className="text-[0.7rem] font-bold uppercase tracking-wider text-[#0D7A51]">Listing Ask Price</p>
              {editingPrice ? (
                <div className="mt-1 flex items-center gap-1.5">
                  <span className="text-lg font-extrabold text-[#0D7A51]">₹</span>
                  <input
                    id="ai-price-input"
                    type="number"
                    min="1"
                    step="0.5"
                    value={aiPrice}
                    onChange={(e) => setAiPrice(Number(e.target.value) || 0)}
                    onKeyDown={(e) => { if (e.key === 'Enter') setEditingPrice(false); }}
                    className="w-24 rounded-lg border border-[#0D7A51] bg-white px-2 py-1 text-lg font-extrabold text-[#0D7A51] tabular-nums outline-none"
                    autoFocus
                  />
                  <span className="text-xs font-semibold text-slate-500">/kg</span>
                </div>
              ) : (
                <p className="text-3xl font-extrabold text-[#0D7A51] leading-none mt-1 tabular-nums">
                  ₹{aiPrice}<span className="text-xs font-semibold text-slate-500">/kg</span>
                </p>
              )}
              <p className="text-[0.68rem] text-slate-500 mt-1">Illustrative baseline · editable</p>
            </div>
            <button
              id="ai-edit-btn"
              type="button"
              onClick={() => {
                if (editingPrice && (!Number.isFinite(Number(aiPrice)) || Number(aiPrice) <= 0)) {
                  setAiPrice(calculateRecommendedPrice(crop, qty));
                }
                setEditingPrice((prev) => !prev);
                onEdit?.();
              }}
              className="flex items-center gap-1 text-xs font-bold px-3 py-1.5 rounded-xl border border-[#0D7A51] text-[#0D7A51] bg-white hover:bg-[#0D7A51] hover:text-white transition-all"
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
              {editingPrice ? 'Save' : 'Edit'}
            </button>
          </div>

          {/* List CTA */}
          <button
            id="list-btn"
            onClick={handleList}
            disabled={isListing}
            className="cta-orange w-full rounded-xl py-3.5 text-sm font-bold text-white flex items-center justify-center gap-2 transition-all hover:brightness-105 active:scale-[0.98] disabled:opacity-80 disabled:cursor-not-allowed"
            style={{ background:'linear-gradient(135deg,#fb923c,#F97316,#EA580C)' }}
          >
            {isListing ? (
              <>
                <svg className="solver-ring w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.5"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>
                Listing…
              </>
            ) : (
              <>
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.5" strokeLinecap="round"><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><line x1="7" y1="7" x2="7.01" y2="7"/></svg>
                {t('listProduceBtn')}
              </>
            )}
          </button>

          {/* Active Lots */}
          <div className="section-divider">Your Active Lots <span className="ml-1 text-[0.65rem] bg-[#E6F4EF] text-[#0D7A51] px-2 py-px rounded-full font-bold">{myLots.length}</span></div>

          <div className="flex flex-col gap-2">
            {myLots.length ? myLots.slice(0, 2).map(lot => {
              const badgeClass = lot.status === 'assigned' ? 'bg-blue-50 text-blue-700 border-blue-200' : lot.status === 'listed' ? 'bg-[#E6F4EF] text-[#0D7A51] border-emerald-200' : 'bg-amber-50 text-amber-800 border-amber-200';
              const badgeText = { listed: 'Listed', matched: 'Matched', assigned: 'Assigned' }[lot.status] || lot.status;
              const emoji = { Tomato:'🍅', Onion:'🧅', Potato:'🥔', Wheat:'🌾', Chilli:'🌶', Brinjal:'🍆' }[lot.crop] || '🌿';
              return (
                <div key={lot.id} className="flex items-center gap-3 bg-slate-50 border border-slate-200/80 rounded-xl px-3.5 py-2.5 hover:border-[#0D7A51]/30 transition-colors">
                  <span className="text-xl">{emoji}</span>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold text-slate-900 truncate tabular-nums">{lot.qty} kg {lot.crop}</p>
                    <div className="flex items-center gap-1.5 mt-0.5">
                      <span className={`text-[0.65rem] font-bold px-2 py-0.5 rounded-full border ${badgeClass}`}>{badgeText}</span>
                      {lot.fpoName && <span className="text-[0.65rem] text-slate-500 truncate">{lot.fpoName}</span>}
                    </div>
                  </div>
                </div>
              );
            }) : (
              <p className="text-xs text-slate-500 py-2">No active lots yet. Use the form to list your produce.</p>
            )}
          </div>

          <div className="flex items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 bg-[#E6F4EF]/70 border-[#0D7A51]/15">
            <div>
              <p className="text-[0.65rem] text-slate-600">Recent 2 lots value (not guaranteed)</p>
              <p className="text-sm font-extrabold text-[#0D7A51] tabular-nums">₹{recentListedValue}</p>
            </div>
            <span className="w-7 h-7 rounded-lg bg-[#0D7A51]/10 text-[#0D7A51] flex items-center justify-center font-bold text-xs">₹</span>
          </div>
        </div>
      </div>

    </div>
  );
}
