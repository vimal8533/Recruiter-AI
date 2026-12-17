import {
  Check,
  CheckCircle2,
  Link2,
  Loader2,
  Mail,
  Send,
  Settings,
  ShieldCheck,
  Unlink,
} from 'lucide-react'
import React, { useCallback, useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import ErrorAlert from '../components/ui/ErrorAlert'
import PageHeader from '../components/ui/PageHeader'
import StatusBadge from '../components/ui/StatusBadge'
import { googleAuthService, outreachService } from '../services/api'

export default function SettingsPage() {
  const [companyName, setCompanyName] = useState('My C2C Consulting LLC')
  const [senderName, setSenderName] = useState('Bench Sales / Consultant')
  const [savedNotice, setSavedNotice] = useState(false)

  const [searchParams, setSearchParams] = useSearchParams()
  const [gmailStatus, setGmailStatus] = useState(null)
  const [defaultCc, setDefaultCc] = useState('')
  const [defaultBcc, setDefaultBcc] = useState('')
  const [loadingGmail, setLoadingGmail] = useState(true)
  const [disconnectingGmail, setDisconnectingGmail] = useState(false)
  const [testingConn, setTestingConn] = useState(false)
  const [sendingTestEmail, setSendingTestEmail] = useState(false)
  const [savingGmailPrefs, setSavingGmailPrefs] = useState(false)
  const [gmailError, setGmailError] = useState(() =>
    searchParams.get('google_oauth') === 'error'
      ? searchParams.get('message') || 'Google Gmail OAuth authorization failed.'
      : '',
  )
  const [gmailNotice, setGmailNotice] = useState(() =>
    searchParams.get('google_oauth') === 'connected'
      ? 'Gmail API OAuth 2.0 connected securely over HTTPS. Manual approval remains required before sending emails.'
      : '',
  )

  const apiBaseUrl =
    import.meta.env.VITE_API_BASE_URL ||
    (import.meta.env.PROD ? '/api' : 'http://localhost:5000/api')

  const loadGmailStatus = useCallback(async () => {
    const res = await outreachService.getGmailStatus()
    const g = res.gmail || {}
    setGmailStatus(g)
    setDefaultCc(g.defaultCc || '')
    setDefaultBcc(g.defaultBcc || '')
    return g
  }, [])

  useEffect(() => {
    let active = true
    const hasOAuthParam = searchParams.has('google_oauth')

    outreachService
      .getGmailStatus()
      .then((res) => {
        if (!active) return
        const g = res.gmail || {}
        setGmailStatus(g)
        setDefaultCc(g.defaultCc || '')
        setDefaultBcc(g.defaultBcc || '')
        if (hasOAuthParam) {
          setSearchParams({}, { replace: true })
        }
      })
      .catch((err) => {
        if (!active) return
        setGmailError(err.message || 'Unable to load Gmail configuration.')
      })
      .finally(() => {
        if (active) setLoadingGmail(false)
      })
    return () => {
      active = false
    }
  }, [searchParams, setSearchParams])

  const handleSave = (event) => {
    event.preventDefault()
    setSavedNotice(true)
  }

  const handleSaveGmailPrefs = async (event) => {
    event.preventDefault()
    setGmailError('')
    setGmailNotice('')
    setSavingGmailPrefs(true)
    try {
      const res = await outreachService.updateGmailSettings({
        defaultCc,
        defaultBcc,
      })
      setGmailStatus(res.gmail)
      setDefaultCc(res.gmail.defaultCc || '')
      setDefaultBcc(res.gmail.defaultBcc || '')
      setGmailNotice('Saved default CC and BCC preferences.')
    } catch (err) {
      setGmailError(err.message || 'Failed to update CC/BCC preferences.')
    } finally {
      setSavingGmailPrefs(false)
    }
  }

  const handleTestConnection = async () => {
    setGmailError('')
    setGmailNotice('')
    setTestingConn(true)
    try {
      const res = await outreachService.testGmailConnection()
      setGmailStatus(res.gmail)
      setGmailNotice(
        res.gmail?.oauth?.connected
          ? `Gmail API OAuth HTTPS connection verified for ${res.gmail.ownerEmail}. Explicit manual-approval sending is ready.`
          : `Gmail SMTP connection verified for ${res.gmail.ownerEmail}. Explicit manual-approval sending is now ready.`,
      )
    } catch (err) {
      setGmailError(err.message || 'Gmail connection test failed.')
    } finally {
      setTestingConn(false)
    }
  }

  const handleConnectGmail = () => {
    setGmailError('')
    setGmailNotice('')
    window.location.assign(googleAuthService.getConnectUrl())
  }

  const handleDisconnectGmail = async () => {
    setGmailError('')
    setGmailNotice('')
    setDisconnectingGmail(true)
    try {
      await googleAuthService.disconnect()
      await loadGmailStatus()
      setGmailNotice('Disconnected Gmail API OAuth session and cleared stored tokens.')
    } catch (err) {
      setGmailError(err.message || 'Failed to disconnect Gmail OAuth.')
    } finally {
      setDisconnectingGmail(false)
    }
  }

  const handleSendTestEmail = async () => {
    setGmailError('')
    setGmailNotice('')
    setSendingTestEmail(true)
    try {
      const res = await outreachService.sendOwnerTestEmail()
      setGmailNotice(
        `Sent verification test email to account owner (${res.recipient}).`,
      )
    } catch (err) {
      setGmailError(err.message || 'Failed to send verification test email.')
    } finally {
      setSendingTestEmail(false)
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Settings"
        description="Configure local workspace preferences and review API / compliance defaults."
        badge={<StatusBadge variant="neutral">Local State Only</StatusBadge>}
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <form
          onSubmit={handleSave}
          className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs"
        >
          <div className="flex items-center gap-2.5">
            <Settings className="h-5 w-5 text-slate-600" aria-hidden="true" />
            <h2 className="text-base font-semibold text-slate-900">
              Consulting Profile
            </h2>
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Stored in local component state until backend settings APIs exist.
          </p>

          <div className="mt-4 space-y-4">
            <div>
              <label
                htmlFor="company-name"
                className="block text-xs font-medium text-slate-600"
              >
                Corp / Consulting Entity Name
              </label>
              <input
                id="company-name"
                type="text"
                value={companyName}
                onChange={(e) => {
                  setCompanyName(e.target.value)
                  setSavedNotice(false)
                }}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-sky-500 focus:bg-white focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="sender-name"
                className="block text-xs font-medium text-slate-600"
              >
                Default Outreach Sign-off
              </label>
              <input
                id="sender-name"
                type="text"
                value={senderName}
                onChange={(e) => {
                  setSenderName(e.target.value)
                  setSavedNotice(false)
                }}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-sky-500 focus:bg-white focus:outline-none"
              />
            </div>

            <div className="flex items-center gap-3 pt-1">
              <button
                type="submit"
                className="rounded-lg bg-navy-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-navy-800"
              >
                Save Preferences
              </button>
              {savedNotice && (
                <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  Saved in local session
                </span>
              )}
            </div>
          </div>
        </form>

        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
          <h2 className="text-base font-semibold text-slate-900">
            API &amp; Safeguard Configuration
          </h2>
          <p className="mt-1 text-xs text-slate-500">
            Read-only environment status for the frontend Axios client.
          </p>

          <dl className="mt-4 space-y-3 text-sm">
            <div className="flex flex-col justify-between gap-1 rounded-lg border border-slate-100 bg-slate-50 p-3 sm:flex-row sm:items-center">
              <dt className="font-medium text-slate-700">API Base URL</dt>
              <dd className="font-mono text-xs text-slate-600">{apiBaseUrl}</dd>
            </div>
            <div className="flex items-center justify-between rounded-lg border border-slate-100 bg-slate-50 p-3">
              <dt className="font-medium text-slate-700">
                Unauthorized LinkedIn Scraping
              </dt>
              <dd>
                <StatusBadge variant="warning">Disabled</StatusBadge>
              </dd>
            </div>
            <div className="flex items-center justify-between rounded-lg border border-slate-100 bg-slate-50 p-3">
              <dt className="font-medium text-slate-700">
                Gmail Outreach Delivery
              </dt>
              <dd>
                <StatusBadge
                  variant={gmailStatus?.verified ? 'success' : 'warning'}
                >
                  {loadingGmail
                    ? 'Checking...'
                    : gmailStatus?.oauth?.connected
                      ? 'Gmail API OAuth Connected'
                      : gmailStatus?.verified
                        ? 'Verified (Manual Approval)'
                        : 'Disabled (Not Connected)'}
                </StatusBadge>
              </dd>
            </div>
          </dl>
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <Mail className="h-5 w-5 text-sky-600" aria-hidden="true" />
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Gmail API OAuth 2.0 &amp; Delivery Integration
              </h2>
              <p className="text-xs text-slate-500">
                Uses Gmail REST API over HTTPS with encrypted OAuth tokens and
                explicit manual approval before sending.
              </p>
            </div>
          </div>
          <StatusBadge variant={gmailStatus?.verified ? 'success' : 'warning'}>
            {gmailStatus?.oauth?.connected
              ? 'Gmail API Connected'
              : gmailStatus?.verified
                ? 'Local SMTP Verified'
                : gmailStatus?.configured
                  ? 'Configured (Needs Authorization)'
                  : 'Not Configured'}
          </StatusBadge>
        </div>

        <ErrorAlert message={gmailError} />

        {gmailNotice && (
          <div className="mt-4 flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-800">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
            <span>{gmailNotice}</span>
          </div>
        )}

        <dl className="mt-4 grid grid-cols-1 gap-3 text-sm sm:grid-cols-3">
          <div className="rounded-lg border border-slate-100 bg-slate-50 p-3">
            <dt className="text-xs font-medium text-slate-500">Owner Account</dt>
            <dd className="mt-1 truncate font-mono text-xs text-slate-800">
              {gmailStatus?.ownerEmail ||
                gmailStatus?.oauth?.configuredOwnerEmail ||
                'Set GMAIL_USER in backend env'}
            </dd>
          </div>
          <div className="rounded-lg border border-slate-100 bg-slate-50 p-3">
            <dt className="text-xs font-medium text-slate-500">
              Delivery Transport
            </dt>
            <dd className="mt-1 font-mono text-xs text-slate-800">
              {gmailStatus?.authMode === 'gmail_api_oauth'
                ? 'Gmail REST API (HTTPS)'
                : gmailStatus
                  ? `${gmailStatus.smtpHost}:${gmailStatus.smtpPort}`
                  : 'Gmail REST API (HTTPS)'}
            </dd>
          </div>
          <div className="rounded-lg border border-slate-100 bg-slate-50 p-3">
            <dt className="text-xs font-medium text-slate-500">
              Authorized Scopes
            </dt>
            <dd className="mt-1 truncate font-mono text-xs text-slate-800">
              {gmailStatus?.oauth?.connected
                ? 'gmail.send, gmail.readonly'
                : 'Not authorized yet'}
            </dd>
          </div>
        </dl>

        <div className="mt-4 flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleConnectGmail}
            disabled={!gmailStatus?.oauth?.configured}
            className="inline-flex items-center gap-2 rounded-lg bg-navy-900 px-4 py-2 text-sm font-medium text-white hover:bg-navy-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Link2 className="h-4 w-4" aria-hidden="true" />
            <span>
              {gmailStatus?.oauth?.connected ? 'Reconnect Gmail' : 'Connect Gmail'}
            </span>
          </button>

          {gmailStatus?.oauth?.connected && (
            <button
              type="button"
              onClick={handleDisconnectGmail}
              disabled={disconnectingGmail}
              className="inline-flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-4 py-2 text-sm font-medium text-rose-700 hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {disconnectingGmail ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Unlink className="h-4 w-4" aria-hidden="true" />
              )}
              <span>Disconnect Gmail</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleTestConnection}
            disabled={
              testingConn ||
              (!gmailStatus?.oauth?.connected && !gmailStatus?.configured)
            }
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {testingConn ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            )}
            <span>Test Connection</span>
          </button>

          <button
            type="button"
            onClick={handleSendTestEmail}
            disabled={sendingTestEmail || !gmailStatus?.verified}
            className="inline-flex items-center gap-2 rounded-lg border border-sky-200 bg-sky-50 px-4 py-2 text-sm font-medium text-sky-700 hover:bg-sky-100 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {sendingTestEmail ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Send className="h-4 w-4" aria-hidden="true" />
            )}
            <span>Send Test Email</span>
          </button>
        </div>

        <form
          onSubmit={handleSaveGmailPrefs}
          className="mt-5 grid grid-cols-1 gap-4 border-t border-slate-100 pt-4 sm:grid-cols-2"
        >
          <div>
            <label
              htmlFor="gmail-default-cc"
              className="block text-xs font-medium text-slate-600"
            >
              Default CC Recipients (comma-separated, optional)
            </label>
            <input
              id="gmail-default-cc"
              type="text"
              value={defaultCc}
              onChange={(e) => setDefaultCc(e.target.value)}
              placeholder="manager@yourcorp.com"
              className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-sky-500 focus:bg-white focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="gmail-default-bcc"
              className="block text-xs font-medium text-slate-600"
            >
              Default BCC Recipients (comma-separated, optional)
            </label>
            <input
              id="gmail-default-bcc"
              type="text"
              value={defaultBcc}
              onChange={(e) => setDefaultBcc(e.target.value)}
              placeholder="archive@yourcorp.com"
              className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-sky-500 focus:bg-white focus:outline-none"
            />
          </div>

          <div className="sm:col-span-2">
            <button
              type="submit"
              disabled={savingGmailPrefs}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
            >
              {savingGmailPrefs && (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              )}
              <span>Save CC / BCC Defaults</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
