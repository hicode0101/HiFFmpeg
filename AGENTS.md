# AGENTS.md — HiFFmpeg 项目规范

本规范约束本仓库，AI 编码助手必须遵守。
**基线：由脚手架 `tauri-bootstrap-demo` v0.1.0 派生**（Rust + Tauri 2 + Vue 3 + Vite + TS + Naive UI 的无边框 Fluent 桌面应用）。脚手架的通用约定全部沿用；第 12、13 节是本项目（FFmpeg 图形界面工具）专有的约定，冲突时以专有章节为准。

---

## 1. 技术栈（固定，不得替换）

- Vue 3 `<script setup>` + TS strict + Vite 7 + Naive UI 2.x + vue-i18n 11；Rust + Tauri 2.12
- **不用** vue-router / pinia / axios / tailwind：视图用条件渲染，跨组件状态用 `src/stores/` 的 `reactive` 模块单例
- 基线依赖：`vite ^7` / `@vitejs/plugin-vue ^6` / `vue-tsc ^3` / `typescript ^5.9` / `@tauri-apps/api ~2.12` / `@tauri-apps/plugin-dialog ~2.8` / `@tauri-apps/plugin-opener ^2` / `naive-ui ^2.41` / `vue-i18n ^11` / Node ≥ 20.19 / Rust stable（MSVC）
- **npm 侧 Tauri 包与 Rust crate 的大小版本必须一致**（`tauri` ↔ `@tauri-apps/api`、`tauri-plugin-dialog` ↔ `@tauri-apps/plugin-dialog`），否则 `tauri dev` 报 version mismatch；升级时两侧一起升
- 代码注释用英文；界面文案一律走 i18n

## 2. 目录约定

```
src/
├─ main.ts            # 引导顺序固定：loadSettings → applyTheme → setLanguage → mount → refreshFfmpeg（后台）
├─ App.vue            # NConfigProvider 接线（主题/语言）+ NMessageProvider；根组件不得调用 useMessage()
├─ components/        # 全部 Vue 组件（AppShell.vue 是窗口骨架，其余在其内）
├─ lib/               # 纯逻辑：i18n / theme / tauri(api 封装) / icons / appInfo / dialogDrag / presets / ffargs / media / paths / time
├─ stores/            # settings.ts（持久化设置）、ui.ts（瞬时 UI）、tasks.ts（任务队列）、console.ts（日志）、preset.ts（场景参数）、ffmpeg.ts（FFmpeg 状态）
├─ theme/fluent.ts    # Naive UI GlobalThemeOverrides（fluentLight / fluentDark）
└─ styles/global.css  # Fluent 设计令牌（CSS 变量）+ 基础样式 + 通用覆盖
public/locales/       # 语言包，一种语言一个 JSON
scripts/              # gen-icon.mjs、sync-version.mjs、fetch-ffmpeg.mjs
FFmpegBin/            # FFmpeg 二进制（git-ignore，仅提交 README.md）
src-tauri/src/        # main.rs → lib.rs(Builder) → config.rs → ffmpeg.rs / jobs.rs → commands/
```

新组件进 `components/`，纯函数进 `lib/`，状态进 `stores/`，IPC 封装进 `lib/tauri.ts` 的 `api` 对象，**组件里不得直接 `invoke()`**，也不得直接调用 Tauri 插件的 JS API（对话框、事件订阅一律经 `lib/tauri.ts` 封装）。

## 3. 质量门槛与构建

- **门槛①** `npm run build`（vue-tsc strict + vite build）零错误；**门槛②** `cargo check` 零警告；**门槛③** `cargo test --lib` 全绿（ffmpeg / jobs / commands 的解析单测）。任何改动完成前三者全绿；UI 改动自测 **浅/深 × 中/英** 四组合
- **改动了预设的命令构建（`src/lib/presets.ts`）必须用 `FFmpegBin/ffmpeg.exe` 实跑验证**：类型检查查不出"输出选项放在 `-i` 之前""漏写滤镜名""漏 push 输出路径"这类错误
- `build.bat <mode>`：`release`（NSIS/MSI）/ `dev` / `debug` / `exe`（仅调试 exe，最快）/ `check`（typecheck + cargo check）
- **端口**：本项目 **1521**（strictPort），`vite.config.ts` 的 `port`、`tauri.conf.json` 的 `devUrl`、`build.bat` 的端口检查三处一致（脚手架 1520、HiNote 1420）
- Windows 停后台 dev server：`netstat -ano | grep :<port>` 找 PID 后 `taskkill //PID <pid> //F`
- CI（`.github/workflows/release.yml`）：推 `v*` 标签或手动 `workflow_dispatch` 触发；四平台矩阵；Windows 构建前先 `node scripts/fetch-ffmpeg.mjs` 拉取 FFmpegBin，便携版 zip 为 `HiFFmpeg.exe + FFmpegBin/`；Linux / macOS 不打包 FFmpeg（回退 PATH）

## 4. 项目命名与版本号（强制）

- **项目名 `HiFFmpeg`（区分大小写）是唯一命名来源**：目录名、`package.json` name、`Cargo.toml` package.name、`tauri.conf.json` productName、可执行文件名 `HiFFmpeg.exe`、便携 zip 名，全部逐字符一致；`[lib] name = "hi_ffmpeg_lib"`（下划线形式），`main.rs` 同步调用
- **版本号唯一来源：`src-tauri/Cargo.toml` 的 `[package] version`**；`tauri.conf.json` **禁止写 `version`**；前端**禁止硬编码版本号**，一律 `api.appVersion()`；`package.json` 版本由 `scripts/sync-version.mjs` 镜像
- **FFmpeg 版本同理禁止写死**：一律 `stores/ffmpeg.ts` 的 `ffmpeg.status`（来自 `api.ffmpegStatus()`）
- 官网、作者、FFmpeg 官方文档链接等非版本元信息放 `src/lib/appInfo.ts`

## 5. 主题系统（Windows 11 Fluent）

- **双令牌文件必须一致**：`styles/global.css`（`:root` 与 `[data-theme="dark"]` CSS 变量）+ `theme/fluent.ts`（fluentLight/fluentDark）。fluent.ts 中可直接引用 CSS 变量实现自动跟随
- **组件禁止写死颜色**；默认浅色，主题值只允许 `"light" | "dark"`，应用方式 = `dataset.theme` + `lib/theme.ts` 的 `resolvedTheme`
- 核心取值：accent 浅 `#0067c0` / 深 `#60cdff`；success `#0f7b0f`/`#6ccb5f`；warning `#9d5d00`/`#ffb02e`；danger `#c42b1c`/`#ff99a4`；窗口底 `rgba(243,243,243,.86)`/`rgba(32,32,32,.86)`，弹层 `#ffffff`/`#2b2b2b`；控件圆角 4px、弹层 8px；字体 Segoe UI Variable Text 栈；标题栏 40px / 菜单栏 36px / 状态栏 30px
- **已知坑**：Naive Dropdown 的行高/字号由 `size` 预设内联写入弹层根元素——调行高必须 `size="large"`；宽度/圆角类可正常覆盖
- 日志 / 命令预览等**需要可复制的文本区域**要显式 `user-select: text`（`body` 上是 `user-select: none`）

## 6. i18n

- 语言包 `public/locales/<locale>.json`，运行时 `fetch` 加载；偏好值 `"system" | "zh-CN" | "en-US"`；回退 zh-CN；读回的值必须过 `normalizeLangOption` / `normalizeThemeOption`
- **组件中禁止硬编码界面文案**；消息文本避免 `@` 与 `|`
- **场景文案的键约定**：场景 `preset.<id>.name / .desc`（可选 `.start` 覆盖开始按钮文案），字段 `field.<camelCase>` 与 `field.<camelCase>.hint`，选项 `opt.<值>`（技术性取值如 `mp4`、`libx264`、`192k` 可不翻译，直接显示值），错误 `error.<name>`，日志 `log.<name>`，提示 `messages.<name>`。两份语言包的键必须一一对应
- 新增语言三步：① 新 locale JSON ② `i18n.ts` 的 `LANGUAGE_PREFERENCES` ③ `SettingsDialog.vue` 的 `languageOptions`
- 语言包不在 vite 模块图内，`vite.config.ts` 的 `localeReloadPlugin` 监听并整页刷新（勿删）

## 7. 窗口与 UI

- 窗口：`decorations:false` + 不透明 + 居中，1080×720 / min 800×560；全局禁用 WebView2 默认右键菜单（`lib.rs` setup 中 `with_webview`）
- 标题栏：整栏拖拽，右侧 最小化/最大化/关闭 三钮；菜单栏：`NDropdown trigger="manual" size="large"`，经典交互，`min-width:300px`，菜单项带 `Icon` 图标；右侧固定 主题切换 + 设置齿轮
- 主区布局：`AppShell.vue` 用 `NSplit`（纵向）分 **工作区**（左 `PresetList` 188px + 右 `TaskPanel` 上 / `ParamPanel` 下）与 **`LogConsole`**；全窗拖放时显示遮罩（`tasks.dragging`）
- **`useMessage()` 只能在 `NMessageProvider` 内部的组件里调用**：根组件 `App.vue` 只放 Provider，一切带 toast 的逻辑放进 `AppShell` 及其子组件（否则启动即抛错、窗口空白）
- 状态栏：状态点（就绪绿 / 运行蓝 / 停止黄 / 无 FFmpeg 红）+ 运行文案 + **FFmpeg 版本徽标**（点击打开设置）+ 技术栈标识 + 版本号（浏览器环境隐藏）
- 弹窗：**一律用统一基础组件 `components/DialogCard.vue` 创建**；关闭仅能通过标题栏 X 或 footer 插槽按钮
- **toast（操作反馈）**：右下角，类型语义强制：成功 `message.success`、提示 `message.info`、失败 `message.error`、警告 `message.warning`；文案统一经 `lib/useReport.ts`
- 图标一律 `Icon.vue` + `lib/icons.ts` 行内 SVG（24 网格 1.6 描边），不引第三方图标库；滚动条用 global.css 的 Fluent 细样式

## 8. 设置持久化

- Rust `config.rs`：`AppConfig`（`#[serde(default, rename_all = "camelCase")]`，字段全 String）+ `AppState` Mutex 托管，存 `{app_data_dir}/config.json`，命令 `get_config` / `save_config`
- 字段：`language`、`theme`、`ffmpegDir`（"" = 自动检测）
- 前端 `stores/settings.ts`：启动加载 → 归一化 → 应用；`updateTheme` / `updateLanguage` / `updateFfmpegDir` 即时生效并异步持久化（`updateFfmpegDir` 同时重新探测 FFmpeg）
- 新增设置项四处同步：`config.rs` 字段 → settings store → SettingsDialog 行 → normalize 函数；浏览器环境读写必须 try/catch 静默降级，**不得阻塞启动**

## 9. IPC 与插件

- 新增命令三步：`commands/mod.rs` 或 `jobs.rs` 写 `#[tauri::command]` → `lib.rs` 注册 → `lib/tauri.ts` 的 `api` 封装
- **会阻塞的命令必须标 `#[tauri::command(async)]`**（放线程池执行，不卡主线程）；普通同步命令在主线程执行，只做瞬时工作
- 现有命令：`get_config` / `save_config` / `app_version` / `ffmpeg_status` / `probe_media` / `list_audio_devices` / `classify_paths` / `list_dir` / `open_path` / `write_text_file` / `default_output_dir` / `start_task` / `stop_task`
- 事件（`lib/tauri.ts` 订阅，`stores/tasks.ts` 的 `bindTaskEvents()` 在 App 挂载时绑定）：`ffmpeg://log`（单行输出 + 解析出的进度）、`ffmpeg://done`（退出码 + 是否用户停止）
- 所有前端代码必须兼容纯浏览器运行（`isTauri()` 分支 + try/catch），保证无 Tauri 时可独立调试与可视化验证；浏览器模式下"添加文件"退化为隐藏 `<input type="file">`（只拿到文件名），开始执行时在控制台提示无法调用 FFmpeg
- 外部链接用 `openExternal()`；原生文件 / 文件夹 / 保存对话框用 `lib/tauri.ts` 的 `pickFiles` / `pickFolder` / `pickSaveFile`
- 新增插件四处接线：Cargo.toml → `lib.rs` `.plugin()` → capabilities 权限（最小化）→ 前端封装

## 10. 其他

- 不提交 `node_modules`、`dist`、`src-tauri/target`、`src-tauri/gen/schemas`、**`FFmpegBin/*`（仅保留 `FFmpegBin/README.md`）**
- 结构性改动同步更新 `README.md`（面向人）与本文件（面向代理）
- `Cargo.toml` 的 windows 目标依赖（`webview2-com` / `windows`）版本必须与 tauri 自身的 WebView2 依赖一致
- npm 安装时 esbuild postinstall 可能被 allowScripts 拦截——无害

## 11. 用脚手架创建新项目（本项目已派生，供再次派生参考）

1. 以项目名新建目录，复制模板内容（排除 `node_modules`、`src-tauri/target`、`dist`），`git init`
2. 改名（全部与项目名逐字符一致）：`package.json` name；`Cargo.toml` package.name + `[lib] name` + `main.rs` 调用；`tauri.conf.json` productName / 窗口 title / identifier；`index.html` title；语言包 `app.name`
3. 选独立端口：`vite.config.ts` + `tauri.conf.json` devUrl + `build.bat` 三处
4. 换图标：改 `scripts/gen-icon.mjs` → `npm run gen:icon`
5. `appInfo.ts` 换官网/作者；按需调整语言包
6. CI 改名：workflow 的 `releaseName` 与便携 zip 名
7. `npm install` → `npm run tauri:dev` 验证 → `build.bat check` 全绿

## 12. FFmpeg 约定（项目专有）

- **二进制位置**：`FFmpegBin/`（项目根，与便携版 exe 并列），需 `ffmpeg.exe` + `ffprobe.exe`（同一目录，共用 DLL）。不提交、不生成；`npm run fetch:ffmpeg` 下载 BtbN 8.1 构建
- **查找顺序**（`src-tauri/src/ffmpeg.rs`，改顺序必须同步 README）：设置中的目录 → exe 旁 `FFmpegBin/` → 包资源目录 `_up_/FFmpegBin/` → cwd 及其上级的 `FFmpegBin/`（开发布局）→ PATH。`FFmpegBin/` 内向下搜索 3 层（整个压缩包解压进来也能找到）
- **打包**：`tauri.conf.json` 的 `bundle.resources` 为 `["../FFmpegBin/**/*"]`——相对 `src-tauri/` 解析所以带 `../`；**必须写成 `**/*`，不能以 `**` 结尾**（glob crate 对 `dir/**` 匹配不到文件，构建报错）；运行时落在资源目录的 `_up_/` 下
- **调用方式**：永远以 **argv 数组** + `Command` 直接启动（不经过 shell，路径含空格 / 中文无需转义）；Windows 上必须加 `CREATE_NO_WINDOW`（`lib.rs` 的 `no_window()`），否则会闪黑框
- **stdin 保持管道**：停止时写入 `q\n` 让 ffmpeg 正常写完文件尾部（流复制的 MP4 不至于损坏）。**收到 `q` 后不得自动超时强杀**：编码器刷帧（如 x265 清空 lookahead 队列）可能持续几十秒且期间**没有任何输出**，固定宽限或"无输出即卡死"的判据都会误杀并损坏文件；卡死由用户点"强制结束"（`stop_task(force)`）处理。窗口关闭时 `RunEvent::Exit` 里 `kill_all` 直接结束所有子进程
- **进度解析**：ffmpeg 的状态行以 `\r` 结尾，读取时 `\r` 与 `\n` 都视为换行；`time=` 解析为秒用于进度百分比（需要 ffprobe 得到的总时长）
- **版本读取**：`ffmpeg -version` 首行，`ffmpeg version ` 之后、` Copyright` 之前即版本串
- **兼容性**：工具不绑定具体 FFmpeg 版本；用到的选项需在 6.0+ 可用（`-display_rotation` 自 6.0 起）

## 13. 转换场景（预设）约定

- 所有场景定义在 `src/lib/presets.ts` 的 `PRESETS`，每项是一个 `Preset`：元信息（`id` / `category` / `icon` / `nameKey` / `descKey` / `input` / `accepts` / `suffix` / `startKey`）+ 声明式 `fields` + `build()`；**表单与命令预览由 `ParamPanel` + `FieldRenderer` 通用渲染，新增场景不写新组件**
- `build(ctx)` 接收 `{ values, task, outDir, overwrite }`，返回 `{ args, output, outputDir?, multi? }`；参数缺失 / 非法时抛 `PresetError(i18nKey, params)`，由执行器翻译后写入日志
- **参数书写以官方文档为准**（<https://ffmpeg.org/ffmpeg.html>）：区分输入选项与输出选项（`-ss` 前置 / 后置、`-map`、`-c`、`-t` 等输出选项必须在 `-i` 之后）；弃用项不用（`-ab` → `-b:a`，`-s` → `-vf scale`，`-metadata:s:v rotate` → `-display_rotation`）
- 输出选项永远显式给 `-y` 或 `-n`（stdin 被占用，ffmpeg 的交互式覆盖询问无法回答）
- 全局 `-hide_banner` 由执行器统一前置（`lib/ffargs.ts` 的 `withGlobalArgs`，命令预览与实际执行同一来源），预设的 `build()` 不写它——版本已在状态栏，横幅只会刷屏
- 滤镜字符串中的用户文本必须经 `lib/ffargs.ts` 的 `escapeFilterText`（两级转义，见 ffmpeg-filters "Notes on filtergraph escaping"），`drawtext` 另加 `expansion=none`
- `input` 为 `none` / `url` 的场景没有文件任务，`startAll()` 时由表单直接创建任务；`accepts` 决定任务类型校验
- 任务队列在前端（`stores/tasks.ts`）顺序调度：构建命令 → 预检输出文件 → `api.startTask` → 等待该任务的 `ffmpeg://done` → 下一个；`stopRequested` 后剩余任务保持 pending
