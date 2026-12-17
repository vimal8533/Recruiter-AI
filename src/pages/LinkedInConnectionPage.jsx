import {
  AlertTriangle,
  CheckCircle2,
  Link2,
  Loader2,
  LogOut,
  Mail,
  Shield,
  UserCheck,
} from 'lucide-react'
import React, { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import ErrorAlert from '../components/ui/ErrorAlert'
import PageHeader from '../components/ui/PageHeader'
import StatusBadge from '../components/ui/StatusBadge'
import { useLinkedInAuth } from '../context/useLinkedInAuth'
import { linkedinAuthService } from '../services/api'

export default function LinkedInConnectionPage() {
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const {
    connected,
    configured,
    scopes,
    redirectUri,
    user,
    loading,
    error,
    refreshStatus,
    disconnect,
  } = useLinkedInAuth()

  const [disconnecting, setDisconnecting] = useState(false)
  const [actionError, setActionError] = useState('')
  const [oauthNotice, setOauthNotice] = useState(() => {
    const oauthResult = searchParams.get('oauth')
    const message = searchParams.get('message')
    if (!oauthResult) return null
    if (oauthResult === 'connected') {
      return {
        type: 'success',
        text: 'LinkedIn OpenID Connect authentication succeeded.',
      }
    }
    if (oauthResult === 'cancelled') {
      return {
        type: 'warning',
        text: message || 'LinkedIn sign-in was cancelled.',
      }
    }
    return {
      type: 'error',
      text: message || 'LinkedIn OAuth authentication failed.',
    }
  })

  useEffect(() => {
    if (searchParams.has('oauth') || searchParams.has('message')) {
      refreshStatus()
      navigate('/linkedin', { replace: true })
    }
  }, [searchParams, refreshStatus, navigate])

  const handleConnect = () => {
    setActionError('')
    if (!configured) {
      setActionError(
        'LinkedIn OAuth credentials are not configured in the backend .env file yet.',
      )
      return
    }
    window.location.assign(linkedinAuthService.getLoginUrl())
  }

  const handleDisconnect = async () => {
    setActionError('')
    setDisconnecting(true)
    try {
      await disconnect()
      setOauthNotice({
        type: 'info',
        text: 'Disconnected LinkedIn session and cleared stored backend tokens.',
      })
    } catch (err) {
      setActionError(err.message || 'Failed to disconnect LinkedIn account.')
    } finally {
      setDisconnecting(false)
    }
  }

  const initials = (user?.name || 'LI')
    .split(' ')
    .map((part) => part[0])
    .filter(Boolean)
    .slice(0, 2)
    .join('')
    .toUpperCase()

  return (
    <div className="space-y-6">
      <PageHeader
        title="LinkedIn Connection"
        description="Configure an authorized LinkedIn OpenID Connect OAuth 2.0 integration."
        badge={
          <StatusBadge variant={connected ? 'success' : 'neutral'}>
            {loading
              ? 'Status: Checking...'
              : connected
                ? 'Status: Connected'
                : 'Status: Not Connected'}
          </StatusBadge>
        }
      />

      <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 text-sm text-amber-900">
        <div className="flex items-start gap-3">
          <AlertTriangle
            className="mt-0.5 h-5 w-5 shrink-0 text-amber-600"
            aria-hidden="true"
          />
          <div>
            <p className="font-semibold">Compliance &amp; Scraping Policy</p>
            <p className="mt-1 text-amber-800">
              Unauthorized LinkedIn scraping, session cookie harvesting, or automated
              headless browsing remains disabled. Only official OpenID Connect
              authentication (<span className="font-mono text-xs">openid</span>,{' '}
              <span className="font-mono text-xs">profile</span>,{' '}
              <span className="font-mono text-xs">email</span>) is enabled.
            </p>
          </div>
        </div>
      </div>

      {oauthNotice && oauthNotice.type === 'success' && (
        <div className="flex items-center gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
          <span>{oauthNotice.text}</span>
        </div>
      )}

      {oauthNotice && oauthNotice.type === 'warning' && (
        <div className="flex items-center gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
          <span>{oauthNotice.text}</span>
        </div>
      )}

      {oauthNotice && oauthNotice.type === 'info' && (
        <div className="flex items-center gap-2.5 rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-800">
          <UserCheck className="h-4 w-4 shrink-0 text-sky-600" />
          <span>{oauthNotice.text}</span>
        </div>
      )}

      <ErrorAlert
        message={
          actionError ||
          error ||
          (oauthNotice?.type === 'error' ? oauthNotice.text : '')
        }
        onRetry={refreshStatus}
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
          <div className="flex items-center gap-3">
            <div
              className={`flex h-11 w-11 items-center justify-center rounded-lg ${
                connected
                  ? 'bg-emerald-50 text-emerald-600'
                  : 'bg-slate-100 text-slate-700'
              }`}
            >
              <Link2 className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                OAuth Integration
              </h2>
              <p className="text-xs text-slate-500">
                LinkedIn OpenID Connect ({scopes.join(', ')})
              </p>
            </div>
          </div>

          {loading ? (
            <div className="flex items-center gap-2 py-8 text-sm text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              <span>Checking LinkedIn session status...</span>
            </div>
          ) : connected && user ? (
            <div className="mt-5 space-y-5">
              <div className="flex items-center gap-4 rounded-xl border border-slate-200 bg-slate-50 p-4">
                {user.picture ? (
                  <img
                    src={user.picture}
                    alt={user.name || 'LinkedIn profile'}
                    className="h-14 w-14 rounded-full border border-slate-200 object-cover"
                  />
                ) : (
                  <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-navy-900 text-sm font-semibold text-white">
                    {initials}
                  </div>
                )}

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="truncate text-base font-semibold text-slate-900">
                      {user.name}
                    </p>
                    <StatusBadge variant="success">Connected</StatusBadge>
                  </div>
                  <p className="mt-1 flex items-center gap-1.5 truncate text-sm text-slate-600">
                    <Mail className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                    <span>{user.email || 'Email not provided'}</span>
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {scopes.map((scope) => (
                  <StatusBadge key={scope} variant="info">
                    {scope}
                  </StatusBadge>
                ))}
              </div>

              <button
                type="button"
                onClick={handleDisconnect}
                disabled={disconnecting}
                className="inline-flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-4 py-2 text-sm font-medium text-rose-700 transition-colors hover:bg-rose-100 disabled:opacity-60"
              >
                {disconnecting ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <LogOut className="h-4 w-4" aria-hidden="true" />
                )}
                <span>Disconnect LinkedIn</span>
              </button>
            </div>
          ) : (
            <div className="mt-4 space-y-4">
              <p className="text-sm text-slate-600">
                No LinkedIn account is currently linked to this workspace. Sign in
                with LinkedIn OpenID Connect to verify your profile and store your
                session securely on the backend.
              </p>

              <div className="rounded-lg border border-slate-100 bg-slate-50 p-3 text-xs text-slate-600">
                <p>
                  <span className="font-semibold text-slate-800">
                    Backend OAuth Config:
                  </span>{' '}
                  {configured ? 'Configured' : 'Missing client credentials in .env'}
                </p>
                <p className="mt-1 font-mono text-[11px] text-slate-500">
                  Callback: {redirectUri}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={handleConnect}
                  className="inline-flex items-center gap-2 rounded-lg bg-navy-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-navy-800"
                >
                  <Link2 className="h-4 w-4" aria-hidden="true" />
                  <span>Connect with LinkedIn</span>
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600">
              <Shield className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Security &amp; Safeguards
              </h2>
              <p className="text-xs text-slate-500">
                Active OAuth 2.0 protection controls
              </p>
            </div>
          </div>

          <ul className="mt-4 space-y-2.5 text-sm text-slate-600">
            <li className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
              <span>Cryptographic OAuth state validation (CSRF protection)</span>
            </li>
            <li className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
              <span>Access tokens and secrets kept strictly on the backend</span>
            </li>
            <li className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
              <span>Signed HTTP-only session cookie stored in SQLite</span>
            </li>
            <li className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
              <span>Live scraping and email sending remain disabled</span>
            </li>
          </ul>
        </div>
      </div>
    </div>
  )
}
