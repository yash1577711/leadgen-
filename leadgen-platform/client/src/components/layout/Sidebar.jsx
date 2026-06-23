import React, { useState } from 'react';
import PropTypes from 'prop-types';
import { NavLink, useLocation } from 'react-router-dom';
import {
  LayoutDashboard, Users, UserCheck, UserX, Clock,
  Search, Send, Mail, BarChart2, Settings,
  ChevronLeft, ChevronRight, ChevronDown, Zap, MessageSquare,
} from 'lucide-react';
import { usePermission } from '../../hooks/usePermission.js';

const NAV = [
  { label: 'Dashboard', path: '/dashboard', icon: LayoutDashboard, permission: 'dashboard' },
  {
    label: 'Leads',
    path: '/leads',
    icon: Users,
    permission: 'leads',
    children: [
      { label: 'All Leads',      path: '/leads',               icon: Users },
      { label: 'Good Leads',     path: '/leads/good',          icon: UserCheck },
      { label: 'Not Interested', path: '/leads/not-interested', icon: UserX },
      { label: 'Processing',     path: '/leads/processing',    icon: Clock },
    ],
  },
  { label: 'Scraper',    path: '/scraper',    icon: Search,        permission: 'scraper' },
  { label: 'Outreach',   path: '/outreach',   icon: Send,          permission: 'outreach' },
  { label: 'Campaigns',  path: '/campaigns',  icon: Mail,          permission: 'campaigns' },
  { label: 'Analytics',  path: '/analytics',  icon: BarChart2,     permission: 'analytics' },
  { label: 'WhatsApp',   path: '/whatsapp',   icon: MessageSquare, permission: 'whatsapp' },
  { label: 'Settings',   path: '/settings',   icon: Settings,      permission: 'settings' },
];

function NavItem({ item, collapsed }) {
  const location = useLocation();
  const isChildActive = item.children
    ? item.children.some((c) => location.pathname === c.path || location.pathname.startsWith(c.path + '/'))
    : false;
  const [open, setOpen] = useState(() => isChildActive);

  if (item.children) {
    return (
      <div>
        <button
          onClick={() => setOpen((p) => !p)}
          title={collapsed ? item.label : undefined}
          className={[
            'w-full flex items-center gap-3 px-3 py-2 rounded-lg text-[0.8125rem] font-medium transition-colors',
            isChildActive
              ? 'bg-white/10 text-white'
              : 'text-gray-400 hover:bg-white/5 hover:text-gray-200',
          ].join(' ')}
        >
          <item.icon size={16} className="shrink-0" />
          {!collapsed && (
            <>
              <span className="flex-1 text-left">{item.label}</span>
              <ChevronDown
                size={13}
                className={['transition-transform duration-200', open ? 'rotate-0' : '-rotate-90'].join(' ')}
              />
            </>
          )}
        </button>

        {!collapsed && open && (
          <div className="ml-3 mt-0.5 pl-3 border-l border-white/10 space-y-0.5">
            {item.children.map((child) => (
              <NavLink
                key={child.path}
                to={child.path}
                end={child.path === '/leads'}
                className={({ isActive }) =>
                  [
                    'flex items-center gap-2.5 px-3 py-1.5 rounded-lg text-[0.8rem] transition-colors',
                    isActive
                      ? 'bg-blue-600 text-white font-medium'
                      : 'text-gray-400 hover:bg-white/5 hover:text-gray-200',
                  ].join(' ')
                }
              >
                <child.icon size={14} className="shrink-0" />
                <span>{child.label}</span>
              </NavLink>
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <NavLink
      to={item.path}
      title={collapsed ? item.label : undefined}
      className={({ isActive }) =>
        [
          'flex items-center gap-3 px-3 py-2 rounded-lg text-[0.8125rem] font-medium transition-colors',
          isActive
            ? 'bg-blue-600 text-white'
            : 'text-gray-400 hover:bg-white/5 hover:text-gray-200',
        ].join(' ')
      }
    >
      <item.icon size={16} className="shrink-0" />
      {!collapsed && <span>{item.label}</span>}
    </NavLink>
  );
}

NavItem.propTypes = {
  item: PropTypes.shape({
    label: PropTypes.string.isRequired,
    path: PropTypes.string.isRequired,
    icon: PropTypes.elementType.isRequired,
    children: PropTypes.array,
  }).isRequired,
  collapsed: PropTypes.bool.isRequired,
};

function Sidebar({ mobileOpen = false, onMobileClose = () => {} }) {
  const [collapsed, setCollapsed] = useState(false);
  const { can, isAdmin } = usePermission();

  const visibleNav = NAV.filter((item) => {
    // Admins see everything; sub-admins only see permitted items
    if (isAdmin) return true;
    return can(item.permission);
  });

  return (
    <>
      {mobileOpen && (
        <div className="fixed inset-0 z-20 bg-black/50 md:hidden" onClick={onMobileClose} />
      )}

      <aside
        className={[
          'fixed inset-y-0 left-0 z-30 flex flex-col transition-all duration-300 shrink-0',
          'bg-[#0f1117] border-r border-white/5',
          collapsed ? 'w-[60px]' : 'w-[220px]',
          'md:static md:translate-x-0',
          mobileOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0',
        ].join(' ')}
      >
        {/* Logo */}
        <div className={['flex items-center h-[60px] px-4 border-b border-white/5 shrink-0', collapsed ? 'justify-center' : 'gap-2.5'].join(' ')}>
          <div className="flex items-center justify-center w-7 h-7 rounded-lg bg-blue-600 shrink-0">
            <Zap size={14} className="text-white" />
          </div>
          {!collapsed && (
            <div>
              <p className="text-[0.875rem] font-bold text-white leading-none">LeadGen</p>
              <p className="text-[0.65rem] text-gray-500 mt-0.5">Pro Platform</p>
            </div>
          )}
        </div>

        {/* Nav */}
        <nav className="flex-1 overflow-y-auto px-2.5 py-4 space-y-0.5">
          {visibleNav.map((item) => (
            <NavItem key={item.path} item={item} collapsed={collapsed} />
          ))}
        </nav>

        {/* Version */}
        {!collapsed && (
          <div className="px-4 pb-3 pt-2 border-t border-white/5">
            <p className="text-[0.65rem] text-gray-600">v1.0.0</p>
          </div>
        )}

        {/* Collapse toggle */}
        <button
          onClick={() => setCollapsed((p) => !p)}
          className="hidden md:flex items-center justify-center h-9 border-t border-white/5 text-gray-600 hover:text-gray-300 hover:bg-white/5 transition-colors"
        >
          {collapsed ? <ChevronRight size={14} /> : <ChevronLeft size={14} />}
        </button>
      </aside>
    </>
  );
}

Sidebar.propTypes = {
  mobileOpen: PropTypes.bool,
  onMobileClose: PropTypes.func,
};


export default Sidebar;
