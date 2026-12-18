import { useCallback, useEffect, useState } from "react";
import { Button, Dialog, Icon, TextInput, useToast } from "../../components";
import {
  addMemoCategory,
  deleteMemoCategory,
  isTauri,
  listMemoCategories,
  renameMemoCategory,
  setMemoCategoryHidden,
} from "../../ipc/client";
import type { MemoCategoryDTO } from "../../ipc/types";
import CategoryColorPicker, { CATEGORY_DEFAULT_COLOR } from "./CategoryColorPicker";

/** 备忘录分类管理（独立于日记分类）：新增 / 改名换色 / 删除。删除时该分类便签转为未分类。 */
export default function MemoCategoriesPanel() {
  const toast = useToast();
  const available = isTauri();
  const [cats, setCats] = useState<MemoCategoryDTO[]>([]);
  const [label, setLabel] = useState("");
  const [color, setColor] = useState(CATEGORY_DEFAULT_COLOR);
  const [busy, setBusy] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<MemoCategoryDTO | null>(null);

  const refresh = useCallback(() => {
    if (!available) return;
    listMemoCategories()
      .then(setCats)
      .catch(() => toast("读取备忘录分类失败", "error"));
  }, [available, toast]);

  useEffect(refresh, [refresh]);

  const onAdd = async () => {
    if (!label.trim()) return;
    if (!available) return toast("请在应用内管理分类", "error");
    setBusy(true);
    try {
      await addMemoCategory(label.trim(), color);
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

  const onRename = async (c: MemoCategoryDTO, nextLabel: string) => {
    if (!nextLabel.trim() || nextLabel.trim() === c.label) return;
    try {
      await renameMemoCategory(c.key, nextLabel.trim(), c.color);
      refresh();
      toast("已更新分类");
    } catch {
      toast("更新失败", "error");
    }
  };

  const onColor = async (c: MemoCategoryDTO, nextColor: string) => {
    if (nextColor === c.color) return;
    try {
      await renameMemoCategory(c.key, c.label, nextColor);
      refresh();
    } catch {
      toast("更新失败", "error");
    }
  };

  const onToggleHidden = async (c: MemoCategoryDTO) => {
    if (!available) return toast("请在应用内管理分类", "error");
    try {
      await setMemoCategoryHidden(c.key, !c.hidden);
      refresh();
    } catch {
      toast("更新失败", "error");
    }
  };

  const onDelete = async (key: string) => {
    try {
      await deleteMemoCategory(key);
      refresh();
      toast("已删除，该分类便签转为未分类");
    } catch {
      toast("删除失败", "error");
    }
  };

  return (
    <div className="sj-set-group">
      <div className="sj-set-card__label">备忘录分类</div>
      <div className="sj-cat-list">
        {cats.map((c) => (
          <div key={c.key} className={"sj-cat-item" + (c.hidden ? " is-hidden" : "")}>
            {available ? (
              <CategoryColorPicker value={c.color} onChange={(next) => void onColor(c, next)} />
            ) : (
              <span className="sj-cat-dot" style={{ background: c.color }} />
            )}
            <input
              className="sj-cat-edit"
              defaultValue={c.label}
              disabled={!available}
              onBlur={(e) => void onRename(c, e.currentTarget.value)}
              aria-label={`分类名称 ${c.label}`}
            />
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
            {available && (
              <button type="button" className="sj-cat-del" onClick={() => setPendingDelete(c)}>
                删除
              </button>
            )}
          </div>
        ))}
        {!available && <p className="sj-note">网页预览中不可修改备忘录分类。</p>}
      </div>
      {available && (
        <div className="sj-cat-add">
          <TextInput
            aria-label="新备忘录分类名称"
            placeholder="新分类名称"
            value={label}
            onChange={(e) => setLabel(e.currentTarget.value)}
          />
          <CategoryColorPicker value={color} onChange={setColor} />
          <Button variant="primary" loading={busy} onClick={onAdd} disabled={!label.trim()}>
            添加
          </Button>
        </div>
      )}

      <Dialog
        open={!!pendingDelete}
        onClose={() => setPendingDelete(null)}
        title={`删除分类「${pendingDelete?.label ?? ""}」？`}
        description="该分类下的便签会变为「未分类」（不会删除便签本身）。此操作不可撤销。"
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
              删除
            </Button>
          </>
        }
      />
    </div>
  );
}
