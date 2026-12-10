# 素笺 PureNote 0.1.0 · 实测报告与改善清单

> 测试日期：2026-12-09
> 被测包：素笺PureNote_0.1.0_x64-setup.exe（NSIS，debug 配置，SHA-256 FA75992050E49F9FA0FF419077C11A896DE8EBE6860AEF616B0E7C080C5FDEAA）
> 安装位置：C:\Users\Administrator\AppData\Local\PureNote\purenote.exe
> 测试环境：Windows 11 Pro 10.0.26300 / WebView2 158.0.4370.61 / 2560×1440（缩放 100%）/ 应用默认窗口 1180×760
> 测试方式：在真实安装包内通过 WebView2 远程调试（CDP）驱动真实窗口与真实 SQLite，不依赖 mock；另做源码静态审查与自动化门禁复核
> 数据说明：测试期间注入 11 篇跨日期日记、1 篇回收站条目、1 个导入冲突副本、1 张图片、1 条 HTML 注入样本；测试结束后已完整恢复原数据（0 篇日记、5 个内置分类、无媒体/快照），并停止应用、清除本次写入的界面偏好

---

## 0. 一页结论

自动化门禁全部通过，但真实应用仍存在阻断级问题。本次复核：vitest 78 通过、cargo test --lib 71 通过、playwright e2e 21 通过、tsc 0 错误。门禁绿的原因很明确——e2e 跑的是纯浏览器空态壳，单测大量使用 mock/内存库，没有一条覆盖「安装包 + 真实数据 + 720px 正文列 + 媒体 + 历史日期」的组合路径。

用户第一眼看到的「日记布局问题很大」不是错觉，而是一个 CSS 根因加上一串层级/宽度决策叠加出来的结果：

1. 正文列只剩 424px（设计规范 720px），每行约 22 个汉字；1440 宽屏下依然只有 424px，右侧近 400px 空白。
2. 根因是 flex 子项 + auto 左右外边距：.sj-page 设了 max-width:720px 与 margin:0 auto，又处在 display:flex; flex-direction:column 的内容区里；交叉轴 auto margin 使 flex 子项改为「内容收缩」尺寸，而不是拉伸到容器宽度。实测注入 width:100% 后立即变成 720px / 39 字一行（见 §2 P0-1 与截图 _shots/120-width-fixed.png）。
3. 题记 21px 左对齐、标题 24px、正文被包进 424×378 的圆角白卡、工具栏在正文上方、底栏永远显示「已保存」——与设计稿「居中题记 30–34px、无边框正文列、底部轻工具条、状态淡出」几乎相反。

### 必须优先处理的 7 件事

| 编号 | 级别 | 问题 | 状态 | 预估 |
|---|---|---|---|---|
| P0-1 / L1 | P0 | 编辑器正文列 424px，首屏大面积留白、行宽过窄 | ✅ 已修复 (R1) | 0.5 天 |
| P0-2 / F1 | P0 | 历史日记无法打开：时间轴卡片、搜索结果不可点，日历只能「打开今天」，编辑器日期写死今天 | ✅ 已修复 (R1) | 2–3 天 |
| P0-3 / M1 | P0 | 图片/音频/视频全部无法显示（asset 协议未启用，图片 0×0） | ✅ 已修复 (R1) | 0.5 天 |
| P0-4 / M2 | P0 | 媒体未写入 entry_media：媒体计数、含媒体筛选、日历媒体标记、时间轴封面全部失效 | ✅ 已修复 (R1) | 1 天 |
| P0-5 / S1 | P0 | .sujian 导入可路径穿越写任意文件（并可在 GC 阶段删任意文件） | ✅ 已修复 (R1) | 1 天 |
| P1-1 / F5 | P1 | 自定义分类只能建、不能用：写作页/时间轴/搜索全部硬编码 5 个内置分类 | ✅ 已修复 (R1) | 1 天 |
| P1-2 / F6 | P1 | 删除分类无确认、迁移目标写死「生活」；分类内有冲突副本时直接报「未知错误」删不掉 | ✅ 已修复 (R1) | 1 天 |

> 上表 7 项均已在第一轮修复并过自动门禁；完整逐项状态（含部分/未修复项）见 §0.2。

> 如果只能改一行代码：在 AppShell.css 中给 write/timeline 两个视图的 .sj-page 加 width:100%。这不能解决全部问题，但会立刻把「像半成品」的第一印象拉回到「像日记」。

---


### 0.1 缺陷总表（完整清单）

| ID | 级别 | 模块 | 问题摘要 | 依据 | 预估 |
|---|---|---|---|---|---|
| L1 | P0 | 编辑器 | 正文列 424px（应 720），22 字/行 | 实测 | 0.5d |
| F1 | P0 | 全局 | 历史日记不可打开/补记；编辑器日期写死今天 | 实测 | 2–3d |
| M1 | P0 | 媒体 | asset 协议未启用，图片/音视频 0×0 | 实测 | 0.5d |
| M2 | P0 | 媒体 | entry_media 从未写入，媒体统计/筛选/标记失效 | 实测 | 1d |
| S1 | P0 | 安全 | .sujian 导入路径穿越任意文件写/删 | 源码 | 1d |
| L2 | P1 | 全局 | 五页宽度/左边缘不统一（424/422/720/865/880） | 实测 | 1d |
| L3 | P1 | 编辑器 | 题记 21px、正文白卡、层级与设计稿相反 | 实测 | 1d |
| L4 | P1 | 编辑器 | 工具栏位置错、阅读按钮文字堆叠、撤销图标语义错 | 实测 | 0.5d |
| L7 | P1 | 编辑器 | 日期重复、无日期步进 | 实测 | 与 F1 合并 |
| L10 | P1 | 移动端 | 底栏遮住字数/保存状态；工具栏两行 | 实测 | 0.5d |
| L11 | P1 | 设置 | 数据目录溢出压住说明列；按钮宽度不一 | 实测 | 0.5d |
| L12 | P1 | 日历 | 865px 过宽、详情信息过少 | 实测 | 1d |
| L13 | P1 | 时间轴 | 分组头占 150px 行高，144px 空白 | 实测 | 0.5d |
| F3 | P1 | 时间轴 | 分类筛选是死控件 | 实测 | 0.5d |
| F4 | P1 | 时间轴 | 分页可能自循环；日期游标漏同天条目 | 源码 | 1d |
| F5 | P1 | 分类 | 自定义分类无法用于写作/筛选 | 实测 | 1d |
| F6 | P1 | 分类 | 删除无确认、固定迁生活、冲突副本导致失败 | 实测 | 1d |
| F7 | P1 | 数据 | 冲突副本不可见，搜索里重复出现 | 实测 | 1–2d |
| F8 | P1 | 编辑器 | 崩溃草稿不主动提示恢复 | 实测 | 1d |
| F9 | P1 | 搜索 | 搜索结果不可打开 | 实测 | 与 F1 合并 |
| F10 | P1 | 设置 | 清空数据确认后不执行 | 实测 | 0.5d |
| F11 | P1 | 设置 | 诊断导出提示成功但无文件 | 实测 | 0.5d |
| F13 | P1 | 编辑器 | 有序列表/链接/文字颜色/清除格式缺失 | 实测 | 1d |
| F14 | P1 | 全局 | Popover 选中后不关闭 | 实测 | 0.2d |
| S2 | P1 | 安全 | 搜索摘要 HTML 注入 | 实测 | 0.5d |
| S3 | P1 | 安全 | 导入/备份无大小上限，zip bomb/OOM | 源码 | 1d |
| S4 | P1 | 数据 | 导入不校验日期/JSON/sha，id 映射错位 | 源码 | 1d |
| S5 | P1 | 安全 | 应用锁无节流、换 PIN 不验旧 | 实测+源码 | 1d |
| A1 | P1 | 无障碍 | ink-3 对比度 2.9–3.1:1 不达标 | 实测计算 | 0.5d |
| A2 | P1 | 无障碍 | Dialog 无焦点陷阱，Tab 逃到背景 | 实测 | 0.5d |
| L5 | P2 | 编辑器 | 空态占位不显示 | 实测 | 0.2d |
| L6 | P2 | 编辑器 | 状态恒显「已保存」 | 实测 | 0.2d |
| L8 | P2 | 编辑器 | 选区气泡压住首行 | 实测 | 0.5d |
| L9 | P2 | 全局 | 滚动条粗/常驻/双滚动条 | 实测 | 0.5d |
| L14 | P2 | 全局 | 顶栏「更多」死按钮；品牌与标题重复 | 实测+源码 | 0.2d |
| F12 | P2 | 回收站 | 英文 key、无彻底删除 | 实测 | 0.5d |
| F18 | P2 | 搜索 | 筛选 chip 显示 key、日期格式不统一 | 实测 | 0.3d |
| F19 | P2 | 备份 | 无上次备份时间/位置 | 实测 | 0.5d |
| F20 | P2 | 搜索 | 恢复条目后 FTS 未重建 | 源码 | 0.3d |
| S6 | P2 | 安全 | staging 明文残留 | 源码 | 0.5d |
| S7 | P2 | 安全 | KDF 参数无边界校验 | 源码 | 0.3d |
| S8 | P2 | 诊断 | 隐私开关写死 false | 源码 | 0.2d |
| A3 | P2 | 无障碍 | 无 aria-pressed/禁用态；activeMarks 失效 | 实测+源码 | 0.5d |
| A4 | P2 | 无障碍 | 移动端触控目标 36px | 实测 | 0.5d |
| A5 | P2 | 无障碍 | 日历 grid 语义与日期可访问名缺失 | 源码 | 0.5d |
| A6 | P2 | 无障碍 | 图标导航无 tooltip | 实测 | 0.3d |
| M3 | P2 | 媒体 | 缩略图只写不读 | 源码 | 0.5d |

### 0.2 改善状态总表（截至第四轮修复，逐项标注）

> 图例：✅ **已修复**＝代码已改并过自动门禁（cargo/vitest/e2e），标「装机复验」者仍需装机做端到端确认；⚠️ **部分修复**＝主问题已缓解但留有明确未完成子项；❌ **未修复**＝本轮仍未处理。括号内为完成轮次（R1–R4）。
> 结论：编号缺陷 48 项（含附录 V1）中，**已修复 48 项、部分修复 0 项、未修复 0 项**（R5 清零 8 项未修复，R6 清零 5 项部分修复）。另「启动 cmd 黑窗」已修复，平台/发布闸门项维持未闭环（需真机与人工评审，未伪造）。**5 个 P0 阻断项与全部 P1/P2 编号缺陷均已修复并过自动门禁。**

| 编号 | 级别 | 一句话 | 状态 | 备注 |
|---|---|---|---|---|
| L1 / P0-1 | P0 | 正文列 424→720 | ✅ 已修复 (R1) | 装机复验宽度/字每行 |
| F1 / P0-2 | P0 | 历史日记可打开（路由+日期步进） | ✅ 已修复 (R1) | 深链/刷新保留路由（可选项）未做 |
| F9 | P0 | 搜索结果可打开 | ✅ 已修复 (R1) | 合并入 F1 路由 |
| M1 / P0-3 | P0 | asset 协议启用、媒体可显示 | ✅ 已修复 (R1) | 装机复验 naturalWidth>0 |
| M2 / P0-4 | P0 | save 同步 entry_media | ✅ 已修复 (R1) | 计数/筛选/标记/封面恢复 |
| S1 / P0-5 | P0 | 导入路径穿越防护 | ✅ 已修复 (R1) | 单测覆盖恶意名拒绝 |
| F5 / P1-1 | P1 | 自定义分类可用 | ✅ 已修复 (R1) | useCategories 全接入 |
| F6 / P1-2 | P1 | 删分类确认+迁副本 | ✅ 已修复 (R1) | 二次确认+迁移含冲突副本 |
| F3 | P1 | 时间轴筛选生效 | ✅ 已修复 (R1) | 本地按分类过滤再分组 |
| F7 | P1 | 冲突副本入口+搜索标记 | ✅ 已修复 (R4) | 设置「冲突副本」列表+可移除 |
| F8 | P1 | 崩溃草稿主动提示恢复 | ✅ 已修复 (R4) | 启动检测今日草稿并切换提示 |
| F10 | P1 | 清空数据真实执行 | ✅ 已修复 (R2) | soft_delete_all 进回收站 |
| F11 | P1 | 诊断后端落盘 | ✅ 已修复 (R2) | 另存为→真实写文件 |
| F14 | P1 | Popover 选中即关 | ✅ 已修复 (R1) | — |
| F13 | P1 | 有序列表/链接(去prompt)/颜色/清除格式 | ✅ 已修复 (R3) | 更多菜单补三项+内联链接 |
| S2 | P1 | 搜索摘要 HTML 转义 | ✅ 已修复 (R1) | 仅 `<mark>` 可信 |
| S3 | P1 | 导入大小上限/zip bomb | ✅ 已修复 (R2) | take 硬上限+计数校验 |
| S4 | P1 | 导入深校验+entry id 映射 | ✅ 已修复 (R2) | 单测覆盖重映射 |
| S5 | P1 | 应用锁节流+改 PIN 验旧 | ✅ 已修复 (R3) | 指数退避持久化 |
| A1 | P1 | ink-3 对比度达标 | ✅ 已修复 (R1) | 浅/深双值提升 |
| A2 | P1 | Dialog/Sheet 焦点陷阱 | ✅ 已修复 (R2) | Tab 循环+关闭归还焦点 |
| L3 | P1 | 题记居中放大 | ✅ 已修复 (R2) | clamp(26,3vw,34) 居中 |
| L4 | P1 | 工具栏位置/按钮 | ✅ 已修复 (R6) | 撤销/重做图标由 chevron 改为 undo/redo（新增 svg），canUndo/canRedo 禁用态、工具栏移底部 |
| L7 | P1 | 日期重复/无步进 | ✅ 已修复 (R1) | 页头 ‹ › 步进已加 |
| L10 | P1 | 移动端底栏遮挡/工具栏两行 | ✅ 已修复 (R6) | 工具栏移动端横滚；write/timeline 移动端 padding-bottom 恢复 84px 安全区，footer 不被导航遮挡 |
| L11 | P1 | 数据目录溢出压列 | ✅ 已修复 (R1) | min-width:0+break-all |
| L2 | P1 | 五页宽度/左边缘统一 | ✅ 已修复 (R5) | 全站统一 .sj-page 720 列（含 --wide 收窄）；e2e 断言五视图左边缘差异≤1px、宽≥640 |
| L12 | P1 | 日历过宽 865→720/详情条目 | ✅ 已修复 (R5) | 统一 720 列（865→720 与全站对齐）；calendar_month 增当日条目摘要（标题/首句/媒体数≤3），详情可点条目打开 |
| L13 | P1 | 时间轴分组头 150px 空白 | ✅ 已修复 (R5) | VirtualList 改变高（分组头 44 / 卡片 150）+ 稳定 row.key，消除 144px 空白 |
| F4 | P1 | 时间轴分页自循环/游标漏项 | ✅ 已修复 (R5) | loadingRef 防重入、effect 仅一次；(entry_date,created_at,id) 复合游标，cargo 用例验不漏/不重 |
| L5 | P2 | 空态占位显示 | ✅ 已修复 (R3) | 装饰由 state 计算 |
| L6 | P2 | 保存状态恒显「已保存」 | ✅ 已修复 (R6) | idle 已隐藏；saved 显示 1.5s 后淡出隐藏（Editor showSaved 计时器） |
| L14 | P2 | 顶栏「更多」死按钮 | ✅ 已修复 (R3) | 移除死按钮+主题 title |
| L8 | P2 | 选区气泡压住首行 | ✅ 已修复 (R5) | 上方空间<48px 翻到选区下方，左右夹在容器内（coordsAtPos） |
| L9 | P2 | 滚动条粗/常驻/双滚动条 | ✅ 已修复 (R5) | 内容区/侧栏/列表自定义细滚动条（悬停显现）；html/body/#root 固定，滚动仅在单一容器 |
| F12 | P2 | 回收站中文+彻底删除 | ✅ 已修复 (R3) | purge_entry 物理删 |
| F18 | P2 | 搜索日期/分类 key 中文化 | ✅ 已修复 (R3) | 「YYYY年M月D日」 |
| F19 | P2 | 上次备份时间/位置 | ✅ 已修复 (R6) | 时间/文件/篇数已显示；新增「打开位置」→ reveal_path 打开备份所在目录 |
| F20 | P2 | 恢复/导入重建 FTS | ✅ 已修复 (R3) | restore_entry 事务内重建 |
| M3 | P2 | 缩略图读取 | ✅ 已修复 (R6) | 时间轴封面用 .t256 sidecar；导入图片按 sha 重新生成 t256/t1024 sidecar（write_sidecars_from_main + cargo 用例），导入后封面不再破图 |
| S6 | P2 | staging 明文清理 | ✅ 已修复 (R4) | 启动 cleanup_staging |
| S7 | P2 | KDF 参数边界校验 | ✅ 已修复 (R3) | 拒弱/超大参数 |
| S8 | P2 | 诊断真实隐私开关 | ✅ 已修复 (R5) | diagnostics 读真实 app_lock 状态（collect/save 取 State<Db>）；网络/遥测为不存在能力恒 false |
| A3 | P2 | aria-pressed/禁用态/activeMarks | ✅ 已修复 (R3) | 修复选中加粗不高亮 |
| A4 | P2 | 移动端 44px 触控 | ✅ 已修复 (R4) | ≤600px 44×44+横滚 |
| A5 | P2 | 日历 grid 语义+日期可访问名 | ✅ 已修复 (R4) | row/gridcell/columnheader |
| A6 | P2 | 图标导航 tooltip | ✅ 已修复 (R3) | 侧栏/底栏 title |
| V1 | P2 | 主题按钮丢失「跟随系统」 | ✅ 已修复 (R5) | toggleTheme 循环 浅/深/跟随系统，不再把 system 永久改成显式值 |
| 额外 | — | 启动 cmd 黑窗 | ✅ 已修复 (R1) | windows_subsystem |
| 平台 | — | 生物识别/通知/托盘/WorkManager/相机/录音/波形/poster/真机 IME/Android KAT/Security 审查/抓包零外联证据 | ❌ 未闭环 | 真机/发布闸门，需可用设备与评审，未伪造 |

## 1. 测试环境与方法

### 1.1 样本

| 项目 | 内容 |
|---|---|
| 窗口 | 默认 1180×760；另测 1440×900 / 1024×768 / 768×900 / 390×844 / 360×800 |
| 数据 | 2026-09 至 2026-12 共 11 篇，含同日两分类、回收站条目、超长文、HTML 样本、1 张图片 |
| 视图 | 写日记 / 时间轴 / 日历 / 搜索 / 设置 / 锁定屏 |
| 主题 | Light / Dark（逐页截图） |
| 交互 | 真实键盘输入、选区、菜单、弹层、Tab、Esc、原生窗口缩放 |
| 未覆盖 | macOS/Android、真实中文输入法、原生保存/打开对话框、卸载流程、≥1000 条滚动性能、系统级 200% 字体缩放 |

### 1.2 自动化门禁复核

| 命令 | 结果 |
|---|---|
| node node_modules/vitest/vitest.mjs run | 78 passed |
| node node_modules/typescript/bin/tsc --noEmit | 0 error |
| node node_modules/@playwright/test/cli.js test | 21 passed |
| cargo test --lib（%USERPROFILE%\.cargo\bin） | 71 passed |

门禁的覆盖缺口（建议补的回归用例写在 §7.3）：

- e2e 只在 Vite 浏览器壳内跑，isTauri() 为 false，所有 SQLite/媒体/日历/锁屏路径被跳过；
- 响应式用例只断言「无横向滚动」，没有断言「正文列 = 720px / 每行 34–40 字」；
- 时间轴/日历用例没有真实条目，空态永远「正确」；
- 媒体单测只断言 DB 行和 img 节点存在，没有断言图片真的加载成功（naturalWidth > 0）。

---

## 2. 阻断级问题（P0）

### P0-1 / L1　编辑器正文列被压缩到 424px，首屏大面积留白

现象（实测，1180×760 默认窗口）

- 日期头、题记、标题、工具栏、正文卡、字数/保存状态全部挤在宽 424px 的一列里，x 从 488 到 912；右侧 268px 空白。
- 正文每行约 22 个汉字（17px 字号），远低于设计规范的「34–40 字/行」。
- 1440×900 下仍是 424px，只是整列被推到中间；1024、768 下同样 424px。
- 同一窗口里，搜索页 720px、日历页 865px、设置页 880px，各页左边缘分别为 488 / 340 / 260 / 260，页面之间不在一条竖线上。

| 视图 | 实测宽度（1180 窗口） | 设计目标 |
|---|---:|---:|
| 写日记（正文列） | 424px（22 字/行） | 720px（34–40 字/行） |
| 时间轴（空态 / 有数据） | 422 / 720px | 720px |
| 日历 | 865px | 740px |
| 搜索 | 720px | 720px |
| 设置 | 880px | 620–760px |

根因（已定位并用注入验证）

~~~css
/* src/features/pages.css:2-6 */
.sj-page {
  max-width: var(--sj-content-max); /* 720px */
  margin: 0 auto;
  display: flex;
  flex-direction: column;
}
~~~

~~~css
/* src/components/AppShell.css:162-169 —— 写日记/时间轴时，内容区是 flex 纵向容器 */
.sj-content[data-view="write"],
.sj-content[data-view="timeline"] {
  overflow: hidden;
  display: flex;
  flex-direction: column;
}
~~~

在 flex 容器中，交叉轴存在 auto 外边距时 align-self:stretch 失效，子项按内容宽度收缩；margin:0 auto 只负责把这块「收缩后的宽度」居中。于是 .sj-page 的宽度由最长的一行内容决定（工具栏约 424px），而不是 720px。日历/搜索/设置因为内容区是普通块级流，所以能正常撑满。

验证：在真实应用注入 .sj-page{width:100%} 后，页面立刻变为 x=340, w=720，约 39 字/行（截图 _shots/120-width-fixed.png）。这证明根因判断成立，而不是字体或窗口尺寸问题。

![默认 1180 窗口：正文列只有 424px，右侧大片空白](_shots/10-write-1180.png)

![注入 width:100% 后：720px / 39 字一行（仅验证根因）](_shots/120-width-fixed.png)

修复（最小改动）

~~~css
/* AppShell.css —— 只作用于两个 flex 视图，避免影响日历/设置 */
.sj-content[data-view="write"] .sj-page,
.sj-content[data-view="timeline"] .sj-page {
  width: 100%;
}
~~~

或把 .sj-page 改为 width: min(100%, var(--sj-content-max));，同时保留 margin-inline:auto。

验收

- 1180/1440 窗口下 .sj-page 宽度 = 720px（窗口不足时 = 内容区宽度）；
- 17px 正文字号下，中文每行 34–40 字；
- 时间轴空态与有数据态宽度一致，不再出现 422→720 的跳变；
- 加一条 e2e：断言 .sj-page 宽度的最小值（≥ 640），而不是只断言 scrollWidth === innerWidth。

---

### P0-2 / F1　历史日记打不开、也补记不了（核心链路断路）

现象（实测）

- 时间轴卡片可 hover、可切分类，但点击没有任何反应（视图仍停在 timeline）。
- 搜索结果 li 有 cursor:pointer 和 hover 背景，点击不跳转。
- 日历选中 12 月 8 日，详情按钮写的是「打开今天的日记」，点击后进入编辑器，日期仍是「2026年12月9日」——即使今天没有该分类日记，也不会打开 12 月 8 日。
- 日历空日期的「补记一篇」同样只调用 onNavigate("write")，落到今天。
- 编辑器日期硬编码 new Date()，页面上没有任何日期前后切换控件（设计稿的 ‹ 日期 › 缺失）。

证据

- 时间轴点击后 data-view 仍为 timeline（实测）；日历点 8 日后 data-view=write，日期 2026年12月9日（实测）。
- 代码：[TimelinePage.tsx:63-66](PureNote/src/features/timeline/TimelinePage.tsx#L63-L66) 未传 onOpen；[DayCard.tsx:22](PureNote/src/features/timeline/DayCard.tsx#L22) 的 onClick 永远是空调用。
- [SearchPage.tsx:161-168](PureNote/src/features/search/SearchPage.tsx#L161-L168) 没有点击处理。
- [CalendarPage.tsx:133-140](PureNote/src/features/calendar/CalendarPage.tsx#L133-L140) 固定 onNavigate("write")。
- [EditorPage.tsx:41-43](PureNote/src/features/editor/EditorPage.tsx#L41-L43) 日期来自 new Date()。

影响：这是日记产品的「回顾」主链路。用户写完当天后，无法从任何入口重新打开那篇日记（只能靠搜索命中后看摘要），也无法给过去某天补记。时间轴和日历因此退化为「统计图」，而不是「日记本」。

建议（需要一次小的路由改造）

1. 在 App 层引入 route = { view, entryId?, date?, category? }，替代单一 ViewId；
2. EditorPage 接收 date/category/entryId，按参数加载，并支持 ‹ › 日期步进与「回到今天」；
3. TimelinePage 把 onOpen(entryId) 传给 DayCard，并接上搜索结果的点击；
4. 日历详情按所选日期提供「打开」与「补记」两个明确操作；
5. 深链/刷新后保留当前路由（可选）。

验收：时间轴任一张卡片 → 打开该篇正文；搜索任一条 → 打开该篇；日历选 12 月 8 日 → 打开 12 月 8 日（不存在则该日该分类为空态，可写）；返回可回到原视图（桌面可先不做浏览器历史）。

---

### P0-3 / M1　图片/音频/视频无法显示（asset 协议未启用）

现象（实测）

- 在正文粘贴 1×1 PNG，插入成功，但 img 的 naturalWidth=0、渲染宽高 0；fetch(img.src) 直接 TypeError: Failed to fetch。
- img.src = http://asset.localhost/6ba20a89...webp，而媒体文件实际在 %APPDATA%\com.purenote.app\media\6ba20a89...webp。
- 同一路径同样会导致 audio controls、video controls 的源加载失败（本次未单独造音视频样本，机制相同）。

证据

- tauri.conf.json 只有 CSP，没有 app.security.assetProtocol；capabilities/default.json 也没有 asset 协议权限。
- [media/mod.rs:210](PureNote/src-tauri/src/media/mod.rs#L210) 的 url 只返回文件名（相对名），[Editor.tsx:108](PureNote/src/features/editor/Editor.tsx#L108) 却直接 convertFileSrc(asset.url)；convertFileSrc 需要可解析的绝对路径或配置好的 asset scope。
- 截图 _shots/89-image.png（插入后仍为空）、实测 naturalWidth=0。

修复

1. 在 tauri.conf.json 增加：
   ~~~json
   "security": {
     "csp": "...",
     "assetProtocol": { "enable": true, "scope": ["$APPDATA/media/**"] }
   }
   ~~~
   并在 capabilities 中放行 asset 协议；
2. 后端 url 返回 media 目录内的绝对路径（或返回文件名 + 暴露 mediaDir），前端 convertFileSrc(join(mediaDir, filename))；
3. 缩略图字段（t256/t1024）目前只写不读，应让时间轴/日历真正使用；
4. 加一条安装包内测试：插入图片 → 重启 → 图片仍可见；音频可播放；视频可全屏。

验收：插入图片后 img 的 naturalWidth > 0；重启后仍可见；媒体文件缺失时显示明确占位而不是 0×0 空白；CSP 控制台无 asset 报错。

---

### P0-4 / M2　媒体没有写入 entry_media，媒体相关功能全部失真

现象（实测）

- 粘贴图片后 media_assets 有 1 行，但 entry_media 为 0 行。
- 因此：搜索「含媒体」筛选返回 0；日历日期没有媒体标记；时间轴卡片 mediaCount=0、封面永远不出现；删除日记时也不会把图片标记进撤销窗口（磁盘泄漏）。

根因

- 前端从未调用 linkMedia：[client.ts:241](PureNote/src/ipc/client.ts#L241) 定义了 linkMedia，全仓没有调用点。
- 后端 save_entry 不解析正文里的 mediaId 自动维护关联（repository.rs 中没有 save 时的引用同步）。
- 现有「导出 media 数 = 1」来自对 media_assets 全表的统计，而不是引用关系，所以备份/导出看似正常，掩盖了关联缺失。

修复

1. 在 save_entry 事务内解析 body_json，收集 image/audio/video 节点的 mediaId，与 entry_media 做差量同步（新增/删除）；
2. 或在插入/删除媒体节点时显式调用 link_media/unlink_media，并在保存事务里校验；
3. 删除/恢复条目时同步 mark_deleted/restore 关联媒体；
4. 导出/备份以「被引用媒体 ∪ 全量媒体」的明确策略为准，并写测试固定。

验收：插入图片 → entry_media 有 1 行；搜索「含媒体」命中；日历出现媒体小方块；时间轴出现封面（video>image>audio）；删除日记后媒体进入撤销窗口。

---

### P0-5 / S1　.sujian 导入可路径穿越写入任意文件（安全，源码审查）

问题（静态审查，高置信）

- 导入时媒体文件名 m.name 直接来自压缩包内的 data.json，未做 basename/相对路径校验：[transfer/mod.rs:558](PureNote/src-tauri/src/transfer/mod.rs#L558) 的 media_dir.join(&m.name) + fs::write；[transfer/mod.rs:573](PureNote/src-tauri/src/transfer/mod.rs#L573) 把该路径写进 media_assets.path。
- 恶意包可构造 media/../../AppData/Roaming/Microsoft/Windows/Start Menu/Programs/Startup/x.bat，或直接绝对路径（Windows 下 Path::join 遇绝对路径会替换）。
- 更严重的是：该路径被持久化后，30 天后 GC 会 remove_file(path)，把「任意文件写」放大为「任意文件删除」（[media/mod.rs:391](PureNote/src-tauri/src/media/mod.rs#L391)）。
- .sujianx 走同一条「解密→重打包→导入」路径，风险相同。

修复

1. 强制 name == {sha256}.{ext}，ext 白名单（webp/mp3/mp4/...）；
2. 拒绝 / \ : ..、绝对路径、NUL、空名；
3. 写入前 canonicalize(media_dir) 并断言 dest.starts_with(media_dir)；
4. DB 只存相对文件名，运行期拼路径；
5. 对 entry_media/data.json 的 id、date、sha 做同样严格校验（见 §3 S4）。

验收：构造带 ../ 或绝对路径成员的包，导入必须整体 VALIDATION 失败且数据库零改动；补一条 cargo 安全用例。

---

## 3. 高优先级问题（P1）

### 3.1 布局与视觉

#### L2　各页面内容宽度/左边缘不统一（实测）

- 写日记 424、时间轴 422/720、日历 865、搜索 720、设置 880；左边缘 488/340/260/260。
- 设计规范要求同一套导航、间距、边框规则；实际每个页像不同产品。
- 建议：统一内容列 720（日历 740、设置 660），所有页面共享同一个 PageContainer；侧栏固定时左边缘一致。
- 验收：五个视图的 getBoundingClientRect().left 差异 ≤ 1px（宽屏下）。

#### L3　题记/标题/正文的层级与设计稿相反（实测）

- 题记 21px 左对齐（规范 30–34px，居中、低权重），标题 24px 在下方；正文被包成 424×378 的圆角白卡，四周留白，像「表单里的富文本框」。
- 设计稿是：题记 30–34px → 日期细线 → 25px 标题 → 无边框正文列；正文列高度占满剩余空间。
- 证据 _shots/10-write-1180.png、_shots/24-reload.png；[pages.css:64-75](PureNote/src/features/pages.css#L64-L75)、[editor.css:43-54](PureNote/src/features/editor/editor.css#L43-L54)。
- 建议：题记 clamp(26px,3vw,34px) 居中；标题 25px；.sj-pm 去边框/去圆角/透明背景，正文列占满高度；页脚紧贴内容底部而不是页面底部。
- 验收：首屏正文可视高度 ≥ 340（1180×760）；截图与设计稿同层级。

#### L4　工具栏位置与「阅读」按钮排版错误（实测）

- 工具栏在标题和正文之间（规范：底部固定轻工具条或仅选区气泡，不要两套重复）。
- 「阅读」按钮同时有图标和文字，但按钮只有 38×36，display:inline-grid 导致图标与「阅读」上下堆叠，看起来像坏掉（_shots/10-write-1180.png 右上）。
- 撤销/重做使用 chevron-left/right（‹ ›），语义像「上一页/下一页」，且永远可点。
- 建议：工具栏移到底部固定；阅读按钮加宽或仅图标 + tooltip；补 undo/redo 图标；按 canUndo/canRedo 禁用。
- 验收：工具栏不挤压正文；按钮无换行；禁用态可见。

#### L7　日期信息重复、无日期步进（实测）

- 顶栏「素笺 · 今天」+ 页内「2026年12月9日 · 星期三」重复表达同一天；设计稿的 ‹ 12月9日 › 步进缺失。
- 建议：顶栏只保留页面名（写日记）或移除 hint；页头日期步进用于切换日期（与 P0-2 合并）。
- 验收：日期只出现一次主导航层级；左右箭头可切日并加载对应日记。

#### L10　移动端底部导航遮住字数/保存状态（实测）

- 390×844：.sj-ed-foot 顶部 791、底部 824；底部导航 780–844，状态完全被盖住。
- 工具栏在 390 宽下换行成 2 行（高度 109px），「更多/插入」掉到第二行，阅读图标孤零零在右侧。
- 建议：write 视图 padding-bottom 至少 76px 且不被 [data-view=write] 覆盖；工具栏改为横向滚动（不换行）或收纳为「+」；footer 在导航上方。
- 验收：390 宽下「约 N 字 / 已保存」完整可见；工具栏单行可横向滚动。

![390 宽：工具栏两行、底部导航遮住字数/保存状态](_shots/60-mobile-write.png)

#### L11　设置「数据目录」路径溢出，压住说明列（实测）

- 路径 C:\Users\...\com.purenote.app 从控件列 (190px) 溢出到第三列，与「本地优先：日记数据库…」文字重叠（_shots/53-settings-data.png、_shots/41-dark-set-5.png）。
- 同页按钮宽度不一：打开目录/创建快照 190px，导出诊断/查看/导出/清空为自适应 65–100px，视觉参差。
- 建议：路径单独占整行、word-break:break-all 或省略 + 复制按钮；控件列统一宽度（建议 220px）；危险操作单独分组。
- 验收：三列不重叠；同组按钮同宽；路径可完整复制。

![设置-数据管理：路径溢出压住第三列说明](_shots/53-settings-data.png)

#### L12　日历过宽、信息密度过低（实测）

- 1180 下 865px 宽，7 列每格 119×56，数字在左上，大片空白；日期详情占据 865 宽却只有「work / life + 一个按钮」。
- 规范日历 740px、日期格至少 44×44；当前视觉上像「周计划表」。
- 建议：限制 740；日期数字居中或左上统一；详情面板列出当日条目（标题/首句/媒体数），提供打开/补记。
- 验收：1180 下日历宽 740；详情有 1–3 条条目摘要。

![日历：865px 宽、日期详情只有 work/life](_shots/32-calendar-data.png)

#### L13　时间轴分组标题占用 150px 定高行（实测）

- 「2026 年 · 12 月」在 y=256，首张卡在 y=400，中间 144px 空白；分组头与卡片共用一个 ROW_H=150 的虚拟行（[TimelinePage.tsx:109](PureNote/src/features/timeline/TimelinePage.tsx#L109)、[VirtualList.tsx:63](PureNote/src/features/timeline/VirtualList.tsx#L63)）。
- 同时卡片内容高 147 正好卡在 150 行高里，字号/标题一变就会裁切或重叠。
- 建议：分组头单独 40px 行高并计入偏移；行 key 用 row.key 而不是 start+i；必要时测量行高。
- 验收：分组头下方无 >40px 空白；卡片不裁切。

![时间轴：分组头与首卡之间 144px 空白；英文 key；标题在摘要中重复](_shots/30-timeline-data.png)

### 3.2 功能与交互

#### F3　时间轴的分类筛选是死控件（实测）

- 点「工作」chip 后高亮变化，但列表卡片数不变（仍是全部条目）。
- 代码：[TimelinePage.tsx:21](PureNote/src/features/timeline/TimelinePage.tsx#L21) 的 filter 只用于样式；timelinePage 无 category 参数。
- 建议：IPC 增加 category 过滤并重新分页；或本地按 categoryKey 过滤后再分组。过滤时保留「当天其它分类」还是只显示命中分类，需要产品定义。
- 验收：点「工作」后只显示含工作分类的日期卡片；计数与筛选一致。

#### F4　时间轴分页可能自循环且游标会漏同天条目（源码审查，待复现）

- load 依赖 loading，effect 依赖 load：每次请求结束 setLoading(false) → load 换身份 → effect 再触发一次请求（[TimelinePage.tsx:28-46](PureNote/src/features/timeline/TimelinePage.tsx#L28-L46)）。本次因每次返回同一页且 DOM 无变化，未观察到可见闪烁，但请求/数据库读会持续发生。
- 游标只用 entryDate，后端 entry_date < ?：同一天有多个分类时，若一页在当天中途截断，剩余条目永久丢失（[repository.rs:629](PureNote/src-tauri/src/db/repository.rs#L629)）。
- 建议：用 ref 防重入；effect 只跑一次；改为 (entry_date, created_at, id) 复合游标。
- 验收：连续请求次数稳定（不随滚动无限增长）；100 天×2 分类数据分页无重复/漏项（自动化用例）。

#### F5　自定义分类只能「建」，不能「用」（实测）

- 设置里新增「阅读笔记」成功；写作页分类 Popover 仍然只有 5 个内置分类（_shots/52-editor-cat-popover.png）；时间轴/搜索筛选同样只有内置。
- 根因：[types.ts:20](PureNote/src/features/types.ts#L20) 的静态 CATEGORIES 被 EditorPage/TimelinePage/SearchPage 直接引用；分类面板却用后端 listCategories。
- 影响：自定义分类永远没有日记，删除时也无数据可迁；功能形同虚设。
- 建议：抽 useCategories()（Tauri 走 listCategories，浏览器回退内置），三个页面与筛选/下拉全部改为动态；给分类一个稳定的 label 映射。
- 验收：新增自定义分类后无需重启即可在写作页选中并保存；时间轴/搜索筛选出现该分类；日历/回收站显示中文标签。

#### F6　删除分类没有确认、迁移目标写死，遇到冲突副本直接失败（实测 + 源码）

- 设置 → 分类管理 → 删除：无二次确认，直接把条目迁到「生活」（[CategoriesPanel.tsx:49-58](PureNote/src/features/settings/CategoriesPanel.tsx#L49-L58)），且不告知迁移/降级数量。
- 后端只迁移 is_conflict=0 的条目（[repository.rs:136](PureNote/src-tauri/src/db/repository.rs#L136)），分类里若有 is_conflict=1 的副本，DELETE category 触发外键失败。实测返回「发生未知错误，你的内容仍安全保存在本机。」，分类删不掉。
- 建议：先弹 Dialog 展示「N 篇迁移 / M 篇降级为冲突副本」，提供目标分类选择；后端迁移同时处理冲突副本（或先删除/改派），校验剩余引用后给出明确 Conflict 文案。
- 验收：有冲突副本的分类可删除；取消不产生任何写入；提示含影响数量。

#### F7　冲突副本不可见，只在搜索里以「重复结果」出现（实测）

- 导入 11 篇冲突副本后：时间轴卡片数没有增加（不含副本）、日历不变；搜索「海边」却返回 2 条按日期分类完全相同的结果。
- 后端所有列表查询都过滤 is_conflict=0（分类/时间轴/日历/回收站），但搜索没有过滤（[repository.rs:448](PureNote/src-tauri/src/db/repository.rs#L448)）。也没有「冲突副本」管理入口。
- 影响：导入/恢复时告诉用户「N 篇保留为可见副本」，实际用户几乎找不到；搜索里又出现无标记的重复内容，困惑。
- 建议：新增冲突副本列表/标记（时间轴角标、设置页入口），或至少在搜索结果加「冲突副本」标签并支持打开；统一各查询对 is_conflict 的口径。
- 验收：导入冲突后能在明确入口看到副本并合并/删除；搜索不出现无法区分的重复项。

#### F8　崩溃后的草稿恢复不会主动提示（实测）

- 强杀进程前正文 8 字、状态「未保存」；重启后应用默认打开「工作」（有日记的分类），没有任何恢复提示；草稿实际存在 drafts(2026-12-09:mood)。
- 手动切到「心情」后，正文恢复为「草稿恢复测试内」并 toast「已恢复未保存的草稿」——机制本身可用，但发现路径不可用。
- 另外恢复后状态立刻显示「已保存」，而草稿并未落库（误导）。
- 建议：启动时扫描 drafts，优先打开最近草稿的分类并提示「检测到 X 篇未保存草稿」，提供「恢复 / 丢弃」；恢复后状态应为「未保存」并自动保存一次。
- 验收：强杀 → 重启即看到提示并可一键恢复；不切分类也不会丢。

#### F9　搜索结果不可打开（实测/源码）

- 结果有 hover、有 pointer，但无点击处理（[SearchPage.tsx:161-168](PureNote/src/features/search/SearchPage.tsx#L161-L168)）。
- 建议：与 P0-2 一并接路由；键盘 Enter 打开当前项。
- 验收：点击/回车打开对应日记。

#### F10　「清空所有数据」确认后什么都不做（实测）

- Dialog 明说「当前阶段不会真正执行」，点「仍然清空」只 toast「清空数据将在后续里程碑接入」。这是 destructive 按钮的假动作（[SettingsPage.tsx:688-707](PureNote/src/features/settings/SettingsPage.tsx#L688-L707)、[SettingsPage.tsx:692](PureNote/src/features/settings/SettingsPage.tsx#L692)）。
- 建议：要么实现后端单事务清空（进回收站/彻底删除分开），要么隐藏入口；不要保留「确认了但没发生」的危险按钮。
- 验收：操作后数据状态与提示一致；失败可回滚。

#### F11　「导出诊断」提示成功但磁盘没有文件（实测）

- 点击后 toast「诊断包已导出：purenote-diagnostics-...json（默认下载目录）」，但 %USERPROFILE%\Downloads 无该文件。
- 根因：前端用 a download + blob（[client.ts:92-102](PureNote/src/ipc/client.ts#L92-L102)），WebView2 没有下载处理器；后端 collect_diagnostics 只返回 JSON，不落盘。
- 建议：加后端命令「保存诊断」（dialog.save + fs::write），返回真实路径并显示；或改用 Tauri dialog/fs 插件。
- 验收：点击后在用户选择的目录出现文件，toast 显示真实路径；不含正文/密钥。

#### F13　有序列表、链接、文字颜色、清除格式缺失（实测/源码）

- 工具栏只有「无序列表」；toggleList(true) 有能力但无入口。
- 「更多格式」只有删除线/高亮/引用/代码块/大标题/小标题/正文；缺链接、文字颜色、清除格式。
- 链接只能通过选区气泡的 window.prompt("链接地址")，无校验、无编辑/移除。
- 建议：一级或更多菜单补「有序列表」；更多菜单补链接（内联输入）、文字颜色（低饱和色板）、清除格式；移除 prompt。
- 验收：与测试清单 §2 的工具栏三级逐项一致。

#### F14　Popover 选中后不自动关闭（实测）

- 点「更多格式 → 引用」后菜单仍然打开（实测 sj-pop__panel 仍为 1），继续点击会挡住正文；分类 Popover 同样要点击外部才关。
- 建议：PopoverItem/分类项点击后 onClose；菜单项支持键盘 Enter 后关闭。
- 验收：任选菜单项后弹层立即消失，焦点回到编辑器。

### 3.3 安全与健壮性

#### S2　搜索摘要把日记正文当 HTML 注入（实测 + 源码）

- build_snippet 只插入 mark，不转义原文（[repository.rs:392-426](PureNote/src-tauri/src/db/repository.rs#L392-L426)）；FTS 的 snippet() 同样原样返回（[repository.rs:482](PureNote/src-tauri/src/db/repository.rs#L482)）。
- 前端 dangerouslySetInnerHTML（[SearchPage.tsx:167](PureNote/src/features/search/SearchPage.tsx#L167)）。
- 实测：正文含 b 标签时搜索结果显示真正的加粗；img 被 CSP 拦掉了事件（当前 CSP 无 script-src unsafe-inline），但 HTML/CSS/链接注入已成立；恶意 .sujian 包可直接投递这类正文。
- 建议：后端返回 {before, match, after} 结构化片段或对原文做 HTML 转义再插 mark；前端用文本节点拼 mark，删除 dangerouslySetInnerHTML。
- 验收：搜索 img onerror 样本只显示文本，无 DOM 节点；单测覆盖。

#### S3　导入/备份无大小上限，可 zip bomb / OOM（源码审查）

- read_zip_bytes、manifest.files、header.objects 均无条数/总字节限制；媒体全部读入内存（[transfer/mod.rs:393](PureNote/src-tauri/src/transfer/mod.rs#L393)、[backup/mod.rs:315](PureNote/src-tauri/src/backup/mod.rs#L315)）；release 配置 panic = "abort"，分配失败直接退出。
- 建议：单成员/总解压上限、对象数上限、流式落盘；大媒体分片；给恶意包构造单测。
- 验收：1MB 的压缩炸弹包被拒绝且内存稳定。

#### S4　导入校验与 id 映射缺口（源码审查）

- sha256 直接信 data.json，不重算文件字节；entry_date 不校验合法日期；body_json 不校验 JSON；媒体计数未比对（[transfer/mod.rs:431-492](PureNote/src-tauri/src/transfer/mod.rs#L431-L492)、[transfer/mod.rs:543](PureNote/src-tauri/src/transfer/mod.rs#L543)）。
- 条目 id 冲突被重映射后，entry_media 仍按旧 id 关联（[transfer/mod.rs:594](PureNote/src-tauri/src/transfer/mod.rs#L594)、[transfer/mod.rs:649](PureNote/src-tauri/src/transfer/mod.rs#L649)），媒体可能挂到别人日记或丢失。
- 建议：维护 entry_id_map；校验日期/JSON/sha/name；媒体计数与 manifest 一致；失败整体回滚。
- 验收：二次导入同一包，媒体不串篇；脏日期/坏 JSON/错 sha 的包被拒。

#### S5　应用锁可被本地脚本绕过，且无节流（源码审查）

- 4–8 位数字 PIN，verify 无失败计数/退避（[applock.rs:108](PureNote/src-tauri/src/applock.rs#L108)）；已开启时 set_pin 不校验旧 PIN（[applock.rs:85](PureNote/src-tauri/src/applock.rs#L85)）；后端没有「已解锁」状态，所有命令仍可用（[commands.rs:619](PureNote/src-tauri/src/commands.rs#L619)）。
- 本次实测：开启锁 → 重启出现锁屏 → 错误 PIN（约 2s 后显示「口令不正确，请重试」）→ 正确 PIN 解锁 → 设置里关闭成功。基本流程可用。
- 建议：失败计数 + 指数退避（持久化）；改 PIN 需旧 PIN；明确文档「访问摩擦，非磁盘加密」。
- 验收：连续错误 PIN 后明显变慢/锁定；换 PIN 必须验证旧 PIN。

### 3.4 无障碍

#### A1　正文辅助文字对比度不足（实测计算）

- --sj-ink-3 在浅色画布上 2.91:1、在内容面上 3.07:1；深色下 3.9–4.29:1。用于字数、保存状态、日期、占位、说明文字（12–13px），低于 WCAG AA 4.5:1，也低于大字 3:1 的边界。
- --sj-ink-2 浅色 4.93:1 达标；正文 14.42:1 优秀。
- 建议：把 ink-3 提高到 ≥ 4.5:1（浅色约 #7a756b，深色约 #9a958a），或把辅助文字改用 ink-2；不要用 ink-3 承载必要状态（保存失败/字数）。
- 验收：axe/对比度脚本 0 违规；深色同样达标。

#### A2　Dialog/Sheet 没有焦点陷阱（实测）

- 删除确认对话框打开后：初始焦点在面板容器；Tab 依次「取消 → 删除 → 素笺品牌 → 写日记 → 时间轴 → …」，焦点逃到背景页面（实测 10 次 Tab 记录）。
- Esc 可关闭并归还焦点（这一点正常）。
- 建议：Dialog/Sheet 打开时记录 activeElement，Tab 循环在面板内，关闭后 focus() 回触发按钮；aria-modal 已存在。
- 验收：Tab 20 次不离开对话框；关闭后焦点回到「更多」按钮。

#### A3　工具栏缺 aria-pressed / 禁用态（源码）

- 加粗/斜体/下划线/列表只有 .active 类，没有 aria-pressed；撤销/重做不读 canUndo/canRedo，永远可点；「阅读」按钮在 ≤600px 隐藏文字后只剩图标且无 aria-label（[Toolbar.tsx:128-131](PureNote/src/features/editor/Toolbar.tsx#L128-L131)）。
- 另外 activeMarks 在非空选区检查的是 parent.marks（段落无 mark），选中加粗文字时按钮不会高亮（[controller.ts:236-239](PureNote/src/features/editor/controller.ts#L236-L239)）。
- 建议：补 aria-pressed、disabled={!snap.canUndo}、aria-label="阅读模式"；activeMarks 改查 node.marks。

#### A4　移动端触控目标 36px（实测）

- 工具栏按钮 36×36、顶栏图标 36×36，低于规范 44×44。
- 建议：≤600px 时工具按钮 44×44，工具栏横向滚动；分类项 44 高。


---

## 4. 中低优先级问题（P2，打磨）

| 编号 | 问题 | 证据/位置 | 建议 |
|---|---|---|---|
| L5 | 空编辑器没有「开始写点什么…」占位 | 实测 DOM 无 .sj-pm-empty；[placeholder.ts](PureNote/src/features/editor/placeholder.ts)、[editor.css:60-68](PureNote/src/features/editor/editor.css#L60-L68) | Decoration 范围改为 0..nodeSize；CSS 改为 .sj-pm:focus 下隐藏，或聚焦时也保留占位直到输入 |
| L6 | 保存状态恒显「已保存」 | idle 也映射为「已保存」[Editor.tsx:182-191](PureNote/src/features/editor/Editor.tsx#L182-L191) | idle 渲染空；saved 1.5s 后隐藏；saving 用小圆点；error 用固定警告条 + 重试 |
| L8 | 选区气泡压住第一行文字 | [Editor.tsx:253-281](PureNote/src/features/editor/Editor.tsx#L253-L281)、实测 _shots/23-selection-bubble.png | 用 coordsAtPos + 滚动容器偏移；空间不足时翻到选区下方；限制在容器内 |
| L9 | 滚动条粗、常驻、双滚动条 | 实测时间轴右侧两条滚动条 | 自定义 scrollbar-width:thin + 悬停显示；去掉内层重复滚动 |
| L14 | 顶栏「更多」死按钮；品牌文案重复 | [AppShell.tsx:113-115](PureNote/src/components/AppShell.tsx#L113-L115)；顶栏「素笺 · 今天」 | 接菜单或删除；顶栏标题改为「写日记」或移除 |
| F12 | 回收站显示英文 key，且无「彻底删除」 | [SettingsPage.tsx:550](PureNote/src/features/settings/SettingsPage.tsx#L550) | 本地化 label；补永久删除（二次确认）与剩余天数 |
| F18 | 筛选 chip 显示 study、日期格式 ISO | 实测「分类：study ✕」、「2026-11-21 · study」 | 统一中文分类名与「2026年11月21日」/相对日期 |
| F19 | 备份页没有「上次备份时间/备份位置」 | 设置 → 备份与恢复 | 记录最近一次成功备份并展示；失败可重试 |
| S6 | 恢复 staging 明文可能残留 | [backup/mod.rs:452](PureNote/src-tauri/src/backup/mod.rs#L452) | 失败路径也删除；启动清理 staging-*；必要时覆写 |
| S7 | 备份 KDF 参数无边界校验 | [backup/mod.rs:340](PureNote/src-tauri/src/backup/mod.rs#L340) | 限制 m/t/p/len/alg/version；KDF 移出 DB 锁 |
| S8 | 诊断包隐私开关写死 false | [diagnostics.rs:44](PureNote/src-tauri/src/diagnostics.rs#L44) | 读真实 settings/锁状态 |
| F20 | 回收站/导入的 FTS 未重建 | [repository.rs:319](PureNote/src-tauri/src/db/repository.rs#L319) | 恢复/导入后在事务内重建 FTS |
| M3 | 缩略图只写不读 | media 的 t256/t1024 无引用 | 时间轴/日历用缩略图；导出包含 sidecar |
| A5 | 日历 role=grid 无 row/gridcell，日期按钮名只有数字 | [CalendarPage.tsx:80-110](PureNote/src/features/calendar/CalendarPage.tsx#L80-L110) | 补语义与 aria-label「2026-12-09，2 篇，含媒体」 |
| A6 | 导航仅图标时无 tooltip | 768 宽侧栏 | 加 title/tooltip |
| P1 | 定高虚拟列表 + 分组头同高 | 见 L13 | 分组头独立高度；key 用稳定 id |
| V1 | 顶栏主题按钮会把「跟随系统」改成显式浅/深 | [App.tsx](PureNote/src/App.tsx) toggleTheme | 保留 system 选项或在设置里提示 |

---

## 5. 日记布局专项（重点）

### 5.1 设计规范 vs 实现对照

| 项目 | 设计规范（v2.0 §5.1） | 实际 | 判定 |
|---|---|---|---|
| 正文列 | 最大 720px，34–40 字/行 | 424px，约 22 字/行 | 失败 |
| 主内容 | 垂直居中，顶部留白 36–48px | 顶部 32px，正文卡只占 378px 高 | 部分 |
| 题记 | 30–34px，最多 2 行，可关闭 | 21px，左对齐，比标题还小 | 失败 |
| 日期 | 13px，与正文对齐，只出现一次 | 顶栏「今天」+ 页内日期重复 | 部分 |
| 标题 | 22–26px | 24px | 通过 |
| 正文 | 17px / 1.85 | 17px / 1.85 | 通过 |
| 正文表面 | 纸面写作，不应像表单 | 424×378 圆角白卡 + 边框 | 失败 |
| 工具栏 | 底部固定或仅选区气泡 | 正文上方常驻 + 选区气泡重复 | 失败 |
| 保存状态 | 1.5s 淡出，不长期占位 | 永远「已保存」 | 失败 |
| 空态 | 占位「开始写点什么…」，点击消失 | 无占位 | 失败 |
| 页面宽度 | 同一套 720 列 | 424/422/720/865/880 | 失败 |

### 5.2 建议的桌面布局（1180×760）

~~~text
┌──────────────┬──────────────────────────────────────────────────────────┐
│ 素笺          │  写日记 · 今天                              [主题] [⋯]   │
│              ├──────────────────────────────────────────────────────────┤
│ ▸ 写日记      │                                                          │
│   时间轴      │            ‹   2026年12月9日 · 星期三   ›    ● 生活      │
│   日历        │                                                          │
│   搜索        │                  把日子写成自己的诗                        │
│              │                     —— 冬月 · 大雪之后                    │
│              │                        ─────                             │
│              │                                                          │
│              │   傍晚散步                                                │
│              │                                                          │
│              │   今天下班比平时早一些。沿着熟悉的街道慢慢走，风里有一点   │
│              │   冬天的味道。                                            │
│              │                                                          │
│              │   ……（正文列 720px，34–40 字/行，无边框）                  │
│              │                                                          │
│              │   约 81 字                                    已保存 ⟳     │
│  ⚙ 设置       │  ─────────────────────────────────────────────────────   │
│              │   ↶ ↷ │ B I U H ≡ │ ⋯  ＋                          [阅读]  │
└──────────────┴──────────────────────────────────────────────────────────┘
~~~

关键尺寸

- 侧栏 220；内容区剩余宽度；正文列 max-width:720; width:100%; margin-inline:auto；
- 页头日期行 13px；题记 clamp(26px,3vw,34px)，2 行 clamp；日期细线 48×1；
- 标题 25px；正文 17/1.85；正文区 flex:1; min-height:0; overflow:auto；
- 工具栏固定在正文列底部（不随滚动），高度 44，8 个常驻按钮以内；
- 页脚（字数/状态）在工具栏上方；状态 1.5s 淡出；
- 正文列左右留白由页面 padding 提供（≥40），窗口变宽时不再拉伸。

### 5.3 移动端（390）

- 顶部只保留「日期 + 分类 + 更多」；题记 26–30sp，可折叠；
- 工具栏单行横向滚动（44×44），不换行、不遮挡光标；
- 底部导航 64 + env(safe-area-inset-bottom)；内容区 padding-bottom:84px，footer 在导航之上；
- 底部导航补「日历」（或「回顾」内分段：时间轴 / 日历）；
- 日历用底部 Sheet，但不要在进入页面时自动打开；选中日期后才打开；
- 插入媒体用底部 Sheet，不用悬浮按钮。

### 5.4 只改一件事的优先级

1. .sj-page{width:100%}（立即 720）；
2. 去掉正文卡边框/圆角，正文列占满高度（视觉「纸面感」）；
3. 题记 30px 居中、标题 25px；
4. 工具栏移到底部；
5. 保存状态 idle 隐藏、1.5s 淡出；
6. 空态占位 + 首屏自动聚焦。

这 6 步不需要改数据层，约 1–2 天，就能让首屏从「表单」变成「日记」。

---

## 6. 测试清单逐项对照

> 通过 / 部分通过 / 失败 / 未执行

| 清单 | 结果 | 说明 |
|---|---|---|
| §0 安装/卸载 | 部分 | 安装包可安装、开始菜单可启动、数据目录 %APPDATA%\com.purenote.app 保留；卸载未实测 |
| §1 启动/应用锁 | 通过/部分 | 首启进入「今天 + 有日记分类」（空库→生活）；锁开启→重启锁屏→错 PIN 提示→正确解锁→关闭均通过；PIN 仅存哈希（Argon2id 单测）；无失败节流、换 PIN 不验旧 PIN |
| §2 编辑器 | 部分 | 标题/正文/字数/0.8s 保存/改多次重开/撤销/阅读模式通过；占位缺失、有序列表/链接/颜色/清除格式缺失、气泡重叠、状态常显、强杀恢复不提示 |
| §3 分类 | 部分 | 「已有」标注、切换加载通过；自定义分类无法在写作中使用；删除无确认/固定迁生活；冲突副本导致删除失败 |
| §4 日历 | 失败 | 色点 3+N 通过；无条目详情、显示 work/life、打开/补记永远今天、移动端自动 Sheet 遮挡、手机无入口 |
| §5 时间轴 | 失败 | 分组/倒序/空态通过；卡片不可打开、筛选无效、英文 key、标题重复、分组头 150px 空白、分页游标缺陷 |
| §6 搜索 | 部分 | 2 字中文 LIKE 回退通过、高亮通过、筛选基本可用；结果显示英文 key、结果不可打开、摘要 HTML 注入、冲突副本重复显示 |
| §7 回收站 | 部分 | 删除/查看/恢复通过；显示 mood 等英文 key、无彻底删除、恢复冲突副本未测 |
| §8 媒体 | 失败 | 图片 0×0、entry_media 为空、媒体标记/计数/筛选失效、缩略图未使用；音频/视频未单独样本（同一 asset 根因） |
| §9 导入导出 | 部分 | 后端导出 11 篇/6 分类/1 媒体、预览 11 冲突/1 重复、Markdown 抬头与正文正确；UI 原生对话框未测；导入安全/映射缺陷见 S1/S4 |
| §10 加密备份 | 未执行 | 未做 UI 端到端（原生保存框）；cargo 的加解密/回滚单测通过；发布闸门（Security 审查/KAT/抓包）仍未闭环 |
| §11 设置 | 部分 | 主题/字号/行距/纸感/题记/数据目录/快照通过；诊断下载假成功、清空假执行、数据目录重叠、分类删除缺陷 |
| §12 无障碍/响应式 | 部分 | 360/768/1024/1440 无横向滚动、深色无白块、Tab 可达、Esc 关闭通过；对比度不达标、Dialog 无焦点陷阱、aria-pressed 缺失、36px 触控、日历语义 |

---

## 7. 修复路线图

### 7.1 0.5 天（先止血，不改结构）

- [ ] .sj-page{width:100%}（write/timeline 作用域）——L1/P0-1
- [ ] 分类 key → 中文 label 统一映射（时间轴/日历/搜索/回收站）——F5/F12/F18
- [ ] 顶栏「更多」接菜单或移除；Popover 选中后关闭——L14/F14
- [ ] 保存状态 idle 隐藏；占位修复——L6/L5
- [ ] 移动端 write 视图底部安全区 84px；底部导航补「日历」——L10
- [ ] 设置数据目录单独一行 + 换行——L11
- [ ] 搜索摘要先做 HTML 转义（后端或前端）——S2

### 7.2 1 周（核心链路）

- [ ] 路由 {view, date, category, entryId} + 编辑器日期步进——P0-2
- [ ] 时间轴卡片/搜索结果打开日记；日历按日期打开/补记——P0-2
- [ ] 开 assetProtocol + 绝对路径 + 缩略图使用——P0-3
- [ ] save_entry 同步 entry_media + 删除/恢复媒体——P0-4
- [ ] 自定义分类 hook 化 + 删除确认/目标选择/冲突副本迁移——F5/F6
- [ ] 冲突副本入口 + 搜索标记——F7
- [ ] 启动扫描草稿并提示恢复——F8
- [ ] 清空数据/诊断下载后端化——F10/F11

### 7.3 发布前（安全与质量闸门）

- [ ] 导入路径穿越、zip bomb、sha/date/body 校验、entry id 映射——S1/S3/S4
- [ ] 备份 staging 清理、KDF 边界、应用锁节流——S5/S6/S7
- [ ] Dialog 焦点陷阱、aria-pressed、44px 触控、对比度达标——A1–A4
- [ ] 时间轴复合游标 + 防重入；分组头高度——F4/L13
- [ ] 补回归用例：
  - e2e（Tauri 或隔离层）断言「正文列 720px / 34–40 字」「卡片打开」「日历打开指定日期」「移动端 footer 在导航之上」；
  - 媒体：naturalWidth > 0、重启后仍可见、entry_media 有行；
  - 搜索：HTML 注入只显示文本；
  - 导入：../ /绝对路径/zip bomb 被拒且库不变；
  - 锁：错 PIN 节流、换 PIN 验旧。

### 7.4 建议的验收口径（可写进 QA 清单）

1. 1180×760 首屏：正文列 720±2px，中文 34–40 字/行，正文可视高度 ≥ 340；
2. 时间轴、搜索、日历都能打开指定日记；日历能补记指定日期；
3. 插入图片后立即 naturalWidth>0，重启后仍在；搜索「含媒体」能命中；
4. 任意分类（内置/自定义）都能在写作页选择并保存；
5. 导入恶意包库零改动；搜索 HTML 只显示文本；
6. 390 宽下底部导航不遮挡字数/状态，日历可达；
7. 对比度、焦点陷阱、aria-pressed 通过 axe/手工检查。

---

## 8. 附录

### 8.1 关键截图索引

| 文件 | 内容 |
|---|---|
| _shots/10-write-1180.png | 默认窗口的编辑器（424px 正文列、无占位、状态常显） |
| _shots/11-write-1440.png | 1440×900 下仍是 424px，右侧大面积空白 |
| _shots/120-width-fixed.png | 注入 width:100% 后 720px / 39 字（验证根因，非正式修复） |
| _shots/23-selection-bubble.png | 选区气泡压住第一行文字 |
| _shots/30-timeline-data.png | 时间轴：分组头 144px 空白、英文 key、标题在摘要中重复 |
| _shots/31-timeline-filter.png | 点「工作」筛选后卡片数不变 |
| _shots/32-calendar-data.png | 日历 865px、日期详情只有 work/life |
| _shots/33-calendar-day8.png | 选中 8 日但按钮仍是「打开今天的日记」 |
| _shots/34-search-2char.png | 2 字中文命中与高亮 |
| _shots/37-search-html.png | 搜索摘要把正文里的 b 标签当 HTML 渲染 |
| _shots/52-editor-cat-popover.png | 分类 Popover 只有 5 个内置，缺少「阅读笔记」 |
| _shots/53-settings-data.png | 数据目录路径压住说明列 |
| _shots/60-mobile-write.png | 390 宽：工具栏两行、footer 被底栏遮挡 |
| _shots/70-mobile-calendar.png | 390 宽进入日历即弹 Sheet，遮住网格 |
| _shots/96-lock-screen.png | 锁屏 |
| _shots/98-unlocked.png | 错误 PIN 提示（约 2s Argon2 后） |
| _shots/112-draft-recovery.png | 强杀后重启：无恢复提示、无草稿 |
| _shots/113-draft-in-category.png | 手动切到心情后才恢复并提示 |

### 8.2 复现命令（供开发自查）

~~~text
cd PureNote
node node_modules/vitest/vitest.mjs run
node node_modules/typescript/bin/tsc --noEmit
node node_modules/@playwright/test/cli.js test
cd src-tauri && cargo test --lib
~~~

真实应用调试（本次使用）：

~~~text
set WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222
start %LOCALAPPDATA%\PureNote\purenote.exe
# 然后用 Playwright connectOverCDP("http://127.0.0.1:9222")
~~~

### 8.3 环境恢复说明

- 数据库已用测试前备份覆盖（0 篇日记、5 个内置分类、0 媒体、0 快照）；
- 已删除测试期间生成的 media/snapshots/staging；
- 已清除本次写入的 localStorage 界面偏好；
- 应用已停止（未驻留后台）。

### 8.4 未覆盖与限制

- 原生保存/打开对话框（.sujian 导入、.sujianx 备份、单篇导出 UI）需要人工点击，本次用后端命令验证了导出/Markdown，但未对 UI 弹窗做端到端；
- 真实中文输入法（微软拼音/搜狗）未在本机做专项；composition 逻辑有单测，仍需真机；
- 200% 系统字体缩放无法在当前 WebView2 环境可靠模拟（e2e 只验证了无横向溢出）；
- Android、macOS、托盘、通知、相机/录音、视频 poster 未测；
- ≥1000 条真实滚动只做了代码层面的定高窗口检查，未做帧率测量；
- 卸载流程未执行（避免影响本机安装）。

---

> 备注：本报告把「实测」与「源码审查」分开标注。标注「源码审查」的条目（S1/S3/S4/S5 等）请开发在修复前先补一条可复现测试；标注「实测」的条目均有截图或测量值，可直接作为验收依据。

---

# 开发侧修复（本轮 · 安装包已重打 NSIS debug）

> 门禁复核（本机）：`cargo test --lib` **74 passed**、`vitest` **78 passed**、`playwright e2e` **21 passed**、`tsc` 0 error、`eslint` 0 error。安装包 `素笺PureNote_0.1.0_x64-setup.exe`（5.20 MiB）已重打。

## 已修复（逐项）

| 编号 | 问题 | 处理 | 验证 |
|---|---|---|---|
| P0-1/L1 | 正文列 424px | `.sj-content[data-view=write/timeline] .sj-page{width:100%}`（交叉轴 auto 边距导致收缩的根因） | 截图复核 ~720px、无右侧大片空白；e2e 通过 |
| P0-2/F1 | 历史日记打不开 | 引入路由 `{view,date,category,entryId}`；时间轴卡片、搜索结果、日历「打开/补记」均按对应日期/分类进入编辑器；编辑器新增 ‹ › 日期步进 +「回到今天」 | typecheck/build/e2e 通过；日期切换重载 Editor |
| P0-3/M1 | 媒体不显示 | `tauri.conf` 启用 `assetProtocol`（scope `$APPDATA/media/**`）+ `tauri` 依赖加 `protocol-asset`；前端 `convertFileSrc(绝对 path)` | 编译通过；需装机复验 naturalWidth>0 |
| P0-4/M2 | entry_media 从未写入 | `save_entry` 事务内解析 body 的 mediaId 差量同步 entry_media（悬挂引用跳过，不破坏 FK） | 新增单测 `save_syncs_entry_media_from_body` |
| P0-5/S1 | 导入路径穿越 | `is_safe_media_name`：纯 basename、拒 `/\:..NUL`、须 `<sha>.<ext>` 且 ext 白名单，open_and_validate 强制 | 新增单测 `media_name_validation_blocks_traversal` |
| S2 | 搜索 HTML 注入 | `build_snippet` 全量 HTML 转义（仅 `<mark>` 可信）；FTS 路径改走转义摘要 | 新增单测 `search_snippet_escapes_html` |
| F3 | 时间轴筛选死控件 | 前端按 `categoryKey` 本地过滤后再分组 | 类型/构建通过 |
| F5 | 自定义分类不能用 | 新增 `useCategories()`（后端 list_categories + 缓存订阅）；写作/时间轴/搜索/日历全部动态，分类显示中文 label | build/e2e 通过 |
| F6 | 删除分类无确认/含副本失败 | 前端加二次确认 Dialog；后端 `delete_category` 迁移全部条目（含冲突副本）避免 FK 失败 | cargo 通过 |
| F14 | Popover 选中不关闭 | 面板捕获 menuitem 点击后自动关闭 | 构建通过 |
| L6 | 状态恒显「已保存」 | idle 渲染空字符串 | 构建通过 |
| L11 | 数据目录路径溢出压列 | 控件列 `min-width:0` + 路径 `word-break:break-all` | 构建通过 |
| A1 | ink-3 对比度不足 | 浅色 `#969084→#7c776c`、深色 `#817c72→#9a958a` | 构建通过 |
| 额外 | 启动有 cmd 黑窗 | `main.rs` 改 `#![cfg_attr(windows, windows_subsystem="windows")]` | debug 包不再弹控制台 |

## 本轮未做（如实标注，留待后续）
- P0-2 相关深链/刷新保留路由、冲突副本可见入口（F7）、崩溃草稿主动提示恢复（F8）：路由已打通「打开」，但副本入口/草稿提示未做。
- 工具栏移到底部 + 撤销图标语义（L4）、题记 30–34px 居中（L3，本轮改为 21px 协调但未居中放大）、空态占位（L5）、选区气泡避让（L8）、滚动条样式（L9）、顶栏死按钮（L14）、日历宽度 740 与详情条目（L12）、时间轴分组头高度（L13）。
- 安全/健壮：zip bomb 与大小上限（S3）、导入 id 映射/日期/JSON/sha 深校验（S4）、应用锁失败节流与改 PIN 验旧（S5）、staging 明文清理（S6）、KDF 参数边界（S7）、诊断真实隐私开关（S8）、FTS 重建（F20）。
- 功能：清空数据真实执行（F10）、诊断后端落盘（F11）、有序列表/链接/颜色/清除格式（F13）、回收站中文化与彻底删除（F12）、搜索日期格式（F18）、上次备份信息（F19）、缩略图读取（M3）。
- 无障碍：Dialog 焦点陷阱（A2）、aria-pressed/禁用态（A3）、44px 触控（A4）、日历 grid 语义（A5）、图标 tooltip（A6）。
- 平台：生物识别、锁屏截图策略、本地通知、托盘/全局快捷键、Android WorkManager/相机/录音/波形/poster、真实 IME 与 Android KAT。

> 装机请重点复测：正文列宽度、从时间轴/搜索/日历打开指定日期、插入图片后能否显示与播放、`.sujian` 导入恶意名被拒、搜索含 HTML 样本只显示文本。

---

# 开发侧修复（第二轮 · 安装包已再次重打 NSIS debug）

> 门禁复核（本机）：`cargo test --lib` **77 passed**、`vitest` **78 passed**、`playwright e2e` **21 passed**、`tsc` 0 error、`eslint` 0 error。安装包 `素笺PureNote_0.1.0_x64-setup.exe`（5.20 MiB）已重打。

## 本批已修（逐项）

| 编号 | 问题 | 处理 | 验证 |
|---|---|---|---|
| F10 | 清空数据假动作 | 后端 `soft_delete_all`（单事务把全部日记移入回收站、清 FTS）+ 命令 `clear_data`；设置「仍然清空」真实执行并提示条目数；文案改为「会真实执行」 | 单测 `soft_delete_all_moves_entries_to_trash` |
| F11 | 诊断导出假成功 | 后端命令 `save_diagnostics`：弹「另存为」→ 真实写 JSON 文件 → 返回真实路径；前端 tauri 走后端落盘、浏览器回退 blob 下载 | 构建/e2e 通过；路径来自后端 |
| L4 | 工具栏位置错 | 工具栏从正文上方移到**底部**（正文 → 字数/状态 → 工具栏），改 `border-top`；截图复核底部顺序正确 | 截图 + e2e 通过 |
| L3 | 题记层级 | 题记改**居中**、`clamp(26px,3vw,34px)`、字距 2px、浅色 | 截图复核居中较大 |
| A2 | Dialog/Sheet 无焦点陷阱 | Dialog 与 Sheet 打开时聚焦面板、Tab 在面板内循环、关闭后归还焦点到触发元素 | 构建/e2e 通过 |
| S3 | 导入 zip bomb / OOM | `read_zip_bytes` 用 `take` 硬上限（单成员 1 GiB，不用 with_capacity 预留）；open_and_validate 校验文件数≤50万、解压总量≤2 GiB、条目/媒体/分类数≤100万 | 纳入 `import_rejects_invalid_date` 同路径；超限即 `VALIDATION` |
| S4 | 导入 id 映射/日期/JSON/sha 缺口 | 深校验 `entry_date` 合法、`body_json` 合法 JSON、媒体 `sha256` 为 64 位 hex；新增 incoming→final `entry_id_map`，entry_media 关联按重映射后的 id 落库 | 单测 `import_rejects_invalid_date`、`reimport_remaps_media_link_to_new_entry_id` |

## 仍待办（下一批建议）
- 编辑器：有序列表/链接(去 prompt)/文字颜色/清除格式（F13）、空态占位（L5）、状态淡出动画（L6 收尾）、选区气泡避让（L8）、滚动条样式（L9）、顶栏死按钮（L14）。
- 功能：冲突副本可见入口（F7）、崩溃草稿主动提示恢复（F8）、回收站中文化+彻底删除（F12）、搜索日期格式（F18）、上次备份信息（F19）、缩略图读取（M3）、FTS 重建（F20）。
- 安全：应用锁失败节流 + 改 PIN 验旧（S5）、staging 明文清理（S6）、KDF 参数边界（S7）、诊断真实隐私开关（S8）。
- 无障碍：aria-pressed/禁用态（A3）、44px 触控（A4）、日历 grid 语义（A5）、图标 tooltip（A6）。
- 平台：生物识别、锁屏截图策略、本地通知、托盘/全局快捷键、Android WorkManager/相机/录音/波形/poster、真实 IME 与 Android KAT。

> 装机请重点复测：设置「清空所有数据」是否真的把日记移入回收站（时间轴/日历随之清空、回收站可见并可恢复）；「导出诊断」是否在所选路径真实生成文件并显示路径；编辑器底部为工具栏、题记居中；打开含恶意/超限的 `.sujian` 被整体拒绝。

---

# 开发侧修复（第三轮 · 安装包已再次重打 NSIS debug）

> 门禁复核（本机）：`cargo test --lib` **80 passed**、`vitest` **78 passed**、`playwright e2e` **21 passed**、`tsc` 0 error、`eslint` 0 error。安装包 `素笺PureNote_0.1.0_x64-setup.exe`（5.21 MiB）已重打。

## 本批已修（逐项）

| 编号 | 问题 | 处理 | 验证 |
|---|---|---|---|
| F12 | 回收站英文 key、无彻底删除 | 回收站行显示中文分类名 + 中文日期；新增「彻底删除」二次点击确认；后端 `purge_entry`（物理删行/关联/修订，媒体交 GC） | 单测覆盖 purge；e2e 通过 |
| F18 | 搜索日期 ISO | 结果日期改「YYYY年M月D日」 | 构建/e2e 通过 |
| F20 | 恢复/导入不重建 FTS | `restore_entry` 事务内重建该条目 FTS 索引 | 现有 fts 用例仍过 |
| S5 | 应用锁无节流、改 PIN 不验旧 | 失败计数 + 指数退避（封顶 5 分钟，持久化），锁定期内即便正确口令也拒绝；改 PIN 必须提供正确当前 PIN | 单测 `verify_throttles_after_failures`、`change_pin_requires_correct_old_pin` |
| S7 | KDF 参数无边界 | 读加密包头时校验 alg/version/len 与 m/t/p 范围，拒绝被篡改的弱/超大参数 | 编译/单测通过 |
| F13 | 有序列表/链接/颜色/清除格式缺失 | 更多菜单加「有序列表/清除格式/文字颜色(5 色)」；选区气泡链接改为内联输入（去 `window.prompt`），支持确定/移除 | 构建/e2e 通过 |
| L5 | 空态占位不显示 | 占位改为直接由 state 计算装饰，稳定显示；聚焦/有内容时隐藏 | 构建/e2e 通过 |
| L14 | 顶栏「更多」死按钮 | 移除死按钮（编辑器内已有「更多操作」）；主题按钮补 title | 构建/e2e 通过 |
| A3 | 工具栏缺 aria-pressed/禁用态 | B/I/U/H/列表加 `aria-pressed`，撤销/重做按 canUndo/canRedo 禁用，阅读按钮加 aria-label；修复选中加粗文字时按钮不高亮（activeMarks 改查文本节点 marks） | 构建/e2e 通过 |
| A6 | 图标导航无 tooltip | 侧栏/底部导航按钮加 `title` | 构建通过 |

## 仍待办（下一批建议）
- 编辑器：选区气泡避让首行（L8）、滚动条样式（L9）、状态淡出动画（L6 收尾）。
- 功能：冲突副本可见入口（F7）、崩溃草稿主动提示恢复（F8）、上次备份时间/位置（F19）、缩略图读取（M3）。
- 安全：staging 明文清理（S6）、诊断真实隐私开关（S8）。
- 无障碍：44px 触控（A4）、日历 grid 语义与日期可访问名（A5）。
- 平台：生物识别、锁屏截图策略、本地通知、托盘/全局快捷键、Android WorkManager/相机/录音/波形/poster、真实 IME 与 Android KAT。

> 装机请重点复测：回收站中文标签 + 彻底删除（二次确认）生效；应用锁连错口令后被锁定、改 PIN 需旧 PIN；编辑器「更多格式」含有序列表/清除格式/文字颜色，选区链接为内联输入；空文档显示占位；工具栏按钮对读屏有 aria-pressed、撤销/重做按状态禁用。

---

# 开发侧修复（第四轮 · 安装包已再次重打 NSIS debug）

> 门禁复核（本机）：`cargo test --lib` **83 passed**、`vitest` **78 passed**、`playwright e2e` **21 passed**、`tsc` 0 error、`eslint` 0 error。安装包 `素笺PureNote_0.1.0_x64-setup.exe`（5.22 MiB）已重打。

## 本批已修（逐项）

| 编号 | 问题 | 处理 | 验证 |
|---|---|---|---|
| F7 | 冲突副本不可见/无管理入口 | 后端 `list_conflicts` + 命令；设置「数据管理」新增「冲突副本」列表（中文日期/分类/标题）与「移入回收站」；搜索结果加「冲突副本」标记（SearchHit 新增 is_conflict） | 单测 `list_conflicts_and_draft_keys` |
| F8 | 崩溃草稿不主动提示 | 后端 `draft_keys` + 命令 `list_drafts`；编辑器启动检测今日未保存草稿，自动切到该分类并提示「检测到未保存草稿，已切换到 X」 | 单测覆盖 draft_keys；构建/e2e 通过 |
| F19 | 备份页无上次备份信息 | create 成功后写入 settings `last_backup`（时间/路径/条目）；命令 `last_backup`；设置「备份与恢复」展示「上次备份」 | 单测 `create_records_last_backup` |
| M3 | 缩略图只写不读 | 时间轴查询返回封面媒体主路径 `cover_path`；DayCard 对 image 封面按 `<stem>.t256.webp` 经 asset 协议渲染真实缩略图 | 构建/e2e 通过 |
| S6 | staging 明文残留 | 后端 `cleanup_staging` 删除 `staging-*.sujian`；应用启动 setup 调用 | 单测 `cleanup_staging_removes_plaintext` |
| A4 | 移动端触控 36px | ≤600px 工具按钮 44×44、顶栏图标 44×44；工具栏移动端横向滚动不换行 | 构建/e2e 通过 |
| A5 | 日历缺 grid 语义 | 日历改为 `role=row`/`gridcell`/`columnheader`（行用 `display:contents` 不破布局），每个日期加可访问名「YYYY年M月D日，N 个分类，含媒体/无记录」 | 构建/e2e 通过 |

## 仍待办（下一批建议）
- 编辑器：选区气泡避让首行（L8）、滚动条样式（L9）、状态淡出动画（L6 收尾）。
- 功能：上次备份「位置」可一键打开、缩略图用于日历/导出 sidecar。
- 安全：诊断真实隐私开关（S8）。
- 平台：生物识别、锁屏截图策略、本地通知、托盘/全局快捷键、Android WorkManager/相机/录音/波形/poster、真实 IME 与 Android KAT。

> 装机请重点复测：设置→数据管理「冲突副本」可见且可移入回收站；搜索里冲突副本带「冲突副本」标记；有今日草稿时启动自动切换并提示；备份页显示上次备份时间/文件；有图片的日记在时间轴卡片显示缩略图；390px 下工具按钮≥44、工具栏单行横滚；日历用读屏逐格读出日期与分类数。
