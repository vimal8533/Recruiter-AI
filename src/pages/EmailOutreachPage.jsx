import {
  Ban,
  Check,
  CheckCircle2,
  Copy,
  Edit3,
  Loader2,
  Mail,
  Paperclip,
  RefreshCw,
  Save,
  Send,
  Sparkles,
  Trash2,
  XCircle,
} from 'lucide-react'
import React, { useCallback, useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import DemoBanner from '../components/ui/DemoBanner'
import ErrorAlert from '../components/ui/ErrorAlert'
import PageHeader from '../components/ui/PageHeader'
import StatusBadge from '../components/ui/StatusBadge'
import { DEMO_EMAIL_DRAFTS } from '../data/demoData'
import { candidateService, outreachService, postService } from '../services/api'
import { useAiProgress } from '../utils/useAiProgress'

export default function EmailOutreachPage() {
  const [searchParams] = useSearchParams()
  const initialCandidateParam = searchParams.get('candidateId') || ''
  const initialPostParam = searchParams.get('jobPostId') || ''
  const initialResumeParam = searchParams.get('resumeId') || ''

  const [eligibleRecruiters, setEligibleRecruiters] = useState([])
  const [blockedLeads, setBlockedLeads] = useState([])
  const [livePosts, setLivePosts] = useState([])
  const [candidates, setCandidates] = useState([])
  const [candidateResumes, setCandidateResumes] = useState([])
  const [savedDrafts, setSavedDrafts] = useState([])
  const [followUps, setFollowUps] = useState([])
  const [gmailStatus, setGmailStatus] = useState({
    configured: false,
    verified: false,
    sendingEnabled: false,
  })

  const [selectedRecruiterId, setSelectedRecruiterId] = useState('')
  const [selectedPostId, setSelectedPostId] = useState(initialPostParam)
  const [selectedCandidateId, setSelectedCandidateId] = useState(
    initialCandidateParam,
  )
  const [selectedCustomResumeId, setSelectedCustomResumeId] =
    useState(initialResumeParam)
  const [attachmentType, setAttachmentType] = useState(
    initialResumeParam ? 'customized_resume' : 'none',
  )
  const [candidateNote, setCandidateNote] = useState('')
  const [ccEmails, setCcEmails] = useState('')
  const [bccEmails, setBccEmails] = useState('')
  const [historyFilter, setHistoryFilter] = useState('all')

  const [activeDraftId, setActiveDraftId] = useState(null)
  const [subject, setSubject] = useState('')
  const [body, setBody] = useState('')
  const [aiMeta, setAiMeta] = useState({ aiGenerated: false, aiModel: null })
  const [isEditing, setIsEditing] = useState(true)
  const [showSendPreview, setShowSendPreview] = useState(false)

  const [loading, setLoading] = useState(true)
  const [generating, setGenerating] = useState(false)
  const [saving, setSaving] = useState(false)
  const [sendingEmail, setSendingEmail] = useState(false)
  const [syncingReplies, setSyncingReplies] = useState(false)
  const [generatingFollowUpId, setGeneratingFollowUpId] = useState(null)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState('')
  const [actionError, setActionError] = useState('')
  const [successMessage, setSuccessMessage] = useState('')
  const [reloadTick, setReloadTick] = useState(0)

  const triggerReload = useCallback(() => {
    setLoading(true)
    setError('')
    setReloadTick((tick) => tick + 1)
  }, [])

  useEffect(() => {
    let active = true

    Promise.all([
      outreachService.getStatus(),
      postService.list({ includeSample: 'false' }),
      candidateService.list(),
      outreachService.listDrafts(),
      outreachService.listFollowUps(),
    ])
      .then(([statusRes, postsRes, candidatesRes, draftsRes, followUpsRes]) => {
        if (!active) return
        setError('')
        const eligible = statusRes.eligibleRecruiters || []
        const blocked = (statusRes.blockedRecruiters || []).filter(
          (lead) => !lead.isSample,
        )
        const posts = (postsRes.posts || []).filter(
          (post) => !post.isSample && !post.isTestData,
        )
        const candidateList = candidatesRes.candidates || []
        const gStatus = statusRes.gmailStatus || {
          configured: false,
          verified: false,
          sendingEnabled: Boolean(statusRes.sendingEnabled),
        }

        setGmailStatus(gStatus)
        setCcEmails((prev) => prev || gStatus.defaultCc || '')
        setBccEmails((prev) => prev || gStatus.defaultBcc || '')
        setEligibleRecruiters(eligible)
        setBlockedLeads(blocked)
        setLivePosts(posts)
        setCandidates(candidateList)
        setSavedDrafts(draftsRes.drafts || [])
        setFollowUps(followUpsRes.followUps || [])

        const defaultPost =
          initialPostParam && posts.some((p) => String(p.id) === String(initialPostParam))
            ? posts.find((p) => String(p.id) === String(initialPostParam))
            : posts[0] || null

        setSelectedPostId((prev) =>
          prev && posts.some((p) => String(p.id) === String(prev))
            ? prev
            : defaultPost
              ? String(defaultPost.id)
              : '',
        )
        setSelectedRecruiterId((prev) => {
          if (prev && eligible.some((r) => String(r.id) === String(prev))) {
            return prev
          }
          if (defaultPost?.recruiterEmail) {
            const matchedLead = eligible.find(
              (r) =>
                r.email.toLowerCase() ===
                defaultPost.recruiterEmail.toLowerCase(),
            )
            if (matchedLead) return String(matchedLead.id)
          }
          return eligible[0] ? String(eligible[0].id) : ''
        })
        setSelectedCandidateId((prev) =>
          prev && candidateList.some((c) => String(c.id) === String(prev))
            ? prev
            : '',
        )
      })
      .catch((err) => {
        if (!active) return
        setError(err.message || 'Failed to load email outreach workspace.')
      })
      .finally(() => {
        if (active) setLoading(false)
      })

    return () => {
      active = false
    }
  }, [reloadTick, initialPostParam])

  useEffect(() => {
    if (!selectedCandidateId) return undefined
    let active = true

    candidateService
      .listResumes(Number(selectedCandidateId))
      .then((res) => {
        if (!active) return
        const list = res.resumes || []
        setCandidateResumes(list)
        setSelectedCustomResumeId((prev) => {
          const valid = prev && list.some((r) => String(r.id) === String(prev))
          if (!valid && prev) {
            setAttachmentType((cur) =>
              cur === 'customized_resume' ? 'none' : cur,
            )
          }
          return valid ? prev : ''
        })
      })
      .catch(() => {
        if (active) setCandidateResumes([])
      })

    return () => {
      active = false
    }
  }, [selectedCandidateId])

  const handleGenerate = async (regenerate = false) => {
    setActionError('')
    setSuccessMessage('')

    if (!selectedRecruiterId || !selectedPostId) {
      setActionError(
        'Select both an eligible recruiter and a live job post before generating an AI draft.',
      )
      return
    }

    if (!selectedCandidateId && !candidateNote.trim()) {
      setActionError(
        'Select a candidate profile or provide verified candidate context before generating a submission email.',
      )
      return
    }

    if (associationMismatch) {
      setActionError(
        'Selected recruiter email does not match the job post recruiter. Select the matching recruiter or post.',
      )
      return
    }

    setGenerating(true)
    try {
      const effectiveAttachmentType = selectedCandidateId
        ? selectedCustomResumeId
          ? 'customized_resume'
          : attachmentType
        : 'none'
      const data = await outreachService.generateDraft({
        recruiterId: Number(selectedRecruiterId),
        jobPostId: Number(selectedPostId),
        candidateId: selectedCandidateId
          ? Number(selectedCandidateId)
          : undefined,
        customizedResumeId:
          selectedCandidateId && selectedCustomResumeId
            ? Number(selectedCustomResumeId)
            : undefined,
        attachmentType: effectiveAttachmentType,
        candidateNote: candidateNote.trim(),
        regenerate,
      })

      setActiveDraftId(null)
      setSubject(data.draft.subject)
      setBody(data.draft.body)
      setAiMeta({
        aiGenerated: true,
        aiModel: data.draft.aiModel,
      })
      setIsEditing(false)
      setSuccessMessage(
        regenerate
          ? 'Regenerated AI email draft. Review and edit before saving.'
          : 'Generated AI email draft. Review and edit before saving.',
      )
    } catch (err) {
      setActionError(err.message || 'Failed to generate AI email draft.')
    } finally {
      setGenerating(false)
    }
  }

  const handleSaveDraft = async () => {
    setActionError('')
    setSuccessMessage('')

    if (!subject.trim() || !body.trim()) {
      setActionError('Both subject and email body are required to save a draft.')
      return
    }

    if (!activeDraftId && (!selectedRecruiterId || !selectedPostId)) {
      setActionError('Select an eligible recruiter and associated job post.')
      return
    }

    setSaving(true)
    try {
      if (activeDraftId) {
        const res = await outreachService.updateDraft(activeDraftId, {
          subject: subject.trim(),
          body: body.trim(),
        })
        setSuccessMessage(
          `Updated pending draft "${res.draft.subject}" (manual review required).`,
        )
      } else {
        const effectiveAttachmentType = selectedCandidateId
          ? selectedCustomResumeId
            ? 'customized_resume'
            : attachmentType
          : 'none'
        const res = await outreachService.saveDraft({
          recruiterId: Number(selectedRecruiterId),
          jobPostId: Number(selectedPostId),
          candidateId: selectedCandidateId
            ? Number(selectedCandidateId)
            : undefined,
          customizedResumeId:
            selectedCandidateId && selectedCustomResumeId
              ? Number(selectedCustomResumeId)
              : undefined,
          attachmentType: effectiveAttachmentType,
          candidateNote: candidateNote.trim(),
          subject: subject.trim(),
          body: body.trim(),
          aiGenerated: aiMeta.aiGenerated,
          aiModel: aiMeta.aiModel,
        })
        setActiveDraftId(res.draft.id)
        setSuccessMessage(
          res.draft.duplicatePrevented
            ? `Matching draft "${res.draft.subject}" already exists in Pending Drafts (duplicate skipped).`
            : `Saved pending draft "${res.draft.subject}". Dashboard Pending Emails updated.`,
        )
      }
      setIsEditing(false)
      triggerReload()
    } catch (err) {
      setActionError(err.message || 'Failed to save email draft.')
    } finally {
      setSaving(false)
    }
  }

  const handleCopy = async () => {
    if (!subject.trim() && !body.trim()) return
    const textToCopy = `Subject: ${subject.trim()}\n\n${body.trim()}`
    try {
      await navigator.clipboard.writeText(textToCopy)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      setActionError('Unable to access clipboard in this browser context.')
    }
  }

  const handleLoadDraft = (draft) => {
    setActionError('')
    setSuccessMessage('')
    setActiveDraftId(draft.id)
    if (draft.recruiterId) setSelectedRecruiterId(String(draft.recruiterId))
    if (draft.jobPostId) setSelectedPostId(String(draft.jobPostId))
    setSelectedCandidateId(draft.candidateId ? String(draft.candidateId) : '')
    setSelectedCustomResumeId(
      draft.customizedResumeId ? String(draft.customizedResumeId) : '',
    )
    setAttachmentType(
      draft.attachmentType ||
        (draft.customizedResumeId ? 'customized_resume' : 'none'),
    )
    setSubject(draft.subject)
    setBody(draft.body)
    setAiMeta({
      aiGenerated: draft.aiGenerated,
      aiModel: draft.aiModel,
    })
    setIsEditing(false)
  }

  const handleApproveDraft = async (draftId) => {
    setActionError('')
    setSuccessMessage('')
    try {
      const res = await outreachService.approveDraft(draftId)
      setSuccessMessage(
        `Draft "${res.draft.subject}" marked Approved for manual use. Automated sending remains disabled.`,
      )
      triggerReload()
    } catch (err) {
      setActionError(err.message || 'Failed to approve draft.')
    }
  }

  const handleRejectDraft = async (draftId) => {
    setActionError('')
    setSuccessMessage('')
    try {
      const res = await outreachService.rejectDraft(draftId)
      setSuccessMessage(
        `Draft "${res.draft.subject}" rejected during manual review and removed from Pending Emails.`,
      )
      triggerReload()
    } catch (err) {
      setActionError(err.message || 'Failed to reject draft.')
    }
  }

  const handleDeleteDraft = async (draftId) => {
    setActionError('')
    setSuccessMessage('')
    try {
      await outreachService.deleteDraft(draftId)
      if (activeDraftId === draftId) {
        setActiveDraftId(null)
      }
      setSuccessMessage('Draft deleted from outreach queue.')
      triggerReload()
    } catch (err) {
      setActionError(err.message || 'Failed to delete draft.')
    }
  }

  const handleOpenSendPreview = () => {
    setActionError('')
    setSuccessMessage('')
    if (!subject.trim() || !body.trim()) {
      setActionError('Subject and email body are required before sending.')
      return
    }
    if (!activeDraftId && (!selectedRecruiterId || !selectedPostId)) {
      setActionError('Select an eligible recruiter and associated job post.')
      return
    }
    if (associationMismatch) {
      setActionError(
        'Selected recruiter email does not match the job post recruiter.',
      )
      return
    }
    setShowSendPreview(true)
  }

  const handleConfirmSendEmail = async () => {
    setActionError('')
    setSuccessMessage('')
    setSendingEmail(true)
    try {
      const effectiveAttachmentType = selectedCandidateId
        ? selectedCustomResumeId
          ? 'customized_resume'
          : attachmentType
        : 'none'

      const payload = {
        subject: subject.trim(),
        body: body.trim(),
        cc: ccEmails.trim(),
        bcc: bccEmails.trim(),
        customizedResumeId:
          selectedCandidateId && selectedCustomResumeId
            ? Number(selectedCustomResumeId)
            : undefined,
        approved: true,
      }

      const res = activeDraftId
        ? await outreachService.sendDraft(activeDraftId, payload)
        : await outreachService.sendDirect({
            ...payload,
            recruiterId: Number(selectedRecruiterId),
            jobPostId: Number(selectedPostId),
            candidateId: selectedCandidateId
              ? Number(selectedCandidateId)
              : undefined,
            attachmentType: effectiveAttachmentType,
            candidateNote: candidateNote.trim(),
          })

      setShowSendPreview(false)
      setActiveDraftId(res.draft.id)
      setSuccessMessage(
        `Email sent cleanly to ${res.draft.recipientEmail} (Message-ID: ${res.draft.messageId || 'recorded'}).`,
      )
      triggerReload()
    } catch (err) {
      setActionError(err.message || 'Failed to send outreach email.')
    } finally {
      setSendingEmail(false)
    }
  }

  const handleSyncReplies = async () => {
    setActionError('')
    setSuccessMessage('')
    setSyncingReplies(true)
    try {
      const res = await outreachService.syncReplies()
      setSuccessMessage(
        `Inbox synced (${res.checkedMessages} message(s) checked, ${res.newRepliesCount} new reply/replies matched).`,
      )
      triggerReload()
    } catch (err) {
      setActionError(err.message || 'Failed to sync Gmail inbox replies.')
    } finally {
      setSyncingReplies(false)
    }
  }

  const handleGenerateFollowUp = async (parentId) => {
    setActionError('')
    setSuccessMessage('')
    setGeneratingFollowUpId(parentId)
    try {
      const res = await outreachService.generateFollowUp(parentId)
      setSuccessMessage(
        `Follow-up draft "${res.draft.subject}" created in Pending queue (requires approval before sending).`,
      )
      handleLoadDraft(res.draft)
      triggerReload()
    } catch (err) {
      setActionError(err.message || 'Failed to generate follow-up draft.')
    } finally {
      setGeneratingFollowUpId(null)
    }
  }

  const aiProgressText = useAiProgress(
    generating,
    'Generating personalized outreach draft with Gemini AI...',
  )
  const pendingCount = savedDrafts.filter(
    (d) => d.status === 'pending' && d.reviewStatus !== 'rejected',
  ).length
  const sentCount = savedDrafts.filter((d) =>
    ['sent', 'replied', 'followed_up'].includes(d.status),
  ).length
  const repliedCount = savedDrafts.filter((d) => d.status === 'replied').length
  const filteredHistoryDrafts =
    historyFilter === 'all'
      ? savedDrafts
      : savedDrafts.filter((d) => d.status === historyFilter)
  const selectedCandidate =
    candidates.find((c) => String(c.id) === String(selectedCandidateId)) || null
  const selectedRecruiter =
    eligibleRecruiters.find((r) => String(r.id) === String(selectedRecruiterId)) ||
    null
  const selectedPost =
    livePosts.find((p) => String(p.id) === String(selectedPostId)) || null
  const associationMismatch = Boolean(
    selectedRecruiter &&
      selectedPost?.recruiterEmail &&
      selectedPost.recruiterEmail.toLowerCase() !==
        selectedRecruiter.email.toLowerCase(),
  )
  const attachmentSelectValue =
    attachmentType === 'original_resume'
      ? 'original_resume'
      : selectedCustomResumeId
        ? `custom:${selectedCustomResumeId}`
        : 'none'

  return (
    <div className="space-y-6">
      <PageHeader
        title="Email Outreach"
        description="Generate personalized C2C outreach drafts with Gemini AI, verify details, and send via Gmail after explicit approval."
        badge={
          <div className="flex flex-wrap gap-2">
            <StatusBadge variant={sentCount > 0 ? 'success' : 'neutral'}>
              Emails Sent: {sentCount}
            </StatusBadge>
            <StatusBadge variant={pendingCount > 0 ? 'info' : 'neutral'}>
              Pending Emails: {pendingCount}
            </StatusBadge>
            <StatusBadge variant={repliedCount > 0 ? 'success' : 'neutral'}>
              Replied: {repliedCount}
            </StatusBadge>
          </div>
        }
        actions={
          <button
            type="button"
            onClick={handleSyncReplies}
            disabled={syncingReplies || (!gmailStatus.configured && !gmailStatus.verified)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {syncingReplies ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
            )}
            <span>Sync Replies</span>
          </button>
        }
      />

      <DemoBanner
        message={
          gmailStatus.sendingEnabled
            ? 'Gmail is connected and verified. Every email still requires explicit user approval before sending. Test Data, sample leads, and reserved domains remain blocked.'
            : 'Live email sending is disabled until Gmail is connected in Settings. Test Data, sample leads, and reserved domains are blocked.'
        }
      />

      <ErrorAlert message={error} onRetry={triggerReload} />
      {actionError && <ErrorAlert message={actionError} />}

      {aiProgressText && (
        <div className="flex items-center gap-2 rounded-xl border border-sky-200 bg-sky-50 px-4 py-2.5 text-xs text-sky-800">
          <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
          <span>{aiProgressText}</span>
        </div>
      )}

      {successMessage && (
        <div className="flex items-center gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
          <span>{successMessage}</span>
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-50 text-sky-600">
                  <Sparkles className="h-4 w-4" aria-hidden="true" />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-slate-900">
                    AI Email Draft Composer
                  </h2>
                  <p className="text-xs text-slate-500">
                    Select an eligible recruiter and associated job post to
                    draft with Gemini AI.
                  </p>
                </div>
              </div>
              <StatusBadge
                variant={gmailStatus.sendingEnabled ? 'success' : 'warning'}
              >
                {gmailStatus.sendingEnabled
                  ? 'Gmail Verified (Approval Required)'
                  : 'Gmail Not Connected'}
              </StatusBadge>
            </div>

            {loading ? (
              <div className="flex items-center gap-2 py-8 text-sm text-slate-500">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Loading eligible recruiters and job posts...</span>
              </div>
            ) : (
              <div className="mt-5 space-y-4">
                {(eligibleRecruiters.length === 0 || livePosts.length === 0) && (
                  <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-3.5 text-xs text-amber-900">
                    {eligibleRecruiters.length === 0 ? (
                      <p>
                        No eligible deliverable recruiters available yet (Test
                        Data and reserved domains are blocked).{' '}
                        <Link
                          to="/recruiter-leads"
                          className="font-semibold underline"
                        >
                          Add a live recruiter lead
                        </Link>
                        .
                      </p>
                    ) : null}
                    {livePosts.length === 0 ? (
                      <p className="mt-1">
                        No live imported job posts available yet.{' '}
                        <Link
                          to="/find-posts"
                          className="font-semibold underline"
                        >
                          Import a job post
                        </Link>
                        .
                      </p>
                    ) : null}
                  </div>
                )}

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <div>
                    <label
                      htmlFor="outreach-recruiter"
                      className="block text-xs font-medium text-slate-600"
                    >
                      Eligible Recruiter
                    </label>
                    <select
                      id="outreach-recruiter"
                      value={selectedRecruiterId}
                      onChange={(e) => {
                        setSelectedRecruiterId(e.target.value)
                        setActiveDraftId(null)
                      }}
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-sky-500 focus:bg-white focus:outline-none"
                    >
                      {eligibleRecruiters.length === 0 ? (
                        <option value="">No eligible recruiters</option>
                      ) : (
                        eligibleRecruiters.map((lead) => (
                          <option key={lead.id} value={lead.id}>
                            {lead.name} — {lead.company} ({lead.email})
                          </option>
                        ))
                      )}
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="outreach-post"
                      className="block text-xs font-medium text-slate-600"
                    >
                      Associated Job Post
                    </label>
                    <select
                      id="outreach-post"
                      value={selectedPostId}
                      onChange={(e) => {
                        const nextPostId = e.target.value
                        setSelectedPostId(nextPostId)
                        setActiveDraftId(null)
                        const matchedPost = livePosts.find(
                          (p) => String(p.id) === String(nextPostId),
                        )
                        if (matchedPost?.recruiterEmail) {
                          const matchingLead = eligibleRecruiters.find(
                            (r) =>
                              r.email.toLowerCase() ===
                              matchedPost.recruiterEmail.toLowerCase(),
                          )
                          if (matchingLead) {
                            setSelectedRecruiterId(String(matchingLead.id))
                          }
                        }
                      }}
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-sky-500 focus:bg-white focus:outline-none"
                    >
                      {livePosts.length === 0 ? (
                        <option value="">No live job posts</option>
                      ) : (
                        livePosts.map((post) => (
                          <option key={post.id} value={post.id}>
                            {post.title} ({post.classification})
                          </option>
                        ))
                      )}
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="outreach-candidate"
                      className="block text-xs font-medium text-slate-600"
                    >
                      Candidate (Optional)
                    </label>
                    <select
                      id="outreach-candidate"
                      value={selectedCandidateId}
                      onChange={(e) => {
                        const nextId = e.target.value
                        setSelectedCandidateId(nextId)
                        setSelectedCustomResumeId('')
                        setAttachmentType('none')
                        if (!nextId) setCandidateResumes([])
                        setActiveDraftId(null)
                      }}
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-sky-500 focus:bg-white focus:outline-none"
                    >
                      <option value="">No candidate selected</option>
                      {candidates.map((cand) => (
                        <option key={cand.id} value={cand.id}>
                          {cand.name}
                          {cand.workAuthorization
                            ? ` (${cand.workAuthorization})`
                            : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {associationMismatch && (
                  <div className="rounded-lg border border-amber-200 bg-amber-50/80 px-3.5 py-2.5 text-xs text-amber-900">
                    Recruiter mismatch detected: job post &ldquo;
                    {selectedPost.title}&rdquo; lists{' '}
                    <span className="font-mono">{selectedPost.recruiterEmail}</span>
                    , while the selected recruiter is{' '}
                    <span className="font-mono">{selectedRecruiter.email}</span>.
                    Select the matching recruiter or post before generating outreach.
                  </div>
                )}

                {selectedCandidateId && (
                  <div>
                    <label
                      htmlFor="outreach-custom-resume"
                      className="flex items-center gap-1.5 text-xs font-medium text-slate-600"
                    >
                      <Paperclip className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                      <span>Resume Attachment Selection (For Manual Submittal)</span>
                    </label>
                    <select
                      id="outreach-custom-resume"
                      value={attachmentSelectValue}
                      onChange={(e) => {
                        const val = e.target.value
                        if (val === 'original_resume') {
                          setAttachmentType('original_resume')
                          setSelectedCustomResumeId('')
                        } else if (val.startsWith('custom:')) {
                          setAttachmentType('customized_resume')
                          setSelectedCustomResumeId(val.slice(7))
                        } else {
                          setAttachmentType('none')
                          setSelectedCustomResumeId('')
                        }
                        setActiveDraftId(null)
                      }}
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-sky-500 focus:bg-white focus:outline-none"
                    >
                      <option value="none">
                        No attachment — use candidate profile summary only
                      </option>
                      {selectedCandidate?.resume && (
                        <option value="original_resume">
                          Original Resume: {selectedCandidate.resume.originalName} (Preserved)
                        </option>
                      )}
                      {candidateResumes.map((resItem) => (
                        <option key={resItem.id} value={`custom:${resItem.id}`}>
                          Customized ATS Resume v{resItem.versionNumber}: {resItem.title}
                          {resItem.jobTitle ? ` (${resItem.jobTitle})` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div>
                  <label
                    htmlFor="candidate-note"
                    className="block text-xs font-medium text-slate-600"
                  >
                    Verified Candidate Context{' '}
                    {selectedCandidateId
                      ? '(Optional additional verified notes)'
                      : '(Required if no candidate selected — unprovided qualifications will never be fabricated)'}
                  </label>
                  <input
                    id="candidate-note"
                    type="text"
                    value={candidateNote}
                    onChange={(e) => setCandidateNote(e.target.value)}
                    maxLength={1000}
                    placeholder="e.g. Consultant available immediately with Java, Spring Boot, AWS (US Citizen)..."
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:bg-white focus:outline-none"
                  />
                  {!selectedCandidateId && !candidateNote.trim() && (
                    <p className="mt-1 text-[11px] text-amber-700">
                      Select a candidate profile above or enter verified candidate context to enable AI email generation.
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => handleGenerate(false)}
                    disabled={
                      generating ||
                      !selectedRecruiterId ||
                      !selectedPostId ||
                      associationMismatch ||
                      (!selectedCandidateId && !candidateNote.trim())
                    }
                    className="inline-flex items-center gap-2 rounded-lg bg-navy-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-navy-800 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {generating ? (
                      <Loader2
                        className="h-4 w-4 animate-spin"
                        aria-hidden="true"
                      />
                    ) : (
                      <Sparkles className="h-4 w-4" aria-hidden="true" />
                    )}
                    <span>Generate AI Email</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleGenerate(true)}
                    disabled={
                      generating ||
                      !selectedRecruiterId ||
                      !selectedPostId ||
                      (!subject && !body)
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <RefreshCw className="h-4 w-4" aria-hidden="true" />
                    <span>Regenerate</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setIsEditing((prev) => !prev)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Edit3 className="h-4 w-4" aria-hidden="true" />
                    <span>{isEditing ? 'Preview' : 'Edit'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleCopy}
                    disabled={!subject && !body}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {copied ? (
                      <Check
                        className="h-4 w-4 text-emerald-600"
                        aria-hidden="true"
                      />
                    ) : (
                      <Copy className="h-4 w-4" aria-hidden="true" />
                    )}
                    <span>{copied ? 'Copied' : 'Copy'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleSaveDraft}
                    disabled={saving || !subject.trim() || !body.trim()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-3.5 py-2 text-sm font-medium text-sky-700 hover:bg-sky-100 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {saving ? (
                      <Loader2
                        className="h-4 w-4 animate-spin"
                        aria-hidden="true"
                      />
                    ) : (
                      <Save className="h-4 w-4" aria-hidden="true" />
                    )}
                    <span>{activeDraftId ? 'Update Draft' : 'Save Draft'}</span>
                  </button>
                </div>

                <div>
                  <label
                    htmlFor="email-subject"
                    className="block text-xs font-medium text-slate-600"
                  >
                    Subject Line
                  </label>
                  <input
                    id="email-subject"
                    type="text"
                    value={subject}
                    readOnly={!isEditing}
                    onChange={(e) => setSubject(e.target.value)}
                    placeholder="Generated or edited email subject..."
                    className={`mt-1 w-full rounded-lg border px-3 py-2 text-sm text-slate-900 focus:outline-none ${
                      isEditing
                        ? 'border-slate-200 bg-white focus:border-sky-500'
                        : 'border-slate-200 bg-slate-50'
                    }`}
                  />
                </div>

                <div>
                  <label
                    htmlFor="email-body"
                    className="block text-xs font-medium text-slate-600"
                  >
                    Message Body
                  </label>
                  <textarea
                    id="email-body"
                    rows={8}
                    value={body}
                    readOnly={!isEditing}
                    onChange={(e) => setBody(e.target.value)}
                    placeholder="Click Generate AI Email to draft a personalized C2C outreach email..."
                    className={`mt-1 w-full rounded-lg border px-3 py-2 text-sm leading-relaxed text-slate-900 focus:outline-none ${
                      isEditing
                        ? 'border-slate-200 bg-white focus:border-sky-500'
                        : 'border-slate-200 bg-slate-50'
                    }`}
                  />
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="email-cc"
                      className="block text-xs font-medium text-slate-600"
                    >
                      CC (Optional, comma-separated)
                    </label>
                    <input
                      id="email-cc"
                      type="text"
                      value={ccEmails}
                      onChange={(e) => setCcEmails(e.target.value)}
                      placeholder="lead@yourcorp.com"
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:bg-white focus:outline-none"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="email-bcc"
                      className="block text-xs font-medium text-slate-600"
                    >
                      BCC (Optional, comma-separated)
                    </label>
                    <input
                      id="email-bcc"
                      type="text"
                      value={bccEmails}
                      onChange={(e) => setBccEmails(e.target.value)}
                      placeholder="archive@yourcorp.com"
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:bg-white focus:outline-none"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
                  <p className="text-xs text-slate-500">
                    {gmailStatus.sendingEnabled ? (
                      'Explicit user confirmation is required before Gmail dispatch.'
                    ) : (
                      <>
                        Connect Gmail in{' '}
                        <Link
                          to="/settings"
                          className="font-semibold text-sky-600 underline"
                        >
                          Settings
                        </Link>{' '}
                        to enable Approve &amp; Send Email.
                      </>
                    )}
                  </p>
                  <button
                    type="button"
                    onClick={handleOpenSendPreview}
                    disabled={
                      !gmailStatus.sendingEnabled ||
                      sendingEmail ||
                      !subject.trim() ||
                      !body.trim() ||
                      (!activeDraftId && (!selectedRecruiterId || !selectedPostId)) ||
                      associationMismatch
                    }
                    className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-emerald-800 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500"
                  >
                    {sendingEmail ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Send className="h-4 w-4" aria-hidden="true" />
                    )}
                    <span>Approve &amp; Send Email</span>
                  </button>
                </div>

                {showSendPreview && (
                  <div className="space-y-3 rounded-xl border border-emerald-300 bg-emerald-50/70 p-4 text-sm">
                    <div className="flex items-center justify-between">
                      <h3 className="font-semibold text-slate-900">
                        Confirm Manual Approval Before Sending
                      </h3>
                      <StatusBadge variant="info">
                        {gmailStatus.authMode === 'gmail_api_oauth'
                          ? 'Gmail API (HTTPS)'
                          : 'Gmail SMTP'}
                      </StatusBadge>
                    </div>
                    <dl className="space-y-1.5 text-xs text-slate-700">
                      <div>
                        <span className="font-semibold">Recipient: </span>
                        <span className="font-mono">
                          {selectedRecruiter
                            ? `${selectedRecruiter.name} <${selectedRecruiter.email}>`
                            : 'Selected Recruiter'}
                        </span>
                      </div>
                      {ccEmails.trim() && (
                        <div>
                          <span className="font-semibold">CC: </span>
                          <span className="font-mono">{ccEmails.trim()}</span>
                        </div>
                      )}
                      {bccEmails.trim() && (
                        <div>
                          <span className="font-semibold">BCC: </span>
                          <span className="font-mono">{bccEmails.trim()}</span>
                        </div>
                      )}
                      <div>
                        <span className="font-semibold">Subject: </span>
                        <span>{subject}</span>
                      </div>
                      <div>
                        <span className="font-semibold">Attachment: </span>
                        <span>
                          {attachmentType === 'original_resume' &&
                          selectedCandidate?.resume
                            ? `Original Resume (${selectedCandidate.resume.originalName})`
                            : selectedCustomResumeId
                              ? `Customized ATS Resume PDF (Version #${selectedCustomResumeId})`
                              : 'None'}
                        </span>
                      </div>
                      <div className="rounded-md border border-slate-200 bg-white p-2.5 whitespace-pre-line text-slate-800">
                        {body}
                      </div>
                    </dl>
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={handleConfirmSendEmail}
                        disabled={sendingEmail}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-800 disabled:opacity-60"
                      >
                        {sendingEmail && (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        )}
                        <span>Confirm &amp; Send Email</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowSendPreview(false)}
                        disabled={sendingEmail}
                        className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Draft Queue &amp; Email History
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Tracks Pending, Sent, Failed, Replied, and Followed Up outreach in SQLite (`email_outreach_logs`).
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {['all', 'pending', 'sent', 'replied', 'followed_up', 'failed'].map(
                  (tab) => (
                    <button
                      key={tab}
                      type="button"
                      onClick={() => setHistoryFilter(tab)}
                      className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium capitalize ${
                        historyFilter === tab
                          ? 'border-navy-900 bg-navy-900 text-white'
                          : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      {tab.replace('_', ' ')}
                    </button>
                  ),
                )}
              </div>
            </div>

            {filteredHistoryDrafts.length === 0 ? (
              <p className="mt-4 text-sm text-slate-500">
                No outreach emails match this status filter yet.
              </p>
            ) : (
              <div className="mt-4 space-y-3">
                {filteredHistoryDrafts.map((draft) => (
                  <div
                    key={draft.id}
                    className="rounded-lg border border-slate-200 bg-slate-50 p-4"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-900">
                          {draft.subject}
                        </p>
                        <p className="mt-0.5 text-xs text-slate-600">
                          To: {draft.recipientName} ({draft.recipientEmail})
                          {draft.jobTitle ? ` · Job #${draft.jobPostId} ${draft.jobTitle}` : ''}
                          {draft.candidateName
                            ? ` · Candidate: ${draft.candidateName}`
                            : ''}
                          {draft.attachmentName
                            ? ` · Attachment: ${draft.attachmentName}`
                            : draft.customizedResumeVersion
                              ? ` · Resume v${draft.customizedResumeVersion}`
                              : ''}
                        </p>
                        {(draft.sentAt || draft.messageId || draft.ccEmails) && (
                          <p className="mt-0.5 font-mono text-[11px] text-slate-500">
                            {draft.sentAt ? `Sent: ${draft.sentAt}` : ''}
                            {draft.messageId ? ` · MsgID: ${draft.messageId}` : ''}
                            {draft.ccEmails ? ` · CC: ${draft.ccEmails}` : ''}
                          </p>
                        )}
                        {draft.deliveryError && (
                          <p className="mt-1 text-xs text-rose-700">
                            Delivery error: {draft.deliveryError}
                          </p>
                        )}
                        {draft.repliedAt && (
                          <p className="mt-1 text-xs text-emerald-700">
                            Reply detected ({draft.repliedAt}): {draft.replySnippet}
                          </p>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {draft.aiGenerated && (
                          <StatusBadge variant="info">
                            AI ({draft.aiModel || 'Gemini'})
                          </StatusBadge>
                        )}
                        <StatusBadge
                          variant={
                            draft.status === 'sent' ||
                            draft.status === 'replied' ||
                            draft.status === 'followed_up'
                              ? 'success'
                              : draft.status === 'failed' ||
                                  draft.reviewStatus === 'rejected'
                                ? 'warning'
                                : draft.reviewStatus === 'approved'
                                  ? 'success'
                                  : 'info'
                          }
                        >
                          {draft.status === 'replied'
                            ? 'Replied'
                            : draft.status === 'followed_up'
                              ? 'Followed Up'
                              : draft.status === 'sent'
                                ? 'Sent'
                                : draft.status === 'failed'
                                  ? 'Failed'
                                  : draft.reviewStatus === 'approved'
                                    ? 'Approved (Manual)'
                                    : draft.reviewStatus === 'rejected'
                                      ? 'Rejected'
                                      : 'Pending Review'}
                        </StatusBadge>
                      </div>
                    </div>

                    <p className="mt-2 line-clamp-2 whitespace-pre-line text-xs text-slate-600">
                      {draft.body}
                    </p>

                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      {!['sent', 'replied', 'followed_up'].includes(draft.status) && (
                        <>
                          <button
                            type="button"
                            onClick={() => handleLoadDraft(draft)}
                            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                          >
                            Load in Editor
                          </button>
                          {draft.reviewStatus !== 'approved' && (
                            <button
                              type="button"
                              onClick={() => handleApproveDraft(draft.id)}
                              className="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-100"
                            >
                              Approve Draft
                            </button>
                          )}
                          {draft.reviewStatus !== 'rejected' && (
                            <button
                              type="button"
                              onClick={() => handleRejectDraft(draft.id)}
                              className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-800 hover:bg-amber-100"
                            >
                              <XCircle className="h-3 w-3" aria-hidden="true" />
                              <span>Reject</span>
                            </button>
                          )}
                        </>
                      )}
                      {!['sent', 'replied', 'followed_up'].includes(draft.status) && (
                        <button
                          type="button"
                          onClick={() => handleDeleteDraft(draft.id)}
                          className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-medium text-rose-700 hover:bg-rose-100"
                        >
                          <Trash2 className="h-3 w-3" aria-hidden="true" />
                          <span>Delete</span>
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Follow-Up Eligible Queue (7+ Days Without Reply)
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Sent emails with no reply after 7 days. Generates threaded drafts preserving In-Reply-To &amp; References.
                </p>
              </div>
              <StatusBadge variant={followUps.length > 0 ? 'info' : 'neutral'}>
                {followUps.length} Eligible
              </StatusBadge>
            </div>

            {followUps.length === 0 ? (
              <p className="mt-4 text-sm text-slate-500">
                No sent emails have reached the 7-day follow-up threshold yet.
              </p>
            ) : (
              <div className="mt-4 space-y-3">
                {followUps.map((item) => (
                  <div
                    key={item.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3.5"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900">
                        {item.subject}
                      </p>
                      <p className="text-xs text-slate-600">
                        {item.recipientName} ({item.recipientEmail}) · Sent{' '}
                        {item.daysSinceSent} day(s) ago
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleGenerateFollowUp(item.id)}
                      disabled={generatingFollowUpId === item.id}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-navy-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-navy-800 disabled:opacity-60"
                    >
                      {generatingFollowUpId === item.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="h-3.5 w-3.5" />
                      )}
                      <span>Generate Follow-Up</span>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="space-y-6">
          <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">
                Blocked Recipients
              </h2>
              <StatusBadge variant="warning">
                {blockedLeads.length} Blocked
              </StatusBadge>
            </div>
            <p className="mt-1 text-xs text-slate-500">
              Test Data and non-deliverable reserved-domain contacts excluded
              from outreach:
            </p>

            {blockedLeads.length === 0 ? (
              <p className="mt-4 text-xs text-slate-500">
                No non-sample blocked recipients recorded.
              </p>
            ) : (
              <div className="mt-4 space-y-3">
                {blockedLeads.map((lead) => (
                  <div
                    key={lead.id}
                    className="rounded-lg border border-amber-200 bg-amber-50/70 p-3.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-medium text-slate-900">
                        {lead.name}
                      </span>
                      <StatusBadge variant="warning">
                        <Ban className="h-3 w-3" aria-hidden="true" />
                        <span>{lead.isTestData ? 'Test Data' : 'Blocked'}</span>
                      </StatusBadge>
                    </div>
                    <p className="mt-1 truncate font-mono text-xs text-slate-600">
                      {lead.email}
                    </p>
                    <p className="mt-1 text-[11px] text-amber-800">
                      {lead.outreachBlockReason}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">
                Sample Draft Queue
              </h2>
              <StatusBadge variant="demo">Demo Data</StatusBadge>
            </div>
            <p className="mt-1 text-xs text-slate-500">
              Sample reference draft (excluded from Pending Emails count):
            </p>

            <div className="mt-4 space-y-3">
              {DEMO_EMAIL_DRAFTS.map((draft) => (
                <div
                  key={draft.id}
                  className="rounded-lg border border-slate-200 bg-slate-50 p-3.5"
                >
                  <div className="flex items-center gap-2 text-xs font-medium text-slate-500">
                    <Mail className="h-3.5 w-3.5" aria-hidden="true" />
                    <span className="truncate font-mono">{draft.recipient}</span>
                  </div>
                  <p className="mt-1.5 text-sm font-medium text-slate-900">
                    {draft.subject}
                  </p>
                  <div className="mt-2">
                    <StatusBadge variant="demo">{draft.status}</StatusBadge>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
