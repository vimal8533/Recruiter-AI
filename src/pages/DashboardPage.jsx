import {
  ArrowRight,
  Briefcase,
  Clock,
  Download,
  FileSearch,
  Link2,
  Loader2,
  MailCheck,
  ShieldAlert,
  Users,
} from 'lucide-react'
import React, { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import DemoBanner from '../components/ui/DemoBanner'
import ErrorAlert from '../components/ui/ErrorAlert'
import MetricCard from '../components/ui/MetricCard'
import PageHeader from '../components/ui/PageHeader'
import StatusBadge from '../components/ui/StatusBadge'
import { useLinkedInAuth } from '../context/useLinkedInAuth'
import { INITIAL_METRICS } from '../data/demoData'
import { dashboardService, postService } from '../services/api'

export default function DashboardPage() {
  const { connected, user } = useLinkedInAuth()
  const [metrics, setMetrics] = useState(INITIAL_METRICS)
  const [samplePosts, setSamplePosts] = useState([])
  const [sampleCounts, setSampleCounts] = useState({ posts: 0, recruiters: 0 })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [reloadTick, setReloadTick] = useState(0)

  const handleRetry = useCallback(() => {
    setLoading(true)
    setError('')
    setReloadTick((tick) => tick + 1)
  }, [])

  useEffect(() => {
    let active = true

    Promise.all([
      dashboardService.getStats(),
      postService.list({ includeSample: true }),
    ])
      .then(([statsRes, postsRes]) => {
        if (!active) return
        setError('')
        setMetrics({
          postsFound: statsRes.postsFound ?? 0,
          recruitersFound: statsRes.recruitersFound ?? 0,
          candidatesCount: statsRes.candidatesCount ?? 0,
          emailsSent: statsRes.emailsSent ?? 0,
          pendingEmails: statsRes.pendingEmails ?? 0,
          emailsFailed: statsRes.emailsFailed ?? 0,
          emailsReplied: statsRes.emailsReplied ?? 0,
          emailsFollowedUp: statsRes.emailsFollowedUp ?? 0,
          followUpsEligible: statsRes.followUpsEligible ?? 0,
          responseRate: statsRes.responseRate ?? 0,
        })
        setSampleCounts(statsRes.sampleCounts || { posts: 0, recruiters: 0 })
        setSamplePosts(
          (postsRes.posts || []).filter((p) => p.isSample).slice(0, 3),
        )
      })
      .catch((err) => {
        if (!active) return
        setError(
          err.message ||
            'Failed to load dashboard statistics from backend API.',
        )
      })
      .finally(() => {
        if (active) setLoading(false)
      })

    return () => {
      active = false
    }
  }, [reloadTick])

  const cards = [
    {
      title: 'Posts Found',
      value: metrics.postsFound,
      subtitle: 'Live C2C job posts (excludes sample & test data)',
      icon: FileSearch,
      tone: 'blue',
    },
    {
      title: 'Recruiters Found',
      value: metrics.recruitersFound,
      subtitle: 'Live recruiter leads (excludes sample & test data)',
      icon: Users,
      tone: 'indigo',
    },
    {
      title: 'Candidates',
      value: metrics.candidatesCount,
      subtitle: 'Saved consultant & candidate profiles',
      icon: Briefcase,
      tone: 'blue',
    },
    {
      title: 'Emails Sent',
      value: metrics.emailsSent,
      subtitle: `${metrics.emailsReplied || 0} replied (${metrics.responseRate || 0}% response rate)`,
      icon: MailCheck,
      tone: 'emerald',
    },
    {
      title: 'Pending Emails',
      value: metrics.pendingEmails,
      subtitle: `${metrics.followUpsEligible || 0} follow-up(s) due · ${metrics.emailsFailed || 0} failed`,
      icon: Clock,
      tone: 'amber',
    },
  ]

  return (
    <div className="space-y-6">
      <PageHeader
        title="Dashboard"
        description="Monitor C2C contract post discovery, recruiter lead collection, and email outreach readiness."
        badge={
          <StatusBadge variant="neutral">
            {loading
              ? 'Syncing...'
              : `Live Metrics: ${metrics.postsFound + metrics.recruitersFound + metrics.candidatesCount}`}
          </StatusBadge>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <a
              href={dashboardService.getReportUrl()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              <span>Analytics Report (HTML)</span>
            </a>
            <Link
              to="/find-posts"
              className="inline-flex items-center gap-2 rounded-lg bg-navy-900 px-4 py-2 text-sm font-medium text-white shadow-xs transition-colors hover:bg-navy-800"
            >
              <span>Explore Post Discovery</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>
        }
      />

      <DemoBanner
        title="Platform Safeguards"
        message="Live metrics exclude sample and Test Data records. Unauthorized LinkedIn scraping remains disabled; Gmail sending requires verified SMTP credentials and explicit per-email approval."
      />

      <ErrorAlert message={error} onRetry={handleRetry} />

      <section aria-label="Key metrics">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
          {cards.map((card) => (
            <MetricCard
              key={card.title}
              {...card}
              value={loading ? '...' : card.value}
            />
          ))}
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs sm:grid-cols-5">
          <div>
            <p className="text-xs text-slate-500">Sent Total</p>
            <p className="mt-0.5 text-lg font-semibold text-slate-900">
              {loading ? '...' : metrics.emailsSent}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Replied</p>
            <p className="mt-0.5 text-lg font-semibold text-emerald-700">
              {loading ? '...' : metrics.emailsReplied || 0}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Followed Up</p>
            <p className="mt-0.5 text-lg font-semibold text-sky-700">
              {loading ? '...' : metrics.emailsFollowedUp || 0}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Failed</p>
            <p className="mt-0.5 text-lg font-semibold text-rose-700">
              {loading ? '...' : metrics.emailsFailed || 0}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Response Rate</p>
            <p className="mt-0.5 text-lg font-semibold text-slate-900">
              {loading ? '...' : `${metrics.responseRate || 0}%`}
            </p>
          </div>
        </div>
      </section>

      <section className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs lg:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Sample C2C Discovery Preview
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Illustrative SQLite records ({sampleCounts.posts} sample posts,{' '}
                {sampleCounts.recruiters} sample recruiters) — live metrics above
                exclude sample and test rows.
              </p>
            </div>
            <StatusBadge variant="demo">Demo Data</StatusBadge>
          </div>

          {loading ? (
            <div className="flex items-center gap-2 py-8 text-sm text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              <span>Loading sample preview from SQLite...</span>
            </div>
          ) : samplePosts.length === 0 ? (
            <p className="py-6 text-sm text-slate-500">
              No sample records available right now.
            </p>
          ) : (
            <div className="mt-4 divide-y divide-slate-100">
              {samplePosts.map((post) => (
                <div
                  key={post.id}
                  className="flex flex-col justify-between gap-2 py-3.5 sm:flex-row sm:items-center"
                >
                  <div>
                    <p className="text-sm font-medium text-slate-900">
                      {post.title}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500">
                      {post.authorName} · {post.agency} · {post.location}
                    </p>
                  </div>
                  <StatusBadge variant="demo" className="w-fit shrink-0">
                    Demo Sample
                  </StatusBadge>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
          <h2 className="text-base font-semibold text-slate-900">
            Setup Checklist
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Express + SQLite, LinkedIn OAuth 2.0, and Gemini AI draft generation
            are active.
          </p>

          <ul className="mt-4 space-y-3 text-sm">
            <li className="flex items-start gap-3 rounded-lg border border-slate-100 bg-slate-50 p-3">
              <Link2 className="mt-0.5 h-4 w-4 shrink-0 text-slate-500" />
              <div className="min-w-0 flex-1">
                <p className="font-medium text-slate-900">
                  LinkedIn Connection
                </p>
                <p className="text-xs text-slate-500">
                  {connected
                    ? `Connected as ${user?.name || 'LinkedIn Member'}.`
                    : 'Not connected. Authorize via OpenID Connect OAuth 2.0.'}
                </p>
                <Link
                  to="/linkedin"
                  className="mt-1 inline-block text-xs font-medium text-sky-600 hover:text-sky-700"
                >
                  Review connection →
                </Link>
              </div>
            </li>

            <li className="flex items-start gap-3 rounded-lg border border-slate-100 bg-slate-50 p-3">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
              <div className="min-w-0 flex-1">
                <p className="font-medium text-slate-900">
                  Automation Safeguards
                </p>
                <p className="text-xs text-slate-500">
                  Scraping and live email delivery remain disabled by design.
                </p>
                <Link
                  to="/settings"
                  className="mt-1 inline-block text-xs font-medium text-sky-600 hover:text-sky-700"
                >
                  View settings →
                </Link>
              </div>
            </li>
          </ul>
        </div>
      </section>
    </div>
  )
}
