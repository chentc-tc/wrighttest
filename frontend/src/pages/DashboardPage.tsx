import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Button, Card, Col, Layout, Row, Select, Space, Table, Tag, Tooltip, Typography } from 'antd';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import AppHeader from '../components/AppHeader';
import AppFooter from '../components/AppFooter';
import UserMenu from '../components/UserMenu';
import RunListItem, { RunErrorSummary } from '../components/RunListItem';
import RunStatusBadge from '../components/RunStatusBadge';
import { EmptyState as DesignEmptyState, ErrorState, StatCard } from '../design-system';
import { getDashboard, runTest, runTestWithEnvironment } from '../api/client';
import { useAppShell } from '../shell/ShellContext';
import type {
  DashboardChartPoint,
  DashboardFlakyCheck,
  DashboardIssue,
  DashboardResponse
} from '../types';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis
} from 'recharts';

const chartTooltip = {
  backgroundColor: 'var(--wt-color-elevated)',
  borderColor: 'var(--wt-color-border)',
  color: 'var(--wt-color-text)'
};

const { Content } = Layout;
const { Title, Text } = Typography;

function formatRelativeTime(value: string, t: TFunction) {
  const diffMs = Date.now() - new Date(value).getTime();
  const abs = Math.max(0, diffMs);
  const minute = 60 * 1000;
  const hour = 60 * minute;
  const day = 24 * hour;

  if (abs < minute) return t('time.justNow');
  if (abs < hour) return t('time.minutesAgo', { count: Math.round(abs / minute) });
  if (abs < day) return t('time.hoursAgo', { count: Math.round(abs / hour) });
  return t('time.daysAgo', { count: Math.round(abs / day) });
}

function formatDuration(ms: number | null | undefined, locale: string) {
  if (ms === null || ms === undefined) return '—';
  const digits = ms >= 10000 ? 1 : 2;
  return `${new Intl.NumberFormat(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(ms / 1000)}s`;
}

function formatShortDate(value: string, locale: string) {
  return new Date(value).toLocaleString(locale, {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function EmptyState({ title, description, actions }: { title: string; description: string; actions?: ReactNode }) {
  return (
    <DesignEmptyState
      className="wt-empty-state--contained"
      title={title}
      description={description}
      action={actions}
    />
  );
}

export default function DashboardPage() {
  const navigate = useNavigate();
  const { projects } = useAppShell();
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage ?? 'en';
  const [days, setDays] = useState(30);
  const [projectId, setProjectId] = useState<string | undefined>(undefined);
  const [reloadTick, setReloadTick] = useState(0);
  const [data, setData] = useState<DashboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [rerunning, setRerunning] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    void getDashboard(days, projectId, controller.signal)
      .then(
        (dashboard) => { if (!controller.signal.aborted) setData(dashboard); },
        () => { if (!controller.signal.aborted) setData(null); }
      )
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [days, projectId, reloadTick]);

  const projectOptions = useMemo(
    () => [
      { value: 'all', label: t('common.allProjects') },
      ...projects.map((project) => ({ value: project.id, label: project.name }))
    ],
    [projects, t]
  );

  const handleOpenRun = (runId: string) => navigate(`/runs/${runId}`);
  const handleOpenCheck = (testId: string) => navigate(`/tests/${testId}/edit`);
  const handleOpenRuns = () => navigate('/runs');

  const handleRerun = async (row: DashboardIssue) => {
    setRerunning(row.testId);
    try {
      const result = row.environmentId
        ? await runTestWithEnvironment(row.testId, row.environmentId)
        : await runTest(row.testId);
      navigate(`/runs/${result.testRunId}`);
    } finally {
      setRerunning(null);
    }
  };

  const activeIssues = data?.activeIssues ?? [];
  const activeFailures = activeIssues.filter((issue) => issue.latestRunStatus === 'FAILED');
  const flakyChecks = data?.flakyChecks ?? [];
  const recentRuns = (data?.recentRuns ?? []).slice(0, 5);
  const chart = data?.chart ?? [];
  const hasRuns = (data?.summary.total ?? 0) > 0;
  const recentRunsMissing = hasRuns && recentRuns.length === 0;
  const visibleIssues = activeIssues.slice(0, 4);
  const hasMoreIssues = activeIssues.length > visibleIssues.length;

  return (
    <Layout style={{ minHeight: '100vh', background: 'var(--wt-color-background)' }}>
      <AppHeader actions={[<UserMenu key="menu" />]} />
      <Content className="wt-surface-page" style={{ padding: 32, maxWidth: 1440, width: '100%', margin: '0 auto' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'flex-start', gap: 24, marginBottom: 24 }}>
          <div>
            <Title level={2} style={{ margin: 0 }}>{t('dashboard.title')}</Title>
            <Text type="secondary">{t('dashboard.description')}</Text>
          </div>
          <Space wrap align="start">
            <Select
              value={projectId ?? 'all'}
              onChange={(value) => setProjectId(value === 'all' ? undefined : value)}
              style={{ width: 220 }}
              options={projectOptions}
            />
            <Select
              value={days}
              onChange={setDays}
              style={{ width: 150 }}
              options={[7, 30, 90].map((value) => ({
                value,
                label: t(value === 7 ? 'common.last7Days' : value === 30 ? 'common.last30Days' : 'common.last90Days')
              }))}
            />
          </Space>
        </div>

        {loading ? (
          <Card style={{ borderRadius: 20 }}>
            <Text type="secondary">{t('dashboard.loading')}</Text>
          </Card>
        ) : !data ? (
          <ErrorState
            title={t('dashboard.loadError')}
            retryLabel={t('common.tryAgain')}
            onRetry={() => setReloadTick((current) => current + 1)}
          />
        ) : (
          <>
            <Row gutter={[16, 16]} style={{ marginBottom: 24 }}>
              <Col xs={24} sm={12} lg={8}>
                <StatCard
                  title={t('dashboard.totalRuns')}
                  value={data.summary.total}
                  description={t('dashboard.selectedPeriod')}
                />
              </Col>
              <Col xs={24} sm={12} lg={8}>
                <StatCard
                  title={t('dashboard.passRate')}
                  value={data.summary.total ? `${data.summary.passRate}%` : '—'}
                  description={data.summary.total ? t('dashboard.passRateDetail', { passed: data.summary.passed, total: data.summary.total, days }) : t('dashboard.noRunsYet')}
                />
              </Col>
              <Col xs={24} sm={12} lg={8}>
                <StatCard
                  title={t('dashboard.activeFailures')}
                  value={data.summary.activeFailures}
                  description={data.summary.activeFailures > 0 ? t('dashboard.latestRunFailed') : hasRuns ? t('dashboard.noActiveFailures') : t('dashboard.notEvaluated')}
                  status={data.summary.activeFailures > 0 ? <Tag color="red">{t('dashboard.actionNeeded')}</Tag> : undefined}
                />
              </Col>
              <Col xs={24} sm={12} lg={8}>
                <StatCard
                  title={t('dashboard.failedRuns')}
                  value={data.summary.failed}
                  description={t('dashboard.failedInPeriod')}
                  status={data.summary.failed > 0 ? <Tag color="red">{t('common.failed')}</Tag> : undefined}
                />
              </Col>
              <Col xs={24} sm={12} lg={8}>
                <StatCard
                  title={t('dashboard.flakyChecks')}
                  value={data.summary.flakyChecks}
                  description={data.summary.flakyChecks > 0 ? t('dashboard.passedAndFailed') : t('dashboard.noFlaky')}
                  status={data.summary.flakyChecks > 0 ? <Tag color="gold">{t('common.flaky')}</Tag> : undefined}
                />
              </Col>
              <Col xs={24} sm={12} lg={8}>
                <StatCard
                  title={t('dashboard.avgDuration')}
                  value={data.summary.avgDurationMs ? formatDuration(data.summary.avgDurationMs, locale) : '—'}
                  description={data.summary.avgDurationMs ? t('dashboard.averageRunDuration') : t('dashboard.notEvaluated')}
                />
              </Col>
            </Row>

            <Row gutter={[16, 16]} style={{ marginBottom: 24 }}>
              <Col xs={24} xl={12}>
                <Card
                  title={t('dashboard.needsAttention')}
                  style={{ borderRadius: 20, boxShadow: '0 10px 30px rgba(15, 23, 42, 0.06)' }}
                >
                  {activeFailures.length === 0 && flakyChecks.length === 0 ? (
                    <div style={{ padding: '28px 0' }}>
                      <EmptyState
                        title={t('dashboard.noActiveFailures')}
                        description={t('dashboard.allChecksPassing')}
                      />
                      {data.summary.failed > 0 && (
                        <div style={{ marginTop: 12, textAlign: 'center' }}>
                          <Text type="secondary" style={{ fontSize: 12 }}>
                            {t('dashboard.earlierFailures')}
                          </Text>
                        </div>
                      )}
                    </div>
                  ) : (
                    <>
                      <ul className="wt-check-run-list">
                        {visibleIssues.map((issue) => (
                          <RunListItem
                            key={issue.testId}
                            name={issue.checkName}
                            projectName={issue.projectName}
                            status={issue.status === 'Flaky' ? <Tag color="gold">{t('common.flaky')}</Tag> : <RunStatusBadge status="FAILED" />}
                            onOpenCheck={() => handleOpenCheck(issue.testId)}
                          >
                            <RunErrorSummary error={issue.errorSummary} fallback={t('dashboard.latestRunFailed')} />
                            <Text type="secondary" style={{ fontSize: 12 }}>
                              <time dateTime={issue.latestRunAt} title={formatShortDate(issue.latestRunAt, locale)}>
                                {formatRelativeTime(issue.latestRunAt, t)}
                              </time>
                            </Text>
                            <Space wrap>
                              <Button size="small" onClick={() => handleOpenRun(issue.latestFailedRunId)}>
                                {t('common.openResult')}
                              </Button>
                              <Button size="small" onClick={() => void handleRerun(issue)} loading={rerunning === issue.testId}>
                                {t('dashboard.rerun')}
                              </Button>
                              <Button size="small" onClick={() => handleOpenCheck(issue.testId)}>
                                {t('dashboard.editCheck')}
                              </Button>
                            </Space>
                          </RunListItem>
                        ))}
                      </ul>
                      {hasMoreIssues && (
                        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 12 }}>
                          <Button onClick={handleOpenRuns}>{t('dashboard.viewAllIssues')}</Button>
                        </div>
                      )}
                    </>
                  )}
                </Card>
              </Col>

              <Col xs={24} xl={12}>
                <Card
                  title={t('dashboard.recentRuns')}
                  style={{ borderRadius: 20, boxShadow: '0 10px 30px rgba(15, 23, 42, 0.06)' }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                    <Text type="secondary" style={{ fontSize: 12 }}>
                      {t('dashboard.latestRuns', { count: 5 })}
                    </Text>
                  </div>
                  {recentRunsMissing ? (
                    <EmptyState
                      title={t('dashboard.recentRunsLoadError')}
                      description={t('dashboard.recentRunsUnavailable')}
                      actions={
                        <Button onClick={() => setReloadTick((current) => current + 1)} type="primary">
                          {t('dashboard.refresh')}
                        </Button>
                      }
                    />
                  ) : recentRuns.length === 0 ? (
                    <EmptyState
                      title={hasRuns ? t('dashboard.noRecentRunsInPeriod') : t('dashboard.noRunsYet')}
                      description={
                        hasRuns
                          ? t('dashboard.runOrScheduleForRecent')
                          : t('dashboard.runOrScheduleForDashboard')
                      }
                      actions={
                        <Space wrap>
                          <Button onClick={() => navigate('/projects')}>{t('common.goProjects')}</Button>
                          <Button type="primary" onClick={() => navigate('/projects')}>
                            {t('dashboard.createCheck')}
                          </Button>
                        </Space>
                      }
                    />
                  ) : (
                    <>
                      <ul className="wt-check-run-list">
                        {recentRuns.map((run) => (
                          <RunListItem
                            key={run.runId}
                            name={run.checkName}
                            projectName={run.projectName}
                            status={<RunStatusBadge status={run.status} />}
                            onOpenCheck={() => handleOpenCheck(run.testId)}
                          >
                            <Space wrap size={[8, 4]}>
                              <Text>{formatRelativeTime(run.startedAt, t)}</Text>
                              <Text type="secondary" style={{ fontSize: 12 }}>
                                <time dateTime={run.startedAt}>{formatShortDate(run.startedAt, locale)}</time>
                              </Text>
                            </Space>
                            <Space wrap>
                              <Text>{formatDuration(run.durationMs, locale)}</Text>
                              <Tooltip title={run.scheduleName ?? undefined}>
                                <Tag color={run.trigger === 'Schedule' ? 'blue' : 'default'}>{run.trigger === 'Schedule' ? t('common.schedule') : t('common.manual')}</Tag>
                              </Tooltip>
                              <Button size="small" onClick={() => handleOpenRun(run.runId)}>
                                {t('common.open')}
                              </Button>
                            </Space>
                          </RunListItem>
                        ))}
                      </ul>
                      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 12 }}>
                        <Button onClick={handleOpenRuns}>{t('dashboard.viewAllRuns')}</Button>
                      </div>
                    </>
                  )}
                </Card>
              </Col>
            </Row>

            <Row gutter={[16, 16]} style={{ marginBottom: 24 }}>
              <Col xs={24} xl={12}>
                <Card
                  title={t('dashboard.passRateOverTime')}
                  extra={<Text type="secondary">{t('dashboard.dailyPassRate')}</Text>}
                  style={{ borderRadius: 20, boxShadow: '0 10px 30px rgba(15, 23, 42, 0.06)' }}
                >
                  {chart.length === 0 ? (
                    <EmptyState
                      title={t('dashboard.noRunsSelectedPeriod')}
                      description={t('dashboard.widerRangeHint')}
                    />
                  ) : (
                    <ResponsiveContainer width="100%" height={320}>
                      <LineChart data={chart}>
                        <CartesianGrid stroke="var(--wt-color-border)" strokeDasharray="3 3" />
                        <XAxis stroke="var(--wt-color-muted)" dataKey="date" />
                        <YAxis stroke="var(--wt-color-muted)" domain={[0, 100]} tickFormatter={(value) => `${value}%`} />
                        <RechartsTooltip contentStyle={chartTooltip} formatter={(value) => `${value}%`} />
                        <Line type="linear" dataKey="passRate" name={t('dashboard.passRate')} stroke="#52c41a" strokeWidth={2} dot={false} />
                      </LineChart>
                    </ResponsiveContainer>
                  )}
                </Card>
              </Col>

              <Col xs={24} xl={12}>
                <Card
                  title={t('dashboard.runsPerDay')}
                  extra={<Text type="secondary">{t('dashboard.passedFailedByDay')}</Text>}
                  style={{ borderRadius: 20, boxShadow: '0 10px 30px rgba(15, 23, 42, 0.06)' }}
                >
                  {chart.length === 0 ? (
                    <EmptyState
                      title={t('dashboard.noRunsSelectedPeriod')}
                      description={t('dashboard.widerRangeHint')}
                    />
                  ) : (
                    <ResponsiveContainer width="100%" height={300}>
                      <AreaChart data={chart}>
                        <CartesianGrid stroke="var(--wt-color-border)" strokeDasharray="3 3" />
                        <XAxis stroke="var(--wt-color-muted)" dataKey="date" />
                        <YAxis stroke="var(--wt-color-muted)" />
                        <RechartsTooltip contentStyle={chartTooltip} />
                        <Area type="linear" dataKey="passed" name={t('common.passed')} stroke="#52c41a" fill="var(--wt-color-success-surface)" />
                        <Area type="linear" dataKey="failed" name={t('common.failed')} stroke="#ff4d4f" fill="var(--wt-color-danger-surface)" />
                      </AreaChart>
                    </ResponsiveContainer>
                  )}
                </Card>
              </Col>
            </Row>

            <Card
              title={t('dashboard.flakyChecks')}
              style={{ borderRadius: 20, boxShadow: '0 10px 30px rgba(15, 23, 42, 0.06)' }}
            >
              {flakyChecks.length === 0 ? (
                <EmptyState
                  title={t('dashboard.noFlaky')}
                  description={t('dashboard.noFlakyInRange')}
                />
              ) : (
                <Table
                  dataSource={flakyChecks}
                  rowKey="testId"
                  pagination={false}
                  size="small"
                  columns={[
                    {
                      title: t('common.check'),
                      dataIndex: 'checkName',
                      render: (value: string, row: DashboardFlakyCheck) => (
                        <Space direction="vertical" size={0}>
                          <Button type="link" style={{ padding: 0, height: 'auto' }} onClick={() => handleOpenCheck(row.testId)}>
                            {value}
                          </Button>
                          <Text type="secondary" style={{ fontSize: 12 }}>
                            {row.projectName}
                          </Text>
                        </Space>
                      )
                    },
                    { title: t('common.project'), dataIndex: 'projectName' },
                    { title: t('dashboard.totalRuns'), dataIndex: 'totalRuns' },
                    { title: t('common.passed'), dataIndex: 'passed' },
                    { title: t('common.failed'), dataIndex: 'failed' },
                    { title: t('dashboard.passRate'), dataIndex: 'passRate', render: (value: number) => `${value}%` },
                    {
                      title: t('dashboard.lastFailure'),
                      dataIndex: 'lastFailure',
                      render: (value: string | null) => (value ? formatRelativeTime(value, t) : '—')
                    },
                    {
                      title: t('common.actions'),
                      render: (_: unknown, row: DashboardFlakyCheck) => (
                        <Space wrap>
                          <Button size="small" onClick={() => handleOpenCheck(row.testId)}>
                            {t('dashboard.openCheck')}
                          </Button>
                          <Button size="small" onClick={() => handleOpenRun(row.latestFailedRunId)}>
                            {t('dashboard.openLatestFailedResult')}
                          </Button>
                        </Space>
                      )
                    }
                  ]}
                />
              )}
            </Card>
          </>
        )}
      </Content>
      <AppFooter />
    </Layout>
  );
}
