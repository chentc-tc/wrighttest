import { useCallback, useEffect, useState } from 'react';
import { Card, Grid, Table, Typography } from 'antd';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { getRunHistory } from '../api/client';
import { EmptyState, ErrorState, LoadingState } from '../design-system';
import type { DashboardRecentRun, RunsResponse } from '../types';
import RunResultButton from './RunResultButton';
import RunStatusBadge from './RunStatusBadge';

const PAGE_SIZE = 20;

export default function ProjectRunHistory({ projectId }: { projectId: string }) {
  const { t, i18n } = useTranslation();
  const { md: showTimeColumn } = Grid.useBreakpoint();
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedPage = Number(searchParams.get('page'));
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1;
  const [history, setHistory] = useState<RunsResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  const goToPage = useCallback((nextPage: number, replace = false) => {
    setSearchParams((previous) => {
      const next = new URLSearchParams(previous);
      if (nextPage === 1) next.delete('page');
      else next.set('page', String(nextPage));
      return next;
    }, { replace });
  }, [setSearchParams]);

  useEffect(() => {
    const controller = new AbortController();
    setFailed(false);
    setHistory(null);
    void getRunHistory({ projectId, days: 0, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE }, controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return;
        const lastPage = Math.max(1, Math.ceil(data.total / PAGE_SIZE));
        if (page > lastPage) goToPage(lastPage, true);
        else setHistory(data);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [projectId, page, attempt, goToPage]);

  const startTime = (run: DashboardRecentRun) => (
    <time dateTime={run.startedAt}>{new Date(run.startedAt).toLocaleString(i18n.resolvedLanguage)}</time>
  );

  return (
    <Card title={t('project.recentResults')}>
      {failed ? (
        <ErrorState title={t('runs.latestRunsError')} retryLabel={t('common.tryAgain')} onRetry={() => setAttempt((n) => n + 1)} />
      ) : !history ? (
        <LoadingState label={t('runs.loading')} />
      ) : history.total === 0 ? (
        <EmptyState title={t('project.noRunsYet')} description={t('project.runHistoryEmpty')} />
      ) : (
        <Table<DashboardRecentRun>
          rowKey="runId"
          dataSource={history.runs}
          tableLayout="auto"
          size="small"
          scroll={showTimeColumn ? { x: 680 } : undefined}
          pagination={{
            current: page, pageSize: PAGE_SIZE, total: history.total,
            hideOnSinglePage: true, showSizeChanger: false, onChange: (next) => goToPage(next)
          }}
          columns={[
            {
              title: t('common.check'),
              render: (_, run) => (
                <div style={{ overflowWrap: 'anywhere' }}>
                  <Link to={`/tests/${run.testId}/edit`}>{run.checkName}</Link>
                  {!showTimeColumn && <div><Typography.Text type="secondary">{startTime(run)}</Typography.Text></div>}
                </div>
              )
            },
            {
              title: t('common.started'),
              width: 180,
              responsive: ['md'],
              render: (_, run) => startTime(run)
            },
            {
              title: t('common.status'),
              width: 84,
              render: (_, run) => <RunStatusBadge status={run.status} />
            },
            {
              title: t('common.duration'),
              width: 94,
              responsive: ['md'],
              render: (_, run) => run.durationMs === null ? '—' : `${(run.durationMs / 1000).toFixed(2)}s`
            },
            {
              title: t('runs.result'),
              width: 90,
              fixed: showTimeColumn ? 'right' : undefined,
              render: (_, run) => <RunResultButton runId={run.runId} />
            }
          ]}
        />
      )}
    </Card>
  );
}
