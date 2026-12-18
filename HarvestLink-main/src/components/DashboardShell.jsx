/**
 * DashboardShell.jsx
 * Shared top navigation wrapper for all authenticated dashboard pages.
 * Shows the user's role, name, and a logout button.
 */
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import Toast from './Toast';
import { useAppContext } from '../context/AppContext';
import { useI18n } from '../context/I18nContext';
import { summarizeOfficialMarketPrices } from '../lib/market-chat';

const TICKER_CROPS = ['Tomato', 'Onion', 'Potato', 'Wheat'];

const ROLE_META = {
  farmer:    { labelKey: 'farmerPortal',   color: '#0D7A51', bg: '#E6F4EF', icon: '🧑‍🌾' },
  buyer:     { labelKey: 'buyerDashboard', color: '#2563EB', bg: '#EFF6FF', icon: '🏢'   },
  logistics: { labelKey: 'logisticsAdmin', color: '#7C3AED', bg: '#F5F3FF', icon: '🚚'   },
};

export default function DashboardShell({ children }) {
  const { user, token, logout } = useAuth();
  const { toasts }              = useAppContext();
  const { lang, setLang, t }    = useI18n();
  const navigate                = useNavigate();
  const [tickerItems, setTickerItems] = useState([]);
  const [tickerIndex, setTickerIndex] = useState(0);

  useEffect(() => {
    if (!token) {
      setTickerItems([]);
      return undefined;
    }
    const controller = new AbortController();
    Promise.all(
      TICKER_CROPS.map(async (crop) => {
        try {
          const response = await fetch(`/api/markets/prices?crop=${encodeURIComponent(crop)}`, {
            signal: controller.signal,
            headers: { Authorization: `Bearer ${token}` },
          });
          if (!response.ok) return null;
          const body = await response.json().catch(() => ({}));
          const summary = summarizeOfficialMarketPrices(body.prices);
          return summary ? { crop, ...summary } : null;
        } catch {
          return null;
        }
      })
    ).then((results) => {
      if (!controller.signal.aborted) {
        setTickerItems(results.filter(Boolean));
      }
    });
    return () => controller.abort();
  }, [token]);

  useEffect(() => {
    if (tickerItems.length <= 1) return undefined;
    const id = setInterval(() => {
      setTickerIndex((prev) => (prev + 1) % tickerItems.length);
    }, 4000);
    return () => clearInterval(id);
  }, [tickerItems.length]);

  const handleLogout = useCallback(() => {
    logout();
    navigate('/login', { replace: true });
  }, [logout, navigate]);

  const meta = ROLE_META[user?.role] || ROLE_META.farmer;
  const activeTicker = tickerItems[tickerIndex] ?? null;

  return (
    <div className="min-h-screen bg-[#F4F7F5] font-sans text-slate-900">

      {/* ── Top Nav Bar ── */}
      <header className="sticky top-0 z-40 bg-white/90 backdrop-blur-xl border-b border-slate-200/80 shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-3">

          {/* Logo + Role */}
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl flex items-center justify-center shadow-sm shrink-0"
              style={{ background: meta.color }}>
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.4" strokeLinecap="round">
                <path d="M12 2a9 9 0 0 1 9 9c0 4.97-9 13-9 13S3 15.97 3 11a9 9 0 0 1 9-9z"/>
                <circle cx="12" cy="11" r="3"/>
              </svg>
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-extrabold text-slate-900 text-base sm:text-lg tracking-tight truncate">HarvestLink</span>
                <span className="hidden md:inline-flex items-center px-2 py-0.5 rounded-md bg-slate-100 text-[0.65rem] font-bold text-slate-500 uppercase tracking-wider">
                  PS 26132
                </span>
              </div>
              <span className="inline-flex sm:hidden text-[0.68rem] font-semibold" style={{ color: meta.color }}>
                {t(meta.labelKey)}
              </span>
            </div>
            <span className="hidden sm:inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1 rounded-full border shrink-0"
              style={{ background: meta.bg, color: meta.color, borderColor: `${meta.color}25` }}>
              <span>{meta.icon}</span>
              <span>{t(meta.labelKey)}</span>
            </span>
          </div>

          {/* Right: Live official mandi ticker + User info + Logout */}
          <div className="flex items-center gap-2.5 sm:gap-3 shrink-0">
            {activeTicker ? (
              <div
                title={`Official stored AGMARKNET median across ${activeTicker.count} market entries (date ${activeTicker.latestDate})`}
                className="hidden lg:flex items-center gap-2 px-3.5 py-1.5 rounded-full border border-emerald-200 bg-emerald-50/90 text-xs font-semibold text-emerald-950 tabular-nums"
              >
                <span className="w-2 h-2 rounded-full bg-emerald-600 animate-pulse shrink-0" />
                <span>{activeTicker.crop}</span>
                <span className="font-bold text-[#0D7A51]">₹{activeTicker.median}/kg</span>
                <span className="text-[0.68rem] text-emerald-700">· {activeTicker.latestDate}</span>
              </div>
            ) : (
              <span className="hidden lg:inline text-xs text-slate-400">Syncing official ticker…</span>
            )}

            <div className="flex items-center gap-2.5 pl-2 pr-1.5 py-1 rounded-full bg-slate-50 border border-slate-200/80">
              <div className="text-right hidden sm:block pl-1">
                <p className="text-xs font-bold text-slate-900 leading-tight flex items-center justify-end gap-1">
                  {user?.name}
                  {user?.verificationStatus === 'verified' && (
                    <span className="inline-flex items-center px-1.5 py-px rounded-full bg-emerald-100 text-emerald-800 text-[0.6rem] font-bold">✓ Verified</span>
                  )}
                </p>
                <p className="text-[0.68rem] text-slate-500 capitalize">
                  {user?.organizationName ? `${user.organizationName} · ` : ''}{user?.role}
                </p>
              </div>
              <div className="w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold text-white shrink-0 shadow-sm"
                style={{ background: meta.color }}>
                {user?.name?.[0]?.toUpperCase() || '?'}
              </div>
            </div>

            {/* Language Switcher: EN | मराठी | हिं */}
            <div className="inline-flex items-center rounded-xl border border-slate-200 bg-slate-50 p-0.5 text-[11px] font-bold" role="group" aria-label="Language">
              {[
                { code: 'en', label: 'EN' },
                { code: 'mr', label: 'मराठी' },
                { code: 'hi', label: 'हिं' },
              ].map((opt) => (
                <button
                  key={opt.code}
                  type="button"
                  onClick={() => setLang(opt.code)}
                  className={`px-2 py-1 rounded-lg transition-colors ${
                    lang === opt.code ? 'bg-white text-[#0D7A51] shadow-xs' : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <button
              id="logout-btn"
              onClick={handleLogout}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-slate-600 border border-slate-200 bg-white hover:border-red-300 hover:text-red-600 hover:bg-red-50 transition-all"
              title={t('logout')}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>
              <span className="hidden sm:inline">{t('logout')}</span>
            </button>
          </div>

        </div>
        {/* Mobile/Tablet compact official price bar */}
        {activeTicker && (
          <div className="lg:hidden border-t border-emerald-100 bg-emerald-50/70 px-4 py-1.5 flex items-center justify-between text-[0.72rem] text-emerald-950 tabular-nums">
            <span className="flex items-center gap-1.5 font-semibold">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-600 shrink-0" />
              Official AGMARKNET · {activeTicker.crop} ₹{activeTicker.median}/kg
            </span>
            <span className="text-emerald-700 font-medium">{activeTicker.latestDate}</span>
          </div>
        )}
      </header>

      {/* ── Page content ── */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-7 pb-24">
        {children}
      </main>

      {/* ── Toasts ── */}
      <Toast toasts={toasts} />
    </div>
  );
}
