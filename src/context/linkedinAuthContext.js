import { createContext } from 'react'

export const LinkedInAuthContext = createContext({
  connected: false,
  configured: false,
  scopes: ['openid', 'profile', 'email'],
  redirectUri: 'http://localhost:5000/api/auth/linkedin/callback',
  user: null,
  loading: true,
  error: '',
  refreshStatus: () => {},
  disconnect: async () => {},
})
