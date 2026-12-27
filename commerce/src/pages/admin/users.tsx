import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Copy, LayoutGrid, Link2, List, MoreHorizontal, Search, ShieldCheck, Trash2, UserCheck, UserX } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from '@/lib/toast'
import { Field } from '@/components/common/field'
import { FormDialog } from '@/components/common/form-dialog'
import { PageHeader } from '@/components/common/page-header'
import { EmptyState, ErrorState, LoadingState } from '@/components/common/states'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useAuth } from '@/features/auth/auth-context'
import { useUrlState } from '@/hooks/use-url-state'
import { formatDateTime, initials, timeAgo, titleCase } from '@/lib/format'
import { cn } from '@/lib/utils'
import { listDepartments, listEmployees } from '@/services/hr'
import {
  createStaffUser, deleteStaff, listPermissions, listRoles, listStaffUsers, type RoleRow, setRolePermission, setStaffActive, setStaffRole, type StaffUser,
} from '@/services/users'

export default function UsersPage() {
  const [state, update] = useUrlState({ tab: 'staff' })
  return (
    <div className="space-y-4">
      <PageHeader title="Users & roles" description="Who works in your business and what each role can see and do. The database checks every request." />
      <Tabs value={state.tab} onValueChange={(v) => update({ tab: v })}>
        <TabsList><TabsTrigger value="staff">Staff</TabsTrigger><TabsTrigger value="roles">Roles & permissions</TabsTrigger></TabsList>
        <TabsContent value="staff"><StaffList /></TabsContent>
        <TabsContent value="roles"><PermissionMatrix /></TabsContent>
      </Tabs>
    </div>
  )
}

/*
 * The team like a share dialog (12 Dec 2026, from the owner's reference picture): one row to invite someone (their
 * e-mail and a role, then Invite), the people who have access as a list (picture, name and e-mail, their role to change
 * in place, ⋯ for deactivate, reactivate or delete), and the staff sign-in link to copy at the foot. Filters, the grid
 * view and every action are the same as before.
 */
function StaffList() {
  const { user, access } = useAuth()
  const queryClient = useQueryClient()
  const staff = useQuery({ queryKey: ['staff-users'], queryFn: listStaffUsers })
  const roles = useQuery({ queryKey: ['roles'], queryFn: listRoles })
  const [inviting, setInviting] = useState(false)
  const [inviteEmail, setInviteEmail] = useState('')
  const [inviteRole, setInviteRole] = useState('ORDER_MANAGER')
  const [q, setQ] = useState('')
  const [role, setRole] = useState('all')
  const [dept, setDept] = useState('all')
  const [status, setStatus] = useState('all')
  const [grid, setGrid] = useState(false)
  const departments = useQuery({ queryKey: ['hr', 'departments'], queryFn: listDepartments })
  const employees = useQuery({ queryKey: ['hr', 'employees'], queryFn: listEmployees })
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['staff-users'] })
    void queryClient.invalidateQueries({ queryKey: ['staff-directory'] })
  }
  const changeRole = useMutation({
    mutationFn: ({ u, role }: { u: StaffUser; role: string }) => setStaffRole(u.id, role, u.is_active),
    onSuccess: () => { toast.success('Role updated'); refresh() },
  })
  const setActive = useMutation({
    mutationFn: ({ u, active }: { u: StaffUser; active: boolean }) => setStaffActive(u.id, active),
    onSuccess: (_, { active }) => { toast.success(active ? 'Access restored' : 'Access removed; they are signed out at their next request'); refresh() },
  })
  const remove = useMutation({
    mutationFn: (u: StaffUser) => deleteStaff(u.id),
    onSuccess: () => { toast.success('Staff member deleted'); refresh() },
    onError: (e) => toast.error((e as Error).message.replace(/^[A-Z_]+: /, '')),
  })
  // Only roles at or below the caller's own rank can be granted (the database enforces this too).
  const isOwner = access?.role === 'OWNER'
  const rankOf = (code: string | undefined) => roles.data?.find((r) => r.code === code)?.rank ?? 0
  const myRank = rankOf(access?.role)
  const assignable = (roles.data ?? []).filter((r) => isOwner || (r.rank <= myRank && r.code !== 'OWNER'))
  const manageable = (u: StaffUser) => u.id !== user?.id && (isOwner || (u.roles?.code !== 'OWNER' && rankOf(u.roles?.code) <= myRank))
  const inviteRoleOk = assignable.some((r) => r.code === inviteRole) ? inviteRole : assignable[0]?.code ?? inviteRole

  const all = staff.data ?? []
  const deptOf = (id: string) => departments.data?.find((d) => d.id === employees.data?.find((e) => e.profile_id === id)?.department_id)
  const shown = all.filter((u) => (!q || `${u.full_name} ${u.email}`.toLowerCase().includes(q.toLowerCase()))
    && (role === 'all' || u.roles?.code === role)
    && (dept === 'all' || deptOf(u.id)?.id === dept)
    && (status === 'all' || (status === 'active') === u.is_active))
  const active = all.filter((u) => u.is_active).length
  const signInLink = `${window.location.origin}/admin/login`
  const copyLink = () => void navigator.clipboard.writeText(signInLink).then(() => toast.success('Sign-in link copied'), () => toast.error('Could not copy. The link is ' + signInLink))

  const roleControl = (u: StaffUser) => {
    if (!manageable(u) || !u.roles) return <span className="px-2.5 text-[13px] text-muted-foreground">{u.roles?.name ?? 'No role'}</span>
    return (
      <Select value={u.roles.code} onValueChange={(next) => changeRole.mutate({ u, role: next })} disabled={changeRole.isPending || !u.is_active}>
        <SelectTrigger size="sm" className="w-auto min-w-0 gap-1 border-transparent bg-transparent text-[13px] shadow-none hover:bg-muted" aria-label={`Role for ${u.email}`}><SelectValue /></SelectTrigger>
        <SelectContent align="end">{assignable.map((r) => <SelectItem key={r.code} value={r.code}>{r.name}</SelectItem>)}</SelectContent>
      </Select>
    )
  }
  const actions = (u: StaffUser) => !manageable(u) ? <span className="size-8 shrink-0" /> : (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="icon" variant="ghost" className="size-8 shrink-0 text-muted-foreground" aria-label={`More for ${u.email}`}><MoreHorizontal /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {u.is_active ? (
          <DropdownMenuItem onSelect={() => confirm(`Remove ${u.email}'s access? You can restore it later.`) && setActive.mutate({ u, active: false })}><UserX /> Remove access</DropdownMenuItem>
        ) : (
          <>
            <DropdownMenuItem onSelect={() => setActive.mutate({ u, active: true })}><UserCheck /> Restore access</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" disabled={remove.isPending}
              onSelect={() => confirm(`Delete ${u.email}? They leave the staff list and cannot sign in. Orders and notes they made keep their name.`) && remove.mutate(u)}>
              <Trash2 /> Delete
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )

  return (
    <div className="overflow-hidden rounded-xl border bg-card">
      {/* Invite: their e-mail and a role; Invite asks for the name (and an optional password). */}
      <form className="flex flex-col gap-2 border-b border-separator p-4 sm:flex-row sm:items-center sm:px-5"
        onSubmit={(e) => { e.preventDefault(); setInviting(true) }}>
        <div className="flex min-w-0 flex-1 items-center rounded-lg border bg-background pr-1 focus-within:ring-2 focus-within:ring-ring/40">
          <Input type="email" value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} placeholder="Add people by e-mail" aria-label="E-mail of the person to invite"
            className="h-10 min-w-0 flex-1 border-0 bg-transparent shadow-none focus-visible:ring-0" />
          <Select value={inviteRoleOk} onValueChange={setInviteRole}>
            <SelectTrigger size="sm" className="w-auto gap-1 border-transparent bg-muted text-[13px] shadow-none" aria-label="Role to give"><SelectValue /></SelectTrigger>
            <SelectContent align="end">{assignable.map((r) => <SelectItem key={r.code} value={r.code}>{r.name}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <Button type="submit" className="h-10 sm:w-auto">Invite</Button>
      </form>

      {/* Who has access, with the filters. */}
      <div className="flex flex-wrap items-center gap-2 px-4 pt-4 sm:px-5">
        <p className="mr-auto text-[13px]">
          <span className="font-medium">People with access</span>
          <span className="ml-2 font-mono text-[12px] text-muted-foreground tabular-nums">{all.length} · {active} active{all.length - active ? ` · ${all.length - active} without access` : ''}</span>
        </p>
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          <div className="relative w-full sm:w-52">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" className="h-8 pl-8 text-[13px]" aria-label="Search staff" />
          </div>
          <Select value={role} onValueChange={setRole}>
            <SelectTrigger size="sm" className="w-auto text-[13px]" aria-label="Role"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="all">All roles</SelectItem>{(roles.data ?? []).map((r) => <SelectItem key={r.code} value={r.code}>{r.name}</SelectItem>)}</SelectContent>
          </Select>
          {Boolean(departments.data?.length) && (
            <Select value={dept} onValueChange={setDept}>
              <SelectTrigger size="sm" className="w-auto text-[13px]" aria-label="Department"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="all">All departments</SelectItem>{(departments.data ?? []).map((d) => <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>)}</SelectContent>
            </Select>
          )}
          <Select value={status} onValueChange={setStatus}>
            <SelectTrigger size="sm" className="w-auto text-[13px]" aria-label="Status"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="all">Everyone</SelectItem><SelectItem value="active">With access</SelectItem><SelectItem value="inactive">Without access</SelectItem></SelectContent>
          </Select>
          <div className="flex rounded-md border p-0.5">
            <button type="button" onClick={() => setGrid(false)} className={cn('rounded p-1', !grid ? 'bg-muted text-foreground' : 'text-muted-foreground')} aria-label="List view" aria-pressed={!grid}><List className="size-3.5" /></button>
            <button type="button" onClick={() => setGrid(true)} className={cn('rounded p-1', grid ? 'bg-muted text-foreground' : 'text-muted-foreground')} aria-label="Grid view" aria-pressed={grid}><LayoutGrid className="size-3.5" /></button>
          </div>
        </div>
      </div>

      {staff.isLoading ? <LoadingState /> : staff.error ? (
        <div className="p-5"><ErrorState error={staff.error} onRetry={() => staff.refetch()} /></div>
      ) : !shown.length ? (
        <EmptyState title={all.length ? 'Nobody matches' : 'No staff yet'} />
      ) : grid ? (
        <div className="grid gap-3 p-4 sm:grid-cols-2 sm:px-5 xl:grid-cols-3">
          {shown.map((u) => (
            <div key={u.id} className={cn('grid gap-2 rounded-lg border p-3.5', !u.is_active && 'opacity-60')}>
              <div className="flex items-center gap-3">
                <Avatar u={u} />
                <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{u.full_name || u.email}</p><p className="truncate text-xs text-muted-foreground">{u.email}</p></div>
                {actions(u)}
              </div>
              <p className="text-xs text-muted-foreground">{u.roles?.name ?? 'No role'}{deptOf(u.id) ? ` · ${deptOf(u.id)!.name}` : ''} · {u.is_active ? `signed in ${u.last_sign_in_at ? timeAgo(u.last_sign_in_at) : 'never'}` : 'no access'}</p>
            </div>
          ))}
        </div>
      ) : (
        <ul className="mt-2 px-2 pb-2 sm:px-3">
          {shown.map((u) => (
            <li key={u.id} className="flex items-center gap-3 rounded-lg px-2 py-2 hover:bg-muted/50">
              <Avatar u={u} dim={!u.is_active} />
              <div className={cn('min-w-0 flex-1', !u.is_active && 'opacity-60')}>
                <p className="truncate text-sm">
                  <span className="font-medium">{u.full_name || u.email}</span>
                  {u.id === user?.id && <span className="text-muted-foreground"> (you)</span>}
                </p>
                <p className="truncate text-xs text-muted-foreground" title={u.last_sign_in_at ? formatDateTime(u.last_sign_in_at) : undefined}>
                  {u.email}
                  <span className="max-sm:hidden"> · {u.is_active ? (u.last_sign_in_at ? `signed in ${timeAgo(u.last_sign_in_at)}` : 'never signed in') : 'no access'}{deptOf(u.id) ? ` · ${deptOf(u.id)!.name}` : ''}</span>
                </p>
              </div>
              {!u.is_active && <span className="shrink-0 rounded-[4px] bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">No access</span>}
              <div className="shrink-0">{roleControl(u)}</div>
              {actions(u)}
            </li>
          ))}
        </ul>
      )}

      {/* The staff sign-in link, to send to someone you invited. */}
      <div className="flex flex-col gap-2 border-t border-separator bg-muted/30 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5">
        <p className="flex min-w-0 items-center gap-2 text-[13px] text-muted-foreground">
          <Link2 className="size-4 shrink-0" />
          <span className="min-w-0">Staff sign in at <span className="font-mono text-[12px] text-foreground select-all">{signInLink.replace(/^https?:\/\//, '')}</span> with the e-mail you invited</span>
        </p>
        <Button size="sm" variant="outline" className="shrink-0" onClick={copyLink}><Copy /> Copy link</Button>
      </div>

      <InviteDialog open={inviting} onOpenChange={setInviting} roles={assignable} onDone={() => { setInviteEmail(''); refresh() }}
        initialEmail={inviteEmail} initialRole={inviteRoleOk} />
    </div>
  )
}

function Avatar({ u, dim }: { u: StaffUser; dim?: boolean }) {
  return (
    <span className={cn('flex size-9 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-medium text-muted-foreground', dim && 'opacity-60')} aria-hidden>
      {initials(u.full_name || u.email)}
    </span>
  )
}

function InviteDialog({ open, onOpenChange, roles, onDone, initialEmail = '', initialRole = 'ORDER_MANAGER' }: {
  open: boolean; onOpenChange: (o: boolean) => void; roles: RoleRow[]; onDone: () => void; initialEmail?: string; initialRole?: string
}) {
  const [email, setEmail] = useState(initialEmail)
  const [name, setName] = useState('')
  const [role, setRole] = useState(initialRole)
  const [password, setPassword] = useState('')
  // The invite row's e-mail and role come in each time the dialog opens.
  useEffect(() => {
    if (open) { setEmail(initialEmail); setRole(initialRole) }
  }, [open, initialEmail, initialRole])
  const valid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && name.trim().length >= 2 && (!password || password.length >= 10) && roles.some((r) => r.code === role)
  const create = useMutation({
    mutationFn: () => createStaffUser({ email: email.trim().toLowerCase(), full_name: name.trim(), role, password: password || undefined }),
    onSuccess: (res) => {
      toast.success(res.invited ? `Invitation sent to ${email}` : `${email} can now sign in`)
      setEmail(''); setName(''); setPassword('')
      onOpenChange(false)
      onDone()
    },
  })
  return (
    <FormDialog open={open} onOpenChange={onOpenChange} title="Invite to your team" submitLabel={password ? 'Create account' : 'Send invitation'}
      description="Without a password, they get an e-mail to set their own. An existing customer account with this e-mail becomes staff."
      busy={create.isPending} disabled={!valid} onSubmit={() => create.mutate()}>
      <Field label="E-mail" htmlFor="inv-email" required><Input id="inv-email" type="email" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
      <Field label="Full name" htmlFor="inv-name" required><Input id="inv-name" value={name} onChange={(e) => setName(e.target.value)} autoFocus /></Field>
      <Field label="Role">
        <Select value={role} onValueChange={setRole}>
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent>{roles.map((r) => <SelectItem key={r.code} value={r.code}>{r.name}</SelectItem>)}</SelectContent>
        </Select>
      </Field>
      <Field label="Temporary password" htmlFor="inv-pass" hint="Optional, at least 10 characters. Share it safely and ask them to change it."
        error={password && password.length < 10 ? 'At least 10 characters' : undefined}>
        <Input id="inv-pass" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
      </Field>
    </FormDialog>
  )
}

function PermissionMatrix() {
  const { access } = useAuth()
  const queryClient = useQueryClient()
  const roles = useQuery({ queryKey: ['roles'], queryFn: listRoles })
  const permissions = useQuery({ queryKey: ['permissions'], queryFn: listPermissions })
  const isOwner = access?.role === 'OWNER'
  const toggle = useMutation({
    mutationFn: ({ roleId, permissionId, granted }: { roleId: string; permissionId: string; granted: boolean }) => setRolePermission(roleId, permissionId, granted),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['roles'] })
      void queryClient.invalidateQueries({ queryKey: ['my-access'] })
    },
  })
  if (roles.isLoading || permissions.isLoading) return <LoadingState shape="table" />
  const roleList = roles.data ?? []
  const modules = [...new Set((permissions.data ?? []).map((p) => p.module))]

  return (
    <Card className="gap-3">
      <CardHeader>
        <CardTitle className="text-base">Permissions by role</CardTitle>
        <CardDescription>
          {isOwner ? 'Changes apply on each user’s next request.' : 'Only an owner can change role permissions.'} Owners always have every permission.
        </CardDescription>
      </CardHeader>
      <CardContent className="px-0">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[48rem] text-sm">
            <thead>
              <tr className="border-b text-xs text-muted-foreground">
                <th className="sticky left-0 bg-card py-2 pr-3 pl-6 text-left font-medium">Permission</th>
                {roleList.map((r) => <th key={r.id} className="px-2 py-2 text-center font-medium">{r.name}</th>)}
              </tr>
            </thead>
            <tbody>
              {modules.map((module) => (
                <ModuleRows key={module} module={module} roles={roleList} permissions={(permissions.data ?? []).filter((p) => p.module === module)}
                  editable={isOwner} busy={toggle.isPending} onToggle={(roleId, permissionId, granted) => toggle.mutate({ roleId, permissionId, granted })} />
              ))}
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  )
}

function ModuleRows({ module, roles, permissions, editable, busy, onToggle }: {
  module: string
  roles: RoleRow[]
  permissions: Array<{ id: string; code: string; name: string; description?: string | null }>
  editable: boolean
  busy: boolean
  onToggle: (roleId: string, permissionId: string, granted: boolean) => void
}) {
  return (
    <>
      <tr><td colSpan={roles.length + 1} className="bg-muted/40 py-1.5 pl-6 text-xs font-medium text-muted-foreground">{titleCase(module)}</td></tr>
      {permissions.map((p) => (
        <tr key={p.id} className="border-b last:border-0">
          <td className="sticky left-0 bg-card py-1.5 pr-3 pl-6">
            <p>{p.name}</p>
            <p className="font-mono text-xs text-muted-foreground">{p.code}</p>
          </td>
          {roles.map((r) => {
            const owner = r.code === 'OWNER'
            const granted = owner || r.role_permissions.some((rp) => rp.permission_id === p.id)
            return (
              <td key={r.id} className="px-2 py-1.5 text-center">
                {owner ? <ShieldCheck className="mx-auto size-4 text-emerald-600" aria-label="Always granted" /> : (
                  <Checkbox checked={granted} disabled={!editable || busy} aria-label={`${r.name}: ${p.name}`}
                    onCheckedChange={(v) => onToggle(r.id, p.id, v === true)} />
                )}
              </td>
            )
          })}
        </tr>
      ))}
    </>
  )
}
