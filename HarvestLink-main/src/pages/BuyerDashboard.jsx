import DashboardShell from '../components/DashboardShell';
import BuyerPane from '../components/BuyerPane';
import MarketWorkflowPanel from '../components/MarketWorkflowPanel';

export default function BuyerDashboard() {
  return (
    <DashboardShell>
      <BuyerPane />
      <MarketWorkflowPanel />
    </DashboardShell>
  );
}
