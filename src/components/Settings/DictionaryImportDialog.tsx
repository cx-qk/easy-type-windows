import { useTranslation } from 'react-i18next'
import type { DictionaryImportReport } from '../../lib/tauri'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

interface DictionaryImportDialogProps {
  fileName: string
  report: DictionaryImportReport
  committing: boolean
  onCancel: () => void
  onConfirm: () => void
}

export function DictionaryImportDialog({
  fileName,
  report,
  committing,
  onCancel,
  onConfirm,
}: DictionaryImportDialogProps) {
  const { t } = useTranslation()

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !committing) onCancel()
      }}
    >
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{t('dictionary.importTitle')}</DialogTitle>
          <DialogDescription className="truncate">{fileName}</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-3 gap-3 text-center">
          <div>
            <p className="text-[16px] font-semibold text-text-primary">{report.accepted}</p>
            <p className="text-[11px] text-text-tertiary">{t('dictionary.importAccepted')}</p>
          </div>
          <div>
            <p className="text-[16px] font-semibold text-text-primary">
              {report.skippedDuplicates}
            </p>
            <p className="text-[11px] text-text-tertiary">{t('dictionary.importDuplicates')}</p>
          </div>
          <div>
            <p className="text-[16px] font-semibold text-text-primary">{report.skippedInvalid}</p>
            <p className="text-[11px] text-text-tertiary">{t('dictionary.importInvalid')}</p>
          </div>
        </div>
        {report.errors.length > 0 && (
          <div className="mx-4 max-h-28 overflow-y-auto border-y border-border py-1.5">
            {report.errors.slice(0, 20).map((error) => (
              <p
                key={`${error.row}-${error.code}`}
                className="py-0.5 text-[11px] text-text-secondary"
              >
                {t('dictionary.importRowError', { row: error.row, code: error.code })}
              </p>
            ))}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" type="button" onClick={onCancel} disabled={committing}>
            {t('common.cancel')}
          </Button>
          <Button
            type="button"
            autoFocus
            onClick={onConfirm}
            disabled={report.accepted === 0 || committing}
          >
            {t('dictionary.confirmImport')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
