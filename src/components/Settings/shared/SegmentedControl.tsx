import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'

interface Props {
  options: { value: string; label: string }[]
  value: string
  onChange: (value: string) => void
}

export function SegmentedControl({ options, value, onChange }: Props) {
  return (
    <ToggleGroup
      type="single"
      value={value}
      onValueChange={(next) => {
        if (next) onChange(next)
      }}
      variant="outline"
      size="sm"
      spacing={0}
      className="w-full"
    >
      {options.map((opt) => (
        <ToggleGroupItem key={opt.value} value={opt.value} className="min-w-0 flex-1">
          <span className="truncate">{opt.label}</span>
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  )
}
