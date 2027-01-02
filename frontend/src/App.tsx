import { useEffect } from 'react';
import { useApi } from './hooks/useApi';
import type { Game } from './types';
import { BrowserRouter, Routes, Route, Navigate, Link, useLocation } from 'react-router-dom';
import { TestCourt } from './pages/CourtRemote';
import Layout from './components/Layout';
import BarnVision from './BarnVision';
import CourtSetup from './CourtSetup';
import {canSetUp, setupPath} from './courtStatus';
import {DjiControllerHost} from './DjiController';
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

const venueDay = new Intl.DateTimeFormat('en-CA', {timeZone:'America/Chicago',year:'numeric',month:'2-digit',day:'2-digit'});
const venueTime = new Intl.DateTimeFormat('en-US', {timeZone:'America/Chicago',hour:'numeric',minute:'2-digit'});

function Gameday({home=false}:{home?:boolean}) {
  const {username,isAdmin} = useAuth();
  const {data,error,refetch} = useApi<Game[]>('/api/games?username='+encodeURIComponent(username || ''));
  useEffect(() => {
    if (home) return;
    const refresh = () => { if (!document.hidden) refetch(); };
    const timer = window.setInterval(refresh, 10000);
    document.addEventListener('visibilitychange', refresh);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', refresh); };
  }, [home,refetch]);
  if (error) return <p role="alert">{error} <button className="btn btn-secondary" onClick={refetch}>Retry</button></p>;
  if (!data) return <p role="status">Checking today’s court…</p>;
  const today = venueDay.format(new Date());
  const events = data.map(g => ({
    id:g.gid ?? g.GID, status:g.status ?? g.Status, place:g.location ?? g.Location,
    manage:canSetUp(g,username,isAdmin),
    time:new Date(g.gametime ?? g.GameTime ?? 0), start:new Date(g.startedat ?? g.StartedAt ?? 0),
  })).filter(g => g.id && (venueDay.format(g.time)===today || venueDay.format(g.start)===today))
    .sort((a,b) => +a.time - +b.time);
  const live = events.filter(g => g.status==='in_progress');
  if (live.length===1) return <Navigate replace to={'/events/'+live[0].id}/>;
  const scheduled = events.filter(g => g.status==='scheduled');
  if (!home && !live.length && scheduled.length===1) return <Navigate replace to={'/events/'+scheduled[0].id}/>;
  if (home && !live.length) return <Navigate replace to="/events"/>;
  return <div style={{maxWidth:640,margin:'0 auto'}}>
    <h1 className="page-title">Gameday</h1>
    <p style={{marginBottom:16}}>{live.length ? 'Choose a live court.' : !events.length ? 'No event scheduled for today.' : events.every(g => g.status==='completed') ? 'Play has finished for today.' : 'This page opens the event when play starts.'}</p>
    {(live.length ? live : events).map(g => <div key={g.id} className="card" style={{display:'flex',justifyContent:'space-between',alignItems:'center',flexWrap:'wrap',padding:16,gap:12,marginBottom:12}}>
      <div><strong>{g.place}</strong><p>{venueTime.format(g.time)} CT · {g.status==='in_progress'?'Live':g.status==='completed'?'Finished':'Scheduled'}</p></div>
      <div style={{display:'flex',flexWrap:'wrap',gap:8}}>
        {g.id&&g.manage&&g.status!=='completed'&&<Link to={setupPath(g.id)} className="btn btn-secondary">Court Setup</Link>}
        {g.status==='completed' && <Link to={'/history/'+g.id} className="btn btn-secondary">Results</Link>}
        <Link to={'/events/'+g.id} className="btn btn-primary">{g.status==='in_progress'?'Open live game':'Open event'}</Link>
      </div>
    </div>)}
    <div style={{display:'flex',flexWrap:'wrap',gap:10,marginTop:18}}>
      <Link to="/schedule" className="btn btn-secondary">Schedule</Link>
      <Link to="/events" className="btn btn-secondary">All events</Link>
      {isAdmin&&!events.length&&<Link className="btn btn-secondary" to="/court-setup">Court Setup</Link>}
      {isAdmin && <Link to="/practice" className="btn btn-secondary" style={{background:'#ffda90'}}>Test games</Link>}
    </div>
  </div>;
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
        <Route index element={<Gameday home />} />
        <Route path="practice" element={<TestCourt />} />
        <Route path="gameday" element={<Gameday />} />
        <Route path="court-setup" element={<CourtSetup />} />
        <Route path="barn-vision" element={<BarnVision />} />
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
        <DjiControllerHost />
      </BrowserRouter>
    </AuthProvider>
  );
}

export default App;