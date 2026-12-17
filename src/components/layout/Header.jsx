import { Menu } from 'lucide-react'
import React from 'react'
import { useLocation } from 'react-router-dom'
import { useLinkedInAuth } from '../../context/useLinkedInAuth'
import { NAV_ITEMS } from '../../data/navigation'
import StatusBadge from '../ui/StatusBadge'

export default function Header({ onOpenSidebar }) {
  const location = useLocation()
  const { connected, loading } = useLinkedInAuth()
  const activeItem =
    NAV_ITEMS.find((item) => item.path === location.pathname) || NAV_ITEMS[0]

  return (
    <header className="sticky top-0 z-30 flex h-16 items-center justify-between border-b border-slate-200 bg-white/95 px-4 backdrop-blur-xs sm:px-6 lg:px-8">
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={onOpenSidebar}
          className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-50 hover:text-slate-900 lg:hidden"
          aria-label="Open navigation menu"
        >
          <Menu className="h-5 w-5" />
        </button>

        <div>
          <p className="text-xs font-medium uppercase tracking-wider text-slate-400">
            Recruiter AI
          </p>
          <p className="text-sm font-semibold text-slate-900">
            {activeItem.label}
          </p>
        </div>
      </div>

      <div className="flex items-center gap-2.5">
        <StatusBadge variant={connected ? 'success' : 'neutral'}>
          {loading
            ? 'LinkedIn: Checking...'
            : connected
              ? 'LinkedIn: Connected'
              : 'LinkedIn: Not Connected'}
        </StatusBadge>
        <StatusBadge variant="demo" className="hidden sm:inline-flex">
          Manual Review Mode
        </StatusBadge>
      </div>
    </header>
  )
}
