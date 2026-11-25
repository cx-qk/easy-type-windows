import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { HistoryEntry } from '../../stores/appStore'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field'

interface CreateCorrectionDialogProps {
  entry: HistoryEntry
  onCancel: () => void
  onSave: (pattern: string, replacement: string) => Promise<void>
}

function canPrefill(value: string) {
  const length = Array.from(value.trim()).length
  return length > 0 && length <= 120
}

function clampCorrectionText(value: string) {
  return Array.from(value).slice(0, 120).join('')
}

export function CreateCorrectionDialog({ entry, onCancel, onSave }: CreateCorrectionDialogProps) {
  const { t } = useTranslation()
  const canUseSource = canPrefill(entry.raw_text) && canPrefill(entry.polished_text)
  const [pattern, setPattern] = useState(canUseSource ? entry.raw_text.trim() : '')
  const [replacement, setReplacement] = useState(canUseSource ? entry.polished_text.trim() : '')
  const [saving, setSaving] = useState(false)

  const save = async () => {
    const nextPattern = pattern.trim()
    const nextReplacement = replacement.trim()
    if (!nextPattern || !nextReplacement) return
    setSaving(true)
    try {
      await onSave(nextPattern, nextReplacement)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) onCancel()
      }}
    >
      <DialogContent aria-describedby={undefined} showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{t('history.createCorrection')}</DialogTitle>
        </DialogHeader>
        <FieldGroup className="gap-3">
          <Field>
            <FieldLabel htmlFor="history-wrong-phrase">{t('dictionary.wrongPhrase')}</FieldLabel>
            <Input
              id="history-wrong-phrase"
              value={pattern}
              onChange={(event) => setPattern(clampCorrectionText(event.target.value))}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="history-correct-phrase">
              {t('dictionary.correctPhrase')}
            </FieldLabel>
            <Input
              id="history-correct-phrase"
              value={replacement}
              onChange={(event) => setReplacement(clampCorrectionText(event.target.value))}
            />
          </Field>
        </FieldGroup>
        <DialogFooter>
          <Button variant="outline" type="button" onClick={onCancel} disabled={saving}>
            {t('common.cancel')}
          </Button>
          <Button
            type="button"
            onClick={() => void save()}
            disabled={!pattern.trim() || !replacement.trim() || saving}
          >
            {t('history.saveCorrection')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
