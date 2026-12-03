import { Button } from 'antd';
import { useTranslation } from 'react-i18next';
import { useHref, useLinkClickHandler } from 'react-router-dom';

export default function RunResultButton({ runId }: { runId: string }) {
  const { t } = useTranslation();
  const to = `/runs/${runId}`;
  const href = useHref(to);
  const onClick = useLinkClickHandler(to);

  return <Button size="small" href={href} onClick={onClick}>{t('common.openResult')}</Button>;
}
