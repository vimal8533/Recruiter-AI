import { useContext } from 'react'
import { LinkedInAuthContext } from './linkedinAuthContext'

export function useLinkedInAuth() {
  return useContext(LinkedInAuthContext)
}
