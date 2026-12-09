import type { ReactNode } from "react";
import Icon from "./Icon";

export interface EmptyStateProps {
  icon: string;
  title: string;
  description?: string;
  action?: ReactNode;
}

/** 空状态：单线图标 + 短文案，不做复杂插画（design-spec §5.6）。 */
export default function EmptyState({ icon, title, description, action }: EmptyStateProps) {
  return (
    <div className="sj-empty">
      <span className="sj-empty__icon">
        <Icon name={icon} size={48} />
      </span>
      <h3 className="sj-empty__title">{title}</h3>
      {description && <p className="sj-empty__desc">{description}</p>}
      {action && <div className="sj-empty__action">{action}</div>}
    </div>
  );
}
