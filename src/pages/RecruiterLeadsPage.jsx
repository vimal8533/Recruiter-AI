import { Loader2, Plus, Search, Users } from 'lucide-react'
import React, { useCallback, useEffect, useState } from 'react'
import RecruiterLeadsTable from '../components/recruiters/RecruiterLeadsTable'
import DemoBanner from '../components/ui/DemoBanner'
import EmptyState from '../components/ui/EmptyState'
import ErrorAlert from '../components/ui/ErrorAlert'
import PageHeader from '../components/ui/PageHeader'
import StatusBadge from '../components/ui/StatusBadge'
import { recruiterService } from '../services/api'

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export default function RecruiterLeadsPage() {
  const [query, setQuery] = useState('')
  const [usOnly, setUsOnly] = useState(false)
  const [showDemo, setShowDemo] = useState(true)

  const [recruiters, setRecruiters] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [reloadTick, setReloadTick] = useState(0)

  const [showAddForm, setShowAddForm] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [formError, setFormError] = useState('')
  const [formState, setFormState] = useState({
    name: '',
    role: '',
    company: '',
    email: '',
    location: '',
    isUsBased: true,
  })

  const trimmedQuery = query.trim()
  const validationError =
    trimmedQuery.length > 120
      ? 'Search query must be 120 characters or fewer.'
      : ''

  const triggerReload = useCallback(() => {
    setLoading(true)
    setError('')
    setReloadTick((tick) => tick + 1)
  }, [])

  useEffect(() => {
    if (validationError) return undefined
    let active = true

    recruiterService
      .list({
        q: trimmedQuery || undefined,
        usOnly: usOnly ? 'true' : 'false',
        includeSample: showDemo ? 'true' : 'false',
      })
      .then((data) => {
        if (!active) return
        setError('')
        setRecruiters(data.recruiters || [])
      })
      .catch((err) => {
        if (!active) return
        setError(err.message || 'Failed to load recruiter leads.')
      })
      .finally(() => {
        if (active) setLoading(false)
      })

    return () => {
      active = false
    }
  }, [trimmedQuery, validationError, usOnly, showDemo, reloadTick])

  const handleAddRecruiter = async (event) => {
    event.preventDefault()
    setFormError('')

    if (
      !formState.name.trim() ||
      !formState.role.trim() ||
      !formState.company.trim() ||
      !formState.email.trim() ||
      !formState.location.trim()
    ) {
      setFormError('All recruiter fields are required.')
      return
    }

    if (!EMAIL_REGEX.test(formState.email.trim())) {
      setFormError('Please enter a valid email address.')
      return
    }

    setSubmitting(true)
    try {
      await recruiterService.create({
        ...formState,
        keywords: ['C2C'],
      })
      setFormState({
        name: '',
        role: '',
        company: '',
        email: '',
        location: '',
        isUsBased: true,
      })
      setShowAddForm(false)
      triggerReload()
    } catch (err) {
      setFormError(err.message || 'Unable to save recruiter lead.')
    } finally {
      setSubmitting(false)
    }
  }

  const liveCount = recruiters.filter(
    (lead) =>
      !lead.isSample && !lead.isTestData && lead.status !== 'Test Data',
  ).length

  return (
    <div className="space-y-6">
      <PageHeader
        title="Recruiter Leads"
        description="Directory of C2C technical recruiters and staffing agency contacts."
        badge={
          <StatusBadge variant="neutral">
            Live Recruiters Found: {liveCount}
          </StatusBadge>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowAddForm((prev) => !prev)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-navy-900 px-3.5 py-2 text-sm font-medium text-white hover:bg-navy-800"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Add Lead</span>
            </button>
            <button
              type="button"
              onClick={() => setShowDemo((prev) => !prev)}
              className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              {showDemo ? 'Hide Demo Data' : 'Show Demo Data'}
            </button>
          </div>
        }
      />

      <DemoBanner message="Sample recruiter rows from SQLite use fictional .invalid addresses and are strictly labeled as Demo Data." />

      {showAddForm && (
        <form
          onSubmit={handleAddRecruiter}
          className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs"
        >
          <h2 className="text-sm font-semibold text-slate-900">
            Add Recruiter Lead
          </h2>
          {formError && (
            <p className="text-xs font-medium text-rose-600">{formError}</p>
          )}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <input
              type="text"
              placeholder="Full Name"
              value={formState.name}
              onChange={(e) =>
                setFormState((s) => ({ ...s, name: e.target.value }))
              }
              className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-sky-500 focus:bg-white focus:outline-none"
            />
            <input
              type="text"
              placeholder="Role (e.g. C2C Recruiter)"
              value={formState.role}
              onChange={(e) =>
                setFormState((s) => ({ ...s, role: e.target.value }))
              }
              className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-sky-500 focus:bg-white focus:outline-none"
            />
            <input
              type="text"
              placeholder="Agency / Company"
              value={formState.company}
              onChange={(e) =>
                setFormState((s) => ({ ...s, company: e.target.value }))
              }
              className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-sky-500 focus:bg-white focus:outline-none"
            />
            <input
              type="email"
              placeholder="Email Address"
              value={formState.email}
              onChange={(e) =>
                setFormState((s) => ({ ...s, email: e.target.value }))
              }
              className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-sky-500 focus:bg-white focus:outline-none"
            />
            <input
              type="text"
              placeholder="Location (e.g. Austin, TX)"
              value={formState.location}
              onChange={(e) =>
                setFormState((s) => ({ ...s, location: e.target.value }))
              }
              className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-sky-500 focus:bg-white focus:outline-none"
            />
            <label className="inline-flex items-center gap-2 px-1 text-sm text-slate-700">
              <input
                type="checkbox"
                checked={formState.isUsBased}
                onChange={(e) =>
                  setFormState((s) => ({ ...s, isUsBased: e.target.checked }))
                }
                className="h-4 w-4 rounded border-slate-300 text-navy-900"
              />
              <span>US-based</span>
            </label>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-2 rounded-lg bg-navy-900 px-4 py-2 text-sm font-medium text-white hover:bg-navy-800 disabled:opacity-60"
            >
              {submitting && (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              )}
              <span>Save Lead</span>
            </button>
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="rounded-lg border border-slate-200 px-3.5 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400"
            aria-hidden="true"
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            maxLength={125}
            placeholder="Filter recruiters by name, company, role, or location..."
            aria-label="Search recruiters"
            className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2 pr-3 pl-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:bg-white focus:outline-none"
          />
        </div>

        <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-slate-700">
          <input
            type="checkbox"
            checked={usOnly}
            onChange={(e) => setUsOnly(e.target.checked)}
            className="h-4 w-4 rounded border-slate-300 text-navy-900 focus:ring-sky-500"
          />
          <span>US-based only</span>
        </label>
      </div>

      <ErrorAlert message={validationError || error} onRetry={triggerReload} />

      {loading ? (
        <div className="flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white py-12 text-sm text-slate-500">
          <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
          <span>Loading recruiter leads...</span>
        </div>
      ) : recruiters.length === 0 ? (
        <EmptyState
          icon={Users}
          title={
            showDemo ? 'No matching recruiter leads' : 'No live recruiter leads yet'
          }
          description="Recruiters Found is initialized to 0. Add a lead above or enable Demo Data to inspect sample rows."
        />
      ) : (
        <RecruiterLeadsTable recruiters={recruiters} showDemo={showDemo} />
      )}
    </div>
  )
}
