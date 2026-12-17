import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Button } from 'antd';
import axios from 'axios';
import { Outlet, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ErrorState, LoadingState } from '../design-system';
import { useCatalog } from '../components/catalog';
import { getProject } from '../api/client';
import type { ProjectWorkspace } from '../types';
import { useAppShell } from './ShellContext';
import type { ProjectShellOutletContext } from './ProjectShellContext';

type ProjectLoadIssue = {
  kind: 'noAccess' | 'notFound' | 'loadFailed' | 'rateLimited';
  retry?: { at: number; automatic: boolean };
};

function retryDelayMs(value: unknown) {
  const header = typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
  const delay = /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - Date.now();
  return Number.isFinite(delay) ? Math.max(0, delay) : 5000;
}

function withoutChecks(project: ProjectWorkspace, removed: ReadonlySet<string>): ProjectWorkspace {
  if (!removed.size) return project;
  const tests = project.tests.filter((test) => !removed.has(test.id));
  if (tests.length === project.tests.length) return project;
  return { ...project, tests, summary: { ...project.summary, checksCount: tests.length } };
}

function withCheckOrder(project: ProjectWorkspace, checkIds?: string[]): ProjectWorkspace {
  if (!checkIds) return project;
  const positions = new Map(checkIds.map((id, index) => [id, index]));
  const tests = [...project.tests].sort((a, b) =>
    (positions.get(a.id) ?? checkIds.length) - (positions.get(b.id) ?? checkIds.length)
  );
  return { ...project, tests };
}

export default function ProjectShell() {
  const { projectId } = useParams<{ projectId: string }>();
  return projectId ? <ProjectWorkspaceShell key={projectId} projectId={projectId} /> : null;
}

function ProjectWorkspaceShell({ projectId }: { projectId: string }) {
  const { t } = useTranslation();
  const { setProject: setShellProject } = useAppShell();
  const catalog = useCatalog(projectId);
  const [project, setProject] = useState<ProjectWorkspace | null>(null);
  const [loading, setLoading] = useState(true);
  const [issue, setIssue] = useState<ProjectLoadIssue | null>(null);
  const projectLoadRef = useRef<{
    promise: Promise<void>;
    removedChecks: Set<string>;
    orderedCheckIds?: string[];
  } | null>(null);
  const retryAtRef = useRef(0);

  const loadProject = useCallback((retryAutomatically = true) => {
    if (projectLoadRef.current) return projectLoadRef.current.promise;
    if (retryAtRef.current > Date.now()) return Promise.resolve();

    setLoading(true);
    setIssue(null);
    const removedChecks = new Set<string>();
    const promise = getProject(projectId, true)
      .then((nextProject) => setProject(withCheckOrder(
        withoutChecks(nextProject, removedChecks),
        projectLoadRef.current?.orderedCheckIds
      )))
      .catch((error: unknown) => {
        const response = axios.isAxiosError(error) ? error.response : undefined;
        const status = response?.status;
        if (status === 429) {
          const at = Date.now() + retryDelayMs(response?.headers['retry-after']);
          retryAtRef.current = at;
          setIssue({ kind: 'rateLimited', retry: { at, automatic: retryAutomatically } });
          return;
        }

        const denied = status === 401 || status === 403;
        if (denied || status === 404) setProject(null);
        setIssue({ kind: denied ? 'noAccess' : status === 404 ? 'notFound' : 'loadFailed' });
      })
      .finally(() => {
        projectLoadRef.current = null;
        setLoading(false);
      });

    projectLoadRef.current = { promise, removedChecks };
    return promise;
  }, [projectId]);

  useEffect(() => {
    void loadProject();
  }, [loadProject]);

  const retry = issue?.retry;
  useEffect(() => {
    if (!retry) return;
    const timer = window.setTimeout(() => {
      if (retryAtRef.current !== retry.at) return;
      retryAtRef.current = 0;
      if (retry.automatic) void loadProject(false);
      else setIssue({ kind: 'rateLimited' });
    }, Math.max(0, retry.at - Date.now()));
    return () => window.clearTimeout(timer);
  }, [retry, loadProject]);

  const projectName = project?.name;
  const projectRole = project?.currentUserRole;
  useEffect(() => {
    if (projectName === undefined) return;
    setShellProject({ id: projectId, name: projectName, role: projectRole });
    return () => {
      setShellProject((current) => (current?.id === projectId ? null : current));
    };
  }, [projectId, projectName, projectRole, setShellProject]);

  const onRetry = retry ? undefined : () => void loadProject();
  const description = retry?.automatic
    ? t('projectShell.rateLimitedRetry', { seconds: Math.max(0, Math.ceil((retry.at - Date.now()) / 1000)) })
    : issue && t(`projectShell.${issue.kind}`);

  if (!project) {
    if (loading) return <LoadingState label={t('common.loadingProjectWorkspace')} rows={5} />;
    return (
      <ErrorState
        title={t('common.projectUnavailable')}
        description={description}
        retryLabel={t('common.tryAgain')}
        onRetry={onRetry}
      />
    );
  }

  const outletContext: ProjectShellOutletContext = {
    project, catalog,
    reloadProject: loadProject,
    removeChecks: (testIds) => {
      const removed = new Set(testIds);
      for (const id of removed) projectLoadRef.current?.removedChecks.add(id);
      setProject((current) => current ? withoutChecks(current, removed) : current);
    },
    applyCheckOrder: (checkIds) => {
      if (projectLoadRef.current) projectLoadRef.current.orderedCheckIds = checkIds;
      setProject((current) => current ? withCheckOrder(current, checkIds) : current);
    }
  };

  return (
    <>
      {issue && (
        <Alert
          type="warning"
          showIcon
          message={description}
          action={onRetry && <Button size="small" onClick={onRetry}>{t('common.tryAgain')}</Button>}
          style={{ margin: '16px 16px 0' }}
        />
      )}
      <Suspense fallback={<LoadingState label={t('common.loadingProjectWorkspace')} rows={5} />}>
        <Outlet key={project.currentUserRole} context={outletContext} />
      </Suspense>
    </>
  );
}
