import {
  CheckCircle2,
  ExternalLink,
  FileSearch,
  Globe,
  Loader2,
  Mail,
  Plus,
  Search,
  Sparkles,
} from 'lucide-react'
import React, { useCallback, useEffect, useState } from 'react'
import DemoBanner from '../components/ui/DemoBanner'
import EmptyState from '../components/ui/EmptyState'
import ErrorAlert from '../components/ui/ErrorAlert'
import PageHeader from '../components/ui/PageHeader'
import StatusBadge from '../components/ui/StatusBadge'
import { SUPPORTED_KEYWORDS, postService } from '../services/api'
import { useAiProgress } from '../utils/useAiProgress'

const DISCOVERY_PRESETS = ['Java Developer', 'C2C', 'Bench Sales', 'Hotlist']

const FILTER_KEYWORDS = [
  ...SUPPORTED_KEYWORDS.slice(0, 4),
  'Bench Sales',
  ...SUPPORTED_KEYWORDS.slice(4),
]

export default function FindPostsPage() {
  const [query, setQuery] = useState('')
  const [selectedKeyword, setSelectedKeyword] = useState('')
  const [last24Hours, setLast24Hours] = useState(false)
  const [usOnly, setUsOnly] = useState(false)
  const [filterC2cOnly, setFilterC2cOnly] = useState(false)
  const [showDemoPreview, setShowDemoPreview] = useState(true)

  const [posts, setPosts] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [reloadTick, setReloadTick] = useState(0)

  const [showImportPanel, setShowImportPanel] = useState(true)
  const [postText, setPostText] = useState('')
  const [sourceUrl, setSourceUrl] = useState('')
  const [importing, setImporting] = useState(false)
  const [importError, setImportError] = useState('')
  const [importSuccess, setImportSuccess] = useState(null)

  const [discoverKeyword, setDiscoverKeyword] = useState('Java Developer')
  const [discoverC2cOnly, setDiscoverC2cOnly] = useState(true)
  const [discoverUsOnly, setDiscoverUsOnly] = useState(true)
  const [discoverLast24Hours, setDiscoverLast24Hours] = useState(false)
  const [discovering, setDiscovering] = useState(false)
  const [discoverError, setDiscoverError] = useState('')
  const [discoverSuccess, setDiscoverSuccess] = useState(null)

  const discoverProgressText = useAiProgress(
    discovering,
    'Searching public sources and analyzing matches with Gemini AI...',
  )
  const importProgressText = useAiProgress(
    importing,
    'Extracting structured job details with Gemini AI...',
  )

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

    postService
      .list({
        q: trimmedQuery || undefined,
        keyword: selectedKeyword || undefined,
        last24Hours: last24Hours ? 'true' : 'false',
        usOnly: usOnly ? 'true' : 'false',
        c2cOnly: filterC2cOnly ? 'true' : 'false',
        includeSample: showDemoPreview ? 'true' : 'false',
      })
      .then((data) => {
        if (!active) return
        setError('')
        setPosts(data.posts || [])
      })
      .catch((err) => {
        if (!active) return
        setError(err.message || 'Failed to load job posts from backend.')
      })
      .finally(() => {
        if (active) setLoading(false)
      })

    return () => {
      active = false
    }
  }, [
    trimmedQuery,
    validationError,
    selectedKeyword,
    last24Hours,
    usOnly,
    filterC2cOnly,
    showDemoPreview,
    reloadTick,
  ])

  const handleImportSubmit = async (event) => {
    event.preventDefault()
    setImportError('')
    setImportSuccess(null)

    const trimmedText = postText.trim()
    const trimmedUrl = sourceUrl.trim()

    if (!trimmedText || trimmedText.length < 20) {
      setImportError(
        'Please paste at least 20 characters of job post text to analyze.',
      )
      return
    }

    if (trimmedUrl) {
      try {
        const parsed = new URL(trimmedUrl)
        if (!['http:', 'https:'].includes(parsed.protocol)) {
          setImportError('Source URL must start with http:// or https://.')
          return
        }
      } catch {
        setImportError('Please enter a valid Source URL (or leave it blank).')
        return
      }
    }

    setImporting(true)
    try {
      const result = await postService.importPost({
        postText: trimmedText,
        sourceUrl: trimmedUrl,
      })
      setImportSuccess(result)
      setPostText('')
      setSourceUrl('')
      triggerReload()
    } catch (err) {
      setImportError(err.message || 'Failed to import job post.')
    } finally {
      setImporting(false)
    }
  }

  const handleDiscoverJobs = async (event) => {
    event.preventDefault()
    setDiscoverError('')
    setDiscoverSuccess(null)

    const kw = discoverKeyword.trim()
    if (!kw) {
      setDiscoverError('Please select or enter a keyword to search jobs.')
      return
    }
    if (kw.length > 80) {
      setDiscoverError('Discovery keyword must be 80 characters or fewer.')
      return
    }

    setDiscovering(true)
    try {
      const result = await postService.discoverJobs({
        keyword: kw,
        c2cOnly: discoverC2cOnly,
        usOnly: discoverUsOnly,
        last24Hours: discoverLast24Hours,
        limit: 5,
      })
      setDiscoverSuccess(result)
      if (result.importedCount > 0) {
        triggerReload()
      }
    } catch (err) {
      setDiscoverError(err.message || 'Job discovery failed.')
    } finally {
      setDiscovering(false)
    }
  }

  const livePostsCount = posts.filter((p) => !p.isSample && !p.isTestData).length

  return (
    <div className="space-y-6">
      <PageHeader
        title="Find Posts"
        description="Import C2C job posts for Gemini AI extraction and filter discovered opportunities."
        badge={
          <StatusBadge variant={livePostsCount > 0 ? 'success' : 'neutral'}>
            Live Posts Found: {livePostsCount}
          </StatusBadge>
        }
        actions={
          <button
            type="button"
            onClick={() => setShowImportPanel((prev) => !prev)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-navy-900 px-3.5 py-2 text-sm font-medium text-white hover:bg-navy-800"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>{showImportPanel ? 'Hide Import Form' : 'Import Post'}</span>
          </button>
        }
      />

      <DemoBanner message="Sample posts are clearly labeled as Demo Data. Public job discovery uses only permitted APIs (Remotive, Jobicy, Arbeitnow, HN Hiring) with Gemini AI extraction—unauthorized LinkedIn scraping is disabled." />

      <form
        onSubmit={handleDiscoverJobs}
        className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600">
              <Globe className="h-4 w-4" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Real C2C Job Discovery (Permitted Public APIs)
              </h2>
              <p className="text-xs text-slate-500">
                Search public job boards and hiring feeds, extract structured
                details with Gemini AI, and save unique leads to SQLite.
              </p>
            </div>
          </div>
          <StatusBadge variant="success">Authorized Sources Only</StatusBadge>
        </div>

        {discoverError && <ErrorAlert message={discoverError} />}

        {discoverProgressText && (
          <div className="flex items-center gap-2 rounded-lg border border-sky-200 bg-sky-50 px-3.5 py-2 text-xs text-sky-800">
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
            <span>{discoverProgressText}</span>
          </div>
        )}

        {discoverSuccess && (
          <div className="flex items-start gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
            <div>
              <p className="font-medium">{discoverSuccess.message}</p>
              <p className="mt-0.5 text-xs text-emerald-700">
                Matched: {discoverSuccess.candidatesFound} · Imported:{' '}
                {discoverSuccess.importedCount} · Duplicates Skipped:{' '}
                {discoverSuccess.skippedDuplicates} · Recruiters Saved:{' '}
                {discoverSuccess.recruitersCreated} · Sources:{' '}
                {(discoverSuccess.sourcesQueried || []).join(', ')}
              </p>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-slate-500">
            Quick Keywords:
          </span>
          {DISCOVERY_PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => setDiscoverKeyword(preset)}
              className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                discoverKeyword === preset
                  ? 'border-navy-900 bg-navy-900 text-white'
                  : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
              }`}
            >
              {preset}
            </button>
          ))}
        </div>

        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="flex-1">
            <label
              htmlFor="discover-keyword"
              className="block text-xs font-medium text-slate-600"
            >
              Discovery Keyword
            </label>
            <input
              id="discover-keyword"
              type="text"
              value={discoverKeyword}
              onChange={(e) => setDiscoverKeyword(e.target.value)}
              maxLength={85}
              placeholder="Java Developer, C2C, Bench Sales, or Hotlist..."
              className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:bg-white focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center gap-4 pb-2 text-sm">
            <label className="inline-flex cursor-pointer items-center gap-2 text-slate-700">
              <input
                type="checkbox"
                checked={discoverC2cOnly}
                onChange={(e) => setDiscoverC2cOnly(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-navy-900 focus:ring-sky-500"
              />
              <span>C2C only</span>
            </label>

            <label className="inline-flex cursor-pointer items-center gap-2 text-slate-700">
              <input
                type="checkbox"
                checked={discoverUsOnly}
                onChange={(e) => setDiscoverUsOnly(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-navy-900 focus:ring-sky-500"
              />
              <span>US-based</span>
            </label>

            <label className="inline-flex cursor-pointer items-center gap-2 text-slate-700">
              <input
                type="checkbox"
                checked={discoverLast24Hours}
                onChange={(e) => setDiscoverLast24Hours(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-navy-900 focus:ring-sky-500"
              />
              <span>Last 24 hours</span>
            </label>
          </div>

          <button
            type="submit"
            disabled={discovering}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-navy-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-navy-800 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {discovering ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Searching Jobs...</span>
              </>
            ) : (
              <>
                <Search className="h-4 w-4" aria-hidden="true" />
                <span>Search Jobs</span>
              </>
            )}
          </button>
        </div>
      </form>

      {showImportPanel && (
        <form
          onSubmit={handleImportSubmit}
          className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-50 text-sky-600">
                <Sparkles className="h-4 w-4" aria-hidden="true" />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Manual Job Post Import (Gemini AI)
                </h2>
                <p className="text-xs text-slate-500">
                  Paste post text and an optional source URL to extract skills,
                  classification, and US eligibility.
                </p>
              </div>
            </div>
            <StatusBadge variant="info">No Scraping</StatusBadge>
          </div>

          {importError && <ErrorAlert message={importError} />}

          {importSuccess && (
            <div className="flex items-start gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
              <div>
                <p className="font-medium">
                  Imported &ldquo;{importSuccess.post.title}&rdquo; (
                  {importSuccess.post.classification})
                </p>
                <p className="mt-0.5 text-xs text-emerald-700">
                  {importSuccess.isTestData
                    ? 'Classified as Test Data: excluded from live metrics and blocked from email outreach.'
                    : importSuccess.recruiterCreated
                      ? importSuccess.emailDeliverable
                        ? 'Public business email detected and saved to Recruiter Leads.'
                        : 'Email uses a reserved domain (marked Non-Deliverable and blocked from outreach).'
                      : 'Saved to SQLite. No missing recruiter details were invented.'}
                </p>
              </div>
            </div>
          )}

          <div>
            <label
              htmlFor="import-post-text"
              className="block text-xs font-medium text-slate-600"
            >
              Job Post Text *
            </label>
            <textarea
              id="import-post-text"
              rows={4}
              value={postText}
              onChange={(e) => setPostText(e.target.value)}
              placeholder="Paste the full C2C / W2 / Full-Time / Bench Sales / Hotlist post text here..."
              className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:bg-white focus:outline-none"
            />
          </div>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="flex-1">
              <label
                htmlFor="import-source-url"
                className="block text-xs font-medium text-slate-600"
              >
                Source URL (Optional, used for duplicate detection)
              </label>
              <input
                id="import-source-url"
                type="url"
                value={sourceUrl}
                onChange={(e) => setSourceUrl(e.target.value)}
                placeholder="https://www.linkedin.com/posts/..."
                className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:bg-white focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={importing}
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-navy-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-navy-800 disabled:opacity-60"
            >
              {importing ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>Analyzing with Gemini...</span>
                </>
              ) : (
                <>
                  <Sparkles className="h-4 w-4" aria-hidden="true" />
                  <span>Extract &amp; Import Post</span>
                </>
              )}
            </button>
          </div>
          {importProgressText && (
            <div className="flex items-center gap-2 rounded-lg border border-sky-200 bg-sky-50 px-3.5 py-2 text-xs text-sky-800">
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
              <span>{importProgressText}</span>
            </div>
          )}
        </form>
      )}

      <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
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
              placeholder="Search posts by title, skill, agency, recruiter, or location..."
              aria-label="Search posts"
              className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2 pr-3 pl-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:bg-white focus:outline-none"
            />
          </div>

          <button
            type="button"
            onClick={() => setShowDemoPreview((prev) => !prev)}
            className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            {showDemoPreview ? 'Hide Demo Data' : 'Show Demo Data'}
          </button>
        </div>

        {validationError && (
          <p className="text-xs font-medium text-rose-600">{validationError}</p>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-slate-500">Keywords:</span>
          <button
            type="button"
            onClick={() => setSelectedKeyword('')}
            className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
              selectedKeyword === ''
                ? 'border-navy-900 bg-navy-900 text-white'
                : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
            }`}
          >
            All
          </button>
          {FILTER_KEYWORDS.map((kw) => (
            <button
              key={kw}
              type="button"
              onClick={() =>
                setSelectedKeyword((prev) => (prev === kw ? '' : kw))
              }
              className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                selectedKeyword === kw
                  ? 'border-navy-900 bg-navy-900 text-white'
                  : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
              }`}
            >
              {kw}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-4 border-t border-slate-100 pt-3 text-sm">
          <label className="inline-flex cursor-pointer items-center gap-2 text-slate-700">
            <input
              type="checkbox"
              checked={last24Hours}
              onChange={(e) => setLast24Hours(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-navy-900 focus:ring-sky-500"
            />
            <span>Last 24 hours only</span>
          </label>

          <label className="inline-flex cursor-pointer items-center gap-2 text-slate-700">
            <input
              type="checkbox"
              checked={usOnly}
              onChange={(e) => setUsOnly(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-navy-900 focus:ring-sky-500"
            />
            <span>US-based jobs only</span>
          </label>

          <label className="inline-flex cursor-pointer items-center gap-2 text-slate-700">
            <input
              type="checkbox"
              checked={filterC2cOnly}
              onChange={(e) => setFilterC2cOnly(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-navy-900 focus:ring-sky-500"
            />
            <span>C2C only</span>
          </label>
        </div>
      </div>

      <ErrorAlert message={error} onRetry={triggerReload} />

      {loading ? (
        <div className="flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white py-12 text-sm text-slate-500">
          <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
          <span>Fetching matching posts...</span>
        </div>
      ) : posts.length === 0 ? (
        <EmptyState
          icon={FileSearch}
          title={
            showDemoPreview
              ? 'No matching posts found'
              : 'No imported C2C posts yet'
          }
          description={
            showDemoPreview
              ? 'Try clearing your keyword, 24-hour, or US-only filters to view available posts.'
              : 'Import a job post above with Gemini AI or enable Demo Data to preview sample cards.'
          }
        />
      ) : (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-700">
              Results ({posts.length})
            </h2>
            {showDemoPreview && (
              <StatusBadge variant="demo">Includes Demo Data</StatusBadge>
            )}
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {posts.map((post) => {
              const skills =
                post.requiredSkills?.length > 0
                  ? post.requiredSkills
                  : post.keywords || []

              return (
                <article
                  key={post.id}
                  className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs"
                >
                  <div className="flex items-start justify-between gap-3">
                    <h3 className="text-base font-semibold text-slate-900">
                      {post.title}
                    </h3>
                    {post.isSample ? (
                      <StatusBadge variant="demo">Demo Sample</StatusBadge>
                    ) : post.isTestData ? (
                      <StatusBadge variant="warning">Test Data</StatusBadge>
                    ) : (
                      <StatusBadge variant="success">
                        {post.aiProvider === 'gemini'
                          ? 'Gemini Imported'
                          : 'Live'}
                      </StatusBadge>
                    )}
                  </div>

                  {post.description && (
                    <p className="mt-2 line-clamp-3 text-xs leading-relaxed text-slate-600">
                      {post.description}
                    </p>
                  )}

                  <p className="mt-2 text-sm text-slate-600">
                    {post.authorName} · {post.agency}
                  </p>

                  {post.recruiterEmail && (
                    <div className="mt-1.5 flex flex-wrap items-center gap-2 font-mono text-xs text-slate-600">
                      <span className="inline-flex items-center gap-1.5">
                        <Mail className="h-3.5 w-3.5 text-slate-400" />
                        <span>{post.recruiterEmail}</span>
                      </span>
                      {!post.emailDeliverable && (
                        <StatusBadge variant="warning">
                          Non-Deliverable (Reserved Domain)
                        </StatusBadge>
                      )}
                    </div>
                  )}

                  <div className="mt-4 flex flex-wrap gap-2 text-xs">
                    <StatusBadge variant="info">
                      {post.classification || post.contractType}
                    </StatusBadge>
                    {post.source &&
                      post.source !== 'sample_seed' &&
                      post.source !== 'manual_import' && (
                        <StatusBadge variant="neutral">
                          Source: {post.source}
                        </StatusBadge>
                      )}
                    <StatusBadge variant="neutral">{post.location}</StatusBadge>
                    {post.isUsBased && (
                      <StatusBadge variant="success">US-Based</StatusBadge>
                    )}
                    {skills.map((skill) => (
                      <StatusBadge key={skill} variant="neutral">
                        {skill}
                      </StatusBadge>
                    ))}
                  </div>

                  {post.revalidationNote && (
                    <p className="mt-2 rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1 text-[11px] text-amber-800">
                      {post.revalidationNote}
                    </p>
                  )}

                  {post.sourceUrl && (
                    <a
                      href={post.sourceUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-sky-600 hover:text-sky-700"
                    >
                      <span>View Source Post</span>
                      <ExternalLink className="h-3 w-3" aria-hidden="true" />
                    </a>
                  )}
                </article>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
