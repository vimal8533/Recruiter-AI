import {
  Briefcase,
  CheckCircle2,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  FileText,
  Loader2,
  Mail,
  Plus,
  Save,
  Search,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react'
import React, { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import DemoBanner from '../components/ui/DemoBanner'
import EmptyState from '../components/ui/EmptyState'
import ErrorAlert from '../components/ui/ErrorAlert'
import PageHeader from '../components/ui/PageHeader'
import StatusBadge from '../components/ui/StatusBadge'
import { candidateService } from '../services/api'
import { useAiProgress } from '../utils/useAiProgress'

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const MAX_RESUME_BYTES = 5 * 1024 * 1024

const INITIAL_FORM = {
  name: '',
  email: '',
  phone: '',
  linkedinUrl: '',
  location: '',
  experience: '',
  skills: '',
  targetRoles: '',
  workAuthorization: '',
  relocation: '',
  availability: '',
}

const ELIGIBILITY_VARIANTS = {
  Eligible: 'success',
  'Partial Match': 'info',
  'Needs Review': 'warning',
  'Not Eligible': 'neutral',
}

export default function CandidatesPage() {
  const [query, setQuery] = useState('')
  const [candidates, setCandidates] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [reloadTick, setReloadTick] = useState(0)

  const [showForm, setShowForm] = useState(false)
  const [editingId, setEditingId] = useState(null)
  const [formState, setFormState] = useState(INITIAL_FORM)
  const [resumeFile, setResumeFile] = useState(null)
  const [existingResumeName, setExistingResumeName] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [formError, setFormError] = useState('')
  const [successMessage, setSuccessMessage] = useState('')

  const [viewingCandidate, setViewingCandidate] = useState(null)
  const [matches, setMatches] = useState([])
  const [matchingId, setMatchingId] = useState(null)
  const [matchError, setMatchError] = useState('')

  const [customResumes, setCustomResumes] = useState([])
  const [selectedResume, setSelectedResume] = useState(null)
  const [resumeTitleEdit, setResumeTitleEdit] = useState('')
  const [resumeContentEdit, setResumeContentEdit] = useState('')
  const [editingResumeMode, setEditingResumeMode] = useState(false)
  const [customizingJobId, setCustomizingJobId] = useState(null)
  const [savingResume, setSavingResume] = useState(false)
  const [extractingAiId, setExtractingAiId] = useState(null)

  const aiWorkActive = Boolean(matchingId || customizingJobId || extractingAiId)
  const aiProgressText = useAiProgress(
    aiWorkActive,
    extractingAiId
      ? 'Extracting factual profile details from resume with Gemini AI...'
      : customizingJobId
        ? 'Tailoring ATS-friendly resume with Gemini AI...'
        : 'Matching candidate profile and resume against live jobs...',
  )

  const trimmedQuery = query.trim()

  const triggerReload = useCallback(() => {
    setLoading(true)
    setError('')
    setReloadTick((tick) => tick + 1)
  }, [])

  useEffect(() => {
    let active = true

    candidateService
      .list({ q: trimmedQuery || undefined })
      .then((data) => {
        if (!active) return
        setError('')
        setCandidates(data.candidates || [])
      })
      .catch((err) => {
        if (!active) return
        setError(err.message || 'Failed to load candidates from backend.')
      })
      .finally(() => {
        if (active) setLoading(false)
      })

    return () => {
      active = false
    }
  }, [trimmedQuery, reloadTick])

  const loadWorkspaceForCandidate = async (candidate) => {
    setViewingCandidate(candidate)
    setMatchError('')
    setEditingResumeMode(false)
    try {
      const [matchesRes, resumesRes] = await Promise.all([
        candidateService.listMatches(candidate.id),
        candidateService.listResumes(candidate.id),
      ])
      setMatches(matchesRes.matches || [])
      const resumesList = resumesRes.resumes || []
      setCustomResumes(resumesList)
      if (resumesList[0]) {
        setSelectedResume(resumesList[0])
        setResumeTitleEdit(resumesList[0].title)
        setResumeContentEdit(resumesList[0].content)
      } else {
        setSelectedResume(null)
        setResumeTitleEdit('')
        setResumeContentEdit('')
      }
    } catch (err) {
      setMatchError(err.message || 'Unable to load saved matches and resumes.')
    }
  }

  const handleFindMatchingJobs = async (candidate) => {
    if (!candidate?.id) {
      setMatchError('Please select a valid candidate before finding matches.')
      return
    }
    setMatchError('')
    setSuccessMessage('')
    setMatchingId(candidate.id)
    await loadWorkspaceForCandidate(candidate)

    try {
      const res = await candidateService.runMatch(candidate.id, {
        candidateId: candidate.id,
      })
      setMatches(res.matches || [])
      if (res.candidate) {
        setViewingCandidate(res.candidate)
        setCandidates((prev) =>
          prev.map((item) =>
            item.id === res.candidate.id ? res.candidate : item,
          ),
        )
      }
      setSuccessMessage(
        res.message || `Evaluated job matches for ${candidate.name}.`,
      )
    } catch (err) {
      setMatchError(err.message || 'Failed to match candidate with job posts.')
    } finally {
      setMatchingId(null)
    }
  }

  const handleExtractResumeWithAi = async (candidate) => {
    if (!candidate?.id) return
    setMatchError('')
    setSuccessMessage('')
    setExtractingAiId(candidate.id)
    try {
      const res = await candidateService.extractResumeAi(candidate.id)
      if (res.candidate) {
        setViewingCandidate(res.candidate)
        setCandidates((prev) =>
          prev.map((item) =>
            item.id === res.candidate.id ? res.candidate : item,
          ),
        )
      }
      const retriesNote =
        res.aiMeta?.retriesAttempted > 0
          ? ` (recovered after ${res.aiMeta.retriesAttempted} retry attempt(s))`
          : ''
      setSuccessMessage(
        `Extracted factual resume details using ${res.aiModel}${retriesNote}.`,
      )
    } catch (err) {
      setMatchError(err.message || 'Failed to extract resume profile with Gemini AI.')
    } finally {
      setExtractingAiId(null)
    }
  }

  const handleGenerateCustomResume = async (jobPostId) => {
    if (!viewingCandidate) return
    setMatchError('')
    setSuccessMessage('')
    setCustomizingJobId(jobPostId)

    try {
      const res = await candidateService.generateResume(viewingCandidate.id, {
        jobPostId,
      })
      const created = res.resume
      const resumesRes = await candidateService.listResumes(viewingCandidate.id)
      setCustomResumes(resumesRes.resumes || [created])
      setSelectedResume(created)
      setResumeTitleEdit(created.title)
      setResumeContentEdit(created.content)
      setEditingResumeMode(false)
      setSuccessMessage(
        `Generated ATS-friendly resume v${created.versionNumber} for "${created.jobTitle || 'Target Role'}" (original resume preserved).`,
      )
    } catch (err) {
      setMatchError(err.message || 'Failed to customize resume.')
    } finally {
      setCustomizingJobId(null)
    }
  }

  const handleSelectResumeVersion = (resume) => {
    setSelectedResume(resume)
    setResumeTitleEdit(resume.title)
    setResumeContentEdit(resume.content)
    setEditingResumeMode(false)
  }

  const handleSaveCustomResume = async () => {
    if (!viewingCandidate || !selectedResume) return
    setMatchError('')
    setSuccessMessage('')

    if (!resumeTitleEdit.trim() || !resumeContentEdit.trim()) {
      setMatchError('Resume title and content cannot be empty.')
      return
    }

    setSavingResume(true)
    try {
      const res = await candidateService.updateResume(
        viewingCandidate.id,
        selectedResume.id,
        {
          title: resumeTitleEdit.trim(),
          content: resumeContentEdit.trim(),
        },
      )
      setSelectedResume(res.resume)
      setCustomResumes((prev) =>
        prev.map((item) => (item.id === res.resume.id ? res.resume : item)),
      )
      setEditingResumeMode(false)
      setSuccessMessage(
        `Saved edits to customized resume v${res.resume.versionNumber}.`,
      )
    } catch (err) {
      setMatchError(err.message || 'Failed to save customized resume edits.')
    } finally {
      setSavingResume(false)
    }
  }

  const resetForm = () => {
    setEditingId(null)
    setFormState(INITIAL_FORM)
    setResumeFile(null)
    setExistingResumeName('')
    setFormError('')
  }

  const handleOpenAdd = () => {
    resetForm()
    setSuccessMessage('')
    setShowForm((prev) => (editingId ? true : !prev))
  }

  const handleStartEdit = (candidate) => {
    setFormError('')
    setSuccessMessage('')
    setEditingId(candidate.id)
    setFormState({
      name: candidate.name || '',
      email: candidate.email || '',
      phone: candidate.phone || '',
      linkedinUrl: candidate.linkedinUrl || '',
      location: candidate.location || '',
      experience: candidate.experience || '',
      skills: (candidate.skills || []).join(', '),
      targetRoles: (candidate.targetRoles || []).join(', '),
      workAuthorization: candidate.workAuthorization || '',
      relocation: candidate.relocation || '',
      availability: candidate.availability || '',
    })
    setResumeFile(null)
    setExistingResumeName(candidate.resume?.originalName || '')
    setShowForm(true)
  }

  const handleFileChange = (event) => {
    setFormError('')
    const file = event.target.files?.[0] || null
    if (!file) {
      setResumeFile(null)
      return
    }
    const lowerName = file.name.toLowerCase()
    if (!lowerName.endsWith('.pdf') && !lowerName.endsWith('.docx')) {
      setFormError('Only PDF and DOCX resume files are allowed.')
      event.target.value = ''
      setResumeFile(null)
      return
    }
    if (file.size > MAX_RESUME_BYTES) {
      setFormError('Resume file must be 5 MB or smaller.')
      event.target.value = ''
      setResumeFile(null)
      return
    }
    setResumeFile(file)
  }

  const handleSubmit = async (event) => {
    event.preventDefault()
    setFormError('')
    setSuccessMessage('')

    if (!formState.name.trim()) {
      setFormError('Candidate name is required.')
      return
    }
    if (!EMAIL_REGEX.test(formState.email.trim())) {
      setFormError('A valid email address is required.')
      return
    }
    if (formState.linkedinUrl.trim()) {
      try {
        const parsed = new URL(formState.linkedinUrl.trim())
        if (!['http:', 'https:'].includes(parsed.protocol)) {
          setFormError('LinkedIn URL must start with http:// or https://.')
          return
        }
      } catch {
        setFormError('Please enter a valid LinkedIn URL (or leave it blank).')
        return
      }
    }

    const payload = new FormData()
    for (const [key, value] of Object.entries(formState)) {
      payload.append(key, value.trim())
    }
    if (resumeFile) {
      payload.append('resume', resumeFile)
    }

    setSubmitting(true)
    try {
      if (editingId) {
        const res = await candidateService.update(editingId, payload)
        setSuccessMessage(`Updated candidate "${res.candidate.name}".`)
        if (viewingCandidate?.id === editingId) {
          setViewingCandidate(res.candidate)
        }
      } else {
        const res = await candidateService.create(payload)
        setSuccessMessage(`Added candidate "${res.candidate.name}".`)
      }
      resetForm()
      setShowForm(false)
      triggerReload()
    } catch (err) {
      setFormError(err.message || 'Unable to save candidate profile.')
    } finally {
      setSubmitting(false)
    }
  }

  const handleDelete = async (candidate) => {
    setError('')
    setSuccessMessage('')
    try {
      await candidateService.remove(candidate.id)
      if (viewingCandidate?.id === candidate.id) {
        setViewingCandidate(null)
        setMatches([])
        setCustomResumes([])
        setSelectedResume(null)
      }
      setSuccessMessage(`Deleted candidate "${candidate.name}".`)
      triggerReload()
    } catch (err) {
      setError(err.message || 'Failed to delete candidate.')
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Candidates"
        description="Manage bench and active candidate profiles, run Gemini job matching, and customize ATS resumes."
        badge={
          <StatusBadge variant={candidates.length > 0 ? 'success' : 'neutral'}>
            Saved Candidates: {candidates.length}
          </StatusBadge>
        }
        actions={
          <button
            type="button"
            onClick={handleOpenAdd}
            className="inline-flex items-center gap-1.5 rounded-lg bg-navy-900 px-3.5 py-2 text-sm font-medium text-white hover:bg-navy-800"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>{showForm && !editingId ? 'Hide Form' : 'Add Candidate'}</span>
          </button>
        }
      />

      <DemoBanner message="Original uploaded resumes (PDF/DOCX) are preserved untouched. Customized ATS resume versions use only factual candidate information—never fabricating skills, experience, or work authorization." />

      {successMessage && (
        <div className="flex items-center gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
          <span>{successMessage}</span>
        </div>
      )}

      {showForm && (
        <form
          onSubmit={handleSubmit}
          className="space-y-4 rounded-xl border border-slate-200 bg-white p-6 shadow-xs"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-slate-900">
              {editingId ? 'Edit Candidate Profile' : 'Add Candidate Profile'}
            </h2>
            <StatusBadge variant="info">PDF / DOCX (Max 5 MB)</StatusBadge>
          </div>

          {formError && <ErrorAlert message={formError} />}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <label
                htmlFor="cand-name"
                className="block text-xs font-medium text-slate-600"
              >
                Full Name *
              </label>
              <input
                id="cand-name"
                type="text"
                value={formState.name}
                onChange={(e) =>
                  setFormState((s) => ({ ...s, name: e.target.value }))
                }
                placeholder="e.g. Aarav Sharma"
                className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-sky-500 focus:bg-white focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="cand-email"
                className="block text-xs font-medium text-slate-600"
              >
                Email Address *
              </label>
              <input
                id="cand-email"
                type="email"
                value={formState.email}
                onChange={(e) =>
                  setFormState((s) => ({ ...s, email: e.target.value }))
                }
                placeholder="aarav@consultingcorp.com"
                className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-sky-500 focus:bg-white focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="cand-phone"
                className="block text-xs font-medium text-slate-600"
              >
                Phone
              </label>
              <input
                id="cand-phone"
                type="text"
                value={formState.phone}
                onChange={(e) =>
                  setFormState((s) => ({ ...s, phone: e.target.value }))
                }
                placeholder="+1 (512) 555-0199"
                className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-sky-500 focus:bg-white focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="cand-linkedin"
                className="block text-xs font-medium text-slate-600"
              >
                LinkedIn URL
              </label>
              <input
                id="cand-linkedin"
                type="url"
                value={formState.linkedinUrl}
                onChange={(e) =>
                  setFormState((s) => ({ ...s, linkedinUrl: e.target.value }))
                }
                placeholder="https://www.linkedin.com/in/..."
                className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-sky-500 focus:bg-white focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="cand-location"
                className="block text-xs font-medium text-slate-600"
              >
                Location
              </label>
              <input
                id="cand-location"
                type="text"
                value={formState.location}
                onChange={(e) =>
                  setFormState((s) => ({ ...s, location: e.target.value }))
                }
                placeholder="Austin, TX"
                className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-sky-500 focus:bg-white focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="cand-exp"
                className="block text-xs font-medium text-slate-600"
              >
                Experience
              </label>
              <input
                id="cand-exp"
                type="text"
                value={formState.experience}
                onChange={(e) =>
                  setFormState((s) => ({ ...s, experience: e.target.value }))
                }
                placeholder="8+ Years"
                className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-sky-500 focus:bg-white focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="cand-skills"
                className="block text-xs font-medium text-slate-600"
              >
                Skills (comma-separated)
              </label>
              <input
                id="cand-skills"
                type="text"
                value={formState.skills}
                onChange={(e) =>
                  setFormState((s) => ({ ...s, skills: e.target.value }))
                }
                placeholder="Java, Spring Boot, Microservices, AWS, Kafka"
                className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-sky-500 focus:bg-white focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="cand-roles"
                className="block text-xs font-medium text-slate-600"
              >
                Target Roles (comma-separated)
              </label>
              <input
                id="cand-roles"
                type="text"
                value={formState.targetRoles}
                onChange={(e) =>
                  setFormState((s) => ({ ...s, targetRoles: e.target.value }))
                }
                placeholder="Senior Java Developer, Backend Engineer"
                className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-sky-500 focus:bg-white focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="cand-auth"
                className="block text-xs font-medium text-slate-600"
              >
                Work Authorization
              </label>
              <input
                id="cand-auth"
                type="text"
                value={formState.workAuthorization}
                onChange={(e) =>
                  setFormState((s) => ({
                    ...s,
                    workAuthorization: e.target.value,
                  }))
                }
                placeholder="US Citizen / Green Card / H1B"
                className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-sky-500 focus:bg-white focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="cand-relocation"
                className="block text-xs font-medium text-slate-600"
              >
                Relocation
              </label>
              <input
                id="cand-relocation"
                type="text"
                value={formState.relocation}
                onChange={(e) =>
                  setFormState((s) => ({ ...s, relocation: e.target.value }))
                }
                placeholder="Open / Remote Only / No"
                className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-sky-500 focus:bg-white focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="cand-availability"
                className="block text-xs font-medium text-slate-600"
              >
                Availability
              </label>
              <input
                id="cand-availability"
                type="text"
                value={formState.availability}
                onChange={(e) =>
                  setFormState((s) => ({ ...s, availability: e.target.value }))
                }
                placeholder="Immediate / 2 Weeks"
                className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-sky-500 focus:bg-white focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="cand-resume"
                className="block text-xs font-medium text-slate-600"
              >
                Resume (PDF or DOCX)
              </label>
              <label
                htmlFor="cand-resume"
                className="mt-1 flex cursor-pointer items-center gap-2 rounded-lg border border-dashed border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-600 hover:bg-slate-100"
              >
                <Upload className="h-4 w-4 shrink-0 text-slate-500" />
                <span className="truncate">
                  {resumeFile
                    ? resumeFile.name
                    : existingResumeName
                      ? `Current: ${existingResumeName}`
                      : 'Choose PDF or DOCX...'}
                </span>
                <input
                  id="cand-resume"
                  type="file"
                  accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                  onChange={handleFileChange}
                  className="hidden"
                />
              </label>
            </div>
          </div>

          <div className="flex items-center gap-2 pt-1">
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-2 rounded-lg bg-navy-900 px-4 py-2 text-sm font-medium text-white hover:bg-navy-800 disabled:opacity-60"
            >
              {submitting && (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              )}
              <span>{editingId ? 'Save Changes' : 'Save Candidate'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                resetForm()
                setShowForm(false)
              }}
              className="rounded-lg border border-slate-200 px-3.5 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs sm:flex-row sm:items-center">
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
            placeholder="Search candidates by name, skill, target role, location, or authorization..."
            aria-label="Search candidates"
            className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2 pr-3 pl-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:bg-white focus:outline-none"
          />
        </div>
      </div>

      <ErrorAlert message={error} onRetry={triggerReload} />
      {matchError && <ErrorAlert message={matchError} />}

      {aiProgressText && (
        <div className="flex items-center gap-2 rounded-xl border border-sky-200 bg-sky-50 px-4 py-2.5 text-xs text-sky-800">
          <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
          <span>{aiProgressText}</span>
        </div>
      )}

      {viewingCandidate && (
        <div className="space-y-6">
          <div className="rounded-xl border border-sky-200 bg-white p-6 shadow-xs">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">
                  {viewingCandidate.name}
                </h2>
                <p className="text-sm text-slate-600">
                  {viewingCandidate.email}
                  {viewingCandidate.phone ? ` · ${viewingCandidate.phone}` : ''}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleFindMatchingJobs(viewingCandidate)}
                  disabled={matchingId === viewingCandidate.id}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-navy-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-navy-800 disabled:opacity-60"
                >
                  {matchingId === viewingCandidate.id ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  <span>Find Matching Jobs</span>
                </button>
                {viewingCandidate.hasResumeText && (
                  <button
                    type="button"
                    onClick={() => handleExtractResumeWithAi(viewingCandidate)}
                    disabled={extractingAiId === viewingCandidate.id}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                  >
                    {extractingAiId === viewingCandidate.id ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <FileText className="h-3.5 w-3.5" />
                    )}
                    <span>Extract Resume (AI)</span>
                  </button>
                )}
                {viewingCandidate.resume && (
                  <a
                    href={candidateService.getResumeUrl(viewingCandidate.id)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-3 py-1.5 text-xs font-medium text-sky-700 hover:bg-sky-100"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Original: {viewingCandidate.resume.originalName}</span>
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => setViewingCandidate(null)}
                  className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                >
                  Close
                </button>
              </div>
            </div>

            <dl className="mt-4 grid grid-cols-1 gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <dt className="text-xs font-medium text-slate-500">Location</dt>
                <dd className="mt-0.5 text-slate-900">
                  {viewingCandidate.location || 'Not specified'}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-slate-500">
                  Experience
                </dt>
                <dd className="mt-0.5 text-slate-900">
                  {viewingCandidate.experience || 'Not specified'}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-slate-500">
                  Work Authorization
                </dt>
                <dd className="mt-0.5 text-slate-900">
                  {viewingCandidate.workAuthorization || 'Not specified'}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-slate-500">
                  Relocation
                </dt>
                <dd className="mt-0.5 text-slate-900">
                  {viewingCandidate.relocation || 'Not specified'}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-slate-500">
                  Availability
                </dt>
                <dd className="mt-0.5 text-slate-900">
                  {viewingCandidate.availability || 'Not specified'}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-slate-500">LinkedIn</dt>
                <dd className="mt-0.5">
                  {viewingCandidate.linkedinUrl ? (
                    <a
                      href={viewingCandidate.linkedinUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-sky-600 hover:text-sky-700"
                    >
                      <span>View Profile</span>
                      <ExternalLink
                        className="h-3.5 w-3.5"
                        aria-hidden="true"
                      />
                    </a>
                  ) : (
                    <span className="text-slate-500">Not specified</span>
                  )}
                </dd>
              </div>
            </dl>

            <div className="mt-4 space-y-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs font-medium text-slate-500">
                  Skills:
                </span>
                {viewingCandidate.skills?.length > 0 ? (
                  viewingCandidate.skills.map((skill) => (
                    <StatusBadge key={skill} variant="info">
                      {skill}
                    </StatusBadge>
                  ))
                ) : (
                  <span className="text-xs text-slate-500">None listed</span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs font-medium text-slate-500">
                  Target Roles:
                </span>
                {viewingCandidate.targetRoles?.length > 0 ? (
                  viewingCandidate.targetRoles.map((role) => (
                    <StatusBadge key={role} variant="neutral">
                      {role}
                    </StatusBadge>
                  ))
                ) : (
                  <span className="text-xs text-slate-500">None listed</span>
                )}
              </div>
              {viewingCandidate.hasResumeText && (
                <p className="text-xs text-emerald-700">
                  Resume text extracted and ready for Gemini matching &amp; ATS
                  customization.
                </p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-base font-semibold text-slate-900">
                    Matched Job Posts ({matches.length})
                  </h3>
                  <p className="text-xs text-slate-500">
                    Scored 0–100% by Gemini AI using factual candidate skills
                    and resume text.
                  </p>
                </div>
                {matchingId === viewingCandidate.id && (
                  <StatusBadge variant="info">Matching...</StatusBadge>
                )}
              </div>

              {matches.length === 0 ? (
                <p className="mt-4 text-sm text-slate-500">
                  Click &ldquo;Find Matching Jobs&rdquo; to compare{' '}
                  {viewingCandidate.name} against discovered job posts.
                </p>
              ) : (
                <div className="mt-4 space-y-3">
                  {matches.map((match) => (
                    <div
                      key={match.id}
                      className="rounded-lg border border-slate-200 bg-slate-50 p-4"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <p className="text-sm font-semibold text-slate-900">
                            {match.jobTitle}
                          </p>
                          <p className="text-xs text-slate-500">
                            {match.agency} · {match.location} (
                            {match.classification})
                          </p>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          <StatusBadge variant="info">
                            Match: {match.matchScore}%
                          </StatusBadge>
                          <StatusBadge
                            variant={
                              ELIGIBILITY_VARIANTS[match.eligibilityStatus] ||
                              'neutral'
                            }
                          >
                            {match.eligibilityStatus}
                          </StatusBadge>
                        </div>
                      </div>

                      {match.rationale && (
                        <p className="mt-2 text-xs text-slate-600">
                          {match.rationale}
                        </p>
                      )}

                      <div className="mt-2.5 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-1">
                          <span className="text-[11px] font-medium text-emerald-700">
                            Matched:
                          </span>
                          {match.matchedSkills?.length > 0 ? (
                            match.matchedSkills.map((sk) => (
                              <StatusBadge key={sk} variant="success">
                                {sk}
                              </StatusBadge>
                            ))
                          ) : (
                            <span className="text-[11px] text-slate-500">
                              None
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-1">
                          <span className="text-[11px] font-medium text-amber-700">
                            Missing:
                          </span>
                          {match.missingSkills?.length > 0 ? (
                            match.missingSkills.map((sk) => (
                              <StatusBadge key={sk} variant="warning">
                                {sk}
                              </StatusBadge>
                            ))
                          ) : (
                            <span className="text-[11px] text-slate-500">
                              None
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            handleGenerateCustomResume(match.jobPostId)
                          }
                          disabled={customizingJobId === match.jobPostId}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-navy-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-navy-800 disabled:opacity-60"
                        >
                          {customizingJobId === match.jobPostId ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <FileText className="h-3.5 w-3.5" />
                          )}
                          <span>Customize Resume</span>
                        </button>
                        <Link
                          to={`/email-outreach?candidateId=${viewingCandidate.id}&jobPostId=${match.jobPostId}`}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                        >
                          <Mail className="h-3.5 w-3.5" />
                          <span>Draft Email</span>
                        </Link>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-base font-semibold text-slate-900">
                    Customized ATS Resumes ({customResumes.length})
                  </h3>
                  <p className="text-xs text-slate-500">
                    Saved factual versions linked to target jobs. Original
                    resume stays preserved.
                  </p>
                </div>
              </div>

              {customResumes.length === 0 ? (
                <p className="mt-4 text-sm text-slate-500">
                  Run &ldquo;Find Matching Jobs&rdquo; and click &ldquo;Customize
                  Resume&rdquo; on a job match to generate an ATS-friendly
                  version.
                </p>
              ) : (
                <div className="mt-4 space-y-4">
                  <div className="flex flex-wrap gap-2">
                    {customResumes.map((ver) => (
                      <button
                        key={ver.id}
                        type="button"
                        onClick={() => handleSelectResumeVersion(ver)}
                        className={`rounded-lg border px-3 py-1.5 text-xs font-medium ${
                          selectedResume?.id === ver.id
                            ? 'border-navy-900 bg-navy-900 text-white'
                            : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        v{ver.versionNumber}: {ver.jobTitle || ver.title}
                      </button>
                    ))}
                  </div>

                  {selectedResume && (
                    <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <StatusBadge variant="info">
                          Version {selectedResume.versionNumber}
                        </StatusBadge>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              setEditingResumeMode((prev) => !prev)
                            }
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                            <span>{editingResumeMode ? 'Preview' : 'Edit'}</span>
                          </button>
                          {editingResumeMode && (
                            <button
                              type="button"
                              onClick={handleSaveCustomResume}
                              disabled={savingResume}
                              className="inline-flex items-center gap-1 rounded-lg bg-navy-900 px-2.5 py-1 text-xs font-medium text-white hover:bg-navy-800 disabled:opacity-60"
                            >
                              <Save className="h-3.5 w-3.5" />
                              <span>Save Edits</span>
                            </button>
                          )}
                          <a
                            href={candidateService.getExportResumeUrl(
                              viewingCandidate.id,
                              selectedResume.id,
                              'pdf',
                            )}
                            className="inline-flex items-center gap-1 rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1 text-xs font-medium text-sky-700 hover:bg-sky-100"
                          >
                            <Download className="h-3.5 w-3.5" />
                            <span>Export PDF</span>
                          </a>
                          <a
                            href={candidateService.getExportResumeUrl(
                              viewingCandidate.id,
                              selectedResume.id,
                              'docx',
                            )}
                            className="inline-flex items-center gap-1 rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1 text-xs font-medium text-sky-700 hover:bg-sky-100"
                          >
                            <Download className="h-3.5 w-3.5" />
                            <span>Export DOCX</span>
                          </a>
                          {selectedResume.jobPostId && (
                            <Link
                              to={`/email-outreach?candidateId=${viewingCandidate.id}&jobPostId=${selectedResume.jobPostId}&resumeId=${selectedResume.id}`}
                              className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-100"
                            >
                              <Mail className="h-3.5 w-3.5" />
                              <span>Use in Outreach</span>
                            </Link>
                          )}
                        </div>
                      </div>

                      {editingResumeMode ? (
                        <div className="space-y-2">
                          <input
                            type="text"
                            value={resumeTitleEdit}
                            onChange={(e) => setResumeTitleEdit(e.target.value)}
                            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm font-medium text-slate-900 focus:border-sky-500 focus:outline-none"
                          />
                          <textarea
                            rows={12}
                            value={resumeContentEdit}
                            onChange={(e) =>
                              setResumeContentEdit(e.target.value)
                            }
                            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs leading-relaxed text-slate-900 focus:border-sky-500 focus:outline-none"
                          />
                        </div>
                      ) : (
                        <div className="space-y-2">
                          <p className="text-sm font-semibold text-slate-900">
                            {selectedResume.title}
                          </p>
                          <pre className="max-h-80 overflow-y-auto whitespace-pre-wrap rounded-lg border border-slate-200 bg-white p-3 font-mono text-xs leading-relaxed text-slate-700">
                            {selectedResume.content}
                          </pre>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white py-12 text-sm text-slate-500">
          <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
          <span>Loading candidate profiles...</span>
        </div>
      ) : candidates.length === 0 ? (
        <EmptyState
          icon={Briefcase}
          title="No candidates added yet"
          description="Add a candidate profile with verified skills, work authorization, and a PDF/DOCX resume to run job matching and ATS resume customization."
        />
      ) : (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
            <h2 className="text-sm font-semibold text-slate-800">
              Candidate Directory ({candidates.length})
            </h2>
          </div>
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
              <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-5 py-3">Candidate</th>
                  <th className="px-5 py-3">Location &amp; Auth</th>
                  <th className="px-5 py-3">Skills &amp; Roles</th>
                  <th className="px-5 py-3">Availability</th>
                  <th className="px-5 py-3">Resume</th>
                  <th className="px-5 py-3">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {candidates.map((cand) => (
                  <tr key={cand.id} className="hover:bg-slate-50/70">
                    <td className="px-5 py-3.5">
                      <div className="font-medium text-slate-900">
                        {cand.name}
                      </div>
                      <div className="font-mono text-xs text-slate-500">
                        {cand.email}
                      </div>
                    </td>
                    <td className="px-5 py-3.5 text-xs text-slate-600">
                      <div>{cand.location || 'Not specified'}</div>
                      <div className="text-slate-500">
                        {cand.workAuthorization || 'Auth not listed'}
                      </div>
                    </td>
                    <td className="px-5 py-3.5">
                      <div className="flex flex-wrap gap-1">
                        {(cand.skills || []).slice(0, 4).map((skill) => (
                          <StatusBadge key={skill} variant="info">
                            {skill}
                          </StatusBadge>
                        ))}
                      </div>
                      {cand.targetRoles?.length > 0 && (
                        <div className="mt-1 text-xs text-slate-500">
                          {cand.targetRoles.join(', ')}
                        </div>
                      )}
                    </td>
                    <td className="px-5 py-3.5 text-xs text-slate-600">
                      <div>{cand.availability || 'Not specified'}</div>
                      {cand.experience && (
                        <div className="text-slate-500">{cand.experience}</div>
                      )}
                    </td>
                    <td className="px-5 py-3.5 text-xs">
                      {cand.resume ? (
                        <a
                          href={candidateService.getResumeUrl(cand.id)}
                          className="inline-flex items-center gap-1 font-medium text-sky-600 hover:text-sky-700"
                        >
                          <FileText className="h-3.5 w-3.5" />
                          <span className="max-w-[120px] truncate">
                            {cand.resume.originalName}
                          </span>
                        </a>
                      ) : (
                        <span className="text-slate-400">None</span>
                      )}
                    </td>
                    <td className="px-5 py-3.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleFindMatchingJobs(cand)}
                          disabled={matchingId === cand.id}
                          className="inline-flex items-center gap-1 rounded-lg bg-navy-900 px-2.5 py-1 text-xs font-medium text-white hover:bg-navy-800 disabled:opacity-60"
                        >
                          {matchingId === cand.id ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Sparkles className="h-3 w-3" />
                          )}
                          <span>Find Matching Jobs</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => loadWorkspaceForCandidate(cand)}
                          className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100"
                          title="View Candidate"
                          aria-label={`View ${cand.name}`}
                        >
                          <Eye className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleStartEdit(cand)}
                          className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100"
                          title="Edit Candidate"
                          aria-label={`Edit ${cand.name}`}
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(cand)}
                          className="rounded-lg border border-rose-200 bg-rose-50 p-1.5 text-rose-600 hover:bg-rose-100"
                          title="Delete Candidate"
                          aria-label={`Delete ${cand.name}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  )
}
