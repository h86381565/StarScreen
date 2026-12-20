import { ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';

export function SectionHeader({
  title,
  subtitle,
  onMore,
  moreLabel = '查看全部',
  icon,
}: {
  title: string;
  subtitle?: string;
  onMore?: () => void;
  moreLabel?: string;
  icon?: ReactNode;
}) {
  return (
    <div className="section-header">
      <div className="section-heading">
        <h2>
          {icon}
          {title}
        </h2>
        {subtitle ? <p>{subtitle}</p> : null}
      </div>
      {onMore ? (
        <button type="button" className="section-more" onClick={onMore}>
          {moreLabel}
          <ChevronRight size={15} />
        </button>
      ) : null}
    </div>
  );
}
