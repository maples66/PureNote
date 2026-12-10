import type { Node } from "prosemirror-model";
import {
  clearDraft as apiClearDraft,
  getEntryByDate,
  getOrCreateEntry,
  isTauri,
  loadDraft as apiLoadDraft,
  saveDraft as apiSaveDraft,
  saveEntry,
  softDelete as apiSoftDelete,
} from "../../ipc/client";
import { docFromJson, emptyDoc, type EditorSnapshot } from "./serialize";

const lsEntryKey = (date: string, cat: string) => `purenote:entry:${date}:${cat}`;
const draftKey = (date: string, cat: string) => `${date}:${cat}`;

interface LocalEntry {
  id: string;
  title: string;
  bodyJson: string;
  revision: number;
}

/**
 * 一篇日记的编辑会话：封装后端命令与浏览器回退，维护修订号，供编辑器自动保存使用。
 */
export class EntrySession {
  id = "";
  revision = 0;
  private title = "";

  constructor(
    readonly date: string,
    readonly categoryKey: string,
  ) {}

  getTitle() {
    return this.title;
  }
  setTitle(t: string) {
    this.title = t;
  }

  /** 取或建当日条目，返回文档。 */
  async open(): Promise<Node> {
    this.id = "";
    this.revision = 0;
    this.title = "";
    if (isTauri()) {
      const e = await getEntryByDate(this.date, this.categoryKey);
      if (e) {
        this.id = e.id;
        this.revision = e.revision;
        this.title = e.title ?? "";
        return docFromJson(e.bodyJson);
      }
      return emptyDoc(); // 不存在则不创建，首次保存时再建
    }
    const raw = localStorage.getItem(lsEntryKey(this.date, this.categoryKey));
    if (raw) {
      const e = JSON.parse(raw) as LocalEntry;
      this.id = e.id;
      this.revision = e.revision;
      this.title = e.title ?? "";
      return docFromJson(e.bodyJson);
    }
    return emptyDoc();
  }

  /** 正式保存：无条目则先创建（懒建），乐观修订，成功后同步修订号并清除草稿。 */
  async persist(snap: EditorSnapshot): Promise<void> {
    // #1：不保存空日记——尚无落库条目且无标题/正文/媒体时，直接跳过（避免切分类即生成空条）。
    if (!this.id) {
      const hasText = (snap.plainText || "").trim() !== "";
      const hasMedia = /"(image|audio|video)"/.test(snap.bodyJson || "");
      const hasTitle = (this.title || "").trim() !== "";
      if (!hasText && !hasMedia && !hasTitle) return;
    }
    if (isTauri()) {
      if (!this.id) {
        const created = await getOrCreateEntry(this.date, this.categoryKey);
        this.id = created.id;
        this.revision = created.revision;
      }
      const e = await saveEntry({
        id: this.id,
        title: this.title || null,
        bodyJson: snap.bodyJson,
        plainText: snap.plainText,
        expectedRevision: this.revision,
      });
      this.revision = e.revision;
    } else {
      if (!this.id) this.id = `local-${this.date}-${this.categoryKey}-${Date.now()}`;
      const next: LocalEntry = {
        id: this.id,
        title: this.title,
        bodyJson: snap.bodyJson,
        revision: this.revision + 1,
      };
      localStorage.setItem(lsEntryKey(this.date, this.categoryKey), JSON.stringify(next));
      this.revision = next.revision;
    }
    // 已落库，清掉草稿，避免下次误恢复旧草稿。
    await this.dropDraft();
  }

  /** 删除后重新起笔：仅本地新建空条目，不落库；用户输入后经 persist 落库。 */
  async createLocal(): Promise<Node> {
    this.id = `local-${this.date}-${this.categoryKey}-${Date.now()}`;
    this.revision = 1;
    this.title = "";
    return emptyDoc();
  }

  /** 软删除当前条目（进回收站）并清理草稿。返回是否真的删除了已有条目。 */
  async remove(): Promise<boolean> {
    if (!this.id) return false; // 尚未保存的空条目，无需删除
    if (isTauri()) await apiSoftDelete(this.id);
    else {
      const raw = localStorage.getItem(lsEntryKey(this.date, this.categoryKey));
      if (raw) {
        const e = JSON.parse(raw) as LocalEntry;
        e.revision += 1;
        localStorage.setItem(lsEntryKey(this.date, this.categoryKey), JSON.stringify(e));
      }
      localStorage.removeItem(lsEntryKey(this.date, this.categoryKey));
    }
    await this.dropDraft();
    this.id = "";
    return true;
  }

  async storeDraft(snap: EditorSnapshot): Promise<void> {
    if (isTauri())
      await apiSaveDraft(draftKey(this.date, this.categoryKey), snap.bodyJson, this.revision);
    else
      localStorage.setItem(
        `purenote:draft:${draftKey(this.date, this.categoryKey)}`,
        snap.bodyJson,
      );
  }

  async takeDraft(): Promise<{ doc: Node; baseRevision: number | null } | null> {
    const res = isTauri()
      ? await apiLoadDraft(draftKey(this.date, this.categoryKey))
      : ([
          localStorage.getItem(`purenote:draft:${draftKey(this.date, this.categoryKey)}`),
          null,
        ] as [string | null, number | null]);
    const body = res?.[0];
    return body ? { doc: docFromJson(body), baseRevision: res?.[1] ?? null } : null;
  }

  async dropDraft(): Promise<void> {
    if (isTauri()) await apiClearDraft(draftKey(this.date, this.categoryKey));
    else localStorage.removeItem(`purenote:draft:${draftKey(this.date, this.categoryKey)}`);
  }
}
