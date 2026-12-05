# Windows 验收

当前仓库面向 Windows x64。历史研究和早期验收保留在其他文档中；本页记录本次开源版本的检查范围。

## 自动检查

```powershell
npm ci
npm ci --prefix runtime --ignore-scripts
npm run build
npm run lint
npm test
npm run runtime:test
npm run desktop:prepare
cargo test --manifest-path src-tauri/Cargo.toml --all-targets --locked
npm run desktop:build -- --bundles nsis
node scripts/verify-desktop-package.mjs --staged
```

原生构建需要 Visual Studio C++ Build Tools、Windows SDK 和 CMake。Windows 沙盒需要支持该功能的 Windows 专业版或企业版，并已启用虚拟化。

## Windows 沙盒

使用 `.wsb` 配置启动独立系统。只读映射测试输入目录到 `C:\TestInput`，将单独的空报告目录可写映射到 `C:\TestOutput`。登录命令：

```text
powershell.exe -NoProfile -ExecutionPolicy Bypass -File C:\TestInput\run.ps1
```

输入目录内容：

| 文件 | 来源 |
| --- | --- |
| `run.ps1` | `scripts/windows-sandbox-guest.ps1` |
| `setup.exe` | 本次构建的 NSIS 安装包 |
| `microphone.wav` | 包含「开饭时间早上9点至下午5点。」的 PCM WAV 样本，测试时循环注入 |
| `recognition.wav` | 同内容的标准 16 kHz 单声道 PCM WAV |
| `models/` | 与 `runtime/speech-assets.json` 匹配的三个模型文件 |
| `acceptance.mjs` | `runtime/acceptance.mjs` |
| `prepare.mjs` | 下面的准备脚本 |

```javascript
import { join } from 'node:path'
import { SpeechService } from './speech.mjs'
const speech = new SpeechService(join(process.env.APPDATA, 'com.easytype.desktop'))
try {
  await speech.initialize()
  if (speech.snapshot().phase !== 'unprepared') throw new Error('Expected a clean speech state')
  await speech.import(process.argv[2])
  speech.prepare()
  await speech.task?.done
  if (!['standby', 'waking', 'ready'].includes(speech.snapshot().phase)) {
    throw new Error(JSON.stringify(speech.snapshot()))
  }
  console.log(JSON.stringify({ components: speech.components, phase: speech.snapshot().phase }))
} finally {
  await speech.close()
}
```

脚本检查无系统 Node.js 时安装和启动、随包 Node.js、首次界面、关闭到托盘、单实例恢复、识别引擎下载、模型校验导入、离线流式识别、取消重试、右 Alt 到记事本的文字输入、Esc 取消及静默卸载。输出为 `acceptance.json`、日志和截图。运行期间保持沙盒桌面可交互；脚本只在 `WDAGUtilityAccount` 中执行，并在测试时保持该临时桌面唤醒。

离线模型检查时会关闭沙盒网络适配器，完成后恢复网络，再验证原生界面和键盘输入；本地运行时在界面检查阶段继续以 `EASY_TYPE_OFFLINE=1` 拒绝外部 fetch。模拟麦克风文件先复制到沙盒本地临时目录，并为测试创建独立 WebView2 配置目录。

麦克风测试使用固定音频和 Win32 注入按键。快捷键测试开关通过进程环境启用；模拟麦克风和独立 WebView2 配置使用沙盒内仅针对 `easy-type.exe` / `com.easytype.desktop` 的临时 HKLM 策略，结束后删除这些测试值。新版 WebView2 在管理员进程中会忽略环境变量覆盖，详见 [微软说明](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/security#for-an-elevated-host-app-use-appropriate-override-flags)。脚本会核对实际进程参数，确保音频样本已生效。

该测试覆盖录音与文字输入链路；物理键盘、真实人声及不同电脑的音频设备需要另行实测。模型在本次沙盒中从校验过的文件导入，识别引擎从 npm 下载；这与在线下载全部模型是不同检查。

## 安装器回归

本次干净沙盒中，注册表记录了 WebView2 141.0.3537.71，实际运行时文件不存在。默认安装器只检查注册表，导致安装成功后应用无法启动。现在使用 Tauri 的 [WebView2 离线安装模式](https://v2.tauri.app/distribute/windows-installer/#offline-installer)，并在 `src-tauri/windows/installer-hooks.nsh` 中检查实际程序文件，缺失时执行修复；修复后仍缺失则以非零状态中止安装。

## 本次结果

环境：Windows 10 x64 Windows Sandbox，2026-12-06；原始沙盒没有系统 Node.js 或已安装的 Easy Type。以下为最终安装包的一轮连续验收结果。

| 检查 | 结果 |
| --- | --- |
| 前端单元测试 | 57 个文件，524 项通过 |
| Rust 测试 | 628 项通过 |
| 本地运行时测试 | 11 项通过 |
| ESLint | 0 错误，3 条既有 Fast Refresh 提示 |
| npm 依赖审计 | 前端与本地运行时均为 0 漏洞 |
| 干净 Windows CI | [测试与打包全部通过](https://github.com/cx-qk/easy-type-windows/actions/runs/47543598524) |
| Windows 沙盒 | 17 项全部通过 |

沙盒实际验证了安装、WebView2 残留注册修复、首次界面、关闭到托盘、单实例恢复、引擎下载与模型导入、断网转写、流式结果一致、取消重试、右 Alt 中文回填、Esc 取消和静默卸载。对首次界面及中文回填截图进行了人工视觉核对。

独立模型转写结果为「开饭时间早上9点至下午5点。」；循环模拟麦克风在记事本输入「开饭时间早上9点至下午5点。开饭时间。」，取消后文字不再增加。

- 最终安装包：331,750,563 字节。
- 安装包 SHA-256：`989d05bcf7616e4e8fa4bc43c3401b8bd909f9f71f1fbeb0f1d322bde0aad057`。
- 沙盒实际安装的程序 SHA-256：`640f33cb8654bff71a2962751bca8d1fcd276e69ac9fd2241c4280526be68eed`。

原始 `windows-sandbox-acceptance.json` 与回填截图随 [v0.1.0 Release](https://github.com/cx-qk/easy-type-windows/releases/tag/v0.1.0) 提供。发布安装包与沙盒测试输入的安装包 SHA-256 一致。
