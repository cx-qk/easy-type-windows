export function AboutPane() {
  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-[24px] font-semibold">Easy Type</h2>
        <p className="text-[13px] text-text-secondary mt-2">本地语音输入 · 0.1.0</p>
      </div>
      <p className="text-[13px] leading-6 text-text-secondary">
        SenseVoiceSmall 负责语音识别，LFM2.5 负责文字整理。模型保存在本机，免费使用。
      </p>
      <div className="text-[12px] text-text-tertiary leading-6">
        基于 OpenTypeless 和 DeepSeek Harness 的开源实现
        <br />
        保留原项目许可证及版权信息
      </div>
    </div>
  )
}
