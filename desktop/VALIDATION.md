# 桌面验证记录

验证日期：2026-11-28。基线：BentoPDF v2.8.12 / `f1d685bcf607c904f0c6fb385e8048974a2bc8b0`，官方 Simple ZIP SHA-256 已与发布 API 核对。

## 已核对

- 当前根目录的上游 `src/`、`public/`、网页 package/lock、Vite 配置和 LICENSE 均未修改；原版 README 的归档 SHA-256 与原件一致。
- `desktop/npm ci` 已干净安装，桌面壳 TypeScript 编译通过。
- 原版中文首页在真实 Electron 中显示。最终桌面壳使用仅监听 `127.0.0.1` 的标准 HTTP 服务，端口写入 userData 并持久化；原版网页代码保持不变。
- 上游 `_headers` 的 CSP 与隔离头沿用；renderer 无 Node.js 全局、无通用 IPC/preload。
- 固定 CoherentPDF 2.5.5 随包提供，保留 AGPL-3.0-or-later 许可与上游说明。通过上游已有 WASM 设置键配置本机资源，不覆盖自定义服务地址。
- **原版合并工具已实际通过**：新临时 profile、阻断外部 HTTP/HTTPS、导入 3 页与 2 页合成 PDF、点击原版合并按钮、经真实 Electron 下载通道保存，重开为 5 页；宽度顺序为 `[300, 310, 320, 300, 310]`，旋转均为 0。测试仅验证功能，不作为性能基准。
- 保存路径由测试自动指定，未人工点选每一种系统保存对话框。

## 当前构建状态

- 本机最终回归：TypeScript 类型检查通过，4 项路径/安全头/HTTP 服务单测通过，2 项真实 Electron 测试通过。
- [Windows/macOS CI 检查](https://github.com/CherryYang05/bentopdf-desktop/actions/runs/46122954069) **两平台均成功**，包括干净安装、类型编译、4 项单测、2 项桌面回归和未安装应用打包。基线提交 `c6fc41f`。
- [安装器构建](https://github.com/CherryYang05/bentopdf-desktop/actions/runs/46123047370) 用于生成 Windows x64 NSIS、macOS arm64/x64 DMG 与 ZIP；实际状态及产物以该次运行记录为准。
- Windows x64 NSIS [安装器产物](https://github.com/CherryYang05/bentopdf-desktop/actions/runs/46123047370/artifacts/15255040166)已成功构建并上传；测试产物保留 14 天。
- 安装包均为未签名的测试构建，不代表 Windows 人工安装验收或 macOS 公证。

## 本机 macOS 测试包

以下为最终 loopback 版本，本机生成，尚未签名或公证。MiB 使用 1024² 字节。应用大小是常规文件逻辑字节合计，不重复跟随 Framework symlink，不含文件系统块开销。

| 产物 | 字节 | MiB | 实际执行 |
| --- | ---: | ---: | --- |
| arm64 DMG | 230,839,735 | 220.15 | 已构建且 DMG 镜像校验通过；其中 arm64 .app 已直接启动检查 |
| Intel x64 DMG | 233,867,937 | 223.03 | 已构建且 DMG 镜像校验通过，未在 Intel 主机执行 |
| arm64 ZIP | 251,443,231 | 239.79 | 构建完成 |
| Intel x64 ZIP | 255,625,840 | 243.78 | 构建完成 |
| arm64 .app | 539,555,460 | 514.56 | 中文工具列表、隔离环境、本地引擎和持久端口检查通过 |
| Intel x64 .app | 543,730,240 | 518.54 | 构建完成，未在 Intel 主机执行 |

arm64 DMG SHA-256：`7510e8162d112ce09c22c024fcf9caff7d887753b563ce272d8ef761d84be6e6`。

x64 DMG SHA-256：`e3948bf15538bc8b917d1ec8dcf52d83625c77982a34dd23940fa62df8a3636b`。

官方站点、本地 CoherentPDF 与许可/版本记录合计 269,745,478 字节（257.25 MiB）。体积不代表运行内存需求。

## 尚未覆盖

所有高级工具逐项验收、中文原文编辑/字体替换、OCR 准确率、Office 保真转换、大型扫描件峰值内存、数字签名/证书链、真实涂黑残留检查、Windows 人工安装、macOS 代码签名与公证。

当前封装直接继承上游行为与已知边界，不声称修复评估文档中提到的字体或恢复问题。
