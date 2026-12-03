import { useEffect, useState } from 'react';
import { Alert, Button, Space, Spin } from 'antd';
import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { getRun } from '../api/client';
import { backendArtifactUrl, screenshotArtifacts, screenshotSource } from '../utils/run-artifacts';

export default function RunArtifactPage() {
  const { runId, kind, index } = useParams();
  const { t } = useTranslation();
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [opened, setOpened] = useState(false);
  useEffect(() => {
    let active = true;
    setError(null);
    setOpened(false);
    async function open() {
      const run = await getRun(runId!);
      if (!active) return;
      let url: string | undefined;
      if (kind === 'screenshot' && index && /^\d+$/.test(index)) {
        const image = screenshotArtifacts(run).find((item) => item.index === Number(index));
        if (image) url = screenshotSource(image.url);
      } else if (!index && run.trace?.available) {
        if (kind === 'viewer') url = backendArtifactUrl(run.trace.viewerUrl);
        if (kind === 'download') url = backendArtifactUrl(run.trace.downloadUrl);
      }
      if (url) {
        setOpened(true);
        window.location.replace(url);
      } else {
        setError(kind === 'screenshot' ? '' : run.trace?.reason ?? '');
      }
    }
    void open().catch((err: Error) => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [runId, kind, index, attempt]);

  return <Space direction="vertical" style={{ padding: 24 }}>
    {error !== null ? <Alert type="error" showIcon message={error || t(kind === 'screenshot' ? 'runResult.screenshotUnavailable' : 'runResult.traceUnavailable')} /> : !opened && <Spin />}
    {(error !== null || opened) && <Button onClick={() => setAttempt((value) => value + 1)}>{t('common.tryAgain')}</Button>}
    <Link to={`/runs/${runId}`}>{t('runResult.title')}</Link>
  </Space>;
}
