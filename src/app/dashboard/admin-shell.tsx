"use client";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { LogoutButton } from "./logout-button";
import { AdminInbox } from "./admin-inbox";
import { AdminIcon } from "@/components/admin-icon";
import { hasPermission, ROLE_LABELS } from "@/lib/staff-policy";
import { isStaffNavActive, staffNavigation, teamForRole, teamHome } from "@/lib/staff-teams";
import { watchStaffSession } from "@/lib/staff-session-sync";
import { StaffDraftAccount, StaffDraftGuard, allowStaffAccountReload, confirmStaffNavigation } from "@/components/staff-drafts";
import {sidebarFocusTargets} from "@/lib/sidebar-focus";
export function AdminShell({ admin, children }: { admin: { id: string; name: string; email: string; role: string; demo?: { controllerName: string; expiresAt: string } | null }; children: React.ReactNode }) {
  const pathname = usePathname(), search = useSearchParams(), router = useRouter(), sidebar = useRef<HTMLElement>(null);
  const [sessionNotice,setSessionNotice]=useState("");
  const [open, setOpen] = useState(false), [refreshing, startTransition] = useTransition();
  const operations = hasPermission(admin.role, "operations");
  const groups = staffNavigation(admin.role), ownTeam = teamForRole(admin.role);
  const homeHref = operations ? groups.flatMap(group => group.links).find(link => !link.hidden)?.href ?? "/dashboard/bookings" : ownTeam ? teamHome(ownTeam) : "/dashboard/workspace";
  const active = (href: string) => isStaffNavActive(href, pathname, { get: key => search.get(key) ?? (key === "team" && ownTeam ? ownTeam.slug : null) });
  const currentGroup = groups.find(group => group.links.some(link => !link.hidden && active(link.href)));
  const currentLink = currentGroup?.links.find(link => !link.hidden && active(link.href));
  const section = pathname === "/dashboard/account" ? "My account" : currentLink?.label ?? "Staff portal";
  const initial = (admin.name.trim() || admin.email).slice(0, 1).toUpperCase();
  const query = search.toString();
  useEffect(() => watchStaffSession(admin, url => {allowStaffAccountReload();window.location.replace(url);}, value=>setSessionNotice(value.expired?"expired":value.expiresAt && new Date(value.expiresAt).getTime()-Date.now()<=300000?"soon":"")), [admin.id, admin.role, pathname, query]);
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null, overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const focusable = () => sidebarFocusTargets(sidebar.current);
    focusable()[0]?.focus();
    function keydown(event: KeyboardEvent) {
      // Native modal dialogs manage their own focus; the drawer must not steal it.
      if(event.defaultPrevented||document.querySelector('dialog[open]'))return;
      if (event.key === "Escape") setOpen(false);
      if (event.key === "Tab") {
        const nodes = focusable(), first = nodes[0], last = nodes[nodes.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }
    }
    const media = window.matchMedia("(min-width: 1025px)"), resize = () => { if (media.matches) setOpen(false); };
    window.addEventListener("keydown", keydown); media.addEventListener("change", resize);
    return () => { document.body.style.overflow = overflow; window.removeEventListener("keydown", keydown); media.removeEventListener("change", resize); previous?.focus(); };
  }, [open]);
  return <StaffDraftAccount.Provider value={`${admin.id}:${admin.role}`}><StaffDraftGuard/><div className="admin-shell">{open && <button className="sidebar-backdrop" aria-label="Close navigation" tabIndex={-1} onClick={() => setOpen(false)} />}
    <aside ref={sidebar} className={`admin-sidebar ${open ? "is-open" : ""}`} id="admin-navigation" role={open ? "dialog" : undefined} aria-modal={open || undefined} aria-label="Staff navigation">
      <div className="sidebar-brand-row">
        <Link href={homeHref} className="admin-brand" onClick={() => setOpen(false)}>
          <img src="/fetch-logo-final.png" width="34" height="34" alt="" />
          <span>Fetch-It<small>Staff Portal</small></span>
        </Link>
        {open && <button className="btn icon-button mobile-menu" onClick={() => setOpen(false)} aria-label="Close navigation"><AdminIcon name="close" /></button>}
      </div>

      <nav aria-label="Staff tools">{groups.map(group => {
        const visibleLinks = group.links.filter(link => !link.hidden);
        const links = visibleLinks.map((link, index) => <Link href={link.href} key={link.href} onClick={() => setOpen(false)} className={`sidebar-link ${active(link.href) ? "active" : ""} ${link.management && !visibleLinks[index - 1]?.management ? "nav-management-start" : ""}`} aria-current={active(link.href) ? "page" : undefined}><AdminIcon name={link.icon} />{link.label}</Link>);
        return <details className="nav-team" key={group.label} open={!operations || currentGroup === group}>
          <summary className={`nav-team-heading ${currentGroup === group ? "is-active" : ""}`}>
            <AdminIcon name={group.icon ?? (group.label === "Operations" ? "overview" : "reports")} />
            <span>{group.label}</span>
            <span className="nav-chevron"><AdminIcon name="chevron" /></span>
          </summary>
          <div className="nav-team-links">{links}</div>
        </details>;
      })}</nav>
      <details className="sidebar-account">
        <summary>
          <span className="sidebar-profile-avatar" aria-hidden="true">{initial}</span>
          <span className="sidebar-profile-name"><strong>{admin.name}</strong><small>{ROLE_LABELS[admin.role]}</small></span>
          <span className="nav-chevron"><AdminIcon name="chevron" /></span>
        </summary>
        <div className="sidebar-account-tools">
          <p>{admin.email}</p>
          <Link className="sidebar-link" href="/dashboard/account" aria-current={pathname === "/dashboard/account" ? "page" : undefined} onClick={() => setOpen(false)}><AdminIcon name="account" />My account</Link>
          <LogoutButton />
        </div>
      </details>
    </aside>
    <div className="admin-workspace" inert={open || undefined}>
      <a className="skip-link" href="#main-content">Skip to content</a>
      <header className="admin-header">
        <div className="header-start">
          <button className="btn icon-button mobile-menu" aria-label="Open navigation" aria-expanded={open} aria-controls="admin-navigation" onClick={() => setOpen(true)}><AdminIcon name="menu" /></button>
          <div className="header-location">
            {currentGroup && <span className="header-group">{currentGroup.label}</span>}
            <span className="header-section">{section}</span>
          </div>
        </div>
        <div className="header-actions">
          <button className="btn refresh-dashboard" disabled={refreshing} aria-label={refreshing ? "Refreshing dashboard" : "Refresh dashboard"} onClick={async () => {
            if (await confirmStaffNavigation("Refresh the dashboard with unsaved changes?")) {
              window.dispatchEvent(new Event("fetchit:refresh-record"));
              startTransition(() => router.refresh());
            }
          }}><AdminIcon name="refresh" /><span>{refreshing ? "Refreshing…" : "Refresh"}</span></button>
          <AdminInbox adminId={admin.id} role={admin.role} />
        </div>
      </header>
      <div id="staff-notification-alerts" />
      {sessionNotice && <div className="session-notice" role="alert"><strong>{sessionNotice === "expired" ? "Your session has expired." : "Your session expires soon."}</strong><p>{sessionNotice === "expired" ? "Your text stays here, but saving requires sign-in. Saved drafts can be restored after you sign in to this account." : "Finish saving your work or sign in again. Local drafts stay available on this browser."}</p><a className="btn" href={`/login?next=${encodeURIComponent(pathname+(query?"?"+query:""))}`}>Sign in again</a></div>}
      <main id="main-content" tabIndex={-1} className="admin-main">{children}</main>
    </div>
  </div></StaffDraftAccount.Provider>;
}
