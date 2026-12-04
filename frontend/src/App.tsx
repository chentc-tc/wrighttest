import { BrowserRouter, Navigate, Route, Routes, useLocation, useParams } from 'react-router-dom';
import { lazy, Suspense, useEffect, type ReactNode } from 'react';
import { ConfigProvider, Spin } from 'antd';
import enUS from 'antd/locale/en_US';
import ruRU from 'antd/locale/ru_RU';
import zhCN from 'antd/locale/zh_CN';
import { useTranslation } from 'react-i18next';
import { ErrorState } from './design-system';
import { useAppearance } from './design-system/appearance';
import { AuthProvider, useAuth } from './context/AuthContext';
import AppShell from './shell/AppShell';
import ProjectShell from './shell/ProjectShell';
import { loadInstanceLocale } from './localization/i18n';

const LoginPage = lazy(() => import('./pages/LoginPage'));
const DashboardPage = lazy(() => import('./pages/DashboardPage'));
const ProjectsPage = lazy(() => import('./pages/ProjectsPage'));
const ProjectPage = lazy(() => import('./pages/ProjectPage'));
const RunsPage = lazy(() => import('./pages/RunsPage'));
const ScheduleHistoryPage = lazy(() => import('./pages/ScheduleHistoryPage'));
const SuitesPage = lazy(() => import('./pages/SuitesPage'));
const TestEditorPage = lazy(() => import('./pages/TestEditorPage'));
const RunResultPage = lazy(() => import('./pages/RunResultPage'));
const RunArtifactPage = lazy(() => import('./pages/RunArtifactPage'));
const RunBatchResultPage = lazy(() => import('./pages/RunBatchResultPage'));
const NotFoundPage = lazy(() => import('./shell/NotFoundPage'));
const InstanceLanguagePage = lazy(() => import('./pages/InstanceLanguagePage'));
const ConnectionsPage = lazy(() => import('./pages/ConnectionsPage'));
const RequestHeadersPage = lazy(() => import('./pages/RequestHeadersPage'));
const ProjectVariablesPage = lazy(() => import('./pages/ProjectVariablesPage'));
const SuiteRunResultPage = lazy(() => import('./pages/SuiteRunResultPage'));

function ProtectedRoute({ children }: { children: ReactNode }) {
  const { token, ready } = useAuth();
  const location = useLocation();

  if (!ready) return null;
  if (!token) return <Navigate to="/login" replace state={{ artifactReturn: location.pathname }} />;
  return <>{children}</>;
}

function LegacyNotificationsRedirect() {
  const { projectId } = useParams<{ projectId: string }>();
  return <Navigate to={`/projects/${projectId}/alerts`} replace />;
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <LocalizedRoutes />
      </BrowserRouter>
    </AuthProvider>
  );
}

function ThemedContent({ children }: { children: ReactNode }) {
  const { theme } = useAppearance();
  return <ConfigProvider theme={theme}>{children}</ConfigProvider>;
}

// Static messages and confirmation dialogs render outside the route tree.
ConfigProvider.config({ holderRender: children => <ThemedContent>{children}</ThemedContent> });

function LocalizedRoutes() {
  const { theme } = useAppearance();
  const { i18n } = useTranslation();
  const language = i18n.language?.toLowerCase().split('-')[0];
  const antLocale = language === 'zh' ? zhCN : language === 'ru' ? ruRU : enUS;

  useEffect(() => {
    let loaded = false;
    const refreshLocale = () => {
      if (!loaded) void loadInstanceLocale().then(() => { loaded = true; }, () => undefined);
    };
    refreshLocale();
    window.addEventListener('online', refreshLocale);
    window.addEventListener('focus', refreshLocale);
    return () => {
      window.removeEventListener('online', refreshLocale);
      window.removeEventListener('focus', refreshLocale);
    };
  }, []);

  return (
    <ConfigProvider theme={theme} locale={antLocale}>
      <SessionRoutes />
    </ConfigProvider>
  );
}

function SessionRoutes() {
  const { t } = useTranslation();
  const { ready, sessionUnavailable, retrySessionValidation } = useAuth();

  if (sessionUnavailable) {
    return (
      <main className="wt-surface-page" style={{ maxWidth: 640, margin: '48px auto', padding: 24 }}>
        <ErrorState title={t('auth.sessionUnavailable')} retryLabel={t('common.tryAgain')} onRetry={retrySessionValidation} />
      </main>
    );
  }
  if (!ready) return <Spin fullscreen />;

  return (
    <Suspense fallback={<Spin fullscreen />}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/runs/:runId/artifacts/:kind/:index?" element={<ProtectedRoute><RunArtifactPage /></ProtectedRoute>} />
        <Route element={<ProtectedRoute><AppShell /></ProtectedRoute>}>
          <Route index element={<Navigate to="/dashboard" replace />} />
          <Route path="dashboard" element={<DashboardPage />} />
          <Route path="runs" element={<RunsPage />} />
          <Route path="projects" element={<ProjectsPage />} />
          <Route path="instance/language" element={<InstanceLanguagePage />} />

          <Route path="projects/:projectId" element={<ProjectShell />}>
            <Route index element={<Navigate to="checks" replace />} />
            <Route path="overview" element={<ProjectPage />} />
            <Route path="checks" element={<ProjectPage />} />
            <Route path="suites" element={<SuitesPage />} />
            <Route path="suite-runs/:suiteRunId" element={<SuiteRunResultPage />} />
            <Route path="runs" element={<ProjectPage />} />
            <Route path="schedules" element={<ProjectPage />} />
            <Route path="environments" element={<ProjectPage />} />
            <Route path="variables" element={<ProjectVariablesPage />} />
            <Route path="request-headers" element={<RequestHeadersPage />} />
            <Route path="authentication" element={<ProjectPage />} />
            <Route path="connections" element={<ConnectionsPage />} />
            <Route path="alerts" element={<ProjectPage />} />
            <Route path="notifications" element={<LegacyNotificationsRedirect />} />
            <Route path="settings" element={<ProjectPage />} />
            <Route path="members" element={<ProjectPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Route>

          <Route path="schedules/:scheduleId/history" element={<ScheduleHistoryPage />} />
          <Route path="projects/:projectId/tests/new" element={<TestEditorPage />} />
          <Route path="tests/:testId/edit" element={<TestEditorPage />} />
          <Route path="runs/:runId" element={<RunResultPage />} />
          <Route path="run-batches/:batchId" element={<RunBatchResultPage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Routes>
    </Suspense>
  );
}
