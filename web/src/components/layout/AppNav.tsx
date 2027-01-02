"use client";

import type { Member } from "@/lib/repo/types";
import { rivalOf } from "@/lib/rival";
import { Fragment, useEffect } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { listenForSwipes } from "@/lib/swipe-nav";
import { useAuth } from "@/context/AuthContext";
import { useProgression } from "@/context/ProgressionContext";
import { asset } from '@/lib/utils';
import BugButton from "@/components/bugs/BugButton";
import NotificationBell from "@/components/layout/NotificationBell";
import UserArea from "@/components/layout/UserArea";

/* AppNav — the app's single persistent nav bar. It's hoisted into the root layout
   and rendered ONCE, above the routed content and outside the page-transition
   template, so it never unmounts or animates on navigation and sits pixel-
   identically across pages. It shows only on the "app main zone" routes that opted
   in (an explicit allow-list, not an opt-out list) and returns null everywhere else
   — root/menu have no nav.

   It's a client component, so it can vary itself per route via `usePathname()`
   (e.g. the active-link highlight below) without breaking that persistence. */
export const NAV_ROUTES = new Set(["/timeline", "/collection", "/deck-builder", "/bots-arena", "/packs", "/record-match", "/rewards"]);

const NAV_LINKS = [
    { href: "/timeline", label: "Campaign" },
    { href: "/collection", label: "Collection" },
    { href: "/deck-builder", label: "Deck Builder" },
    { href: "/bots-arena", label: "Bots Arena" },
    { href: "/rewards", label: "Rewards" },
    { href: "/menu", label: "Menu" },
];

/** The section icons, drawn as filled glyphs with dark carved lines: a pyramid, a binder, a card fan, a robot, a chest and the Millennium Eye. */
const CUT = { fill: "none", stroke: "#0b0810", strokeWidth: 1.3, strokeLinejoin: "round", strokeLinecap: "round" } as const;
const LINE = { fill: "none", stroke: "currentColor", strokeWidth: 1.6, strokeLinecap: "round" } as const;
const NAV_ICONS: Record<string, React.ReactNode> = {
    "/timeline": <><circle cx="18.5" cy="5" r="2.2" /><path d="M10 5.5 20.5 21H1.5Z" /><path {...CUT} d="M10 5.5 12.5 21M6 14.5h8.6M3.8 18h12.9" /></>,
    "/collection": <><path d="M6 2.5h12.5a1.5 1.5 0 0 1 1.5 1.5v16a1.5 1.5 0 0 1-1.5 1.5H6Z" /><path d="M4 3.5h1.2v17H4z" /><path {...CUT} d="M9.5 6.5h7v4.5h-7zM9.5 13.5h7v4.5h-7z" /><path {...LINE} d="M3 7h3.5M3 12h3.5M3 17h3.5" /></>,
    "/deck-builder": <><rect x="3" y="5" width="9" height="13" rx="1" transform="rotate(-16 7.5 11.5)" /><rect x="12" y="5" width="9" height="13" rx="1" transform="rotate(16 16.5 11.5)" /><rect x="7.5" y="3" width="9" height="13.5" rx="1" stroke="#0b0810" strokeWidth="1.2" /><circle {...CUT} cx="12" cy="9.75" r="2.4" /></>,
    "/bots-arena": <><circle cx="12" cy="2.8" r="1.7" /><path {...LINE} d="M12 4.4V7" /><rect x="4" y="7" width="16" height="12.5" rx="2.6" /><path d="M1.6 11h2.4v4.5H1.6zM20 11h2.4v4.5H20z" /><circle {...CUT} cx="8.8" cy="12.2" r="1.9" /><circle {...CUT} cx="15.2" cy="12.2" r="1.9" /><path {...CUT} d="M8.5 16.3h7" /></>,
    "/rewards": <><path d="M3 11h18v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1Z" /><path d="M3 10a9 5.5 0 0 1 18 0v.5H3Z" /><path {...CUT} d="M3 13.5h18M12 10.5v5" /><rect x="10.4" y="12.4" width="3.2" height="3.6" rx=".5" stroke="#0b0810" strokeWidth="1.1" /></>,
    "/menu": <><path d="M1.5 10.5Q12 1 22.5 10.5Q12 20 1.5 10.5Z" /><circle cx="12" cy="10.5" r="3.4" fill="#0b0810" /><circle cx="12" cy="10.5" r="1.6" /><path {...LINE} d="M12 16.6v5M8.5 15.8 6.5 20M15.5 15.8l2 4.2" /></>,
};
const NavIcon = ({ href }: { href: string }) => (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">{NAV_ICONS[href]}</svg>
);
const TAB_LABELS: Record<string, string> = { "/collection": "Cards", "/deck-builder": "Deck", "/bots-arena": "Arena" };

/** "Stage 3 · Solo", or "Stage 3 · vs Kaiba" in duo, under the duelist's name in both bars. */
const stageLine = (series: { currentSetIndex: number; mode?: string; members: Member[]; rival?: { id: string; duelist: string; shadow?: boolean } } | null | undefined, userId?: string | null) => {
    if (!series) return "No run picked";
    const rival = rivalOf(series, userId)?.short;
    return <>Stage {series.currentSetIndex + 1}<span className={`stage-rival ${series.rival?.shadow ? "stage-rival--shadow" : ""}`}> · {rival ? `vs ${rival}` : series.mode === "duo" ? "Duo" : "Solo"}</span></>;
};

const useNavPath = () => usePathname().replace(/(.)\/$/, "$1"); // trailingSlash makes it "/timeline/"
/** Whether the link is where you are: the page itself, or (for Campaign) the play/record screen reached from it. */
const isCurrent = (href: string, pathname: string) => pathname === href || (href === "/timeline" && pathname === "/record-match");

/** Phones: the app sections as a bottom tab bar (the layout puts it below the page). */
export function PhoneTabBar() {
    const pathname = useNavPath();
    const router = useRouter();
    const { activeSeriesId } = useProgression();

    // A swipe across a tab's page goes to the neighbouring tab (locked ones skipped). Only
    // from the tabs themselves: the pack and record screens aren't in the row.
    useEffect(() => {
        const at = NAV_LINKS.findIndex((l) => l.href === pathname);
        if (at === -1 || !window.matchMedia("(max-width: 767px)").matches) return;
        const open = NAV_LINKS.filter((l) => activeSeriesId || l.href === "/menu");
        return listenForSwipes((dir) => {
            const here = open.findIndex((l) => l.href === pathname);
            const next = here === -1 ? undefined : open[here + dir];
            if (!next) return false;
            router.push(next.href);
            return true;
        });
    }, [pathname, activeSeriesId, router]);

    if (!NAV_ROUTES.has(pathname)) return null;
    return (
        <nav className="phone-tabs md:hidden" aria-label="Main">
            {NAV_LINKS.map(({ href, label }) => {
                const inner = (
                    <>
                        <NavIcon href={href} />
                        {TAB_LABELS[href] ?? label}
                    </>
                );
                return !activeSeriesId && href !== "/menu" ? (
                    <span key={href} aria-disabled="true" title="Pick a run first">{inner}</span>
                ) : (
                    <Link key={href} href={href} aria-current={isCurrent(href, pathname) ? "page" : undefined}>{inner}</Link>
                );
            })}
        </nav>
    );
}

/** Phones: a lacquer bar with the duelist's medallion (their account), their name and stage, and on the timeline the painted scoreboard hanging from it. */
function PhoneBar({ duelistName, signedIn, introduce }: { duelistName: string; signedIn: boolean; introduce: boolean }) {
    const pathname = useNavPath();
    const { series, matchHistory } = useProgression();
    const userId = useAuth().user?.id;
    const wins = matchHistory.filter((m) => m.winner === "player").length;
    const losses = matchHistory.filter((m) => m.winner === "opponent").length;
    const sub = stageLine(series, userId);
    return (
        <header className="phone-bar md:hidden">
            <UserArea />
            <Link href="/menu" className={`phone-bar__who ${pathname === "/timeline" ? "phone-bar__who--score" : ""}`}>
                <div className="phone-bar__name">{duelistName}</div>
                <div className="phone-bar__sub">{sub}</div>
            </Link>
            {pathname === "/timeline" ? (
                <div className="phone-bar__score" style={{ background: `url('${asset("/ui/stats_panel_cropped.webp")}') center / contain no-repeat` }} role="img" aria-label={`${wins} wins, ${losses} losses`}>
                    <div className="stats-gem" style={{ left: "30%" }}>
                        <span className="stats-gem__label text-win">Wins</span>
                        <span className="stats-gem__value">{wins}</span>
                    </div>
                    <div className="stats-gem" style={{ left: "70%" }}>
                        <span className="stats-gem__label text-loss">Losses</span>
                        <span className="stats-gem__value">{losses}</span>
                    </div>
                </div>
            ) : (
                <div className="ml-auto nav-tools"><BugButton introduce={introduce} />{signedIn && <NotificationBell />}</div>
            )}
        </header>
    );
}

export default function AppNav() {
    const pathname = useNavPath();
    const { activeSeriesId, series, collection } = useProgression();
    const user = useAuth().user;
    const userId = user?.id;
    const duelistName = user?.duelistName ?? "Guest";

    if (!NAV_ROUTES.has(pathname)) return null;
    const sub = stageLine(series, userId);
    // (The scarab is introduced once there are cards, so after the first packs, and not while more are being opened.)
    const introduce = pathname !== "/packs" && Object.keys(collection).length > 0;

    return (
        <>
        <PhoneBar duelistName={duelistName} signedIn={!!user} introduce={introduce} />
        <header className="app-bar hidden md:flex">
            <UserArea />
            <Link href="/menu" className="app-bar__who">
                <div className="app-bar__name">{duelistName}</div>
                <div className="app-bar__sub">{sub}</div>
            </Link>
            <nav className="app-bar__links" aria-label="Main">
                {NAV_LINKS.map(({ href, label }, i) => (
                    <Fragment key={href}>
                        {i > 0 && <span className="app-bar__sep" aria-hidden="true" />}
                        {!activeSeriesId && href !== "/menu" ? (
                            <span aria-disabled="true" title="Pick a run first">{label}</span>
                        ) : (
                            <Link href={href} aria-current={isCurrent(href, pathname) ? "page" : undefined}>{label}</Link>
                        )}
                    </Fragment>
                ))}
            </nav>
            <div className="app-bar__end nav-tools"><BugButton introduce={introduce} />{user && <NotificationBell />}</div>
        </header>
        </>
    );
}
