# XZZD-Pro

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Manifest V3](https://img.shields.io/badge/Manifest-V3-green.svg)](package.json)
[![Browser: Chrome / Edge / Firefox](https://img.shields.io/badge/Browser-Chrome%20%7C%20Edge%20%7C%20Firefox-orange.svg)](#安装方式非开发者)

XZZD-Pro 是一个面向浙江大学「学在浙大」（`courses.zju.edu.cn`）的浏览器扩展，主要支持 Chrome / Edge，也可在 Firefox 中安装。
扩展直接在原页面生效：界面美化与课表/待办整合无需登录任何第三方平台；内置 AI 学习助理支持自备各主流模型服务商的 API Key。

## 为什么做这个项目

在日常使用学在浙大时，常见问题包括：

- 查找课程与课件路径较长，点击次数多，资源获取效率低
- 作业、公告、课表等模块割裂，页面切换频繁
- 缺乏清晰的复习路径与框架，复习方向不够明确

XZZD-Pro 将这些高频痛点收敛到一个更顺手、更高效的学习界面中。

## 主要功能

### 1. 界面与流程重构

- **智能主页**：集中展示今日课程与作业 DDL，内置浙江大学官方校历（精确区分秋 / 冬 / 春 / 夏四小学期、单双周、考试周、节假日与调休补课），支持课表缓存与一键刷新
- **公告中心**：区分已读 / 未读，优先提示新消息
- **课程列表**：支持实时搜索、按学期筛选，课程卡片显示上课学期与时间
- **课程详情**：优化课程概览、课件批量打包下载、作业提交与成绩查看；为保证测验安全，“小测”保留学在浙大原页面作答

### 2. 内置 AI 学习助理

- 可直接基于当前课程资料进行问答
- 支持生成**思维导图**与**复习闪卡**
- 支持自定义 API Key，不依赖原有“浙大先生”
- 支持多模型与多平台接入：OpenAI（GPT）、Anthropic（Claude）、Google（Gemini），以及硅基流动、OpenRouter、阿里云等 OpenAI 兼容平台
- 文本解析支持 `pdf` / `pptx` / `docx` 等格式（不支持旧版 `.ppt` 二进制格式）

### 3. 个性化与效率体验

- 深浅色主题切换；支持自定义纯色背景或本地上传背景图片
- 侧边栏支持折叠、宽度拖拽与状态持久化
- 主页组件支持拖拽调整分栏比例
- 扩展弹窗中支持随时开启 / 关闭美化功能

## 界面预览

<table align="center">
  <tr>
    <td align="center" width="50%">
      <strong>首页 · 今日课程与待办</strong><br />
      <img src="assets/screenshots/home.jpg" alt="主页重排示意图" width="100%" />
    </td>
    <td align="center" width="50%">
      <strong>公告页 · 已读 / 未读分组</strong><br />
      <img src="assets/screenshots/notifications.jpg" alt="公告页示意图" width="100%" />
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <strong>课程列表 · 搜索与学期筛选</strong><br />
      <img src="assets/screenshots/course.jpg" alt="课程搜索页示意图" width="100%" />
    </td>
    <td align="center" width="50%">
      <strong>课程概览 · 教师与待办聚合</strong><br />
      <img src="assets/screenshots/course-overview.jpg" alt="课程概览示意图" width="100%" />
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <strong>课件下载 · 章节浏览与批量打包</strong><br />
      <img src="assets/screenshots/courseware.jpg" alt="课件下载示意图" width="100%" />
    </td>
    <td align="center" width="50%">
      <strong>作业提交 · 要求与批改记录</strong><br />
      <img src="assets/screenshots/homework.jpg" alt="作业提交示意图" width="100%" />
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <strong>AI 学习助理 · 复习闪卡</strong><br />
      <img src="assets/screenshots/ai-flashcards.png" alt="AI 闪卡示意图" width="100%" />
    </td>
    <td align="center" width="50%">
      <strong>AI 学习助理 · 思维导图</strong><br />
      <img src="assets/screenshots/ai-mindmaps.png" alt="AI 思维导图示意图" width="100%" />
    </td>
  </tr>
</table>

<p align="center">
  <a href="assets/screenshots/">查看仓库内全部原始截图</a>
  ·
  <a href="https://cdn.jsdelivr.net/gh/xzzd-pro/xzzd-pro@master/assets/screenshots/">CDN 备用图片目录（GitHub 图片加载缓慢时可用）</a>
</p>

## 隐私与数据存储

- **本地存储**：主题偏好、布局尺寸、已读状态、课表缓存、自定义背景图及 AI API Key 均仅保存在本机浏览器存储中。
- **与学校服务交互**：课程查询、课表获取、作业上传与提交等功能直接由浏览器与学在浙大（`courses.zju.edu.cn`）、浙江大学教务系统（`zdbk.zju.edu.cn`）及其授权上传服务通信。
- **AI 请求范围**：仅在你主动使用 AI 学习助理时，扩展会将课程名、所选课件内容（文字或页面图片）、对话记录和你上传的附件直接由浏览器发送给你配置的 AI 服务商。未勾选具体资料时会使用整门课程资料；如需限定范围，请在侧边栏“资料选择”中手动勾选，并避免在对话或附件中包含不必要的个人敏感信息。
- **第三方资源说明**：部分公式渲染（`latex.codecogs.com`）与 PDF 中文 CMap 资源加载（`unpkg.com`）会请求对应外部静态服务。本项目自身不运营任何用于收集用户学习数据的后台服务器。

## 安装方式（非开发者）

本项目目前尚未在各浏览器应用商店上架，请通过 Releases 离线安装。

### 1. Chrome / Edge 离线安装

1. 前往 [Releases 页面](https://github.com/xzzd-pro/xzzd-pro/releases) 下载最新版扩展包。
2. 打开扩展管理页：
   - Chrome：`chrome://extensions/`
   - Edge：`edge://extensions/`
3. 开启“开发者模式”。
4. 点击“加载已解压的扩展程序”并选择解压后的目录，或直接将扩展包拖入扩展管理页面完成安装。

### 2. Firefox 安装

1. 前往 [Releases 页面](https://github.com/xzzd-pro/xzzd-pro/releases) 下载最新版 Firefox 扩展包。
2. 打开 `about:debugging#/runtime/this-firefox`。
3. 点击“Load Temporary Add-on”。
4. 选择解压目录中的 `manifest.json`（本地构建为 `build/firefox-mv3-prod/manifest.json`）完成临时安装。

> 注意：Firefox 的临时安装在浏览器重启后会失效，需要重新加载。

### 3. 学习助理配置

首次使用 AI 学习助理前，请在助理设置中添加你的 AI 服务商和对应的 API Key。

## 开发与构建

### 技术栈

- `Plasmo`（MV3 浏览器扩展框架）
- `React 18` + `TypeScript`
- `Tailwind CSS` + `shadcn/ui`
- `@plasmohq/storage` / `@plasmohq/messaging`
- 原生 Fetch + WHATWG SSE 流式客户端（支持 OpenAI / Anthropic / Gemini / OpenRouter / DeepSeek 等协议）

### 1. 安装依赖

项目使用 `pnpm@10.34.5`。若本机 pnpm 未自动切换版本，可运行 `pnpm dlx pnpm@10.34.5 install --frozen-lockfile`。

```bash
pnpm install
```

### 2. 开发模式

```bash
pnpm dev           # Chrome / Edge（产物：build/chrome-mv3-dev）
pnpm dev:firefox   # Firefox（产物：build/firefox-mv3-dev）
```

在扩展管理页开启“开发者模式”并加载 `build/chrome-mv3-dev` 即可实时调试。

### 3. 生产构建

```bash
pnpm build          # Chrome / Edge（产物：build/chrome-mv3-prod）
pnpm build:firefox  # Firefox（产物：build/firefox-mv3-prod）
```

### 4. 格式检查、测试与类型检查

```bash
pnpm format:check
pnpm test
pnpm typecheck
```

> 类型检查依赖 Plasmo 生成的 `.plasmo/index.d.ts`，首次运行前请先执行一次 `pnpm build` 或 `pnpm dev`。

### 5. 课程详情本地预览

运行 `node scripts/preview/build.cjs`，打开生成的 `build/course-detail-preview/index.html`。通过查询参数 `?page=materials`、`?page=homework`、`?page=grades` 或 `?page=courses` 切换页面，追加 `&theme=dark` 查看深色模式。

## 项目结构

```text
xzzd-pro/
├── assets/                   # 图标与 README 预览截图
├── licenses/                 # 第三方字体等专项许可文本
├── scripts/                  # 构建脚本、本地预览与自动化测试
│   ├── preview/              # 课程详情离线预览构建器
│   └── tests/                # Node 原生回归测试套件
└── src/
    ├── contents/             # Plasmo 内容脚本入口（按页面路由挂载）
    ├── background/           # 后台脚本（教务课表拉取/缓存、文件抓取、上传）
    ├── popup/                # 扩展弹窗开关
    ├── assets/               # 源码直接引用的子集化 Web 字体
    ├── features/             # 页面级业务模块
    │   ├── home/             # 主页（今日课程、待办、摘要与语录）
    │   ├── bulletin/         # 公告动态
    │   ├── courses/          # 课程列表与课程概览
    │   ├── courseware/       # 课件浏览、预览与批量打包下载
    │   ├── homework/         # 作业查看与提交
    │   ├── score-board/      # 成绩面板
    │   └── air/              # /air 路由挂载与编排
    ├── assistant/            # AI 学习助理子系统（独立于普通页面业务）
    │   ├── components/       # 聊天、思维导图、闪卡渲染器
    │   ├── handlers/         # 课程/会话/设置处理器
    │   ├── providers/        # 多模型 Provider 适配层
    │   ├── services/         # 对话、上下文构造、文件解析与存储
    │   ├── sidebar/          # 侧栏课程与资料选择交互
    │   ├── styles/           # 助理专属样式
    │   └── utils/            # 助理内部工具
    ├── shared/               # 跨页面应用基础设施
    │   ├── api/              # 学在浙大共用接口与缓存
    │   ├── content-scripts/  # 注入重试、路由监听与生命周期清理
    │   ├── course-detail/    # 课程详情页公共骨架与活动识别
    │   └── layout/           # 页头、侧栏、主题切换与拖拽分栏
    ├── lib/                  # 无页面依赖的底层纯工具
    │   ├── zju-calendar.ts   # 浙江大学四小学期校历与调休规则
    │   ├── timetable-filter.ts # 今日课程过滤（小学期/周次/单双周）
    │   ├── html.ts           # 统一 HTML 转义与 DOMPurify 净化
    │   ├── storage.ts        # 公共 Storage 实例
    │   ├── class-times.ts    # 上课节次与时间格式化
    │   └── ...               # 字体加载、主题同步、原生预览等
    ├── components/ui/        # 通用 React UI 组件（shadcn/ui）
    ├── styles/               # 全局与页面样式
    └── types/                # TypeScript 类型定义
```

依赖方向约定：`contents` → `features / assistant` → `shared` → `lib`。术语说明详见 [CONTEXT.md](./CONTEXT.md)。

## Roadmap

- [ ] 增加作业 DDL 本地缓存功能
- [ ] 支持自定义新增个人 DDL
- [ ] 拓展浏览器适配（Safari；Firefox 正式签名以便长期安装）
- [ ] 上架浏览器扩展商店（Chrome Web Store / Edge Add-ons / Firefox Add-ons）

## 贡献者与共建

感谢以下同学为项目做出的贡献：

[@NoughtQ](https://github.com/NoughtQ) · [@Ch3ngJY](https://github.com/Ch3ngJY) · [@RanderDouble](https://github.com/RanderDouble)

项目持续迭代中，欢迎通过 Issue / PR 反馈问题或提交新功能。

## 开源许可

- 本项目的原创源代码采用 [MIT License](./LICENSE) 开源。
- 项目内嵌的霞鹜文楷屏幕阅读版（LXGW WenKai Screen）采用 [SIL Open Font License 1.1](./licenses/LXGW-WenKai-Screen-OFL.txt)，仅针对扩展 Web 渲染进行了字符集子集化与 WOFF2 格式转换。
- 其他第三方开源组件与资源许可详见 [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)。
- 本项目为非官方开源项目，与浙江大学及“学在浙大”平台无隶属关系。
