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
| `microphone.wav` | 已知中文内容的麦克风输入样本 |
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

脚本检查无系统 Node.js 时安装和启动、随包 Node.js、首次界面、关闭到托盘、单实例恢复、识别引擎下载、模型校验导入、离线流式识别、取消重试、右 Alt 到记事本的文字输入、Esc 取消及静默卸载。输出为 `acceptance.json`、日志和截图。

麦克风测试使用固定音频和 Win32 注入按键，测试开关只通过当前测试进程的环境变量启用。它覆盖完整录音与文字输入链路；物理键盘、真实人声及不同电脑的音频设备需要另行实测。模型在本次沙盒中从校验过的文件导入，识别引擎从 npm 下载；这与在线下载全部模型是不同检查。

## 本次结果

本次测试正在进行，最终结果会在发布前补齐。
