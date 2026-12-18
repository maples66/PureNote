import { useCallback, useEffect, useState } from "react";
import { Button, Dialog, Icon, TextInput, useToast } from "../../components";
import {
  addCategory,
  deleteCategory,
  isTauri,
  listCategories,
  setCategoryHidden,
  updateCategoryColor,
} from "../../ipc/client";
import type { CategoryDTO } from "../../ipc/types";
import { CATEGORIES } from "../types";
import { refreshCategories } from "../useCategories";
import CategoryColorPicker, { CATEGORY_DEFAULT_COLOR } from "./CategoryColorPicker";

/** 分类管理：内置 + 自定义；删除时迁移到目标分类（后端 §5.5 含冲突副本）。 */
export default function CategoriesPanel() {
  const toast = useToast();
  const available = isTauri();
  const [cats, setCats] = useState<CategoryDTO[]>(() =>
    CATEGORIES.map((c, i) => ({
      key: c.key,
      label: c.label,
      color: c.color,
      icon: c.icon,
      sortOrder: i + 1,
      isSystem: true,
      hidden: false,
    })),
  );
  const [label, setLabel] = useState("");
  const [color, setColor] = useState(CATEGORY_DEFAULT_COLOR);
  const [busy, setBusy] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<CategoryDTO | null>(null);

  const refresh = useCallback(() => {
    if (!available) return;
    listCategories()
      .then((list) => {
        setCats(list);
        refreshCategories(); // 同步共享缓存，写作/时光轴/搜索即时可见新分类
      })
      .catch(() => toast("读取分类失败", "error"));
  }, [available, toast]);

  useEffect(refresh, [refresh]);

  const onAdd = async () => {
    if (!label.trim()) return;
    if (!available) return toast("请在应用内管理分类", "error");
    setBusy(true);
    try {
      await addCategory(label.trim(), color, "bookmark");
      setLabel("");
      setColor(CATEGORY_DEFAULT_COLOR);
      refresh();
      toast("已添加分类");
    } catch {
      toast("添加失败", "error");
    } finally {
      setBusy(false);
    }
  };

  const onColor = async (c: CategoryDTO, nextColor: string) => {
    if (nextColor === c.color) return;
    if (!available) return toast("请在应用内管理分类", "error");
    try {
      await updateCategoryColor(c.key, nextColor);
      refresh();
    } catch {
      toast("更新颜色失败", "error");
    }
  };

  const onToggleHidden = async (c: CategoryDTO) => {
    if (!available) return toast("请在应用内管理分类", "error");
    try {
      await setCategoryHidden(c.key, !c.hidden);
      refresh();
    } catch {
      toast("更新失败", "error");
    }
  };

  const onDelete = async (key: string) => {
    if (!available) return toast("请在应用内管理分类", "error");
    try {
      const moved = await deleteCategory(key, "life");
      refresh();
      toast(`已删除并迁移 ${moved} 篇到「生活」`);
    } catch {
      toast("删除失败", "error");
    }
  };

  return (
    <div className="sj-set-group">
      <div className="sj-set-card__label">日记分类</div>
      <div className="sj-cat-list">
        {cats.map((c) => (
          <div key={c.key} className={"sj-cat-item" + (c.hidden ? " is-hidden" : "")}>
            {available ? (
              <CategoryColorPicker value={c.color} onChange={(next) => void onColor(c, next)} />
            ) : (
              <span className="sj-cat-dot" style={{ background: c.color }} />
            )}
            <Icon name={c.icon} size={18} />
            <span className="sj-cat-name">{c.label}</span>
            {c.isSystem && <span className="sj-note">内置</span>}
            {available && (
              <button
                type="button"
                className="sj-cat-hide"
                aria-label={c.hidden ? `显示分类 ${c.label}` : `隐藏分类 ${c.label}`}
                title={c.hidden ? `显示分类 ${c.label}` : `隐藏分类 ${c.label}`}
                aria-pressed={c.hidden}
                onClick={() => void onToggleHidden(c)}
              >
                <Icon name={c.hidden ? "eye-off" : "eye"} size={16} />
              </button>
            )}
            {!c.isSystem && available && (
              <button type="button" className="sj-cat-del" onClick={() => setPendingDelete(c)}>
                删除
              </button>
            )}
          </div>
        ))}
      </div>
      {available ? (
        <div className="sj-cat-add">
          <TextInput
            aria-label="新分类名称"
            placeholder="新分类名称"
            value={label}
            onChange={(e) => setLabel(e.currentTarget.value)}
          />
          <CategoryColorPicker value={color} onChange={setColor} />
          <Button variant="primary" loading={busy} onClick={onAdd} disabled={!label.trim()}>
            添加
          </Button>
        </div>
      ) : (
        <p className="sj-note">网页预览中不可修改分类。</p>
      )}

      <Dialog
        open={!!pendingDelete}
        onClose={() => setPendingDelete(null)}
        title={`删除分类「${pendingDelete?.label ?? ""}」？`}
        description="该分类下的日记（含冲突副本）会迁移到「生活」；若某天「生活」已有日记，迁移来的会保留为可见的冲突副本。此操作不可撤销。"
        footer={
          <>
            <Button onClick={() => setPendingDelete(null)}>取消</Button>
            <Button
              variant="destructive"
              onClick={() => {
                if (pendingDelete) onDelete(pendingDelete.key);
                setPendingDelete(null);
              }}
            >
              删除并迁移
            </Button>
          </>
        }
      />
    </div>
  );
}
