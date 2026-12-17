import React, { useCallback, useEffect, useState } from 'react'
import { linkedinAuthService } from '../services/api'
import { LinkedInAuthContext } from './linkedinAuthContext'

export default function LinkedInAuthProvider({ children }) {
  const [statusState, setStatusState] = useState({
    connected: false,
    configured: false,
    scopes: ['openid', 'profile', 'email'],
    redirectUri: 'http://localhost:5000/api/auth/linkedin/callback',
    user: null,
  })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [reloadTick, setReloadTick] = useState(0)

  const refreshStatus = useCallback(() => {
    setLoading(true)
    setError('')
    setReloadTick((tick) => tick + 1)
  }, [])

  const disconnect = useCallback(async () => {
    setError('')
    await linkedinAuthService.disconnect()
    setStatusState((prev) => ({
      ...prev,
      connected: false,
      user: null,
    }))
  }, [])

  useEffect(() => {
    let active = true

    linkedinAuthService
      .getStatus()
      .then((data) => {
        if (!active) return
        setError('')
        setStatusState({
          connected: Boolean(data.connected),
          configured: Boolean(data.configured),
          scopes: data.scopes || ['openid', 'profile', 'email'],
          redirectUri:
            data.redirectUri ||
            'http://localhost:5000/api/auth/linkedin/callback',
          user: data.user || null,
        })
      })
      .catch((err) => {
        if (!active) return
        setError(
          err.message || 'Unable to verify LinkedIn connection status.',
        )
      })
      .finally(() => {
        if (active) setLoading(false)
      })

    return () => {
      active = false
    }
  }, [reloadTick])

  return (
    <LinkedInAuthContext.Provider
      value={{
        ...statusState,
        loading,
        error,
        refreshStatus,
        disconnect,
      }}
    >
      {children}
    </LinkedInAuthContext.Provider>
  )
}
