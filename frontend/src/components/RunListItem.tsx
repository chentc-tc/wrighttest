import type { ReactNode } from 'react';
import { Button, Tooltip, Typography } from 'antd';

const { Text } = Typography;

type RunListItemProps = {
  name: string;
  projectName?: string;
  status: ReactNode;
  onOpenCheck: () => void;
  children: ReactNode;
};

export default function RunListItem({ name, projectName, status, onOpenCheck, children }: RunListItemProps) {
  return (
    <li className="wt-check-run-list__item">
      <div>
        <div className="wt-check-run-list__heading">
          <Button type="link" className="wt-check-run-list__name" title={name} onClick={onOpenCheck}>
            {name}
          </Button>
          {status}
        </div>
        {projectName && (
          <Text type="secondary" ellipsis title={projectName} className="wt-check-run-list__project">
            {projectName}
          </Text>
        )}
      </div>
      {children}
    </li>
  );
}

export function RunErrorSummary({ error, fallback }: { error?: string | null; fallback: string }) {
  // Playwright includes terminal color codes in assertion errors.
  const detail = error?.replace(/\u001b\[[0-9;:]*m/g, '').trim();
  return (
    <Tooltip
      title={detail && <span className="wt-check-run-list__diagnostic">{detail}</span>}
      trigger={['hover', 'focus']}
    >
      <Text type="secondary" ellipsis className="wt-check-run-list__summary" tabIndex={detail ? 0 : undefined}>
        {detail?.split(/\r?\n/, 1)[0] || fallback}
      </Text>
    </Tooltip>
  );
}
