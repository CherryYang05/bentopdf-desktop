# Office 冷启动兼容修复

2026-12-01 重新验收公开的 0.1.0：Windows x64 和 Apple Silicon 的高级样本通过；Intel Mac 能启动应用并离线合并 PDF，但 Word、Excel、PPT 与 Office 恢复样本在引擎初始化 69% 处超时。因此，安装和基础工具通过不能代表 Office 转换也通过。

## 原因与修改

LibreOfficeKit 本身负责初始化转换器。固定版本的 Emscripten glue 同时自动启动 soffice 的 C main，两个初始化过程可能互相等待；pthread 的文件系统请求又需要阻塞中的 runtime main 处理。这个组合在 Intel 上可重现。关闭 C main 的自动启动，并将预创建的 pthread 数从 4 调整为 8，给初始化和保存文档留出余量。

这两项修改对应引擎上游的 [noInitialRun 提案](https://github.com/matbeedotcom/libreoffice-document-converter/pull/21) 与 [线程池提案](https://github.com/matbeedotcom/libreoffice-document-converter/pull/20)。这些上游 PR 尚未合并；这里是对固定浏览器发布资产的本地兼容补丁。

- `browser.worker.global.js`：在既有中文字体 preRun 配置中加入 `noInitialRun: true`。
- `soffice.js`：仅将 pthread 池从 4 调整为 8。WASM 二进制保持原样。
- 保留字体加载、原版 UI、Electron 版本、转换超时与已有恢复逻辑。
- 两个补丁核对整个原始文件的 SHA-256。未知改动会阻止打包；旧字体补丁产物可升级，重复准备不会叠加修改。实际字节校验值记录于 `site/desktop-upstream.json`。

## 回归方式

`npm run test:desktop` 包含两次独立进程和全新 profile 的 Word 冷启动测试。测试通过原版页面上传 DOCX，等待实际 PDF 下载，再用 pdf-lib 重新解析；初始化与转换合计不得超过 120 秒。补丁校验测试另覆盖重复应用、旧产物升级及拒绝未知字节修改。

`npm run test:advanced` 保持原验收期限和 12 项样本不变，验证 Word、Excel、PPT 的内容与输出，以及 Office worker 故障恢复。跨平台安装验收仍需在对应原生 runner 上执行，不能用 Rosetta 或本机 arm64 的结果代替 Intel / Windows 结果。

修复候选版本为 0.1.1；未发布新的 Release，也没有覆盖公开的 0.1.0 安装包。候选是否通过完整跨平台验收，以对应 GitHub Actions 和本机报告为准。

## 2026-12-01 候选验收状态

候选源码 `2d235a7` 在本机 Apple Silicon 的 12 项高级样本、DMG 安装/合并/清理、两次打包应用 Word 冷启动中通过；原生 Windows 的 12 项样本、两次 Word 冷启动、NSIS 安装/合并/卸载也通过。

Intel 的单次带请求拦截实验曾成功，但正式候选的两次冷启动回归均失败（各约 52 秒），随后测试进程未退出。该次 [CI](https://github.com/CherryYang05/bentopdf-desktop/actions/runs/46606906719/job/142501894593) 已人工取消，缺少单项错误报告，不能据此区分转换初始化与测试进程清理问题。候选尚未通过 Intel 完整验收，不能视为跨平台修复完成或正式可发布版本。
