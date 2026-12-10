import Link from "next/link";
import type { Prisma, UserRole } from "@prisma/client";
import { db } from "@/lib/db";
import { requireTeamPage } from "@/lib/staff-team-access";
import { ROLE_LABELS } from "@/lib/staff-policy";
import { teamHome, teamReviews } from "@/lib/staff-teams";
import { queryLink, queryValue, type SearchParams } from "@/lib/admin-ui";
import { PAGE_SIZE, pageNumber } from "@/lib/operations";
import { PageHeader, Pager } from "@/components/admin-ui";

export default async function TeamStaffPage({ params, searchParams }: { params: Promise<{ team: string }>; searchParams: Promise<SearchParams> }) {
  const { team } = await requireTeamPage((await params).team, true), query = await searchParams;
  const q = queryValue(query, "q").trim().slice(0, 100), status = queryValue(query, "status");
  const customerSupport = team.slug === "customer-support";
  const adminAssignees = customerSupport && queryValue(query, "view") === "admins";
  const scope = adminAssignees ? "admins" : "";
  const where: Prisma.UserWhereInput = { role: { in: (adminAssignees ? ["ADMIN"] : [...team.roles]) as UserRole[] }, ...(status === "active" ? { isBanned: false } : status === "restricted" ? { isBanned: true } : {}), ...(q ? { OR: [{ name: { contains: q, mode: "insensitive" } }, { email: { contains: q, mode: "insensitive" } }] } : {}) };
  const total = await db.user.count({ where }), pages = Math.max(1, Math.ceil(total / PAGE_SIZE)), page = Math.min(pageNumber(queryValue(query, "page")), pages);
  const people = await db.user.findMany({ where, select: { id: true, name: true, email: true, role: true, isBanned: true }, orderBy: [{ name: "asc" }, { id: "asc" }], take: PAGE_SIZE, skip: (page - 1) * PAGE_SIZE });
  const ids = people.map(person => person.id);
  const [cases, tickets] = await Promise.all([
    team.caseKind ? db.workflowCase.groupBy({ by: ["assignedToId"], where: { kind: team.caseKind, assignedToId: { in: ids }, status: { not: "RESOLVED" } }, _count: { _all: true } }) : [],
    customerSupport && ids.length ? db.supportTicket.groupBy({ by: ["assignedAdminId", "status"], where: { assignedAdminId: { in: ids } }, _count: { _all: true } }) : [],
  ]);
  const base = teamHome(team) + "/staff";
  const ticketCounts = new Map<string, { open: number; resolved: number }>();
  for (const ticket of tickets) {
    if (!ticket.assignedAdminId) continue;
    const counts = ticketCounts.get(ticket.assignedAdminId) ?? { open: 0, resolved: 0 };
    counts[ticket.status === "RESOLVED" ? "resolved" : "open"] += ticket._count._all;
    ticketCounts.set(ticket.assignedAdminId, counts);
  }
  return <div><PageHeader eyebrow={`${team.label} / Team management`} title={`${team.shortLabel} staff`} description={customerSupport ? "Review support assignments and open each person’s queue." : "Review existing team members, account access, and assigned work."} />
    {customerSupport && <nav className="queue-tabs" aria-label="Support assignees">
      <Link href={base} className={adminAssignees ? "btn" : "btn btn-primary"} aria-current={!adminAssignees ? "page" : undefined}>Support agents</Link>
      <Link href={queryLink(base, { view: "admins" })} className={adminAssignees ? "btn btn-primary" : "btn"} aria-current={adminAssignees ? "page" : undefined}>Admin assignees</Link>
    </nav>}
    <form key={scope + q + status} className="card filters directory-filters">{adminAssignees && <input type="hidden" name="view" value="admins" />}<label>Search staff<input className="input" name="q" defaultValue={q} placeholder="Name or email" maxLength={100} /></label><label>Account status<select className="input" name="status" defaultValue={status}><option value="">All accounts</option><option value="active">Active</option><option value="restricted">Restricted</option></select></label><div className="filter-actions"><button className="btn btn-primary">Apply filters</button><Link className="btn" href={queryLink(base, { view: scope })}>Clear filters</Link></div></form>
    <div className="card table-card"><table className="responsive-table"><thead><tr><th>Staff member</th><th>Role</th><th>Account</th>{team.caseKind && <th>Open reviews</th>}{customerSupport && <><th>Open requests</th><th>Resolved requests</th></>}<th>Work queues</th></tr></thead><tbody>{people.map(person => <tr key={person.id}><td data-label="Staff member">{person.name}<div className="muted small">{person.email}</div></td><td data-label="Role">{ROLE_LABELS[person.role]}</td><td data-label="Account"><span className={`badge badge-${person.isBanned ? "red" : "green"}`}>{person.isBanned ? "Restricted" : "Active"}</span></td>{team.caseKind && <td data-label="Open reviews">{cases.find(group => group.assignedToId === person.id)?._count._all ?? 0}</td>}{customerSupport && <><td data-label="Open requests">{ticketCounts.get(person.id)?.open ?? 0}</td><td data-label="Resolved requests">{ticketCounts.get(person.id)?.resolved ?? 0}</td></>}<td data-label="Work queues"><div className="row-actions">{team.caseKind && <Link className="btn" href={`${teamReviews(team)}&assigned=${encodeURIComponent(person.id)}`}>Reviews</Link>}{customerSupport && <Link className="btn" href={`/dashboard/support?view=all&assigned=${encodeURIComponent(person.id)}`}>Support requests</Link>}</div></td></tr>)}</tbody></table>{!total && <p className="empty-state">No {team.shortLabel} staff match these filters.</p>}</div>
    <Pager page={page} pages={pages} total={total} noun="staff members" href={next => queryLink(base, { q, status, view: scope }, next)} />
  </div>;
}
