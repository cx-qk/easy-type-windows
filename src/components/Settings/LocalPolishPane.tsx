import { Textarea } from '@/components/ui/textarea'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Field, FieldGroup, FieldLabel, FieldDescription } from '@/components/ui/field'
import { useAppStore } from '../../stores/appStore'
import { LocalModelsPane } from '../LocalModelsPane'
export function LocalPolishPane() {
  const config = useAppStore((s) => s.config),
    update = useAppStore((s) => s.updateConfig)
  return (
    <div className="flex flex-col gap-5">
      <Card>
        <CardHeader>
          <CardTitle>整理选项</CardTitle>
        </CardHeader>
        <CardContent>
          <FieldGroup className="gap-4">
            <Field orientation="horizontal">
              <Checkbox
                id="local-polish-enabled"
                checked={config.polish_enabled}
                onCheckedChange={(checked) => update({ polish_enabled: checked === true })}
              />
              <div>
                <FieldLabel htmlFor="local-polish-enabled">自动整理文字</FieldLabel>
                <FieldDescription>关闭后直接输入识别原文</FieldDescription>
              </div>
            </Field>
            <Field>
              <FieldLabel htmlFor="local-polish-prompt">补充整理要求</FieldLabel>
              <Textarea
                id="local-polish-prompt"
                value={config.polish_custom_prompt}
                onChange={(event) => update({ polish_custom_prompt: event.target.value })}
                rows={4}
                maxLength={2000}
                className="w-full resize-y"
              />
              <FieldDescription>可留空，使用默认整理规则</FieldDescription>
            </Field>
          </FieldGroup>
        </CardContent>
      </Card>
      <LocalModelsPane />
    </div>
  )
}
