import { CircleCheck, CircleX, Info, TriangleAlert, LoaderCircle } from 'lucide-react'
import { Toaster } from 'sonner'

export function ToastContainer() {
  return (
    <Toaster
      position="top-right"
      duration={3000}
      icons={{
        success: <CircleCheck className="size-4" />,
        error: <CircleX className="size-4" />,
        info: <Info className="size-4" />,
        warning: <TriangleAlert className="size-4" />,
        loading: <LoaderCircle className="size-4 animate-spin" />,
      }}
      style={
        {
          '--normal-bg': 'var(--card)',
          '--normal-text': 'var(--foreground)',
          '--normal-border': 'var(--border)',
          '--border-radius': 'var(--radius)',
        } as React.CSSProperties
      }
    />
  )
}
