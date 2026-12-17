import type { ReactNode } from "react";

/** 二级页面统一页头：衬线标题 + 一句说明 + 右侧动作区。 */
export default function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="sj-phead">
      <div className="sj-phead__text">
        <h1 className="sj-phead__title">{title}</h1>
        {subtitle && <p className="sj-phead__sub">{subtitle}</p>}
      </div>
      {actions && <div className="sj-phead__actions">{actions}</div>}
    </header>
  );
}
