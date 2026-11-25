import { useAppStore } from '../../stores/appStore'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Field, FieldGroup, FieldLabel, FieldDescription } from '@/components/ui/field'
import { DictationModelSettings } from './DictationModelSettings'

export function DictationPolishPane() {
  const config = useAppStore((state) => state.config)
  const update = useAppStore((state) => state.updateConfig)
  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader>
          <CardTitle>听写和词典</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <FieldGroup className="gap-4">
            <Field orientation="horizontal">
              <Checkbox
                id="dictation-cleanup"
                checked={config.dictation_cleanup_enabled}
                onCheckedChange={(checked) =>
                  update({ dictation_cleanup_enabled: checked === true })
                }
              />
              <div>
                <FieldLabel htmlFor="dictation-cleanup">听写整理</FieldLabel>
                <FieldDescription>去口头词，处理自我修正。</FieldDescription>
              </div>
            </Field>
            <Field orientation="horizontal">
              <Checkbox
                id="dictation-dictionary"
                checked={config.dictation_conversion_enabled}
                onCheckedChange={(checked) =>
                  update({ dictation_conversion_enabled: checked === true })
                }
              />
              <div>
                <FieldLabel htmlFor="dictation-dictionary">智能词典</FieldLabel>
                <FieldDescription>识别术语，从听写后的纠正中学词。</FieldDescription>
              </div>
            </Field>
          </FieldGroup>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>模型接口</CardTitle>
        </CardHeader>
        <CardContent>
          <DictationModelSettings />
        </CardContent>
      </Card>
    </div>
  )
}
