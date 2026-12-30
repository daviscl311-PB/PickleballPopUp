import { useState } from 'react';
import { Outlet, NavLink, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { Video, Radio, Calendar, CalendarCheck, CalendarDays, Trophy, ChartNoAxesCombined, ClipboardList, Settings as SettingsIcon, MessageSquare, Menu, X, LogOut } from 'lucide-react';

const baseNavItems = [
  { to: '/gameday', label: 'Gameday', icon: Radio },
  { to: '/barn-vision', label: 'BARn Vision', icon: Video },
  { to: '/events', label: 'Events', icon: Calendar },
  { to: '/schedule', label: 'Schedule', icon: CalendarCheck },
  { to: '/calendar', label: 'Calendar', icon: CalendarDays },
  { to: '/leaderboard', label: 'Leaderboard', icon: Trophy },
  { to: '/history', label: 'Results', icon: ClipboardList },
  { to: '/player-analytics', label: 'BARnalytics', icon: ChartNoAxesCombined },
  { to: '/settings', label: 'Settings', icon: SettingsIcon },
];

export default function Layout() {
  const { username, isAdmin, logout } = useAuth();
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = useState(false);

  const navItems = isAdmin ? [...baseNavItems, { to: '/admin', label: 'Admin', icon: MessageSquare }] : baseNavItems;
  const handleLogout = () => { logout(); navigate('/login'); };
  const initials = username ? username.slice(0, 2).toUpperCase() : '?';

  return (
    <div style={{ display: 'flex', minHeight: '100vh' }}>
      {/* Mobile top bar */}
      <div style={{
        display: 'none',
        position: 'fixed', top: 0, left: 0, right: 0, zIndex: 200,
        background: 'var(--charcoal)', padding: '12px 16px',
        alignItems: 'center', justifyContent: 'space-between',
      }} className="mobile-bar">
        <div style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: 'clamp(14px,4.4vw,20px)', color: 'white' }}>BARNBOY GROUP</div>
        <NavLink to="/gameday" onClick={()=>setMenuOpen(false)} style={{display:'flex',alignItems:'center',gap:5,color:'#bef36d',fontWeight:700,fontSize:14,minHeight:44,margin:'-10px 0'}}><Radio size={17}/> Gameday</NavLink>
        <button onClick={() => setMenuOpen(!menuOpen)} aria-label={menuOpen ? 'Close menu' : 'Open menu'} aria-expanded={menuOpen} style={{ color: 'white', background: 'none', border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', width: 44, height: 44, margin: '-10px -10px -10px 0' }}>
          {menuOpen ? <X size={22} /> : <Menu size={22} />}
        </button>
      </div>

      {/* Mobile dropdown menu */}
      {menuOpen && (
        <div style={{
          position: 'fixed', top: 52, maxHeight: 'calc(100dvh - 52px)', overflowY:'auto', left: 0, right: 0, zIndex: 199,
          background: 'var(--charcoal)', padding: '8px 12px 16px',
        }} className="mobile-menu">
          <nav aria-label="Main">
          {navItems.map(({ to, label, icon: Icon }) => (
            <NavLink key={to} to={to} onClick={() => setMenuOpen(false)} style={({ isActive }) => ({
              display: 'flex', alignItems: 'center', gap: 10, padding: '12px 12px',
              borderRadius: 'var(--radius-md)', marginBottom: 2, fontSize: 15, fontWeight: 500,
              color: isActive ? 'var(--white)' : 'rgba(255,255,255,0.6)',
              background: isActive ? 'rgba(255,255,255,0.1)' : 'transparent',
              textDecoration: 'none',
            })}>
              <Icon size={16} aria-hidden="true" />{label}
            </NavLink>
          ))}
          </nav>
          <div style={{ borderTop: '1px solid rgba(255,255,255,0.1)', marginTop: 8, paddingTop: 12, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span style={{ fontSize: 13, color: 'rgba(255,255,255,0.6)' }}>{username}</span>
            <button onClick={handleLogout} style={{ color: 'rgba(255,255,255,0.75)', background: 'none', border: 'none', fontSize: 14, cursor: 'pointer', minHeight: 44, padding: '0 8px' }}>Sign out</button>
          </div>
        </div>
      )}

      {/* Desktop sidebar */}
      <aside className="desktop-sidebar" style={{
        width: 220, overflowY:'auto', background: 'var(--charcoal)', display: 'flex',
        flexDirection: 'column', padding: '24px 0', position: 'fixed',
        top: 0, left: 0, bottom: 0, zIndex: 100,
      }}>
        <div className="court-accent" style={{ padding: '0 20px 24px', borderBottom: '1px solid rgba(255,255,255,0.08)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div>
              <div style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: 19, color: 'var(--white)', letterSpacing: 0.5 }}>BARNBOY GROUP</div>
              <div style={{ fontSize: 10, color: 'rgba(255,255,255,0.4)', letterSpacing: 1, marginTop: 2 }}>SCOREBOOK</div>
            </div>
          </div>
        </div>

        <nav aria-label="Main" style={{ flex: 1, padding: '14px 10px' }}>
          {navItems.map(({ to, label, icon: Icon }) => (
            <NavLink key={to} to={to} style={({ isActive }) => ({
              display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px',
              borderRadius: 'var(--radius-md)', marginBottom: 2, fontSize: 14, fontWeight: 500,
              color: isActive ? 'var(--white)' : 'rgba(255,255,255,0.5)',
              background: isActive ? 'rgba(255,255,255,0.1)' : 'transparent', transition: 'all 0.15s',
              textDecoration: 'none',
            })}>
              <Icon size={15} aria-hidden="true" />{label}
            </NavLink>
          ))}
        </nav>

        <div style={{ padding: '14px 16px', borderTop: '1px solid rgba(255,255,255,0.08)', display: 'flex', alignItems: 'center', gap: 10 }}>
          <div className="avatar" style={{ background: 'var(--green)', color: 'var(--white)', flexShrink: 0, width: 32, height: 32, fontSize: 12 }}>{initials}</div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--white)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{username}</div>
          </div>
          <button onClick={handleLogout} title="Sign out" aria-label="Sign out" style={{ color: 'rgba(255,255,255,0.6)', padding: 8, background: 'none', border: 'none', cursor: 'pointer', display: 'flex' }}><LogOut size={16} /></button>
        </div>
      </aside>

      <main className="main-content" style={{ marginLeft: 220, flex: 1, padding: '32px 36px' }}>
        <Outlet />
      </main>
    </div>
  );
}