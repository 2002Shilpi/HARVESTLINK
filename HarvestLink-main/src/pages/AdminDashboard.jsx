import DashboardShell from '../components/DashboardShell';
import LogisticsPane from '../components/LogisticsPane';
import MarketWorkflowPanel from '../components/MarketWorkflowPanel';

export default function AdminDashboard() {
  return (
    <DashboardShell>
      <LogisticsPane />
      <MarketWorkflowPanel />
    </DashboardShell>
  );
}
