import "../pages.css";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Button,
  Dialog,
  Divider,
  Icon,
  IconButton,
  Popover,
  PopoverItem,
  TextInput,
  useToast,
} from "../../components";
import { useDismiss } from "../../components/useDismiss";
import {
  addCategory,
  exportEntryDocument,
  isTauri,
  listDrafts,
  normalizeError,
  pickExportPath,
  todayCategoryCounts,
} from "../../ipc/client";
import { setSettings, useSettings } from "../../settings/store";
import { refreshCategories, useCategories } from "../useCategories";
import type { CategoryDef, PageProps } from "../types";
import { fetchWeather, type WeatherInfo } from "../weather/weather";
import Editor, { type EditorApi } from "./Editor";
import type { EditorSnapshotView } from "./controller";
import { dateFromIso, lunarOf } from "./lunar";
import QuickTools, { type QuickToolDef } from "./QuickTools";
import "./editor.css";

const WEEK = ["日", "一", "二", "三", "四", "五", "六"];
const PHRASES = ["把日子写成自己的诗", "慢慢写，比较快", "日常即永恒", "留一点空白给明天"];
const COLORS = ["#b3683c", "#2f7d5b", "#2b6cb0", "#b7791f", "#6f685c"];

// 会话内缓存写日记的日期/分类：切到其它界面再切回时保留上次状态（外部导航会覆盖并更新）。
let lastDate: string | null = null;
let lastCategoryKey: string | null = null;

const pad = (n: number) => String(n).padStart(2, "0");
const isoOf = (dt: Date) => `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;
const parseIso = (s: string) => {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y || 1970, (m || 1) - 1, d || 1);
};

/** 首页编辑器：日期 + 农历/天气 + 头部动作（撤销/重做/插图/链接/更多/保存）+ 无边框正文。 */
export default function EditorPage(props: PageProps) {
  const toast = useToast();
  const settings = useSettings();
  const categories = useCategories();
  const visibleCategories = useMemo(() => categories.filter((c) => !c.hidden), [categories]);
  const [date, setDate] = useState(props.route?.date ?? lastDate ?? isoOf(new Date()));
  const [category, setCategory] = useState<CategoryDef>(() => {
    const want = props.route?.category ?? lastCategoryKey;
    return (
      visibleCategories.find((c) => c.key === want) ??
      visibleCategories.find((c) => c.key === "life") ??
      visibleCategories[0] ??
      categories[0]!
    );
  });
  const [phraseIdx, setPhraseIdx] = useState(0);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [removed, setRemoved] = useState(false); // 已删除本篇，等待重新起笔
  const [snap, setSnap] = useState<EditorSnapshotView | null>(null);
  const [weather, setWeather] = useState<WeatherInfo | null>(null);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkVal, setLinkVal] = useState("");
  const [calOpen, setCalOpen] = useState(false);
  const [calCursor, setCalCursor] = useState(() => {
    const dt = new Date();
    return new Date(dt.getFullYear(), dt.getMonth(), 1);
  });
  const [exportOpen, setExportOpen] = useState(false);
  const [addCatOpen, setAddCatOpen] = useState(false);
  const [newCatLabel, setNewCatLabel] = useState("");
  const apiRef = useRef<EditorApi | null>(null);
  const pickRef = useRef<HTMLDivElement>(null);
  const touched = useRef(false); // 用户是否手动选过分类
  useDismiss(calOpen, () => setCalOpen(false), pickRef);

  const isoDate = date;
  const d = parseIso(isoDate);
  const bigDate = `${d.getFullYear()} / ${pad(d.getMonth() + 1)} / ${pad(d.getDate())}`;
  const lunar = useMemo(() => lunarOf(dateFromIso(isoDate)), [isoDate]);
  const weekday = lunar?.weekday || `周${WEEK[d.getDay()] ?? ""}`;
  const lunarLine = lunar ? `农历 ${lunar.lunar} · ${weekday}` : weekday;
  const showEpigraph = settings.epigraph;

  // 顶栏空白区的自定义快捷工具：点击即执行对应编辑命令。
  const quickTools = useMemo<QuickToolDef[]>(
    () => [
      { id: "bold", label: "加粗", icon: "bold", run: () => apiRef.current?.toggleMark("strong") },
      { id: "italic", label: "斜体", icon: "italic", run: () => apiRef.current?.toggleMark("em") },
      { id: "underline", label: "下划线", icon: "underline", run: () => apiRef.current?.toggleMark("underline") },
      { id: "highlight", label: "高亮", icon: "highlight", run: () => apiRef.current?.toggleMark("highlight") },
      { id: "strike", label: "删除线", icon: "strikethrough", run: () => apiRef.current?.toggleMark("strike") },
      { id: "h1", label: "大标题", text: "H1", run: () => apiRef.current?.setHeading(1) },
      { id: "h2", label: "小标题", text: "H2", run: () => apiRef.current?.setHeading(2) },
      { id: "quote", label: "引用", icon: "quote", run: () => apiRef.current?.toggleBlockquote() },
      { id: "bullet", label: "无序列表", icon: "list", run: () => apiRef.current?.toggleList(false) },
      { id: "ordered", label: "有序列表", icon: "list-ordered", run: () => apiRef.current?.toggleList(true) },
      { id: "task", label: "可勾选清单", icon: "check-circle", run: () => apiRef.current?.toggleTaskList() },
      { id: "code", label: "代码块", icon: "code", run: () => apiRef.current?.toggleCode() },
      { id: "hr", label: "分割线", text: "―", run: () => apiRef.current?.insertHr() },
      { id: "clear", label: "清除格式", icon: "eraser", run: () => apiRef.current?.clearMarks() },
      { id: "reading", label: "阅读模式", icon: "book-open", run: () => apiRef.current?.toggleReading() },
    ],
    [],
  );

  // 记住写日记界面状态，供切走再切回时恢复。
  useEffect(() => {
    lastDate = isoDate;
    lastCategoryKey = category.key;
  }, [isoDate, category.key]);

  // 外部导航（时光轴/搜索/日历/侧栏分类）指定日期或分类时同步。
  useEffect(() => {
    if (props.route?.date) setDate(props.route.date);
  }, [props.route]);

  // 分类单独同步：依赖 route 对象，再次点击同一个侧栏分类也能回到该分类；
  // categories 更新（新增自定义分类）时也重新解析一次。
  useEffect(() => {
    if (!props.route?.category) return;
    const c = categories.find((x) => x.key === props.route?.category);
    if (c) {
      setCategory(c);
      touched.current = true;
    }
  }, [props.route, categories]);

  // 切换日期/分类后重置头部快照，等待新编辑器就绪。
  useEffect(() => {
    setSnap(null);
  }, [isoDate, category.key, removed]);

  // 可选天气：只有用户显式开启并填写城市时才联网；失败静默隐藏。
  useEffect(() => {
    const city = settings.weatherCity.trim();
    if (!settings.networkEnabled || !settings.weatherEnabled || !city) {
      setWeather(null);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      fetchWeather(city)
        .then((w) => {
          if (!cancelled) setWeather(w);
        })
        .catch(() => {
          if (!cancelled) setWeather(null);
        });
    }, 400);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [settings.networkEnabled, settings.weatherEnabled, settings.weatherCity]);

  const loadCounts = () => {
    if (!isTauri()) return Promise.resolve<Record<string, number>>({});
    return todayCategoryCounts(isoDate)
      .then((list) => {
        const m: Record<string, number> = {};
        for (const c of list) m[c.key] = c.count;
        return m;
      })
      .catch(() => ({}) as Record<string, number>);
  };

  // 初次进入：默认落在"今天已有日记"的分类（否则生活），避免空分类被误建。
  useEffect(() => {
    loadCounts().then((m) => {
      setCounts(m);
      if (!touched.current) {
        const existing = visibleCategories.find((c) => (m[c.key] ?? 0) > 0);
        if (existing) setCategory(existing);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isoDate]);

  // 启动时若有今日未保存草稿，主动切到该分类并提示恢复。
  useEffect(() => {
    if (!isTauri()) return;
    listDrafts()
      .then((keys) => {
        const mine = keys.find((k) => k.startsWith(`${isoDate}:`));
        if (!mine) return;
        const catKey = mine.slice(isoDate.length + 1);
        const c = visibleCategories.find((x) => x.key === catKey);
        if (c && !touched.current && c.key !== category.key) {
          touched.current = true;
          setCategory(c);
          setRemoved(false);
          toast(`检测到未保存草稿，已切换到「${c.label}」`);
        }
      })
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isoDate, categories]);

  const refreshCounts = () => {
    loadCounts().then(setCounts);
  };

  const pickCategory = (c: CategoryDef) => {
    touched.current = true;
    setCategory(c);
    setRemoved(false);
    // 让路由与当前分类保持一致：再次点击侧栏同一分类时仍可回到这里。
    props.onNavigate("write", { date: isoDate, category: c.key });
  };

  // 悬停分类按钮时，滚轮快速切换分类（带节流，避免一次滚动跳多档）。
  const wheelLock = useRef(0);
  const cycleCategory = (dir: number) => {
    if (visibleCategories.length < 2) return;
    const now = Date.now();
    if (now - wheelLock.current < 140) return;
    wheelLock.current = now;
    const idx = Math.max(
      0,
      visibleCategories.findIndex((c) => c.key === category.key),
    );
    const next = visibleCategories[(idx + dir + visibleCategories.length) % visibleCategories.length];
    if (next) pickCategory(next);
  };

  const quickAddCategory = async () => {
    const label = newCatLabel.trim();
    if (!label) return;
    try {
      const cat = await addCategory(label, "var(--sj-cat-custom)", "bookmark");
      refreshCategories();
      setNewCatLabel("");
      setAddCatOpen(false);
      pickCategory({ key: cat.key, label: cat.label, color: cat.color, icon: cat.icon });
      toast("已新增分类");
    } catch (e) {
      toast(normalizeError(e).message || "新增失败", "error");
    }
  };

  const confirmDelete = async () => {
    setDeleting(true);
    try {
      const deleted = await apiRef.current?.remove();
      if (deleted) {
        setRemoved(true);
        refreshCounts();
        toast("已移入回收站（30 天内可恢复）");
      } else {
        toast("本篇尚无内容，无需删除");
      }
    } catch {
      toast("删除失败", "error");
    } finally {
      setDeleting(false);
      setDeleteOpen(false);
    }
  };

  const doExport = async (format: "md" | "txt") => {
    setExportOpen(false);
    if (!isTauri()) {
      toast("单篇导出需在桌面端运行（npm run tauri dev）", "error");
      return;
    }
    const id = apiRef.current?.currentId();
    if (!id) {
      toast("本篇尚未保存，无法导出");
      return;
    }
    try {
      const path = await pickExportPath(`${isoDate}-${category.key}.${format}`);
      if (!path) return; // 取消
      await exportEntryDocument(id, path, format);
      toast(`已导出最近保存的版本：${path}`, "success");
    } catch (e) {
      toast(`导出失败：${normalizeError(e).message}`, "error");
    }
  };

  const openLink = () => {
    const api = apiRef.current;
    if (!api) return;
    if (!api.selectionText().trim()) {
      toast("先在正文里选中要加链接的文字");
      return;
    }
    setLinkVal(api.currentLink());
    setLinkOpen(true);
  };

  // 保存状态（自动保存，无需保存按钮）：未更改 / 未保存 / 正在保存 / 已保存 / 保存失败。
  const statusText =
    !snap || snap.saveState === "idle"
      ? "未更改"
      : snap.saveState === "dirty"
        ? "未保存"
        : snap.saveState === "saving"
          ? "正在保存"
          : snap.saveState === "saved"
            ? "已保存"
            : "保存失败";

  return (
    <section className="sj-page sj-page--editor">
      {showEpigraph && !removed && (
        <p
          className="sj-ed-epigraph"
          title="点击换一个题记"
          onClick={() => setPhraseIdx((i) => (i + 1) % PHRASES.length)}
        >
          {PHRASES[phraseIdx]}
        </p>
      )}
      <header className="sj-ed-head">
        <div className="sj-ed-dateblock">
          <div className="sj-ed-datewrap" ref={pickRef}>
            <button
              type="button"
              className="sj-ed-daynav sj-ed-daynav--prev"
              aria-label="前一天"
              title="前一天"
              onClick={() =>
                setDate(isoOf(new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1)))
              }
            >
              <Icon name="chevron-left" size={18} />
            </button>
            <button
              type="button"
              className="sj-ed-datebig"
              aria-haspopup="dialog"
              aria-expanded={calOpen}
              onClick={() => {
                setCalCursor(new Date(d.getFullYear(), d.getMonth(), 1));
                setCalOpen((o) => !o);
              }}
            >
              {bigDate}
            </button>
            <button
              type="button"
              className="sj-ed-daynav sj-ed-daynav--next"
              aria-label="后一天"
              title="后一天"
              onClick={() =>
                setDate(isoOf(new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)))
              }
            >
              <Icon name="chevron-right" size={18} />
            </button>
            {calOpen &&
              (() => {
                const cy = calCursor.getFullYear();
                const cm = calCursor.getMonth();
                const off = (new Date(cy, cm, 1).getDay() + 6) % 7;
                const dim = new Date(cy, cm + 1, 0).getDate();
                const cells: (number | null)[] = [];
                for (let i = 0; i < off; i++) cells.push(null);
                for (let dd = 1; dd <= dim; dd++) cells.push(dd);
                while (cells.length % 7 !== 0) cells.push(null);
                const WD = ["一", "二", "三", "四", "五", "六", "日"];
                const now = new Date();
                const pick = (dd: number) => {
                  setDate(`${cy}-${pad(cm + 1)}-${pad(dd)}`);
                  setCalOpen(false);
                };
                return (
                  <div className="sj-datepick__panel" role="dialog" aria-label="选择日期">
                    <div className="sj-datepick__head">
                      <IconButton
                        icon="chevron-left"
                        label="上个月"
                        onClick={() => setCalCursor(new Date(cy, cm - 1, 1))}
                      />
                      <span className="sj-datepick__month">
                        {cy} 年 {cm + 1} 月
                      </span>
                      <IconButton
                        icon="chevron-right"
                        label="下个月"
                        onClick={() => setCalCursor(new Date(cy, cm + 1, 1))}
                      />
                    </div>
                    <div className="sj-datepick__grid">
                      {WD.map((w) => (
                        <span key={w} className="sj-datepick__wd">
                          {w}
                        </span>
                      ))}
                      {cells.map((dd, i) =>
                        dd === null ? (
                          <span
                            key={`e${i}`}
                            className="sj-datepick__cell sj-datepick__cell--empty"
                          />
                        ) : (
                          <button
                            key={dd}
                            type="button"
                            className={[
                              "sj-datepick__cell",
                              isoDate === `${cy}-${pad(cm + 1)}-${pad(dd)}` ? "sel" : "",
                              now.getFullYear() === cy &&
                              now.getMonth() === cm &&
                              now.getDate() === dd
                                ? "today"
                                : "",
                            ]
                              .filter(Boolean)
                              .join(" ")}
                            onClick={() => pick(dd)}
                          >
                            {dd}
                          </button>
                        ),
                      )}
                    </div>
                    <button
                      type="button"
                      className="sj-datepick__today"
                      onClick={() => {
                        setDate(isoOf(new Date()));
                        setCalOpen(false);
                      }}
                    >
                      回到今天
                    </button>
                  </div>
                );
              })()}
          </div>
          <p className="sj-ed-lunar">{lunarLine}</p>
        </div>

        {weather && (
          <div className="sj-ed-weather" title={`${weather.label} · ${weather.city}`}>
            <Icon name={weather.icon} size={26} />
            <span>{Math.round(weather.temperature)}°C</span>
          </div>
        )}

        <QuickTools
          className="sj-ed-quickbar"
          tools={quickTools}
          value={settings.quickToolsDiary ?? []}
          onChange={(ids) => setSettings({ quickToolsDiary: ids })}
        />

        <div className="sj-ed-actions">
          <div
            className="sj-ed-catwrap"
            onWheel={(e) => {
              if (e.deltaY !== 0) cycleCategory(e.deltaY > 0 ? 1 : -1);
            }}
          >
            <Popover
              label="切换分类"
              align="start"
              trigger={
                <span className="sj-ed-catchip">
                  <span className="sj-cat-dot" style={{ background: category.color }} />
                  <span>{category.label}</span>
                </span>
              }
            >
              {visibleCategories.map((c) => (
                <PopoverItem key={c.key} icon={c.icon} onClick={() => pickCategory(c)}>
                  <span className="sj-cat-dot" style={{ background: c.color }} />
                  {c.label}
                  {(counts[c.key] ?? 0) > 0 && <span className="sj-cat-has">已有</span>}
                </PopoverItem>
              ))}
              <Divider />
              <PopoverItem icon="plus" onClick={() => setAddCatOpen(true)}>
                新增分类
              </PopoverItem>
            </Popover>
          </div>
          <IconButton
            icon="undo"
            label="撤销"
            size={19}
            className="sj-ed-icon sj-ed-optional"
            disabled={!snap?.canUndo}
            onClick={() => apiRef.current?.undo()}
          />
          <IconButton
            icon="redo"
            label="重做"
            size={19}
            className="sj-ed-icon sj-ed-optional"
            disabled={!snap?.canRedo}
            onClick={() => apiRef.current?.redo()}
          />
          <span className="sj-ed-vline" aria-hidden />
          <Popover
            label="插入媒体"
            align="end"
            trigger={
              <span className="sj-ed-more">
                <Icon name="image" size={19} />
              </span>
            }
          >
            <PopoverItem icon="image" onClick={() => apiRef.current?.insertMedia("image")}>
              图片
            </PopoverItem>
            <PopoverItem icon="mic" onClick={() => apiRef.current?.insertMedia("audio")}>
              音频
            </PopoverItem>
            <PopoverItem icon="video" onClick={() => apiRef.current?.insertMedia("video")}>
              视频
            </PopoverItem>
          </Popover>
          <IconButton
            icon="link"
            label="添加链接"
            size={19}
            className="sj-ed-icon"
            disabled={!snap}
            onClick={openLink}
          />
          <Popover
            label="更多操作"
            trigger={
              <span className="sj-ed-more">
                <Icon name="more-horizontal" size={20} />
              </span>
            }
          >
            <PopoverItem icon="pen-line" onClick={() => setSettings({ epigraph: !showEpigraph })}>
              {showEpigraph ? "关闭题记" : "显示题记"}
            </PopoverItem>
            <PopoverItem
              icon="book-open"
              onClick={() => setPhraseIdx((i) => (i + 1) % PHRASES.length)}
            >
              换一句题记
            </PopoverItem>
            <Divider />
            <div className="sj-menu-label">格式</div>
            <PopoverItem onClick={() => apiRef.current?.setHeading(1)}>大标题</PopoverItem>
            <PopoverItem onClick={() => apiRef.current?.setHeading(2)}>小标题</PopoverItem>
            <PopoverItem onClick={() => apiRef.current?.setParagraph()}>正文</PopoverItem>
            <PopoverItem onClick={() => apiRef.current?.toggleBlockquote()}>引用</PopoverItem>
            <PopoverItem onClick={() => apiRef.current?.toggleList(false)}>无序列表</PopoverItem>
            <PopoverItem onClick={() => apiRef.current?.toggleList(true)}>有序列表</PopoverItem>
            <PopoverItem onClick={() => apiRef.current?.toggleCode()}>代码块</PopoverItem>
            <PopoverItem onClick={() => apiRef.current?.insertHr()}>分割线</PopoverItem>
            <PopoverItem onClick={() => apiRef.current?.clearMarks()}>清除格式</PopoverItem>
            <div className="sj-color-row" role="group" aria-label="文字颜色">
              {COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  className="sj-color-swatch"
                  style={{ background: c }}
                  aria-label={`文字颜色 ${c}`}
                  title={`文字颜色 ${c}`}
                  onClick={() => apiRef.current?.toggleColor(c)}
                />
              ))}
            </div>
            <Divider />
            <PopoverItem icon="book-open" onClick={() => apiRef.current?.toggleReading()}>
              {snap?.reading ? "退出阅读模式" : "阅读模式"}
            </PopoverItem>
            <PopoverItem
              icon="moon"
              onClick={() => props.onThemeMode(props.themeMode === "dark" ? "light" : "dark")}
            >
              切换深浅色
            </PopoverItem>
            <PopoverItem icon="sun" onClick={() => props.onThemeMode("system")}>
              跟随系统外观
            </PopoverItem>
            <Divider />
            <PopoverItem icon="file-text" onClick={() => setExportOpen(true)}>
              导出本篇
            </PopoverItem>
            <PopoverItem icon="trash" tone="danger" onClick={() => setDeleteOpen(true)}>
              删除本篇
            </PopoverItem>
          </Popover>
          <span className="sj-ed-status" data-state={snap?.saveState ?? "idle"} aria-live="polite">
            {statusText}
          </span>
        </div>
      </header>

      <div className="sj-ed-main">
        {removed ? (
          <div className="sj-ed-removed">
            <p>本篇已移入回收站。</p>
            <Button variant="primary" onClick={() => setRemoved(false)}>
              重新起笔
            </Button>
          </div>
        ) : (
          <Editor
            key={`${isoDate}:${category.key}:${removed ? "new" : "cur"}`}
            date={isoDate}
            categoryKey={category.key}
            createOnMount={removed}
            apiRef={apiRef}
            onSaved={refreshCounts}
            onSnapshot={setSnap}
          />
        )}
      </div>

      <Dialog
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        title="删除本篇日记？"
        description="删除后会进入回收站，保留 30 天；之后可恢复或彻底删除。"
        footer={
          <>
            <Button onClick={() => setDeleteOpen(false)}>取消</Button>
            <Button variant="destructive" loading={deleting} onClick={confirmDelete}>
              删除
            </Button>
          </>
        }
      />

      <Dialog
        open={linkOpen}
        onClose={() => setLinkOpen(false)}
        title="添加链接"
        description="链接会应用到当前选中的文字；留空并移除则取消已有链接。"
        footer={
          <>
            <Button onClick={() => setLinkOpen(false)}>取消</Button>
            <Button
              onClick={() => {
                apiRef.current?.removeLink();
                setLinkOpen(false);
              }}
            >
              移除链接
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                const url = linkVal.trim();
                if (!/^https?:\/\//i.test(url)) {
                  toast("请输入以 http(s):// 开头的链接", "error");
                  return;
                }
                apiRef.current?.setLink(url);
                setLinkOpen(false);
              }}
            >
              确定
            </Button>
          </>
        }
      >
        <TextInput
          aria-label="链接地址"
          placeholder="https://"
          value={linkVal}
          onChange={(e) => setLinkVal(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              const url = linkVal.trim();
              if (/^https?:\/\//i.test(url)) {
                apiRef.current?.setLink(url);
                setLinkOpen(false);
              }
            }
          }}
        />
      </Dialog>

      <Dialog
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        title="导出本篇"
        description="导出最近一次保存的版本（Markdown 或纯文本）。"
        footer={
          <>
            <Button onClick={() => setExportOpen(false)}>取消</Button>
            <Button onClick={() => void doExport("txt")}>导出 TXT</Button>
            <Button variant="primary" onClick={() => void doExport("md")}>
              导出 Markdown
            </Button>
          </>
        }
      />
      <Dialog
        open={addCatOpen}
        onClose={() => setAddCatOpen(false)}
        title="新增分类"
        description="新建一个日记分类，并立即切换过去。"
        footer={
          <>
            <Button onClick={() => setAddCatOpen(false)}>取消</Button>
            <Button variant="primary" disabled={!newCatLabel.trim()} onClick={() => void quickAddCategory()}>
              添加
            </Button>
          </>
        }
      >
        <TextInput
          label="分类名称"
          placeholder="如 灵感"
          value={newCatLabel}
          onChange={(e) => setNewCatLabel(e.currentTarget.value)}
        />
      </Dialog>
    </section>
  );
}
