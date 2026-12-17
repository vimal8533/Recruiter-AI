import React from 'react'

const VARIANT_CLASSES = {
  demo: 'border-amber-200 bg-amber-50 text-amber-800',
  neutral: 'border-slate-200 bg-slate-100 text-slate-700',
  warning: 'border-orange-200 bg-orange-50 text-orange-800',
  success: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  info: 'border-sky-200 bg-sky-50 text-sky-700',
}

export default function StatusBadge({ children, variant = 'neutral', className = '' }) {
  const styles = VARIANT_CLASSES[variant] || VARIANT_CLASSES.neutral

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${styles} ${className}`}
    >
      {children}
    </span>
  )
}
