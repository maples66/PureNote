/**
 * 网页预览演示数据（仅在非 Tauri 环境注入，用于在浏览器/手机浏览器里查看页面设计与交互）。
 * 不接后端、不实现真实功能；APK（Tauri）运行时不会走这里。
 */
import type {
  BackupConfigViewDTO,
  CalendarDayDTO,
  CalendarEntryDTO,
  CategoryCountDTO,
  EntryDTO,
  MemoCategoryDTO,
  MemoDTO,
  MonthStatsDTO,
  SaveMemoInputDTO,
  SearchFilterDTO,
  SearchResultDTO,
  TimelineEntryDTO,
} from "./types";

const CATS = [
  { key: "life", label: "生活", color: "var(--sj-cat-life)", icon: "coffee" },
  { key: "work", label: "工作", color: "var(--sj-cat-work)", icon: "briefcase" },
  { key: "study", label: "学习", color: "var(--sj-cat-study)", icon: "book-open" },
  { key: "mood", label: "心情", color: "var(--sj-cat-mood)", icon: "cloud" },
  { key: "travel", label: "旅行", color: "var(--sj-cat-travel)", icon: "map-pin" },
];

const SNIPPETS = [
  "今天过得很平静，午后下起了小雨，泡了壶茶。",
  "和朋友一起吃了火锅，聊了很多有趣的话题。",
  "读完了一本书的最后一章，收获很多，想记下几笔。",
  "清晨去公园跑步，空气很好，人也清醒。",
  "工作告一段落，终于可以好好休息一下了。",
  "记录一件小事，未来的我会感谢现在的自己。",
  "晚霞很美，在阳台看了好久，舍不得进屋。",
  "学了一个新技能，慢慢来反而比较快。",
  "周末整理房间，扔掉了很多不需要的东西。",
  "给家里打了个电话，说了些稀松平常的日常。",
];
const TITLES: (string | null)[] = [
  "小雨的午后",
  "火锅局",
  "读书笔记",
  "晨跑",
  "阶段性收尾",
  "一件小事",
  "晚霞",
  "新技能",
  "断舍离",
  "家常电话",
  null,
  null,
];

const pad = (n: number) => String(n).padStart(2, "0");
const iso = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
const dim = (y: number, m: number) => new Date(y, m, 0).getDate();

/** 该日是否有日记、几条（确定性伪随机，保证切月/翻页稳定）。 */
function dayPlan(y: number, m: number, d: number): number {
  const h = (d * 7 + m * 3 + (y % 4)) % 10;
  if (h < 4) return 0;
  return 1 + (h % 3);
}

function entryFor(date: string, idx: number): CalendarEntryDTO {
  const d = Number(date.slice(8));
  const cat = CATS[(d + idx) % CATS.length] ?? CATS[0]!;
  const kindIdx = (d + idx) % 5;
  const coverKind: CalendarEntryDTO["coverKind"] =
    kindIdx === 0 ? "video" : kindIdx === 1 ? "image" : kindIdx === 2 ? "audio" : null;
  const snippet = SNIPPETS[(d + idx) % SNIPPETS.length] ?? SNIPPETS[0]!;
  const title = TITLES[(d + idx) % TITLES.length] ?? null;
  return {
    id: `demo-${date}-${idx}`,
    title,
    snippet,
    mediaCount: coverKind ? 1 + (idx % 2) : 0,
    categoryKey: cat.key,
    categoryColor: cat.color,
    coverKind,
    coverPath: coverKind ? `demo/${date}-${idx}.webp` : null,
    wordCount: snippet.length + 8,
  };
}

function buildDay(
  date: string,
  y: number,
  m: number,
  d: number,
  maxEntries: number,
): CalendarDayDTO | null {
  const n = dayPlan(y, m, d);
  if (!n) return null;
  const entries: CalendarEntryDTO[] = [];
  const dotsMap = new Map<string, string>();
  let hasMedia = false;
  for (let i = 0; i < n; i++) {
    const e = entryFor(date, i);
    entries.push(e);
    dotsMap.set(e.categoryKey, e.categoryColor);
    if (e.coverKind) hasMedia = true;
  }
  const dots = [...dotsMap].map(([key, color]) => ({ key, color }));
  return {
    date,
    dots: dots.slice(0, 3),
    extra: Math.max(0, dots.length - 3),
    hasMedia,
    categoryKeys: dots.map((d) => d.key),
    entries: entries.slice(0, maxEntries),
  };
}

export function demoCalendarMonth(y: number, m: number): CalendarDayDTO[] {
  const out: CalendarDayDTO[] = [];
  const D = dim(y, m);
  for (let d = 1; d <= D; d++) {
    const day = buildDay(iso(y, m, d), y, m, d, 3);
    if (day) out.push(day);
  }
  return out;
}

export function demoCalendarRange(start: string, end: string): CalendarDayDTO[] {
  const sy = Number(start.slice(0, 4));
  const sm = Number(start.slice(5, 7));
  const sd = Number(start.slice(8, 10));
  const ey = Number(end.slice(0, 4));
  const em = Number(end.slice(5, 7));
  const ed = Number(end.slice(8, 10));
  const out: CalendarDayDTO[] = [];
  let y = sy;
  let m = sm;
  let d = sd;
  let guard = 0;
  while (guard++ < 500) {
    const afterEnd = y > ey || (y === ey && m > em) || (y === ey && m === em && d > ed);
    if (afterEnd) break;
    const D = dim(y, m);
    if (d > D) {
      d = 1;
      m += 1;
      if (m > 12) {
        m = 1;
        y += 1;
      }
      continue;
    }
    const date = iso(y, m, d);
    if (date >= start && date <= end) {
      const day = buildDay(date, y, m, d, 50);
      if (day) out.push(day);
    }
    d += 1;
  }
  return out;
}

export function demoMonthStats(y: number, m: number): MonthStatsDTO {
  let count = 0;
  let words = 0;
  const D = dim(y, m);
  for (let d = 1; d <= D; d++) {
    const n = dayPlan(y, m, d);
    for (let i = 0; i < n; i++) {
      const e = entryFor(iso(y, m, d), i);
      count += 1;
      words += e.wordCount;
    }
  }
  return { entriesCount: count, totalWords: words };
}

export function demoTodayCategoryCounts(date: string): CategoryCountDTO[] {
  const y = Number(date.slice(0, 4));
  const m = Number(date.slice(5, 7));
  const d = Number(date.slice(8, 10));
  const n = dayPlan(y, m, d);
  const map = new Map<string, number>();
  for (let i = 0; i < n; i++) {
    const cat = CATS[(d + i) % CATS.length] ?? CATS[0]!;
    map.set(cat.key, (map.get(cat.key) ?? 0) + 1);
  }
  return [...map].map(([key, count]) => ({ key, count }));
}

/** 最近约 120 天的全部条目（倒序），供时光轴/搜索复用。 */
function demoAllTimeline(): TimelineEntryDTO[] {
  const now = new Date();
  const all: TimelineEntryDTO[] = [];
  for (let back = 0; back < 120; back++) {
    const dt = new Date(now.getFullYear(), now.getMonth(), now.getDate() - back);
    const y = dt.getFullYear();
    const m = dt.getMonth() + 1;
    const d = dt.getDate();
    const n = dayPlan(y, m, d);
    const date = iso(y, m, d);
    for (let i = 0; i < n; i++) {
      const e = entryFor(date, i);
      const cat = CATS.find((c) => c.key === e.categoryKey) ?? CATS[0]!;
      all.push({
        id: e.id,
        entryDate: date,
        createdAt: now.getTime() - back * 86400000 - i * 1000,
        categoryKey: e.categoryKey,
        categoryColor: e.categoryColor,
        categoryIcon: cat.icon,
        title: e.title,
        snippet: e.snippet,
        mediaCount: e.mediaCount,
        coverKind: e.coverKind,
        coverPath: e.coverPath,
      });
    }
  }
  return all;
}

export function demoTimelinePage(beforeDate: string | null, limit: number): TimelineEntryDTO[] {
  const all = demoAllTimeline();
  let list = all;
  if (beforeDate) {
    const idx = all.findIndex((x) => x.entryDate < beforeDate);
    list = idx < 0 ? [] : all.slice(idx);
  }
  return list.slice(0, limit);
}

export function demoSearchEntries(
  query: string,
  filter: SearchFilterDTO | undefined,
  offset: number,
  limit: number,
): SearchResultDTO {
  let list = demoAllTimeline();
  if (filter?.category) list = list.filter((x) => x.categoryKey === filter.category);
  if (filter?.media && filter.media !== "any")
    list = list.filter((x) => x.coverKind === filter.media);
  if (filter?.dateFrom) list = list.filter((x) => x.entryDate >= filter.dateFrom!);
  if (filter?.dateTo) list = list.filter((x) => x.entryDate <= filter.dateTo!);
  const q = query.trim();
  if (q) list = list.filter((x) => x.snippet.includes(q) || (x.title ?? "").includes(q));
  const page = list.slice(offset, offset + limit);
  return {
    hits: page.map((x) => ({
      entryId: x.id,
      entryDate: x.entryDate,
      categoryKey: x.categoryKey,
      title: x.title,
      snippet: x.snippet,
      isConflict: false,
    })),
    hasMore: offset + limit < list.length,
  };
}

let trashCache: EntryDTO[] | null = null;
function baseTrash(): EntryDTO[] {
  const now = new Date();
  const mk = (
    id: string,
    date: string,
    catIdx: number,
    daysAgo: number,
    title: string,
    snip: string,
  ): EntryDTO => {
    const cat = CATS[catIdx] ?? CATS[0]!;
    return {
      id,
      entryDate: date,
      categoryKey: cat.key,
      title,
      bodyJson: memoDoc(snip),
      wordCount: snip.length,
      isConflict: false,
      deletedAt: Date.now() - daysAgo * 86400000,
      createdAt: Date.now() - (daysAgo + 3) * 86400000,
      updatedAt: Date.now() - daysAgo * 86400000,
      revision: 1,
    };
  };
  return [
    mk(
      "demo-trash-1",
      iso(now.getFullYear(), now.getMonth() + 1, 6),
      0,
      3,
      "旧稿",
      "一段被删掉的草稿内容。",
    ),
    mk("demo-trash-2", "2026-01-15", 1, 9, "误删的日记", "这篇之前删掉了，可以恢复。"),
  ];
}
export function demoListTrash(): EntryDTO[] {
  if (!trashCache) trashCache = baseTrash();
  return trashCache.map((x) => ({ ...x }));
}
export function demoRemoveTrash(id: string): void {
  if (trashCache) trashCache = trashCache.filter((x) => x.id !== id);
}

export function demoGetEntryByDate(_date: string, _categoryKey: string): EntryDTO | null {
  return null;
}

export function demoListConflicts(): EntryDTO[] {
  return [];
}

// ---------- 备忘录（网页预览假数据） ----------

function memoDoc(text: string): string {
  return JSON.stringify({
    type: "doc",
    content: text
      ? [{ type: "paragraph", content: [{ type: "text", text }] }]
      : [{ type: "paragraph" }],
  });
}

const MEMO_CATS: MemoCategoryDTO[] = [
  { key: "life", label: "生活", color: "var(--sj-cat-life)", sortOrder: 0, hidden: false },
  { key: "work", label: "工作", color: "var(--sj-cat-work)", sortOrder: 1, hidden: false },
];

let memoSeq = 0;
let memoCache: MemoDTO[] | null = null;
function baseMemos(): MemoDTO[] {
  const now = Date.now();
  const mk = (
    id: string,
    title: string,
    text: string,
    categoryKey: string | null,
    minsAgo: number,
    extra?: Partial<MemoDTO>,
  ): MemoDTO => ({
    id,
    title,
    bodyJson: memoDoc(text),
    plainText: text,
    categoryKey,
    tasksJson: "[]",
    fav: false,
    pin: false,
    freq: "none",
    fdays: null,
    fmdates: null,
    ftime: null,
    remind: true,
    deadline: null,
    done: false,
    doneAt: null,
    revision: 1,
    deletedAt: null,
    createdAt: now - minsAgo * 60000,
    updatedAt: now - minsAgo * 60000,
    ...extra,
  });
  return [
    mk("demo-memo-1", "买菜清单", "牛奶、鸡蛋、青菜、三文鱼", "life", 12, {
      pin: true,
      deadline: now + 6 * 3_600_000,
      tasksJson: JSON.stringify([
        { id: "t1", text: "牛奶", done: true },
        { id: "t2", text: "鸡蛋", done: false },
        { id: "t3", text: "三文鱼", done: false },
      ]),
    }),
    mk("demo-memo-2", "产品灵感", "把日记时间线做成可折叠的月份分组，减少纵向滚动。", "work", 60, {
      fav: true,
    }),
    mk("demo-memo-3", "每周复盘", "本周完成了移植备忘录，下周继续打磨交互。", "work", 180, {
      freq: "custom",
      fdays: "5",
      ftime: 17 * 60,
      deadline: now - 2 * 86_400_000,
    }),
    mk("demo-memo-4", "临时便签", "记得给绿植浇水。", null, 400, {
      done: true,
      doneAt: now - 3_600_000,
    }),
    mk(
      "demo-memo-5",
      "周末采购与修台灯",
      "1. 暖光灯泡 2700K 两只；2. 滤纸、燕麦奶；3. 顺路去老街修一下书房那盏黄铜台灯。",
      "life",
      3 * 24 * 60,
      { deletedAt: now - 30 * 3_600_000, updatedAt: now - 3 * 86_400_000 },
    ),
  ];
}
function memos(): MemoDTO[] {
  if (!memoCache) memoCache = baseMemos();
  return memoCache;
}

export function demoMemoCategories(): MemoCategoryDTO[] {
  return MEMO_CATS.map((c) => ({ ...c }));
}

export function demoListMemos(view: string, category?: string | null, query?: string | null): MemoDTO[] {
  let list = memos();
  if (view === "trash") list = list.filter((m) => m.deletedAt !== null);
  else list = list.filter((m) => m.deletedAt === null);
  if (view === "fav") list = list.filter((m) => m.fav);
  if (view === "recurring") list = list.filter((m) => m.freq !== "none");
  if (category) list = list.filter((m) => m.categoryKey === category);
  if (query) {
    const q = query.toLowerCase();
    list = list.filter(
      (m) => m.plainText.toLowerCase().includes(q) || (m.title ?? "").toLowerCase().includes(q),
    );
  }
  return list
    .slice()
    .sort((a, b) => Number(b.pin) - Number(a.pin) || b.updatedAt - a.updatedAt)
    .map((m) => ({ ...m }));
}

export function demoCreateMemo(category?: string | null): MemoDTO {
  const now = Date.now();
  const memo: MemoDTO = {
    id: `demo-memo-${++memoSeq}-${now}`,
    title: null,
    bodyJson: memoDoc(""),
    plainText: "",
    categoryKey: category ?? null,
    tasksJson: "[]",
    fav: false,
    pin: false,
    freq: "none",
    fdays: null,
    fmdates: null,
    ftime: null,
    remind: true,
    deadline: null,
    done: false,
    doneAt: null,
    revision: 1,
    deletedAt: null,
    createdAt: now,
    updatedAt: now,
  };
  memos().unshift(memo);
  return { ...memo };
}

export function demoSaveMemo(input: SaveMemoInputDTO): MemoDTO {
  const list = memos();
  const now = Date.now();
  if (input.id) {
    const idx = list.findIndex((m) => m.id === input.id);
    if (idx >= 0) {
      const prev = list[idx] as MemoDTO;
      const next: MemoDTO = {
        ...prev,
        title: input.title ?? null,
        bodyJson: input.bodyJson,
        plainText: input.plainText,
        categoryKey: input.categoryKey ?? null,
        tasksJson: input.tasksJson ?? prev.tasksJson,
        fav: input.fav ?? prev.fav,
        pin: input.pin ?? prev.pin,
        freq: (input.freq as MemoDTO["freq"]) ?? prev.freq,
        fdays: input.fdays ?? prev.fdays,
        fmdates: input.fmdates ?? prev.fmdates,
        ftime: input.ftime ?? prev.ftime,
        remind: input.remind ?? prev.remind,
        deadline: input.deadline ?? prev.deadline,
        done: input.done ?? prev.done,
        revision: prev.revision + 1,
        updatedAt: now,
      };
      list[idx] = next;
      return { ...next };
    }
  }
  return demoCreateMemo(input.categoryKey);
}

export function demoDeleteMemo(id: string): Promise<void> {
  const list = memos();
  const m = list.find((x) => x.id === id);
  if (m) m.deletedAt = Date.now();
  return Promise.resolve();
}

export function demoRestoreMemo(id: string): void {
  const m = memos().find((x) => x.id === id);
  if (m) m.deletedAt = null;
}

export function demoPurgeMemo(id: string): void {
  memoCache = memos().filter((x) => x.id !== id);
}

export function demoSetMemoDone(id: string, done: boolean): MemoDTO {
  const list = memos();
  const m = list.find((x) => x.id === id);
  if (!m) throw new Error("memo not found");
  const now = Date.now();
  // 纯切换（与原软件 toggleDone 一致）；周期任务的“下次自动恢复”由前端 effectiveDone 计算，不改 deadline。
  m.done = done;
  m.doneAt = done ? now : null;
  m.revision += 1;
  m.updatedAt = now;
  return { ...m };
}

// 云备份配置（网页预览占位，便于查看云备份 UI；APK 走真实后端）
export function demoBackupConfigView(): BackupConfigViewDTO {
  return {
    hasAuthCode: false,
    config: {
      enabled: true,
      provider: "imap",
      email: "",
      folder: "sujian",
      imapHost: "imap.qq.com",
      imapPort: 993,
      smtpHost: "smtp.qq.com",
      smtpPort: 465,
      prefix: "PureNote",
      maxShardBytes: 8 * 1024 * 1024,
      keepSnapshots: 3,
      smtpFallback: false,
      encrypt: true,
      passwordMode: "persistent",
    },
  };
}
