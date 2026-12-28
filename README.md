<div align="center">

# HiFFmpeg

**Rust + Tauri 2 + Vue 3 打造的 FFmpeg 桌面工具**

添加或拖入文件 · 任务类型一键建单 · 队列一键执行（并行数可调） · 实时日志控制台 · 可随时替换升级 FFmpeg

![Rust](https://img.shields.io/badge/Rust-stable-DEA584?logo=rust&logoColor=white)
![Tauri](https://img.shields.io/badge/Tauri-2.x-24C8D8?logo=tauri&logoColor=white)
![Vue](https://img.shields.io/badge/Vue-3.x-4FC08D?logo=vue.js&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5.x-3178C6?logo=typescript&logoColor=white)
![Naive UI](https://img.shields.io/badge/Naive_UI-2.x-18A058)

</div>

---

## 简介

一个 FFmpeg 图形界面工具：把常用的格式转换场景整理成**任务类型**，选类型、拖入文件、填参数后加入队列；队列里的任务可以逐个执行，也可以一键全部执行（同时执行的任务数可在设置里调整），每条命令都按 [FFmpeg 官方文档](https://ffmpeg.org/ffmpeg.html) 的标准参数生成，并在界面上完整预览，可直接复制到终端使用。

- **添加 / 拖入文件**：支持文件对话框、文件夹、整窗拖放——拖到某个任务类型上直接打开它的设置对话框，拖到空白处先选任务类型；拖入文件夹会自动展开其中的媒体文件，自动用 ffprobe 读取时长、分辨率、码率
- **任务类型即图标**：14 个任务类型（转封装、转码、剪辑、旋转、合并、提取音频、截取音频、去音轨、文字水印、图片水印、GIF、截图、图片合成与自定义命令）以"图标 + 名称"的网格呈现，点击弹出对应的任务设置对话框（输入文件、参数、输出目录、命令预览）
- **文件信息选项卡**：单独一个"文件信息"Tab，点击"添加文件"或直接拖放**单个**媒体文件（视频 / 音频 / 图片）即可查看详情——按媒体类型显示 MediaInfo 风格的通用、视频、音频、图片 / 封面、字幕等分区（格式与配置、编码 ID、完整路径、文件大小、时长、总码率、分辨率、宽高比、像素格式 / 位深、帧率与帧率模式、码率、采样率 / 声道、写入程序与元数据标签等），解析由 ffprobe 完成，更换文件即刷新、移除后回到拖放区
- **独立录制选项卡**：屏幕录制、网络流录制各占一个 Tab——配置好点"开始录制"**立即执行**（不进任务队列），录制中按钮变红色"停止录制"（再点变"强制结束"），状态栏显示录制中并实时计时；停止即完成录制，输出文件可直接打开。屏幕录制支持**来源选择**（"全部屏幕"或指定显示器，列表可刷新）、**分享系统声音**（默认开，原生 WASAPI 捕获，无需"立体声混音"）、**启用麦克风**（默认关，可选设备、调节音量 0–200%、实时电平指示），鼠标光标显示可开关
- **任务队列**：添加的任务按列表顺序排在队列页，可单个点击"执行"，也可一键"开始全部"；默认同时执行 1 个（在"设置 → 并行任务数"里可调 1–16），每个任务携带自己的参数快照，可编辑、重试、移除；"清空列表"会先弹出确认
- **实时日志控制台**：FFmpeg 的输出逐行实时显示（命令 / 信息 / 警告 / 错误分色），进度行像终端一样原地刷新，可筛选任务、复制、保存；可折叠成一条标题栏，折叠时仍显示最新一行日志
- **优雅停止**：停止时向 FFmpeg 发送 `q`，让它写完文件尾部（MP4 不会损坏）——编码器刷帧需要一点时间（x265 可能几十秒），期间界面显示"正在停止…"，随时可点红色按钮改为"强制结束"；**屏幕录制 / 网络流录制点"停止"即为完成录制**，任务正常标记为已完成；其他任务单个"停止"只停该任务（队列继续），"停止全部"会让剩余任务保持等待
- **开始 / 停止快捷键**：任务队列的"开始全部 / 停止全部"快捷键（默认 `Ctrl+Enter` / `Ctrl+Q`，只作用于任务列表）与屏幕录制的"开始录制 / 停止录制"快捷键（默认 `Ctrl+Alt+R` / `Ctrl+Alt+S`）分开配置，在"设置 → 快捷键"里点击输入框直接按键录入，按钮提示和任务菜单右侧都会显示；停止类快捷键只做优雅停止，不会强制结束
- **FFmpeg 可替换**：二进制放在 `FFmpegBin/` 目录，工具自动查找调用；替换文件即可升级，无需重新打包


## 🎬 转换场景

每个预设生成一条标准 ffmpeg 命令（下表为核心参数，`-hide_banner`、`-y` / `-n`、输出路径等从略）：

| 分类 | 场景 | 生成的命令要点 | 对应文档示例 |
|---|---|---|---|
| 转换 | 无损转封装 | `-i in.mkv -c copy -movflags +faststart out.mp4` | `ffmpeg -i input.mkv -c copy output.mp4`、MP4↔TS、H.264→MP4/TS、→FLV |
| 转换 | 转码 / 压缩 | `-i in -c:v libx264 -crf 23 -preset medium -vf scale=-2:720 -r 25 -g 50 -pix_fmt yuv420p -c:a aac -b:a 192k -ac 2 -ar 44100` | `-b:v 640k output.flv`、`-s 176x144 -r 25 -g 100 -ac 1 -ab 32 -ar 8000` |
| 剪辑 | 截取片段 | 快速：`-ss 00:01:10 -i in -t 00:01:00 -c copy`；精确：`-i in -ss 00:01:10 -t 00:01:00 -c:v libx264 …` | `-ss 00:01:10 -i input.mp4 -t 60 -c copy`、`-i … -ss 10 -t 15 -codec copy` |
| 剪辑 | 旋转 / 翻转 | 无损：`-display_rotation 270 -i in -c copy`；重编码：`-vf transpose=1` / `hflip` / `vflip` | `-metadata:s:v rotate=…`、`transpose=1`、`hflip`、`vflip` |
| 剪辑 | 合并音视频 | `-i video -i audio -map 0:v:0 -map 1:a:0 -c:v copy -c:a aac` | `-i test_no_audio.mp4 -i test.mp3 -c:v copy -c:a aac output.mp4` |
| 音频 | 提取音频 | `-i in -vn -c:a libmp3lame -q:a 2 out.mp3`（或 M4A / WAV / FLAC / 流复制） | `ffmpeg -i test.mp4 -vn -c:a libmp3lame -q:a 2 test.mp3` |
| 音频 | 截取音频 | 直接复制：`-ss 00:03:08 -i in.mp3 -t 00:02:27 -vn -c copy out_cut.mp3`；重新编码：`-i in.mp3 -ss 00:03:08 -to 00:05:35 -vn -c:a libmp3lame -b:a 192k out_cut.mp3`（支持 `-q:a` VBR、`-ar` 采样率、`-ac` 声道） | `ffmpeg -i 1.mp3 -ss 00:03:08 -to 00:05:35 -c copy 1_cut.mp3`、`ffmpeg -i 1.mp3 -ss 00:03:08 -to 00:05:35 -c:a libmp3lame -b:a 192k 1_cut.mp3` |
| 音频 | 去除音轨 | `-i in -map 0:v:0 -an -c:v copy out.mp4` | `ffmpeg -i test.mp4 -an -c:v copy test_no_audio.mp4` |
| 画面 | 文字水印 | `-vf drawtext=text=…:fontcolor=red@0.8:fontsize=86:x=w-text_w-10:y=h-text_h-10`（5 个位置 + 随机） | `drawtext` 批量水印脚本 |
| 画面 | 图片水印 | `-i video -i logo.png -filter_complex "[1:v]scale=192:-2[wm];[0:v][wm]overlay=x=main_w-overlay_w-16:y=main_h-overlay_h-16[v]" -map "[v]" -map 0:a?`（支持 PNG / WebP / GIF / BMP / TIFF 透明通道，大小按视频宽度百分比、不透明度、5 个位置 + 随机） | `overlay` 滤镜文档示例 |
| 画面 | 转 GIF | `-ss … -i in -t … -filter_complex fps=10,scale=480:-2,split[a][b];[a]palettegen[p];[b][p]paletteuse` | `-ss 8 -t 4 … t1_image.gif` |
| 图片 | 截图 / 提取图片 | `-i in -vf fps=1 out_%04d.jpg`；单张 `-ss 00:00:10 -i in -frames:v 1 out.jpg` | `-r 1 -f image2 output_image-%03d.jpeg` |
| 图片 | 图片合成视频 | `-framerate 1 -start_number 1 -i img_%04d.jpg -c:v libx264 -pix_fmt yuv420p -r 30`（自动识别命名模式） | `-f image2 -t 30 -r 1 -i output_image-%03d.jpeg …` |
| 录制 | 屏幕录制 | `-offset_x … -video_size WxH -f gdigrab -framerate 30 -i desktop [-f f32le -ar 48000 -ac 2 -i <音频管道>] -c:v libx264 -preset fast -crf 23 [-c:a aac]` | 录屏（全屏 / 指定显示器 / 区域 / 含系统音频与麦克风 / 高帧率） |
| 录制 | 网络流录制 | `-i "rtsp://…" -c copy -map 0 -t 00:08:20`；分段 `-force_key_frames expr:gte(t,n_forced*120) -f segment -segment_time 120 -segment_format mp4 -reset_timestamps 1` | RTMP / RTSP / HLS 转存、按 2 分钟分段 |
| 自定义 | 自定义命令 | `-y <输入参数> -i in <输出参数> out`，支持 `{input}` / `{output}` 占位符 | 自由扩展 |

几处与文档示例不同、但更符合官方文档的处理：

- `-s WxH` 改用 `-vf scale=-2:H`（官方文档建议直接使用 scale 滤镜，且 `-2` 自动保持宽高比并保证偶数）
- 旋转元数据使用现代的 `-display_rotation`（输入选项，单位为逆时针度数），替代已弃用的 `-metadata:s:v rotate`
- 截取的"结束时间"按文档实测结论（`-ss` 前置后时间戳归零）统一换算为 `-t` 时长
- `-ab` 已弃用，改用 `-b:a`
- 精确剪辑自动切换为重新编码（流复制只能落在关键帧上）

## 🛠️ 技术栈

| 层 | 技术 |
|---|---|
| 后端 | Rust、Tauri 2.12、tauri-plugin-dialog、tauri-plugin-opener |
| 前端 | Vue 3 `<script setup>`、TypeScript strict、Vite 7、Naive UI 2.x、vue-i18n 11 |
| 状态 | `reactive` 模块单例（不依赖 vue-router / pinia / axios / tailwind） |
| 外部 | FFmpeg / ffprobe（位于 `FFmpegBin/`，不随源码提交） |

## 📦 环境要求

| 依赖 | 版本 |
|---|---|
| Node.js | ≥ 20.19（推荐 22+） |
| Rust | stable（Windows 需 MSVC toolchain） |
| WebView2 | Windows 10/11 通常自带 |
| FFmpeg | 任意 Windows 构建，放入 `FFmpegBin/`（见下） |

## 🚀 快速开始

```bash
# 1. 安装前端依赖
npm install

# 2. 放入 FFmpeg（二选一）
npm run fetch:ffmpeg          # 自动下载 BtbN 8.1 构建到 FFmpegBin/
# 或手动把 ffmpeg.exe / ffprobe.exe 放进 FFmpegBin/

# 3. 开发模式（首次编译 Rust 需数分钟，窗口自动弹出）
npm run tauri:dev

# 4. 打包安装程序（NSIS / MSI，内含 FFmpegBin）
npm run tauri:build
```

开发产物位于 `src-tauri/target/debug/`，发布产物位于 `src-tauri/target/release/bundle/`。

**纯浏览器调试**（不带 Tauri 窗口，界面可完整预览，但不能调用 FFmpeg）：

```bash
npm run dev        # 浏览器打开 http://localhost:1521
```

### Windows 本地构建脚本

也可以使用 `build.bat` 一键完成（详见脚本头部注释）：

| 命令 | 说明 |
|---|---|
| `build.bat` | Release 安装包（NSIS / MSI） |
| `build.bat dev` | 开发模式（热重载） |
| `build.bat debug` | 调试包（编译快） |
| `build.bat exe` | 仅调试 exe（最快） |
| `build.bat check` | 前端 typecheck + cargo check 质量门槛 |

### GitHub Actions 自动发布

配置在 `.github/workflows/release.yml`，两种触发方式：

```bash
# 方式一：推送 v* 标签，自动构建四平台并发布 Release
git tag v0.2.0 && git push origin v0.2.0

# 方式二：Actions 页面手动触发（workflow_dispatch），填入版本号
```

- **Windows x64**：NSIS + MSI 安装包（含 FFmpegBin）、便携 zip（`HiFFmpeg.exe` + `FFmpegBin/`，解压即用）
- **Linux x64**：AppImage + deb；**macOS arm64 / Intel**（交叉编译）——这两类不打包 FFmpeg，运行时使用 PATH 中的 `ffmpeg`
- 版本号以 tag 为准，构建前自动同步写入 Cargo.toml / package.json

## 🔧 FFmpeg 目录与升级

工具按以下顺序查找 `ffmpeg.exe` / `ffprobe.exe`，找到即用（状态栏的 FFmpeg 徽标显示当前版本与来源，点击可打开设置）：

1. **设置中指定的目录**（设置 → FFmpeg 目录 → 浏览…）
2. **程序旁的 `FFmpegBin/`**（便携版布局）
3. **安装包资源目录中的 `FFmpegBin/`**（安装版布局）
4. **工作目录及其上级的 `FFmpegBin/`**（开发布局）
5. **PATH** 中的 `ffmpeg`（兜底）

`FFmpegBin/` 会向下搜索三层，因此把官方压缩包整个解压进来也能被找到。**升级**只需替换其中的 `ffmpeg.exe` 与 `ffprobe.exe`，然后在设置里点"重新检测"，无需重启或重新打包。

## 📁 目录结构

```
HiFFmpeg/
├─ FFmpegBin/                      # ★ FFmpeg 二进制（git-ignore，仅保留 README）
├─ index.html                      # Vite 入口 HTML
├─ package.json                    # 脚本与依赖
├─ vite.config.ts                  # Vite 配置（@ 别名、1521 固定端口、语言包热刷新插件）
├─ scripts/
│  ├─ fetch-ffmpeg.mjs             # 下载 Windows FFmpeg 构建到 FFmpegBin/
│  ├─ gen-icon.mjs                 # 纯 JS 生成 1024x1024 源图标（无图片依赖）
│  ├─ sync-version.mjs             # Cargo.toml 版本镜像到 package.json（predev/prebuild 自动执行）
│  └─ icon.png                     # 生成的源图标，供 tauri icon 使用
├─ public/
│  ├─ favicon.svg
│  └─ locales/                     # ★ 语言包，一种语言一个 JSON
│     ├─ zh-CN.json
│     └─ en-US.json
├─ src/
│  ├─ main.ts                      # 引导：加载设置 → 应用主题 → 加载语言 → 挂载 → 后台探测 FFmpeg
│  ├─ App.vue                      # NConfigProvider（主题/语言接线）+ NMessageProvider（根组件只放 Provider）
│  ├─ components/
│  │  ├─ AppShell.vue              # 窗口骨架：四个主 Tab（新建任务 / 任务队列 / 屏幕录制 / 网络流录制）+ 控制台分栏（可折叠）、拖放遮罩、FFmpeg 事件订阅、快捷键分发
│  │  ├─ TitleBar.vue              # 自绘标题栏（窗口控制按钮）
│  │  ├─ MenuBar.vue               # 菜单栏（文件 / 任务 / 帮助 + 快捷按钮；菜单项右侧显示快捷键）
│  │  ├─ StatusBar.vue             # 状态栏（运行状态 / FFmpeg 版本徽标 / 版本号）
│  │  ├─ TaskTypeGrid.vue          # 任务类型网格（图标 + 名称的瓷砖，按分类分组，拖放目标）
│  │  ├─ TaskDialog.vue            # 任务设置对话框（输入文件、参数表单、输出目录、命令预览）
│  │  ├─ TypeChooserDialog.vue     # 选择任务类型对话框（拖入 / 选取文件后先选类型）
│  │  ├─ TaskQueue.vue             # 任务队列页（新建任务、开始全部任务 / 红色停止全部任务、单任务执行 / 停止 / 编辑 / 重试 / 移除、清空确认）
│  │  ├─ FileInfoTab.vue           # 文件信息选项卡：单文件添加 / 拖放，MediaInfo 风格分区详情
│  ├─ RecorderTab.vue           # 独立录制选项卡（屏幕录制 / 网络流录制）：表单 + 命令预览 + 立即开始 / 停止
│  │  ├─ CaptureSourcePanel.vue    # 屏幕录制采集面板：来源（显示器）、系统声音 / 鼠标光标 / 麦克风开关、设备与音量、实时电平
│  │  ├─ ConfirmDialog.vue         # 通用确认对话框（破坏性操作先确认）
│  │  ├─ FieldRenderer.vue         # 按 PresetField 声明渲染单个表单控件
│  │  ├─ LogConsole.vue            # 实时日志控制台（筛选、自动滚动、复制、保存，可折叠为标题栏）
│  │  ├─ SettingsDialog.vue        # 设置弹窗（主题、语言、开始 / 停止快捷键、并行任务数、FFmpeg 目录）
│  │  ├─ HotkeyInput.vue           # 快捷键录入框（点击后按键录入、校验、清除）
│  │  ├─ AboutDialog.vue           # 关于弹窗
│  │  ├─ DialogCard.vue            # 弹窗统一基础组件（NModal + 拖拽/缩放）
│  │  ├─ ResizeHandles.vue         # 弹窗边缘/四角缩放热区
│  │  └─ Icon.vue                  # 行内 SVG 图标组件
│  ├─ lib/
│  │  ├─ presets.ts                # ★ 场景定义（声明式字段）+ 命令构建器
│  │  ├─ ffargs.ts                 # 参数引号 / 令牌化 / 滤镜字符串转义
│  │  ├─ hotkeys.ts                # 开始 / 停止快捷键的规范化、校验、匹配与显示
│  │  ├─ media.ts                  # 媒体扩展名集合 + ffprobe 结果归一化
│  │  ├─ fileinfo.ts               # ffprobe 原始报告 → 文件信息分区 / 字段 / 标签（MediaInfo 风格）
│  │  ├─ paths.ts                  # 路径拆分 / 拼接 / URL 取名
│  │  ├─ time.ts                   # 时间解析与格式化、文件大小
│  │  ├─ useReport.ts              # 操作反馈 toast 文案（成功 / 提示 / 警告 / 失败）
│  │  ├─ appInfo.ts                # 应用元信息常量（官网 / 作者 / FFmpeg 文档链接）
│  │  ├─ dialogDrag.ts             # 弹窗拖拽移动 + 边缘缩放（useDraggableCard）
│  │  ├─ i18n.ts                   # vue-i18n 封装：运行时加载 public/locales/*.json
│  │  ├─ theme.ts                  # 主题状态与应用（data-theme 属性）
│  │  ├─ tauri.ts                  # invoke 封装（api 对象）、原生对话框、事件订阅
│  │  └─ icons.ts                  # Fluent 风格 SVG path 集合
│  ├─ stores/
│  │  ├─ tasks.ts                  # ★ 任务队列与并行调度器（任务携带参数快照；构建命令 → 预检 → 启动 → 等待完成事件）
│  │  ├─ recording.ts              # 独立录制会话（屏幕 / 网络流）：立即执行、优雅停止即完成、音频管道接线、快捷键直达
│  │  ├─ newTask.ts                # 新建任务流程：类型选择、任务设置对话框的暂存输入、参数快照入队
│  │  ├─ console.ts                # 控制台日志缓冲（进度行合并、上限 5000 条）
│  │  ├─ fileInfo.ts               # 文件信息页状态：选中文件、ffprobe 请求去竞态、加载 / 错误
│  │  ├─ preset.ts                 # 各任务类型的参数草稿、输出目录与覆盖设置
│  │  ├─ ffmpeg.ts                 # FFmpeg 探测状态
│  │  ├─ settings.ts               # 设置状态：加载 / 更新 / 持久化
│  │  └─ ui.ts                     # 瞬时 UI 状态（主 Tab、弹窗开关、控制台折叠等）
│  ├─ theme/
│  │  └─ fluent.ts                 # Naive UI 浅色/深色 GlobalThemeOverrides
│  └─ styles/
│     └─ global.css                # Fluent 设计令牌（CSS 变量）与基础样式
└─ src-tauri/
   ├─ tauri.conf.json              # 窗口 / 打包（资源 ../FFmpegBin/**/*）/ 标识符配置
   ├─ Cargo.toml                   # 版本号唯一来源；lib 名 = hi_ffmpeg_lib
   ├─ capabilities/default.json    # 权限声明（窗口控制、opener、dialog）
   ├─ icons/                       # npx tauri icon 生成的全平台图标
   └─ src/
      ├─ main.rs
      ├─ lib.rs                    # Builder：插件 / 状态 / 命令注册 / 退出时结束 FFmpeg 进程
      ├─ config.rs                 # AppConfig：读写 {app_data_dir}/config.json（language / theme / ffmpegDir / hotkeyStart / hotkeyStop / maxConcurrent）
      ├─ ffmpeg.rs                 # ★ FFmpeg 目录解析（候选顺序、嵌套搜索）与版本读取
      ├─ jobs.rs                   # ★ 任务进程：spawn、逐行读取输出并发事件、优雅停止 / 强制结束、录制音频生命周期
      ├─ recaudio.rs               # 屏幕录制音频：WASAPI loopback + cpal 麦克风 → 混音 → 命名管道给 ffmpeg；麦克风电平表
      └─ commands/mod.rs           # IPC 命令：配置 / 版本 / FFmpeg 状态 / ffprobe / 显示器与麦克风列表 / 路径工具
```

★ 标记的是本项目的核心位置：场景与命令构建、FFmpeg 查找与进程管理。

## 📖 常见开发指南

**新增一个转换场景**：在 `src/lib/presets.ts` 的 `PRESETS` 里加一个 `Preset`——声明 `id` / `category` / `icon` / `input` / `accepts` / `fields`（声明式表单）和 `build()`（返回 argv 数组）；再在两份语言包补 `preset.<id>.name/desc`、`field.*`、`opt.*` 文案。任务类型网格与任务设置对话框会自动渲染它，无需改组件。参数一律按 [官方文档](https://ffmpeg.org/ffmpeg.html) 的语义书写，并把 argv 作为数组传给 Rust（不经过 shell）。

**新增 Tauri 命令（IPC）**：① `src-tauri/src/commands/mod.rs` 写 `#[tauri::command]`（会阻塞的加 `(async)`，放到线程池执行）→ ② `lib.rs` 的 `invoke_handler!` 注册 → ③ `src/lib/tauri.ts` 的 `api` 对象封装，组件内调用。

**新增设置项**：`config.rs` 字段 → `stores/settings.ts` → `SettingsDialog.vue` 行 → 对应 normalize 函数。

**主题定制**：颜色 / 描边 / 文本 / 阴影 / 圆角等令牌在 `src/styles/global.css` 的 `:root` 与 `[data-theme="dark"]` 两组 CSS 变量中；Naive UI 对应覆盖在 `src/theme/fluent.ts`。两处取值需一致。

**版本号管理**：只改 `src-tauri/Cargo.toml` 的 `[package] version`，其余（程序集信息、安装包、界面显示、package.json）自动跟随；前端展示一律调用 `api.appVersion()`，禁止硬编码。FFmpeg 版本则始终通过 `api.ffmpegStatus()` 实时读取，不写死。

## 📄 相关文档

- [FFmpeg 官方文档](https://ffmpeg.org/ffmpeg.html) · [ffmpeg-formats](https://ffmpeg.org/ffmpeg-formats.html) · [ffmpeg-filters](https://ffmpeg.org/ffmpeg-filters.html) · [ffmpeg-devices](https://ffmpeg.org/ffmpeg-devices.html)
- [build.bat](build.bat) — Windows 本地构建脚本用法
