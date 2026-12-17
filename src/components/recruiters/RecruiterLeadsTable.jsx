import React from 'react'
import {
  getRecruiterClassificationBadge,
  getRecruiterOutreachBadge,
} from '../../utils/recruiterDisplay'
import StatusBadge from '../ui/StatusBadge'

export default function RecruiterLeadsTable({ recruiters, showDemo }) {
  return (
    <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
      <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
        <h2 className="text-sm font-semibold text-slate-800">
          Recruiter Leads ({recruiters.length})
        </h2>
        {showDemo && <StatusBadge variant="demo">Demo Data</StatusBadge>}
      </div>
      <div className="overflow-x-auto">
        <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
          <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wider text-slate-500">
            <tr>
              <th className="px-5 py-3">Recruiter</th>
              <th className="px-5 py-3">Role</th>
              <th className="px-5 py-3">Agency</th>
              <th className="px-5 py-3">Location</th>
              <th className="px-5 py-3">Email</th>
              <th className="px-5 py-3">Classification</th>
              <th className="px-5 py-3">Outreach</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 bg-white">
            {recruiters.map((lead) => {
              const classificationBadge = getRecruiterClassificationBadge(lead)
              const outreachBadge = getRecruiterOutreachBadge(lead)

              return (
                <tr key={lead.id} className="hover:bg-slate-50/70">
                  <td className="px-5 py-3.5 font-medium text-slate-900">
                    {lead.name}
                  </td>
                  <td className="px-5 py-3.5 text-slate-600">{lead.role}</td>
                  <td className="px-5 py-3.5 text-slate-600">
                    {lead.company}
                  </td>
                  <td className="px-5 py-3.5 text-slate-600">
                    {lead.location}
                  </td>
                  <td className="px-5 py-3.5 font-mono text-xs text-slate-500">
                    <div>{lead.email}</div>
                    {lead.emailDeliverable === false && (
                      <span className="mt-1 inline-block font-sans text-[11px] font-medium text-amber-700">
                        Non-Deliverable
                      </span>
                    )}
                  </td>
                  <td className="px-5 py-3.5">
                    <StatusBadge variant={classificationBadge.variant}>
                      {classificationBadge.label}
                    </StatusBadge>
                  </td>
                  <td className="px-5 py-3.5">
                    <StatusBadge variant={outreachBadge.variant}>
                      {outreachBadge.label}
                    </StatusBadge>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}
