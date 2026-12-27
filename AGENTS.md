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
├─ lib/               # 纯逻辑：i18n / theme / tauri(api 封装) / icons / appInfo / dialogDrag / presets / ffargs / hotkeys / media / paths / time
├─ stores/            # settings.ts（持久化设置）、ui.ts（瞬时 UI）、tasks.ts（任务队列与并行调度）、recording.ts（录制会话，即时执行）、newTask.ts（新建任务流程）、console.ts（日志）、preset.ts（参数草稿）、ffmpeg.ts（FFmpeg 状态）
├─ theme/fluent.ts    # Naive UI GlobalThemeOverrides（fluentLight / fluentDark）
└─ styles/global.css  # Fluent 设计令牌（CSS 变量）+ 基础样式 + 通用覆盖
public/locales/       # 语言包，一种语言一个 JSON
scripts/              # gen-icon.mjs、sync-version.mjs、fetch-ffmpeg.mjs
FFmpegBin/            # FFmpeg 二进制（git-ignore，仅提交 README.md）
src-tauri/src/        # main.rs → lib.rs(Builder) → config.rs → ffmpeg.rs / jobs.rs / recaudio.rs → commands/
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
- **场景文案的键约定**：场景 `preset.<id>.name / .desc`，字段 `field.<camelCase>` 与 `field.<camelCase>.hint`，选项 `opt.<值>`（技术性取值如 `mp4`、`libx264`、`192k` 可不翻译，直接显示值），错误 `error.<name>`，日志 `log.<name>`，提示 `messages.<name>`。两份语言包的键必须一一对应
- 新增语言三步：① 新 locale JSON ② `i18n.ts` 的 `LANGUAGE_PREFERENCES` ③ `SettingsDialog.vue` 的 `languageOptions`
- 语言包不在 vite 模块图内，`vite.config.ts` 的 `localeReloadPlugin` 监听并整页刷新（勿删）

## 7. 窗口与 UI

- 窗口：`decorations:false` + 不透明 + 居中，1080×720 / min 800×560；全局禁用 WebView2 默认右键菜单（`lib.rs` setup 中 `with_webview`）
- 标题栏：整栏拖拽，右侧 最小化/最大化/关闭 三钮；菜单栏：`NDropdown trigger="manual" size="large"`，经典交互，`min-width:300px`，菜单项带 `Icon` 图标；右侧固定 主题切换 + 设置齿轮
- 主区布局：`AppShell.vue` 顶部是四个主 Tab（`NTabs type="line"`，`ui.tab`）——**新建任务**（`TaskTypeGrid`：图标在上、类型名称在下的瓷砖网格，按分类分组，瓷砖即拖放目标 `data-drop-preset`）、**任务队列**（`TaskQueue`：队列行 + 头部统计/操作）与两个**录制选项卡**（`RecorderTab`，`preset-id` 参数化：屏幕录制 / 网络流录制）；"开始全部任务"与红色"停止全部任务"两钮（只作用于队列）固定在**任务队列头部的"新建任务"按钮之后**（`TaskQueue.vue`，AppShell 的快捷键触发同一动作）；`NTabs` 下方用 `NSplit`（纵向）分工作区与 **`LogConsole`**；全窗拖放时显示遮罩（`tasks.dragging`，瓷砖高亮 `tasks.dropPresetId`）
- **录制选项卡**（`components/RecorderTab.vue` + `stores/recording.ts`）：`Preset.standalone: true` 的场景（屏幕录制 / 网络流录制）不进任务类型网格、不进类型选择器、不入队——表单（`FieldRenderer` + `preset.ts` 草稿）+ 命令预览 + "开始录制"按钮，点按立即经 `api.startTask` 启动 ffmpeg（进程 id 前缀 `rec_screen_` / `rec_stream_`，两类可同时录制）；屏幕录制标签在表单上方有采集面板（`CaptureSourcePanel.vue`，值写入同一草稿）：**来源**下拉（`api.listDisplays` + 刷新，"全部屏幕"或指定显示器——选中即把该屏虚拟桌面坐标存入 `sourceRect` 并裁剪 gdigrab，手动区域字段只在"全部屏幕"下显示）、**分享系统声音 / 显示鼠标光标 / 启用麦克风**三开关、麦克风设备（含"系统默认"）/ 音量滑杆（0–200%）/ 实时电平（`start_mic_meter` 独立采集流 + 150ms 轮询 `get_mic_level`）；运行中按钮变红"停止录制"，再点变"强制结束"（与队列两态一致）；优雅停止即完成（文件已写完），强制结束才是不完整；完成结果（输出文件 + 打开/所在文件夹）显示在选项卡底部。`recording.ts` 的 done 监听按 `rec_` 前缀路由，`tasks.ts` 的 `onDone` 对 `rec_*` 直接跳过
- **新建任务流程**（`stores/newTask.ts`）：点击瓷砖 / 拖放到瓷砖上 → 打开该类型的任务设置对话框 `TaskDialog`（输入文件 / 参数 / 输出 / 命令预览，一个文件一个任务）；拖到空白处或菜单"添加文件"→ 先弹 `TypeChooserDialog` 选类型；对话框暂存输入会过滤 `fitsPreset` 并逐个 ffprobe（确认按钮在探测完成前保持禁用）；打开时备份参数草稿、取消时还原，确认后任务携带参数快照入队；编辑队列任务复用同一对话框
- **任务队列与并行调度**（`stores/tasks.ts`）：任务自包含（`presetId` + `values` / `outDir` / `overwrite` 快照），`pump()` 在有空位（`runningCount < settings.maxConcurrent`）时按列表顺序启动 pending 任务；行内"执行"只跑该任务，"开始全部"按队列推进；行内"停止"只停该任务（队列继续），顶栏 / 菜单 / 快捷键的"停止"= 停止全部（`queueRunning = false`，剩余任务保持 pending）；并行数在设置中可调（1–16），调大立即补位、调小不中断在跑任务；"清空列表"（队列头部按钮与菜单项）必须先经 `ConfirmDialog` 确认（`ui.clearConfirmOpen`，运行中的任务不会被清掉）
- **控制台可折叠**：`ui.consoleCollapsed` 为真时只剩 36px 的标题栏（显示最新一行日志），工作区占满其余高度。此时给 `NSplit` 的 `size` 传 CSS 长度 `calc(100% - 42px)`（标题栏 + 分隔条），由浏览器换算、无需测量容器；`NSplit` 的拖动事件改以像素上报，`onSplitResize` 据此区分"单击 / 往下拖（保持折叠）"与"往上拖（展开）"。展开后恢复折叠前的比例和滚动位置
- **`useMessage()` 只能在 `NMessageProvider` 内部的组件里调用**：根组件 `App.vue` 只放 Provider，一切带 toast 的逻辑放进 `AppShell` 及其子组件（否则启动即抛错、窗口空白）
- 状态栏：状态点（就绪绿 / 运行蓝 / 停止黄 / 无 FFmpeg 红）+ 运行文案 + **FFmpeg 版本徽标**（点击打开设置）+ 版本号（浏览器环境隐藏）
- 弹窗：**一律用统一基础组件 `components/DialogCard.vue` 创建**；关闭仅能通过标题栏 X 或 footer 插槽按钮
- **toast（操作反馈）**：右下角，类型语义强制：成功 `message.success`、提示 `message.info`、失败 `message.error`、警告 `message.warning`；文案统一经 `lib/useReport.ts`
- **停止按钮一律红色**：任务队列头部"停止全部任务 / 强制结束"两态与任务队列行内的停止按钮都是实心 `type="error"`，任务菜单的"停止"项同为红色（选项 `props.class = "menu-danger"` 落在 `.n-dropdown-option-body` 上，`global.css` 覆盖 Naive 的颜色变量）；`fluent.ts` 两个主题都要同时给 `errorColorHover` / `errorColorPressed`
- **快捷键（四组动作，作用域强制）**：设置弹窗录入（`HotkeyInput.vue`），值在 `stores/settings.ts`，规范化 / 校验 / 匹配在 `lib/hotkeys.ts`（`HotkeyAction = start | stop | recStart | recStop`），监听在 `AppShell` 的 `window` keydown。**`hotkeyStart` / `hotkeyStop` 只作用于任务队列**（开始全部 / 停止全部）；**`hotkeyRecStart` / `hotkeyRecStop` 只驱动屏幕录制**（开始录制 / 优雅停止）；其它选项卡的按钮默认不配快捷键。默认值：`Ctrl+Enter` / `Ctrl+Q` / `Ctrl+Alt+R` / `Ctrl+Alt+S`（`config.rs` 的 `Default` 与 `lib/hotkeys.ts` 的 `DEFAULT_HOTKEYS` 两处镜像，必须一致；`Ctrl+Shift+R` 在保留名单——WebView2 硬刷新）。规则：运行中"停止"优先（同一键即启停切换，录制对同理）；重复按键、IME 合成中、`defaultPrevented` 的事件、弹窗打开时一律不触发；裸键（Esc、F 键）在菜单 / 下拉打开时让位——弹层状态要在**捕获阶段**记录（Naive 在监听器之间就会重渲染，冒泡时刚关掉的弹层已显示为关闭）；**停止类快捷键只做优雅停止，绝不升级为强制结束**
- 图标一律 `Icon.vue` + `lib/icons.ts` 行内 SVG（24 网格 1.6 描边），不引第三方图标库；滚动条用 global.css 的 Fluent 细样式

## 8. 设置持久化

- Rust `config.rs`：`AppConfig`（`#[serde(default, rename_all = "camelCase")]`，字段全 String）+ `AppState` Mutex 托管，存 `{app_data_dir}/config.json`，命令 `get_config` / `save_config`
- 字段：`language`、`theme`、`ffmpegDir`（"" = 自动检测）、`hotkeyStart` / `hotkeyStop`（队列专用，规范化后的加速器字符串，如 `Ctrl+Enter`；"" = 未设置，用户清除后**保持为空**，不要回退默认值）、`hotkeyRecStart` / `hotkeyRecStop`（屏幕录制专用，默认 `Ctrl+Alt+R` / `Ctrl+Alt+S`）、`maxConcurrent`（同时执行的任务数，1–16，字符串存储，非整数按 1 处理）。快捷键默认值在 `config.rs` 的 `Default` 与 `lib/hotkeys.ts` 的 `DEFAULT_HOTKEYS` 两处，必须一致
- 前端 `stores/settings.ts`：启动加载 → 归一化 → 应用；`updateTheme` / `updateLanguage` / `updateFfmpegDir` / `updateHotkey` 即时生效并异步持久化（`updateFfmpegDir` 同时重新探测 FFmpeg）
- 新增设置项四处同步：`config.rs` 字段 → settings store → SettingsDialog 行 → normalize 函数；浏览器环境读写必须 try/catch 静默降级，**不得阻塞启动**

## 9. IPC 与插件

- 新增命令三步：`commands/mod.rs` 或 `jobs.rs` 写 `#[tauri::command]` → `lib.rs` 注册 → `lib/tauri.ts` 的 `api` 封装
- **会阻塞的命令必须标 `#[tauri::command(async)]`**（放线程池执行，不卡主线程）；普通同步命令在主线程执行，只做瞬时工作
- 现有命令：`get_config` / `save_config` / `app_version` / `ffmpeg_status` / `probe_media` / `list_displays`（显示器枚举，主屏优先排序） / `list_mics` / `start_mic_meter` / `stop_mic_meter` / `get_mic_level`（录制电平表） / `classify_paths` / `list_dir` / `open_path` / `write_text_file` / `default_output_dir` / `start_task` / `stop_task`；`start_task` 的 `TaskSpec` 可带 `audio`（屏幕录制音频：`systemAudio` / `micEnabled` / `micDevice` / `micVolume`）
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

- 所有场景定义在 `src/lib/presets.ts` 的 `PRESETS`，每项是一个 `Preset`：元信息（`id` / `category` / `icon` / `nameKey` / `descKey` / `input` / `accepts` / `suffix` / `standalone`）+ 声明式 `fields` + `build()`；**队列类任务由 `TaskTypeGrid` 网格呈现，表单与命令预览由 `TaskDialog` + `FieldRenderer` 通用渲染，新增场景不写新组件**；`standalone: true` 的场景（屏幕录制 / 网络流录制）只出现在自己的 `RecorderTab` 选项卡（见第 7 节），网格 / 类型选择器 / 队列一律排除
- **录制类点"停止"就是完成**（屏幕录制 / 网络流录制，`stores/recording.ts`）：优雅停止（`q`）写完文件后按成功收尾（toast + 打开输出）；只有强制结束才算不完整。为此 `jobs.rs` 的 `DoneEvent` 区分 `stopped`（用户要求停止）与 `killed`（强杀 / `q` 无法投递被兜底 kill）
- **屏幕录制的音频管线**（`src-tauri/src/recaudio.rs`，移植 HiScreen 的成熟实现）：系统声音 = WASAPI loopback（默认渲染设备，保留前两声道），麦克风 = cpal 按设备名打开（空名 = 系统默认）；两源各自线性插值重采样到 48kHz、Rust 内混音（麦克风增益 = 音量百分比、逐样本钳制）后以 20ms 块写入命名管道 `\\.\pipe\hiffmpeg-audio-<id>`（先写一段固定的 46 字节 WAV 头再推采样，即管道流出的是 WAV），ffmpeg 以 `-f wav -i <管道>` 作为第二输入（命令里的 `REC_AUDIO_PIPE` 占位符由 `recording.ts` 在启动前替换成真实管道名，预览中保持占位符）；捕获线程等管道连接后才开始推流、源死亡自动补静音并每 2 秒重试，`TaskSpec.audio` 随任务启动、`JobHandle.audio` 随任务结束丢弃（kill_all 同样覆盖）；不依赖"立体声混音"。源选择/开关默认值：系统声音开、麦克风关
- **屏幕录制的音画同步（强制）**：gdigrab 视频输入加 `-use_wallclock_as_timestamps 1` + 输出侧 `-fps_mode:v vfr`（帧到达即打墙钟戳、直通不重排）；**音频管道绝不能加该选项**——音频 pts 由 WAV 字节流派生（写入器 20ms 实时节拍 → 字节数=真实时间），天然与视频墙钟对齐且永不久漂。实测依据（12 核满载 40s 录制 + 真机蜂鸣对时）：两侧都不加时视频按帧计数、编码跟不上就掉帧 → 帧数≠真实时间，音画漂移秒级且随时长增长；两侧都加反而毁掉音频——wallclock 是**读包瞬间**打戳，视频节奏的 demux 主循环读管道是突发的，整段积压被盖上同一时刻 → 音频 pts 错乱（实测出现单包"跨度"1.8s、pts 回跳）。剩余已知行为：结束时长按 `q` 后管道里未读走的尾部样本（约 ≤1s）被丢弃，音频轨比视频轨略早收尾，内容全程对齐
- `build(ctx)` 接收 `{ values, task, outDir, overwrite }`，返回 `{ args, output, outputDir?, multi? }`；参数缺失 / 非法时抛 `PresetError(i18nKey, params)`，由执行器翻译后写入日志
- **参数书写以官方文档为准**（<https://ffmpeg.org/ffmpeg.html>）：区分输入选项与输出选项（`-ss` 前置 / 后置、`-map`、`-c`、`-t` 等输出选项必须在 `-i` 之后）；弃用项不用（`-ab` → `-b:a`，`-s` → `-vf scale`，`-metadata:s:v rotate` → `-display_rotation`）
- 输出选项永远显式给 `-y` 或 `-n`（stdin 被占用，ffmpeg 的交互式覆盖询问无法回答）
- 全局 `-hide_banner` 由执行器统一前置（`lib/ffargs.ts` 的 `withGlobalArgs`，命令预览与实际执行同一来源），预设的 `build()` 不写它——版本已在状态栏，横幅只会刷屏
- 滤镜字符串中的用户文本必须经 `lib/ffargs.ts` 的 `escapeFilterText`（两级转义，见 ffmpeg-filters "Notes on filtergraph escaping"），`drawtext` 另加 `expansion=none`
- `input` 为 `none` / `url` 的场景没有输入文件（表单即全部输入：输出文件 / 流 URL）；队列类在任务设置对话框确认时直接创建任务，`standalone` 在录制选项卡点"开始录制"时立即执行；`accepts` 决定任务类型校验
- 任务在前端调度（`stores/tasks.ts`）：启动单个任务时 构建命令 → 预检输出文件（`overwrite` 关闭且输出已存在则失败，不启动 ffmpeg）→ `api.startTask` → 等待该任务的 `ffmpeg://done`；"开始全部"由 `pump()` 在并行数额度内按列表顺序推进，直到队列耗尽；行内"停止"只停该任务、队列继续，"停止全部"置 `queueRunning = false` 使剩余任务保持 pending；录制会话走 `stores/recording.ts` 的同构流程但不受调度器管（并行数、队列启停都与它无关）
