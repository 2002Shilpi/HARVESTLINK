import { useI18n } from '../../context/I18nContext';

function formatInr(val) {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return '—';
  return `₹${Number(val).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export default function OrderReceiptModal({ order, onClose }) {
  const { t } = useI18n();
  if (!order) return null;

  const createdDate = order.createdAt ? new Date(order.createdAt).toLocaleString('en-IN') : 'Recorded';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 backdrop-blur-xs p-4 overflow-y-auto print:bg-white print:p-0"
      role="dialog"
      aria-modal="true"
      aria-labelledby="receipt-title"
    >
      <div className="w-full max-w-2xl rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-hidden print:shadow-none print:border-none">
        {/* Top bar (hidden when printing) */}
        <div className="flex items-center justify-between gap-3 px-6 py-4 bg-slate-50 border-b border-slate-200 print:hidden">
          <div>
            <h3 id="receipt-title" className="text-base font-extrabold text-slate-900">
              {t('viewReceipt')} · Order #{order.id}
            </h3>
            <p className="text-xs text-slate-500">Digital Agricultural Trade &amp; Dispatch Receipt</p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="rounded-xl bg-[#0D7A51] hover:bg-[#0A6845] px-3.5 py-2 text-xs font-bold text-white transition-colors"
            >
              🖨️ {t('printReceipt')}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-200 bg-white hover:bg-slate-100 px-3 py-2 text-xs font-bold text-slate-700"
            >
              ✕
            </button>
          </div>
        </div>

        {/* Printable Document */}
        <div className="p-6 space-y-5 text-xs text-slate-700">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#0D7A51]">
                HarvestLink · PS 26132 Digital Mandi Trade Note
              </p>
              <h4 className="text-xl font-extrabold text-slate-900 mt-1">
                Order #{order.id} · {order.crop}
              </h4>
              <p className="text-slate-500 mt-0.5">Confirmed: {createdDate}</p>
            </div>
            <div className="text-right space-y-1">
              <span className="inline-block rounded-full bg-slate-100 px-2.5 py-0.5 font-bold uppercase text-[10px] text-slate-700">
                Status: {order.status}
              </span>
              <p className="font-bold text-slate-900">
                Payment: <span className={order.paymentStatus === 'paid' ? 'text-[#0D7A51]' : 'text-amber-700'}>{order.paymentStatus.toUpperCase()}</span>
              </p>
              <p className="font-bold text-slate-900">
                Delivery: <span className="text-purple-700">{order.deliveryStatus.toUpperCase()}</span>
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Seller / Producer</p>
              <p className="text-sm font-extrabold text-slate-900 mt-1">{order.farmerName}</p>
              {(order.fpoName || order.farmerOrg) && (
                <p className="text-slate-600 mt-0.5">{order.fpoName || order.farmerOrg}</p>
              )}
              {order.farmerCredentialId && (
                <p className="font-mono text-[11px] text-emerald-800 mt-1">ID: {order.farmerCredentialId}</p>
              )}
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Verified Buyer / Processor</p>
              <p className="text-sm font-extrabold text-slate-900 mt-1">{order.buyerName}</p>
              {order.buyerOrg && <p className="text-slate-600 mt-0.5">{order.buyerOrg}</p>}
              {order.buyerCredentialId && (
                <p className="font-mono text-[11px] text-blue-800 mt-1">License/GSTIN: {order.buyerCredentialId}</p>
              )}
            </div>
          </div>

          {/* Line Items Table */}
          <div className="rounded-xl border border-slate-200 overflow-hidden">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-100 text-[11px] uppercase text-slate-600">
                  <th className="py-2.5 px-3">Commodity</th>
                  <th className="py-2.5 px-3">Grade</th>
                  <th className="py-2.5 px-3 text-right">Qty (kg)</th>
                  <th className="py-2.5 px-3 text-right">Rate</th>
                  <th className="py-2.5 px-3 text-right">Settlement Total</th>
                </tr>
              </thead>
              <tbody>
                <tr className="border-t border-slate-200 tabular-nums">
                  <td className="py-3 px-3 font-bold text-slate-900">{order.crop}</td>
                  <td className="py-3 px-3">{order.cropGrade || 'Standard'}</td>
                  <td className="py-3 px-3 text-right font-semibold">{Number(order.quantity).toLocaleString('en-IN')} kg</td>
                  <td className="py-3 px-3 text-right">{formatInr(order.unitPrice)}/kg</td>
                  <td className="py-3 px-3 text-right font-extrabold text-sm text-[#0D7A51]">{formatInr(order.totalAmount)}</td>
                </tr>
              </tbody>
            </table>
          </div>

          {/* Logistics & GPS Snapshot */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-1">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Dispatch &amp; Transport Manifest</p>
            <div className="flex flex-wrap justify-between gap-2 tabular-nums">
              <span>
                Vehicle: <strong className="font-mono">{order.vehicleNumber || 'Pending Assignment'}</strong>
                {order.driverName ? ` · Driver: ${order.driverName}${order.driverPhone ? ` (${order.driverPhone})` : ''}` : ''}
              </span>
              <span>
                {order.routeDistanceKm ? `Route: ${order.routeDistanceKm} km` : ''}
                {order.estimatedCost ? ` · Est. Freight: ${formatInr(order.estimatedCost)}` : ''}
                {order.remainingKm !== null && order.remainingKm !== undefined ? ` · Remaining GPS: ${order.remainingKm} km` : ''}
              </span>
            </div>
          </div>

          <p className="text-[10px] text-slate-400 border-t border-slate-100 pt-3">
            Note: Generated as an operational digital trade record on HarvestLink. Payment status reflects recorded settlement confirmations (no live payment gateway attached).
          </p>
        </div>
      </div>
    </div>
  );
}
