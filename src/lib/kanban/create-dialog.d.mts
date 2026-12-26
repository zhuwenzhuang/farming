export type KanbanFormField = {
  name: string; label: string; placeholder?: string; hint?: string; type?: 'text' | 'textarea' | 'number'
  pattern?: string; required?: boolean; tall?: boolean; value?: string; min?: number; max?: number
  options?: [string, string][]
}
export function renderCreateDialog(groups: KanbanFormField[][], options?: {busy?: boolean; zh?: boolean}): string
