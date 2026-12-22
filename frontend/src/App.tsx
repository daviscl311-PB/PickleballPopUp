import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import Layout from './components/Layout';
import PublicShell from './components/PublicShell';
import Login from './pages/Login';
import Events from './pages/Events';
import EventDetail from './pages/EventDetail';
import Leaderboard from './pages/Leaderboard';
import Results from './pages/Results';
import PlayerAnalytics from './pages/PlayerAnalytics';
import SessionReport from './pages/SessionReport';
import Calendar from './pages/Calendar';
import Settings from './pages/Settings';
import Admin from './pages/Admin';
import Schedule from './pages/Schedule';
import { Privacy, Terms } from './pages/Legal';
import { AuthProvider, useAuth } from './context/AuthContext';

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { username } = useAuth();
  const here = useLocation();
  // Not signed in: go to the login page and come back here afterwards (links in texts point at /schedule).
  if (!username) return <Navigate to={`/login?next=${encodeURIComponent(here.pathname + here.search)}`} replace />;
  return <>{children}</>;
}

// Signed in: the normal app frame. Not signed in: a plain public frame, for pages anyone can read.
function MaybeLayout() {
  const { username } = useAuth();
  return username ? <Layout /> : <PublicShell />;
}

function AppRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/schedule" element={<Schedule />} />
      <Route path="/privacy" element={<Privacy />} />
      <Route path="/terms" element={<Terms />} />
      <Route element={<MaybeLayout />}>
        <Route path="/leaderboard" element={<Leaderboard />} />
        <Route path="/history" element={<Results />} />
        <Route path="/history/:id" element={<SessionReport />} />
      </Route>
      <Route path="/" element={<ProtectedRoute><Layout /></ProtectedRoute>}>
        <Route index element={<Navigate to="/events" replace />} />
        <Route path="player-analytics" element={<PlayerAnalytics />} />
        <Route path="events" element={<Events />} />
        <Route path="events/:id" element={<EventDetail />} />
        <Route path="calendar" element={<Calendar />} />
        <Route path="settings" element={<Settings />} />
        <Route path="admin" element={<Admin />} />
      </Route>
    </Routes>
  );
}

function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <AppRoutes />
      </BrowserRouter>
    </AuthProvider>
  );
}

export default App;
