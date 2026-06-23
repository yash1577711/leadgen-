import React, { Suspense, lazy } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import ProtectedRoute from './ProtectedRoute.jsx';
import LoadingSpinner from '../components/common/LoadingSpinner.jsx';
import { usePermission } from '../hooks/usePermission.js';

// Public pages
const LoginPage    = lazy(() => import('../pages/auth/LoginPage.jsx'));
const RegisterPage = lazy(() => import('../pages/auth/RegisterPage.jsx'));

// Protected pages
const DashboardPage       = lazy(() => import('../pages/DashboardPage.jsx'));
const LeadsPage           = lazy(() => import('../pages/LeadsPage.jsx'));
const GoodLeadsPage       = lazy(() => import('../pages/GoodLeadsPage.jsx'));
const NotInterestedPage   = lazy(() => import('../pages/NotInterestedPage.jsx'));
const ProcessingLeadsPage = lazy(() => import('../pages/ProcessingLeadsPage.jsx'));
const ScraperPage         = lazy(() => import('../pages/ScraperPage.jsx'));
const OutreachPage        = lazy(() => import('../pages/OutreachPage.jsx'));
const CampaignsPage       = lazy(() => import('../pages/CampaignsPage.jsx'));
const AnalyticsPage       = lazy(() => import('../pages/AnalyticsPage.jsx'));
const SettingsPage        = lazy(() => import('../pages/SettingsPage.jsx'));
const WhatsAppPage        = lazy(() => import('../pages/WhatsAppPage.jsx'));

function AccessDenied() {
  return (
    <div className="flex flex-col items-center justify-center min-h-[60vh] text-gray-400">
      <div className="w-16 h-16 rounded-full bg-red-50 flex items-center justify-center mb-4">
        <svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 24 24" fill="none"
          stroke="currentColor" strokeWidth="2" className="text-red-400">
          <circle cx="12" cy="12" r="10"/><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/>
        </svg>
      </div>
      <p className="text-base font-semibold text-gray-600">Access Denied</p>
      <p className="text-sm mt-1">You don&apos;t have permission to view this page.</p>
      <p className="text-xs mt-2 text-gray-400">Contact your admin to request access.</p>
    </div>
  );
}

function Gate({ permission, children }) {
  const { can } = usePermission();
  return can(permission) ? children : <AccessDenied />;
}

function AppRouter() {
  return (
    <Suspense
      fallback={
        <div className="flex items-center justify-center min-h-screen bg-gray-50">
          <LoadingSpinner size="lg" />
        </div>
      }
    >
      <Routes>
        {/* Root redirect */}
        <Route path="/" element={<Navigate to="/dashboard" replace />} />

        {/* Public routes */}
        <Route path="/login"    element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />

        {/* Single ProtectedRoute keeps PageLayout mounted across all nav */}
        <Route element={<ProtectedRoute />}>
          <Route path="/dashboard"            element={<Gate permission="dashboard"><DashboardPage /></Gate>} />
          <Route path="/leads"                element={<Gate permission="leads"><LeadsPage /></Gate>} />
          <Route path="/leads/good"           element={<Gate permission="leads"><GoodLeadsPage /></Gate>} />
          <Route path="/leads/not-interested" element={<Gate permission="leads"><NotInterestedPage /></Gate>} />
          <Route path="/leads/processing"     element={<Gate permission="leads"><ProcessingLeadsPage /></Gate>} />
          <Route path="/scraper"              element={<Gate permission="scraper"><ScraperPage /></Gate>} />
          <Route path="/outreach"             element={<Gate permission="outreach"><OutreachPage /></Gate>} />
          <Route path="/campaigns"            element={<Gate permission="campaigns"><CampaignsPage /></Gate>} />
          <Route path="/analytics"            element={<Gate permission="analytics"><AnalyticsPage /></Gate>} />
          <Route path="/settings"             element={<Gate permission="settings"><SettingsPage /></Gate>} />
          <Route path="/whatsapp"             element={<Gate permission="whatsapp"><WhatsAppPage /></Gate>} />
        </Route>

        {/* Catch-all */}
        <Route path="*" element={<Navigate to="/dashboard" replace />} />
      </Routes>
    </Suspense>
  );
}

export default AppRouter;
