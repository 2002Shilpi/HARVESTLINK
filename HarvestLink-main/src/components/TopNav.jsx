import { useState, useEffect } from 'react';
import { useAppContext } from '../context/AppContext';
import { useAuth } from '../context/AuthContext';
import { summarizeOfficialMarketPrices } from '../lib/market-chat';

const TICKER_CROPS = ['Tomato', 'Onion', 'Potato', 'Wheat'];

export default function TopNav() {
  const { buyerDemand, addToast } = useAppContext();
  const { user, token } = useAuth();

  const [tickerItems, setTickerItems] = useState([]);
  const [tickerIdx, setTickerIdx] = useState(0);
  const [tickerFade, setTickerFade] = useState(false);

  useEffect(() => {
    if (!token) return undefined;
    const controller = new AbortController();
    Promise.all(
      TICKER_CROPS.map(async (crop) => {
        try {
          const res = await fetch(`/api/markets/prices?crop=${encodeURIComponent(crop)}`, {
            signal: controller.signal,
            headers: { Authorization: `Bearer ${token}` },
          });
          if (!res.ok) return null;
          const body = await res.json().catch(() => ({}));
          const summary = summarizeOfficialMarketPrices(body.prices);
          return summary ? { crop, ...summary } : null;
        } catch {
          return null;
        }
      })
    ).then((items) => {
      if (!controller.signal.aborted) setTickerItems(items.filter(Boolean));
    });
    return () => controller.abort();
  }, [token]);

  useEffect(() => {
    if (tickerItems.length <= 1) return undefined;
    const id = setInterval(() => {
      setTickerFade(true);
      setTimeout(() => {
        setTickerIdx((i) => (i + 1) % tickerItems.length);
        setTickerFade(false);
      }, 200);
    }, 3500);
    return () => clearInterval(id);
  }, [tickerItems.length]);

  const ticker = tickerItems[tickerIdx] ?? null;

  return (
    <header
      className="sticky top-0 z-[200] bg-white/95 border-b border-gray-200 h-16 backdrop-blur-xl"
      style={{ boxShadow: '0 1px 0 #E5E7EB, 0 4px 20px rgba(0,0,0,0.04)' }}
    >
      <div className="max-w-[1600px] mx-auto px-6 h-full flex items-center justify-between gap-6">
        <div className="flex items-center gap-2.5 shrink-0">
          <div className="w-8 h-8 rounded-full flex items-center justify-center shadow-md bg-[#0D7A51]">
            <svg width="18" height="18" viewBox="0 0 28 28" fill="none">
              <path d="M14 5C14 5 7 10.5 7 16.5C7 20.09 10.13 23 14 23C17.87 23 21 20.09 21 16.5C21 10.5 14 5 14 5Z" fill="white" opacity="0.92" />
            </svg>
          </div>
          <span className="text-[1.2rem] font-extrabold tracking-tight text-[#0D7A51]">
            HarvestLink
          </span>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <div
            className="flex items-center gap-2 px-3 py-1.5 rounded-full border text-[0.78rem] font-semibold overflow-hidden max-w-[240px]"
            style={{ background: '#E6F4EF', borderColor: 'rgba(13,122,81,0.15)', color: '#0D7A51' }}
          >
            <span className="w-2 h-2 rounded-full bg-[#0D7A51] shrink-0" />
            <span className={`whitespace-nowrap transition-opacity duration-200 ${tickerFade ? 'opacity-0' : 'opacity-100'}`}>
              {ticker ? `${ticker.crop} ₹${ticker.median}/kg (${ticker.latestDate})` : 'No official ticker data'}
            </span>
          </div>

          <button
            id="notif-btn"
            onClick={() => addToast(`${buyerDemand.length} active demand pool request(s) loaded.`, 'info')}
            className="relative w-9 h-9 rounded-xl bg-gray-50 border border-gray-200 flex items-center justify-center text-gray-500 hover:bg-white hover:text-gray-900 transition-colors"
            aria-label="Notifications"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
              <path d="M13.73 21a2 2 0 0 1-3.46 0" />
            </svg>
          </button>

          {user && (
            <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-white border border-gray-200 text-left">
              <span className="text-[0.8rem] font-bold leading-none text-gray-900">{user.name}</span>
              <span className="text-[0.68rem] text-gray-500 leading-none">· {user.role}</span>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
