import { toast as notify } from 'sonner'

export type ToastType = 'success' | 'error' | 'info'

export function toast(text: string, type: ToastType = 'info') {
  notify[type](text)
}

toast.success = (text: string) => toast(text, 'success')
toast.error = (text: string) => toast(text, 'error')
