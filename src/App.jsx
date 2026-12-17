import React from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import DashboardLayout from './components/layout/DashboardLayout'
import LinkedInAuthProvider from './context/LinkedInAuthProvider'
import ActivityLogsPage from './pages/ActivityLogsPage'
import CandidatesPage from './pages/CandidatesPage'
import DashboardPage from './pages/DashboardPage'
import EmailOutreachPage from './pages/EmailOutreachPage'
import FindPostsPage from './pages/FindPostsPage'
import LinkedInConnectionPage from './pages/LinkedInConnectionPage'
import RecruiterLeadsPage from './pages/RecruiterLeadsPage'
import SettingsPage from './pages/SettingsPage'

export default function App() {
  return (
    <LinkedInAuthProvider>
      <BrowserRouter>
        <Routes>
          <Route element={<DashboardLayout />}>
            <Route index element={<DashboardPage />} />
            <Route path="linkedin" element={<LinkedInConnectionPage />} />
            <Route path="find-posts" element={<FindPostsPage />} />
            <Route path="recruiter-leads" element={<RecruiterLeadsPage />} />
            <Route path="candidates" element={<CandidatesPage />} />
            <Route path="email-outreach" element={<EmailOutreachPage />} />
            <Route path="activity-logs" element={<ActivityLogsPage />} />
            <Route path="settings" element={<SettingsPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </LinkedInAuthProvider>
  )
}
