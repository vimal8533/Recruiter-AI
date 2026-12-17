import {
  Activity,
  Briefcase,
  FileSearch,
  LayoutDashboard,
  Link2,
  Mail,
  Settings,
  Users,
} from 'lucide-react'

export const NAV_ITEMS = [
  {
    label: 'Dashboard',
    path: '/',
    icon: LayoutDashboard,
    description: 'Overview of C2C job discovery and outreach metrics.',
  },
  {
    label: 'LinkedIn Connection',
    path: '/linkedin',
    icon: Link2,
    description: 'Manage authorized LinkedIn OAuth integration status.',
  },
  {
    label: 'Find Posts',
    path: '/find-posts',
    icon: FileSearch,
    description: 'Search criteria and discovery queue for C2C contract posts.',
  },
  {
    label: 'Recruiter Leads',
    path: '/recruiter-leads',
    icon: Users,
    description: 'Verified recruiter contacts and staffing agency leads.',
  },
  {
    label: 'Candidates',
    path: '/candidates',
    icon: Briefcase,
    description: 'Manage bench and active candidate profiles and resumes.',
  },
  {
    label: 'Email Outreach',
    path: '/email-outreach',
    icon: Mail,
    description: 'Outreach templates, draft queue, and sending safeguards.',
  },
  {
    label: 'Activity Logs',
    path: '/activity-logs',
    icon: Activity,
    description: 'Audit trail of platform events and configuration updates.',
  },
  {
    label: 'Settings',
    path: '/settings',
    icon: Settings,
    description: 'Workspace profile, API preferences, and compliance controls.',
  },
]
