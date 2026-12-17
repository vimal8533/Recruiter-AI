import { Info } from 'lucide-react'
import React from 'react'

export default function DemoBanner({
  title = 'Manual Review Mode',
  message = 'Live metrics exclude sample and Test Data records. Unauthorized LinkedIn scraping and automatic email sending remain disabled.',
}) {
  return (
    <div className="flex items-start gap-3 rounded-xl border border-sky-200 bg-sky-50/70 px-4 py-3 text-sm text-slate-700">
      <Info className="mt-0.5 h-4 w-4 shrink-0 text-sky-600" aria-hidden="true" />
      <div>
        <span className="font-semibold text-slate-900">{title}: </span>
        <span>{message}</span>
      </div>
    </div>
  )
}
