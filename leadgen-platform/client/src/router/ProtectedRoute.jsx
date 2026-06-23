import React, { useEffect } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import useAuthStore from '../store/authStore.js';
import LoadingSpinner from '../components/common/LoadingSpinner.jsx';
import PageLayout from '../components/layout/PageLayout.jsx';
import { initSocket } from '../lib/socket.js';

function ProtectedRoute() {
  const { isAuthenticated, isLoading, token } = useAuthStore();
  const location = useLocation();

  useEffect(() => {
    if (isAuthenticated && token) {
      initSocket(token);
    }
  }, [isAuthenticated, token]);

  if (isLoading) {
    return (
      <div className="flex items-center justify-center min-h-screen bg-gray-50">
        <LoadingSpinner size="lg" />
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  return (
    <PageLayout>
      <Outlet />
    </PageLayout>
  );
}

export default ProtectedRoute;
