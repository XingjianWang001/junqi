import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { ArrowLeft } from 'lucide-react'

type ActionProps = ButtonHTMLAttributes<HTMLButtonElement> & { label: string }

export function IconButton({ label, className = '', children, ...props }: ActionProps) {
  return <button type="button" aria-label={label} className={`icon ${className}`} {...props}>{children}</button>
}

export function Bar({ back, children, tools }: { back: () => void; children: ReactNode; tools?: ReactNode }) {
  return <header className="bar">
    <IconButton label="返回" onClick={back}><ArrowLeft /></IconButton>
    <h1>{children}</h1>
    <div className="tools">{tools}</div>
  </header>
}

export function Seg<T extends string>({ label, value, options, onPick }: {
  label: string; value: T; options: [T, ReactNode][]; onPick: (v: T) => void
}) {
  return <div className="seg" role="group" aria-label={label}>
    {options.map(([v, content]) => (
      <button key={v} aria-pressed={v === value} onClick={() => onPick(v)}>{content}</button>
    ))}
  </div>
}

