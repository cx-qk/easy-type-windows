export function AboutPane() {
  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-[24px] font-semibold">Easy Type</h2>
        <p className="text-[13px] text-text-secondary mt-2">本地语音输入 · 0.1.0</p>
      </div>
      <p className="text-[13px] leading-6 text-text-secondary">
        语音在本机识别。听写整理可连接你配置的模型接口。
      </p>
      <div className="text-[12px] text-text-tertiary leading-6">
        基于 OpenTypeless 和 DeepSeek Harness 的开源实现
        <br />
        保留原项目许可证及版权信息
      </div>
    </div>
  )
}
