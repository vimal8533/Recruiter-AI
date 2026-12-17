import { Activity, Loader2 } from 'lucide-react'
import React, { useCallback, useEffect, useState } from 'react'
import DemoBanner from '../components/ui/DemoBanner'
import ErrorAlert from '../components/ui/ErrorAlert'
import PageHeader from '../components/ui/PageHeader'
import StatusBadge from '../components/ui/StatusBadge'
import { DEMO_ACTIVITY_LOGS } from '../data/demoData'
import { activityLogService } from '../services/api'

const STATUS_VARIANTS = {
  success: 'success',
  warning: 'warning',
  error: 'warning',
  info: 'info',
}

export default function ActivityLogsPage() {
  const [logs, setLogs] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [reloadTick, setReloadTick] = useState(0)

  const triggerReload = useCallback(() => {
    setLoading(true)
    setError('')
    setReloadTick((tick) => tick + 1)
  }, [])

  useEffect(() => {
    let active = true

    activityLogService
      .list({ limit: 50 })
      .then((data) => {
        if (!active) return
        setError('')
        setLogs(data.logs || [])
      })
      .catch((err) => {
        if (!active) return
        setError(err.message || 'Failed to load activity logs.')
      })
      .finally(() => {
        if (active) setLoading(false)
      })

    return () => {
      active = false
    }
  }, [reloadTick])

  return (
    <div className="space-y-6">
      <PageHeader
        title="Activity Logs"
        description="Audit history of Gemini AI post imports, duplicate checks, OAuth events, and lead updates."
        badge={
          <StatusBadge variant={logs.length > 0 ? 'success' : 'neutral'}>
            Live Events: {logs.length}
          </StatusBadge>
        }
      />

      <DemoBanner message="Real platform events appear in Live Event Stream below. Sample entries remain clearly labeled as Demo Data." />

      <ErrorAlert message={error} onRetry={triggerReload} />

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-slate-500" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-slate-800">
              Live Event Stream
            </h2>
          </div>
          <StatusBadge variant={logs.length > 0 ? 'success' : 'neutral'}>
            {logs.length} recorded
          </StatusBadge>
        </div>

        {loading ? (
          <div className="flex items-center gap-2 px-5 py-8 text-sm text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            <span>Loading activity logs...</span>
          </div>
        ) : logs.length === 0 ? (
          <p className="px-5 py-6 text-sm text-slate-500">
            No live events recorded yet. Import a job post or connect LinkedIn
            to populate live audit entries.
          </p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {logs.map((entry) => (
              <li
                key={entry.id}
                className="flex flex-col justify-between gap-2 px-5 py-4 sm:flex-row sm:items-center"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold uppercase tracking-wide text-sky-700">
                      {entry.category}
                    </span>
                    <span className="text-xs text-slate-400">·</span>
                    <span className="text-xs text-slate-500">
                      {entry.createdAt}
                    </span>
                  </div>
                  <p className="mt-1 text-sm text-slate-800">{entry.message}</p>
                </div>
                <StatusBadge
                  variant={STATUS_VARIANTS[entry.status] || 'neutral'}
                  className="w-fit shrink-0 capitalize"
                >
                  {entry.status}
                </StatusBadge>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-slate-400" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-slate-700">
              Sample Reference Events
            </h2>
          </div>
          <StatusBadge variant="demo">Demo Data</StatusBadge>
        </div>

        <ul className="divide-y divide-slate-100">
          {DEMO_ACTIVITY_LOGS.map((entry) => (
            <li
              key={entry.id}
              className="flex flex-col justify-between gap-2 px-5 py-4 sm:flex-row sm:items-center"
            >
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold uppercase tracking-wide text-sky-700">
                    {entry.category}
                  </span>
                  <span className="text-xs text-slate-400">·</span>
                  <span className="text-xs text-slate-500">
                    {entry.timestamp}
                  </span>
                </div>
                <p className="mt-1 text-sm text-slate-800">{entry.message}</p>
              </div>
              <StatusBadge variant="demo" className="w-fit shrink-0">
                {entry.status}
              </StatusBadge>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}
