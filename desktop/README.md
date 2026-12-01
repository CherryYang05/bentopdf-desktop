# 桌面适配

这里仅封装 BentoPDF 官方页面。`site/` 是生成目录，HTML、CSS 与工具来自固定版本的官方 Simple 发布包，未添加另一套工作台。构建时应用四个资源文件上的桌面兼容补丁，均有完整校验和保护，见 [高级验收](ADVANCED-VALIDATION.md)。

## 命令

```sh
npm ci
npm run prepare:site
npm run build
npm start
npm test
npm run test:desktop
npm run pack
```

- `prepare:site`：下载并核对 `upstream.lock.json` 中的资源；可用 `BENTOPDF_RELEASE_ZIP` 指定同版本离线 ZIP。
- `BENTOPDF_SITE_DIR=../dist npm run pack`：使用根目录对应源码构建的资源；记录源码提交和工作区是否有修改。
- `build`：只编译 TypeScript 桌面壳。
- `dist:mac` / `dist:win`：生成平台安装器，输出到 `release/`。
- `test:desktop`：使用独立临时用户目录启动真实 Electron，避免修改日常应用数据。下载保存路径由测试替身指定；不等同人工验收每个系统对话框。

原版截图与验证记录见 [VALIDATION.md](VALIDATION.md)，高级功能样本、修复与复测见 [ADVANCED-VALIDATION.md](ADVANCED-VALIDATION.md)。

## 与网页版的关系

启动时加载本机中文首页 `http://127.0.0.1:<本机端口>/zh/`。仅监听回环地址的静态服务器提供干净 URL 的 `.html` 和 `/index.html` 路由解析。端口记录在本机应用配置中，正常重启保持同一 origin 与浏览器存储。若端口被占用，会选择并保存新端口；旧 origin 的网页偏好不会自动迁移。

页面仍使用上游自己的文件选择、编辑器、工具栏、字体处理与下载逻辑。Electron 接收上游 Blob 下载并使用原生保存流程；不需要向网页开放 Node.js、文件系统或通用 IPC。

`src/security.ts` 读取发布包的 `_headers`，保留上游 CSP 及 COOP/COEP。上游默认 `credentialless` 隔离策略用于支持 SharedArrayBuffer 与高级引擎，不能套用只允许本机脚本的策略而静默破坏工具。

外部链接交给系统浏览器；应用页面维持 sandbox、contextIsolation 和 webSecurity。原版系统字体与剪贴板功能需要对应权限，不通过关闭隔离解决兼容问题。

## 离线边界

| 能力或资源 | 条件 |
| --- | --- |
| 原版首页、工具导航及已打包静态资源 | 随应用分发；真实桌面断网重载检查已列在验证记录 |
| 合并 PDF | 随包 CoherentPDF 2.5.5；阻断外网下 3+2 页合并已验证 |
| 其他基础页面处理 | 由上游实现，按具体测试任务记录结果 |
| 原文编辑器 / PDFium | 使用随包资源与中文回退字体；中英文替换样本已验收，其他字体/排版需另测 |
| Office 转 PDF | 包含 LibreOffice 与固定中文字体；按平台及版本验收；Intel 冷启动兼容修复见 [Office 启动说明](OFFICE-STARTUP.md) |
| OCR | 需要 worker/core、语言包、文字层字体，默认配置可能联网获取 |
| PyMuPDF / Ghostscript | 上游默认运行时按配置加载，需准备对应离线资源 |
| 数字签名与验证 | 证书链、时间戳或吊销检查可能需要网络与代理配置 |

因此不承诺“所有工具开箱完全离线”。完全断网环境按 [上游自托管文档](https://www.bentopdf.com/docs/self-hosting) 配齐资源，再运行相应验收样本。

## 维护范围

- `src/main.ts`：窗口、生命周期、原生权限/下载、菜单与回环静态服务。
- `src/protocol.ts`：资源路径边界、MIME 与多页路由。
- `src/server.ts`：仅回环静态服务、Host 检查与资源流。
- `src/security.ts`：上游安全头解析与匹配。
- `scripts/prepare-site.mjs`：版本固定、下载校验、本地源码构建接入。
- `electron-builder.yml`：白名单打包、图标、许可文件与安装器配置。

根目录保留完整上游源码及许可；[README.upstream.md](../README.upstream.md) 是上游原始说明。[CONTRIBUTING.desktop.md](../CONTRIBUTING.desktop.md) 说明如何升级并同步源码与发布包。

## 个人使用与签名

Mac 默认使用无需证书的 ad-hoc 签名，构建后检查 bundle 结构完整性；没有 Developer ID 和 Apple 公证。Windows 包未使用发布者证书签名。个人使用不必购买证书，但从浏览器下载后，系统可能提示未知开发者或要求确认。按照系统提供的打开/允许流程处理；测试不删除 quarantine、不关闭 Gatekeeper/SmartScreen。

安装器自动验收见 `tests/installed-package.test.mjs`：Mac 只读挂载 DMG、复制应用、启动并处理 PDF、删除副本并卸载镜像；Windows 在临时目录安装、启动、处理 PDF、卸载并检查清理。CI/CLI 启动不等于已测试浏览器下载后首次 Finder 打开或交互式 SmartScreen 提示。

Windows 安装验收脚本使用 PowerShell 7（`pwsh.exe`），可通过 `BENTOPDF_POWERSHELL` 指定匹配当前模块环境的宿主；应用本身不需要安装 PowerShell。
