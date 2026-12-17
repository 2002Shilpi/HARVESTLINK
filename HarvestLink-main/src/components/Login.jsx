import { useState, useCallback } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { ROLE_ROUTES } from './ProtectedRoute';

const showDemoLogin = import.meta.env.DEV;
const DEMO_LOGIN_ROLES = ['farmer', 'buyer', 'admin'];

export default function Login() {
  const { login, register, loginDemo, isLoading, authError } = useAuth();
  const navigate  = useNavigate();
  const location  = useLocation();

  const [mode, setMode] = useState('login'); // 'login' | 'register'
  const [name, setName] = useState('');
  const [role, setRole] = useState('farmer');
  const [organizationType, setOrganizationType] = useState('individual');
  const [organizationName, setOrganizationName] = useState('');
  const [credentialId, setCredentialId] = useState('');
  const [email,    setEmail]    = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [lat, setLat] = useState('');
  const [lng, setLng] = useState('');
  const [locating, setLocating] = useState(false);
  const [localErr, setLocalErr] = useState('');
  const [activeDemo, setActiveDemo] = useState(null);

  const from = location.state?.from?.pathname;

  const switchMode = useCallback((nextMode) => {
    setMode(nextMode);
    setLocalErr('');
  }, []);

  const detectLocation = useCallback(() => {
    if (!navigator.geolocation) {
      setLocalErr('Browser geolocation is not supported on this device.');
      return;
    }
    setLocating(true);
    setLocalErr('');
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setLat(position.coords.latitude.toFixed(6));
        setLng(position.coords.longitude.toFixed(6));
        setLocating(false);
      },
      (err) => {
        setLocating(false);
        setLocalErr(`Could not detect location (${err.message}). You can enter coordinates manually or leave blank.`);
      },
      { enableHighAccuracy: false, timeout: 8000 },
    );
  }, []);

  const handleSubmit = useCallback(async (e) => {
    e?.preventDefault();
    setLocalErr('');

    if (mode === 'register') {
      if (!name.trim() || !email.trim() || !password) {
        setLocalErr('Please enter your name, email, and password.');
        return;
      }
      if (password.length < 8) {
        setLocalErr('Password must be at least 8 characters.');
        return;
      }
      if ((lat !== '' && lng === '') || (lat === '' && lng !== '')) {
        setLocalErr('Provide both latitude and longitude, or leave both blank.');
        return;
      }
      try {
        const user = await register({
          name: name.trim(),
          email: email.trim(),
          password,
          role,
          lat,
          lng,
          organizationType,
          organizationName: organizationName.trim(),
          credentialId: credentialId.trim(),
        });
        navigate(ROLE_ROUTES[user.role] || '/dashboard/farmer', { replace: true });
      } catch (err) {
        setLocalErr(err.message);
      }
      return;
    }

    if (!email.trim() || !password.trim()) {
      setLocalErr('Please enter your email and password.');
      return;
    }

    try {
      const user = await login(email.trim(), password);
      navigate(from || ROLE_ROUTES[user.role] || '/dashboard/farmer', { replace: true });
    } catch (err) {
      setLocalErr(err.message);
    }
  }, [mode, name, email, password, role, lat, lng, organizationType, organizationName, credentialId, login, register, navigate, from]);

  const handleQuickLogin = useCallback(async (demoKey) => {
    if (!import.meta.env.DEV) return;
    setActiveDemo(demoKey);
    setLocalErr('');

    try {
      const user = await loginDemo(demoKey);
      navigate(ROLE_ROUTES[user.role] || '/dashboard/farmer', { replace: true });
    } catch (err) {
      setLocalErr(err.message);
    }
  }, [loginDemo, navigate]);

  const displayError = localErr || authError;

  return (
    <div className="min-h-screen bg-[#064E3B] relative overflow-x-hidden flex items-center justify-center p-4 sm:p-6 lg:p-10">
      {/* Ambient gradient & subtle mesh */}
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(circle at 12% 18%, rgba(16,185,129,0.28), transparent 45%), radial-gradient(circle at 88% 82%, rgba(245,158,11,0.16), transparent 40%), linear-gradient(135deg, #042f24 0%, #064E3B 45%, #0D7A51 100%)',
        }}
      />
      <div
        className="pointer-events-none absolute inset-0 opacity-[0.07]"
        style={{
          backgroundImage: `url("data:image/svg+xml,%3Csvg width='48' height='48' viewBox='0 0 48 48' xmlns='http://www.w3.org/2000/svg'%3E%3Cg fill='%23ffffff' fill-opacity='1'%3E%3Ccircle cx='24' cy='24' r='1.5'/%3E%3C/g%3E%3C/svg%3E")`,
        }}
      />

      <div className="relative w-full max-w-5xl rounded-3xl overflow-hidden bg-white shadow-2xl border border-white/20 grid grid-cols-1 lg:grid-cols-12">
        {/* Left Showcase Panel */}
        <div className="lg:col-span-5 bg-gradient-to-br from-[#064E3B] via-[#0A6845] to-[#0D7A51] text-white p-7 sm:p-9 flex flex-col justify-between gap-6 relative overflow-hidden">
          <div className="pointer-events-none absolute -right-12 -top-12 w-48 h-48 rounded-full bg-emerald-400/10 blur-2xl" />
          <div className="relative">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/10 border border-white/20 text-[0.7rem] font-semibold tracking-wider uppercase text-emerald-100 mb-5">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-300" />
              Gov. of Maharashtra · PS 26132
            </div>

            <div className="flex items-center gap-3.5 mb-4">
              <div className="w-12 h-12 rounded-2xl bg-white/15 backdrop-blur-md flex items-center justify-center shadow-lg border border-white/25 shrink-0">
                <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.2" strokeLinecap="round">
                  <path d="M12 2a9 9 0 0 1 9 9c0 4.97-9 13-9 13S3 15.97 3 11a9 9 0 0 1 9-9z"/>
                  <circle cx="12" cy="11" r="3"/>
                </svg>
              </div>
              <div>
                <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight leading-none text-white">HarvestLink</h1>
                <p className="text-[0.72rem] text-emerald-200/90 font-semibold tracking-widest uppercase mt-1">
                  Agricultural Market Intelligence
                </p>
              </div>
            </div>

            <p className="text-sm text-emerald-50/90 leading-relaxed">
              Transparent mandi price discovery, road-routed net-return comparisons, verified MSWC storage, and direct farmer-to-buyer linkages.
            </p>
          </div>

          <div className="relative hidden sm:grid gap-3">
            {[
              { title: 'AGMARKNET Price Intelligence', desc: 'Historical arrivals, seasonal patterns & holdout checks across Indian APMCs' },
              { title: 'OSRM Net-Return Comparison', desc: 'Road distance & transport-adjusted profit estimates on verified market yards' },
              { title: 'FPO Lots, Storage & Governance', desc: 'Collective lot aggregation, MSWC warehouses, offers & dispute tracking' },
            ].map((item) => (
              <div key={item.title} className="rounded-2xl bg-white/10 border border-white/15 px-4 py-3 backdrop-blur-sm">
                <p className="text-xs font-bold text-white">{item.title}</p>
                <p className="text-[0.72rem] text-emerald-100/80 mt-0.5 leading-snug">{item.desc}</p>
              </div>
            ))}
          </div>

          <div className="relative hidden lg:flex items-center justify-between text-[0.7rem] text-emerald-100/75 pt-4 border-t border-white/15">
            <span>JWT RBAC Secured</span>
            <span>Farmer · Buyer · Logistics</span>
          </div>
        </div>

        {/* Right Form Card */}
        <div className="lg:col-span-7 flex flex-col justify-between bg-white">
          <div>
            {/* Mode Tabs */}
            <div className="px-6 sm:px-9 pt-6 sm:pt-8">
              <div className="flex items-center justify-between gap-4 mb-4">
                <div>
                  <h2 className="text-xl font-extrabold text-slate-900">
                    {mode === 'login' ? 'Welcome back' : 'Create your account'}
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {mode === 'login'
                      ? 'Sign in to open your role workspace and market dashboard'
                      : 'Register as a Farmer / FPO, Institutional Buyer, or Logistics Admin'}
                  </p>
                </div>
              </div>
              <div className="grid grid-cols-2 p-1 rounded-2xl bg-slate-100 border border-slate-200/80">
                <button
                  id="login-tab"
                  type="button"
                  onClick={() => switchMode('login')}
                  className={`py-2.5 rounded-xl text-xs sm:text-sm font-bold transition-all ${
                    mode === 'login'
                      ? 'bg-white text-[#0D7A51] shadow-sm'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  Sign In
                </button>
                <button
                  id="register-tab"
                  type="button"
                  onClick={() => switchMode('register')}
                  className={`py-2.5 rounded-xl text-xs sm:text-sm font-bold transition-all ${
                    mode === 'register'
                      ? 'bg-white text-[#0D7A51] shadow-sm'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  Create Account
                </button>
              </div>
            </div>

            {/* Form Body */}
            <div className="px-6 sm:px-9 py-6">

            {displayError && (
              <div role="alert" className="mb-5 flex items-start gap-2.5 bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-red-700 text-[0.82rem] font-medium">
                <svg className="shrink-0 mt-0.5" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
                <span>{displayError}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="flex flex-col gap-3.5">

              {mode === 'register' && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="flex flex-col gap-1.5">
                      <label className="text-[0.7rem] font-bold text-slate-600 uppercase tracking-wider" htmlFor="register-name">
                        Full Name
                      </label>
                      <input
                        id="register-name"
                        type="text"
                        value={name}
                        onChange={e => setName(e.target.value)}
                        placeholder="e.g. Suresh Patil"
                        autoComplete="name"
                        className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-sm text-slate-900 placeholder-slate-400 outline-none focus:bg-white focus:border-[#0D7A51] focus:ring-2 focus:ring-[#0D7A51]/15 transition-all"
                      />
                    </div>

                    <div className="flex flex-col gap-1.5">
                      <label className="text-[0.7rem] font-bold text-slate-600 uppercase tracking-wider" htmlFor="register-role">
                        Account Type
                      </label>
                      <select
                        id="register-role"
                        value={role}
                        onChange={e => setRole(e.target.value)}
                        className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-sm font-semibold text-slate-900 outline-none focus:bg-white focus:border-[#0D7A51] focus:ring-2 focus:ring-[#0D7A51]/15 transition-all"
                      >
                        <option value="farmer">Farmer / FPO</option>
                        <option value="buyer">Buyer / Processor</option>
                        <option value="logistics">Logistics / Admin</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="flex flex-col gap-1">
                      <label className="text-[0.7rem] font-bold text-slate-600 uppercase tracking-wider" htmlFor="register-org-type">
                        Entity Type
                      </label>
                      <select
                        id="register-org-type"
                        value={organizationType}
                        onChange={e => setOrganizationType(e.target.value)}
                        className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-900 outline-none focus:bg-white focus:border-[#0D7A51] focus:ring-2 focus:ring-[#0D7A51]/15"
                      >
                        <option value="individual">Individual</option>
                        <option value="fpo">FPO / Producer Group</option>
                        <option value="processor">Food Processor</option>
                        <option value="institutional_buyer">Institutional Buyer</option>
                        <option value="mandi_trader">Licensed Mandi Trader</option>
                      </select>
                    </div>
                    <div className="flex flex-col gap-1">
                      <label className="text-[0.7rem] font-bold text-slate-600 uppercase tracking-wider" htmlFor="register-credential">
                        License / Reg ID (optional)
                      </label>
                      <input
                        id="register-credential"
                        type="text"
                        value={credentialId}
                        onChange={e => setCredentialId(e.target.value)}
                        placeholder="FPO / APMC / GSTIN"
                        className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-900 outline-none focus:bg-white focus:border-[#0D7A51] focus:ring-2 focus:ring-[#0D7A51]/15"
                      />
                    </div>
                  </div>
                  {organizationType !== 'individual' && (
                    <div className="flex flex-col gap-1">
                      <label className="text-[0.7rem] font-bold text-slate-600 uppercase tracking-wider" htmlFor="register-org-name">
                        FPO / Organization Name
                      </label>
                      <input
                        id="register-org-name"
                        type="text"
                        value={organizationName}
                        onChange={e => setOrganizationName(e.target.value)}
                        placeholder="e.g. Sahyadri Farmers Producer Co."
                        className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-900 outline-none focus:bg-white focus:border-[#0D7A51] focus:ring-2 focus:ring-[#0D7A51]/15"
                      />
                    </div>
                  )}
                </>
              )}

              {/* Email */}
              <div className="flex flex-col gap-1.5">
                <label className="text-[0.7rem] font-bold text-slate-600 uppercase tracking-wider" htmlFor="login-email">
                  Email Address
                </label>
                <div className="relative">
                  <svg className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/><polyline points="22,6 12,13 2,6"/></svg>
                  <input
                    id="login-email"
                    type="email"
                    value={email}
                    onChange={e => setEmail(e.target.value)}
                    placeholder="name@example.com"
                    autoComplete="email"
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-10 pr-4 py-2.5 text-sm text-slate-900 placeholder-slate-400 outline-none focus:bg-white focus:border-[#0D7A51] focus:ring-2 focus:ring-[#0D7A51]/15 transition-all"
                  />
                </div>
              </div>

              {/* Password */}
              <div className="flex flex-col gap-1.5">
                <label className="text-[0.7rem] font-bold text-slate-600 uppercase tracking-wider" htmlFor="login-password">
                  Password {mode === 'register' && <span className="font-normal normal-case text-slate-400">(min 8 characters)</span>}
                </label>
                <div className="relative">
                  <svg className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>
                  <input
                    id="login-password"
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={e => setPassword(e.target.value)}
                    placeholder="••••••••"
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-10 pr-16 py-2.5 text-sm text-slate-900 placeholder-slate-400 outline-none focus:bg-white focus:border-[#0D7A51] focus:ring-2 focus:ring-[#0D7A51]/15 transition-all"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-[0.72rem] font-semibold text-slate-500 hover:text-slate-800 px-1.5 py-0.5 rounded"
                  >
                    {showPassword ? 'Hide' : 'Show'}
                  </button>
                </div>
              </div>

              {mode === 'register' && (
                <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/70 p-3 flex flex-col gap-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[0.72rem] font-bold text-emerald-950">
                      Location (for distance & net-return matching)
                    </span>
                    <button
                      type="button"
                      onClick={detectLocation}
                      disabled={locating}
                      className="text-[0.72rem] font-bold text-[#0D7A51] hover:underline disabled:opacity-50"
                    >
                      {locating ? 'Detecting…' : 'Detect GPS'}
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      id="register-lat"
                      type="number"
                      step="any"
                      value={lat}
                      onChange={e => setLat(e.target.value)}
                      placeholder="Latitude (e.g. 19.99)"
                      className="bg-white border border-slate-200 rounded-lg px-3 py-1.5 text-xs text-slate-900 outline-none focus:border-[#0D7A51]"
                    />
                    <input
                      id="register-lng"
                      type="number"
                      step="any"
                      value={lng}
                      onChange={e => setLng(e.target.value)}
                      placeholder="Longitude (e.g. 73.78)"
                      className="bg-white border border-slate-200 rounded-lg px-3 py-1.5 text-xs text-slate-900 outline-none focus:border-[#0D7A51]"
                    />
                  </div>
                </div>
              )}

              {/* Submit */}
              <button
                id="login-submit"
                type="submit"
                disabled={isLoading}
                className="w-full rounded-xl py-3.5 text-sm font-bold text-white flex items-center justify-center gap-2.5 transition-all hover:brightness-105 active:scale-[0.98] disabled:opacity-75 disabled:cursor-not-allowed mt-1"
                style={{ background: 'linear-gradient(135deg,#0F9361,#0D7A51)', boxShadow: '0 6px 20px rgba(13,122,81,0.28)' }}
              >
                {isLoading ? (
                  <>
                    <svg className="solver-ring w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.5"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>
                    {mode === 'login' ? 'Signing in…' : 'Creating account…'}
                  </>
                ) : (
                  <>
                    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.5" strokeLinecap="round"><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><polyline points="10 17 15 12 10 7"/><line x1="15" y1="12" x2="3" y2="12"/></svg>
                    {mode === 'login' ? 'Sign In to Dashboard' : 'Create Account'}
                  </>
                )}
              </button>
            </form>

            {mode === 'login' && showDemoLogin && (
              <>
                <div className="flex items-center gap-3 my-5">
                  <span className="flex-1 h-px bg-slate-200" />
                  <span className="text-[0.7rem] text-slate-400 font-semibold uppercase tracking-wider">Quick Dev Login</span>
                  <span className="flex-1 h-px bg-slate-200" />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {DEMO_LOGIN_ROLES.map((key) => (
                    <button
                      key={key}
                      id={`quick-login-${key}`}
                      onClick={() => handleQuickLogin(key)}
                      disabled={isLoading}
                      className={`w-full rounded-xl py-2.5 px-3 text-xs font-bold flex items-center justify-center gap-1.5 transition-all active:scale-[0.98] disabled:opacity-60 border ${
                        activeDemo === key && isLoading
                          ? 'bg-[#E6F4EF] border-[#0D7A51] text-[#0D7A51]'
                          : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-[#0D7A51]/40 hover:bg-[#E6F4EF]/60 hover:text-[#0D7A51]'
                      }`}
                    >
                      <span>{key.charAt(0).toUpperCase() + key.slice(1)}</span>
                    </button>
                  ))}
                </div>
              </>
            )}

            </div>
          </div>

          {/* Footer */}
          <div className="px-6 sm:px-9 py-4 bg-slate-50 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-[0.72rem] text-slate-400">
            <span>Secured with JWT · RBAC Authentication</span>
            <span>© 2026 HarvestLink · PS 26132</span>
          </div>
        </div>
      </div>
    </div>
  );
}
