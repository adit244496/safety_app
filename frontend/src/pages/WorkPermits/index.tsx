import { useState, useMemo } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { FileCheck2, Plus, Search, X, ChevronRight, Inbox } from 'lucide-react'
import { usePageTitle } from '../../store/pageTitleContext'
import { useAuth } from '../../store/authStore'
import api from '../../lib/api'
import { fmtDate } from '../../lib/utils'
import { MultiSelectFilter, type MSOption } from '../../components/MultiSelectFilter'
import { useFacets } from '../../lib/facets'
import { PERMIT_STATUS_META } from '../../lib/permitConfig'

const STATUS_OPTIONS: MSOption[] = [
  'Draft', 'Pending Approval', 'Approved', 'Declined', 'Closure Requested', 'Closed', 'Cancelled',
].map(s => ({ value: s, label: s }))

export function PermitStatusBadge({ status }: { status?: string | null }) {
  const m = PERMIT_STATUS_META[status || 'Draft'] || PERMIT_STATUS_META.Draft
  return (
    <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium whitespace-nowrap" style={{ background: m.bg, color: m.color }}>
      {status || 'Draft'}
    </span>
  )
}

export default function WorkPermits() {
  usePageTitle('Work Permits', 'Construction Hazardous Work Permits')
  const navigate = useNavigate()
  const { user } = useAuth()
  const isContractor = user?.role === 'Contractor'
  const canCreate = ['Contractor', 'PSO', 'SuperAdmin'].includes(user?.role || '')
  const isApprover = ['PIC', 'PSO', 'EIC'].includes(user?.role || '')

  // Initial filters can come from the URL (e.g. clicking a Work Permits card on the dashboard).
  const [searchParams] = useSearchParams()
  const [statusFilter, setStatusFilter] = useState<(string | number)[]>(() => searchParams.getAll('status'))
  const [projectIds, setProjectIds] = useState<(string | number)[]>(() => searchParams.getAll('project_id').map(Number))
  const [issuedOn, setIssuedOn] = useState(() => searchParams.get('issued_on') || '')
  const [issuedFrom, setIssuedFrom] = useState(() => searchParams.get('issued_from') || '')
  const [issuedTo, setIssuedTo] = useState(() => searchParams.get('issued_to') || '')
  const [eicIds, setEicIds] = useState<(string | number)[]>([])
  const [psoIds, setPsoIds] = useState<(string | number)[]>([])
  const [picIds, setPicIds] = useState<(string | number)[]>([])
  const [contractorIds, setContractorIds] = useState<(string | number)[]>(() => searchParams.getAll('contractor_user_id').map(Number))
  const [receiverIds, setReceiverIds] = useState<(string | number)[]>([])
  const [hazardCats, setHazardCats] = useState<(string | number)[]>([])
  const [areas, setAreas] = useState<(string | number)[]>(() => searchParams.getAll('area'))
  const [floors, setFloors] = useState<(string | number)[]>([])
  const [scope, setScope] = useState<'' | 'mine' | 'to_approve'>('')
  const [search, setSearch] = useState('')

  const STABLE = { staleTime: 300_000 }
  const { data: projects } = useQuery({ queryKey: ['projects'], queryFn: () => api.get('/projects/').then(r => r.data), ...STABLE })
  const { data: eicUsers } = useQuery({ queryKey: ['permit-eic'], queryFn: () => api.get('/work-permits/approvers', { params: { role: 'EIC' } }).then(r => r.data), ...STABLE })
  const { data: psoUsers } = useQuery({ queryKey: ['permit-pso'], queryFn: () => api.get('/work-permits/approvers', { params: { role: 'PSO' } }).then(r => r.data), ...STABLE })
  const { data: picUsers } = useQuery({ queryKey: ['permit-pic'], queryFn: () => api.get('/work-permits/approvers', { params: { role: 'PIC' } }).then(r => r.data), ...STABLE })
  const { data: contractorUsers } = useQuery({ queryKey: ['contractors'], queryFn: () => api.get('/users/contractors').then(r => r.data), ...STABLE })
  const { data: permitUsers } = useQuery({ queryKey: ['permit-users-all'], queryFn: () => api.get('/work-permits/users').then(r => r.data), ...STABLE })
  const { data: workTypes } = useQuery({ queryKey: ['permit-config'], queryFn: () => api.get('/work-permits/config').then(r => r.data), ...STABLE })
  const { data: allBuildings } = useQuery({ queryKey: ['all-buildings'], queryFn: () => api.get('/admin/buildings').then(r => r.data), ...STABLE })
  const { data: allFloors } = useQuery({ queryKey: ['all-floors'], queryFn: () => api.get('/admin/floors').then(r => r.data), ...STABLE })

  const projectOptions: MSOption[] = useMemo(() => (projects || []).map((p: any) => ({ value: p.id, label: p.name })), [projects])
  const userOpts = (arr: any[]): MSOption[] => (arr || []).map((u: any) => ({ value: u.id, label: u.name }))
  const eicOptions = useMemo(() => userOpts(eicUsers), [eicUsers])
  const psoOptions = useMemo(() => userOpts(psoUsers), [psoUsers])
  const picOptions = useMemo(() => userOpts(picUsers), [picUsers])
  const contractorOptions = useMemo(() => {
    const seen = new Set<number>()
    return (contractorUsers || []).filter((c: any) => !seen.has(c.id) && seen.add(c.id)).map((c: any) => ({ value: c.id, label: c.company ? `${c.name} (${c.company})` : c.name }))
  }, [contractorUsers])
  const receiverOptions = useMemo(() => userOpts(permitUsers), [permitUsers])
  const hazardOptions: MSOption[] = useMemo(() => (workTypes || []).map((w: any) => ({ value: w.code, label: w.name })), [workTypes])
  // Area / Floor cascade on selected project(s)
  const selProjIds = projectIds.map(Number)
  const scopedBuildings = useMemo(() => (allBuildings || []).filter((b: any) => !selProjIds.length || selProjIds.includes(b.project_id)), [allBuildings, projectIds])
  const areaOptions: MSOption[] = useMemo(() => {
    const seen = new Set<string>()
    return scopedBuildings.filter((b: any) => b.name && !seen.has(b.name) && seen.add(b.name)).map((b: any) => ({ value: b.name, label: b.name }))
  }, [scopedBuildings])
  const floorOptions: MSOption[] = useMemo(() => {
    const bids = new Set(scopedBuildings.map((b: any) => b.id))
    const seen = new Set<string>()
    return (allFloors || []).filter((f: any) => bids.has(f.building_id) && f.name && !seen.has(f.name) && seen.add(f.name)).map((f: any) => ({ value: f.name, label: f.name }))
  }, [allFloors, scopedBuildings])

  const params = {
    status: statusFilter, project_id: projectIds, scope: scope || undefined, search: search || undefined,
    eic_user_id: eicIds, pso_user_id: psoIds, pic_user_id: picIds, contractor_user_id: contractorIds,
    receiver_user_id: receiverIds, hazard_category: hazardCats, area: areas, floor: floors,
    issued_on: issuedOn || undefined,
    issued_from: issuedFrom || undefined, issued_to: issuedTo || undefined,
  }
  // Cascading filters: each dropdown lists only values present in permits matching
  // the other selected filters.
  const facet = useFacets('/work-permits/facets', params)
  const { data: permits, isLoading } = useQuery({
    queryKey: ['work-permits', params],
    queryFn: () => api.get('/work-permits/', { params }).then(r => r.data),
  })
  const list: any[] = permits || []

  const hasFilters = statusFilter.length || projectIds.length || scope || search || issuedOn || issuedFrom || issuedTo || eicIds.length || psoIds.length || picIds.length || contractorIds.length || receiverIds.length || hazardCats.length || areas.length || floors.length
  const clearFilters = () => {
    setStatusFilter([]); setProjectIds([]); setScope(''); setSearch(''); setIssuedOn(''); setIssuedFrom(''); setIssuedTo('')
    setEicIds([]); setPsoIds([]); setPicIds([]); setContractorIds([]); setReceiverIds([]); setHazardCats([]); setAreas([]); setFloors([])
  }

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-indigo-100 flex items-center justify-center"><FileCheck2 className="w-5 h-5 text-indigo-600" /></div>
          <div>
            <h1 className="text-xl font-bold text-gray-900">Work Permits</h1>
            <p className="text-xs text-gray-400">Submit, approve and close Construction Hazardous Work Permits</p>
          </div>
        </div>
        {canCreate && (
          <button onClick={() => navigate('/work-permits/new')} className="btn-primary btn-sm"><Plus className="w-3.5 h-3.5" /> New Permit</button>
        )}
      </div>

      {/* Scope tabs (approvers/contractors) */}
      {(isApprover || canCreate) && user?.role !== 'SuperAdmin' && (
        <div className="inline-flex rounded-xl bg-gray-100 p-1">
          <button onClick={() => setScope('')} className={`px-4 py-1.5 rounded-lg text-sm font-medium transition-colors ${scope === '' ? 'bg-white shadow-sm text-indigo-600' : 'text-gray-500 hover:text-gray-700'}`}>All</button>
          {canCreate && <button onClick={() => setScope('mine')} className={`px-4 py-1.5 rounded-lg text-sm font-medium transition-colors ${scope === 'mine' ? 'bg-white shadow-sm text-indigo-600' : 'text-gray-500 hover:text-gray-700'}`}>My Permits</button>}
          {isApprover && <button onClick={() => setScope('to_approve')} className={`px-4 py-1.5 rounded-lg text-sm font-medium transition-colors ${scope === 'to_approve' ? 'bg-white shadow-sm text-indigo-600' : 'text-gray-500 hover:text-gray-700'}`}>To Approve</button>}
        </div>
      )}

      {/* Filters */}
      <div className="card p-3">
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-[180px]">
            <label className="label">Status</label>
            <MultiSelectFilter size="sm" options={facet.narrow('status', STATUS_OPTIONS)} value={statusFilter} prune={facet.ready} onChange={setStatusFilter} placeholder="All statuses" />
          </div>
          <div className="min-w-[150px]">
            <label className="label">Project</label>
            <MultiSelectFilter size="sm" options={facet.narrow('project_id', projectOptions)} value={projectIds} prune={facet.ready} onChange={v => { setProjectIds(v); setAreas([]); setFloors([]) }} placeholder="All projects" />
          </div>
          <div className="min-w-[130px]">
            <label className="label">Area</label>
            <MultiSelectFilter size="sm" options={facet.narrow('area', areaOptions)} value={areas} prune={facet.ready} onChange={setAreas} placeholder="All areas" />
          </div>
          <div className="min-w-[130px]">
            <label className="label">Floor</label>
            <MultiSelectFilter size="sm" options={facet.narrow('floor', floorOptions)} value={floors} prune={facet.ready} onChange={setFloors} placeholder="All floors" />
          </div>
          <div className="min-w-[140px]">
            <label className="label">Contractor</label>
            <MultiSelectFilter size="sm" options={facet.narrow('contractor_user_id', contractorOptions)} value={contractorIds} prune={facet.ready} onChange={setContractorIds} placeholder="All contractors" />
          </div>
          <div className="min-w-[140px]">
            <label className="label">Receiver</label>
            <MultiSelectFilter size="sm" options={facet.narrow('receiver_user_id', receiverOptions)} value={receiverIds} prune={facet.ready} onChange={setReceiverIds} placeholder="All receivers" />
          </div>
          <div className="min-w-[130px]">
            <label className="label">EIC</label>
            <MultiSelectFilter size="sm" options={facet.narrow('eic_user_id', eicOptions)} value={eicIds} prune={facet.ready} onChange={setEicIds} placeholder="All EIC" />
          </div>
          <div className="min-w-[130px]">
            <label className="label">PSO</label>
            <MultiSelectFilter size="sm" options={facet.narrow('pso_user_id', psoOptions)} value={psoIds} prune={facet.ready} onChange={setPsoIds} placeholder="All PSO" />
          </div>
          <div className="min-w-[130px]">
            <label className="label">PIC</label>
            <MultiSelectFilter size="sm" options={facet.narrow('pic_user_id', picOptions)} value={picIds} prune={facet.ready} onChange={setPicIds} placeholder="All PIC" />
          </div>
          <div className="min-w-[160px]">
            <label className="label">Hazardous Work Type</label>
            <MultiSelectFilter size="sm" options={facet.narrow('hazard_category', hazardOptions)} value={hazardCats} prune={facet.ready} onChange={setHazardCats} placeholder="All work types" />
          </div>
          <div className="flex-1 min-w-[180px]">
            <label className="label">Search</label>
            <div className="relative">
              <Search className="w-4 h-4 text-gray-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input className="input !py-1.5 text-sm pl-8" placeholder="Permit no, location, receiver…" value={search} onChange={e => setSearch(e.target.value)} />
            </div>
          </div>
          {(issuedFrom || issuedTo) && (
            <span className="inline-flex items-center gap-1.5 self-end mb-1 px-2.5 py-1 rounded-full bg-teal-50 text-teal-700 text-xs font-medium">
              Issued {issuedFrom ? `from ${fmtDate(issuedFrom)}` : ''}{issuedFrom && issuedTo ? ' ' : ''}{issuedTo ? `to ${fmtDate(issuedTo)}` : ''}
              <button onClick={() => { setIssuedFrom(''); setIssuedTo('') }} className="text-teal-500 hover:text-teal-700" title="Remove"><X className="w-3 h-3" /></button>
            </span>
          )}
          {issuedOn && (
            <span className="inline-flex items-center gap-1.5 self-end mb-1 px-2.5 py-1 rounded-full bg-teal-50 text-teal-700 text-xs font-medium">
              Issued on {fmtDate(issuedOn)}
              <button onClick={() => setIssuedOn('')} className="text-teal-500 hover:text-teal-700" title="Remove"><X className="w-3 h-3" /></button>
            </span>
          )}
          {hasFilters ? <button onClick={clearFilters} className="btn-ghost btn-sm text-gray-500"><X className="w-3.5 h-3.5" /> Clear</button> : null}
        </div>
      </div>

      {/* List */}
      <div className="card overflow-hidden">
        {isLoading ? (
          <div className="p-10 text-center text-gray-400">Loading…</div>
        ) : list.length === 0 ? (
          <div className="p-10 text-center">
            <Inbox className="w-10 h-10 text-gray-300 mx-auto mb-2" />
            <p className="text-gray-500 font-medium">No permits found</p>
            <p className="text-sm text-gray-400 mt-0.5">{hasFilters ? 'Try adjusting the filters.' : isContractor ? 'Create your first work permit.' : 'Permits will appear here.'}</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-gray-500 text-xs uppercase tracking-wide">
                <tr>
                  <th className="text-left px-4 py-3 font-semibold">Permit No</th>
                  <th className="text-left px-4 py-3 font-semibold">Project</th>
                  <th className="text-left px-4 py-3 font-semibold">Work / Location</th>
                  <th className="text-left px-4 py-3 font-semibold">Approvers</th>
                  <th className="text-left px-4 py-3 font-semibold">Status</th>
                  <th className="text-left px-4 py-3 font-semibold">Created</th>
                  <th className="text-left px-4 py-3 font-semibold">Name of Contractor</th>
                  <th className="w-8"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {list.map(p => (
                  <tr key={p.id} className="hover:bg-gray-50/60 cursor-pointer" onClick={() => navigate(`/work-permits/${p.id}`)}>
                    <td className="px-4 py-3 font-mono text-xs font-semibold text-indigo-600 whitespace-nowrap">{p.permit_no}</td>
                    <td className="px-4 py-3 text-gray-600">{p.project_name || '—'}</td>
                    <td className="px-4 py-3">
                      <p className="text-gray-800 line-clamp-1">{p.work_description || p.work_location || '—'}</p>
                      {p.work_location && p.work_description && <p className="text-xs text-gray-400">{p.work_location}</p>}
                    </td>
                    <td className="px-4 py-3 text-gray-500 text-xs">
                      {[p.pic_user?.name && `PIC: ${p.pic_user.name}`, p.pso_user?.name && `PSO: ${p.pso_user.name}`, p.eic_user?.name && `EIC: ${p.eic_user.name}`].filter(Boolean).join(' · ') || '—'}
                    </td>
                    <td className="px-4 py-3"><PermitStatusBadge status={p.status} /></td>
                    <td className="px-4 py-3 text-gray-500 whitespace-nowrap">{fmtDate(p.created_at)}</td>
                    <td className="px-4 py-3 text-gray-600 min-w-[140px]">{p.contractor_name || '—'}</td>
                    <td className="px-4 py-3 text-gray-300"><ChevronRight className="w-4 h-4" /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
