"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/context/AuthContext";
import { gameConfirm } from "@/components/ui/GameDialog";
import { bugDuelUrl, bugPictureUrl, deleteBugReport, listBugReports, setBugDone, type BugReport } from "@/lib/bug-report";
import "@/components/bugs/bugs.css";

/** What players reported (route: /reports): for the admins. The server gives it to no one else. */
export default function ReportsPage() {
    const admin = useAuth().user?.role === "admin";
    const [reports, setReports] = useState<BugReport[]>([]);
    const [more, setMore] = useState(false);
    const [said, setSaid] = useState<string | null>("Loading…");

    const load = async (before?: string) => {
        try {
            const page = await listBugReports(before);
            setReports((r) => (before ? [...r, ...page.reports] : page.reports));
            setMore(page.more);
            setSaid(page.reports.length || before ? null : "No reports yet.");
        } catch (error) {
            setSaid((error as Error).message);
        }
    };
    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- it's set once the server answers
        if (admin) void load();
    }, [admin]);

    const attempt = async (act: () => Promise<unknown>, then: () => void) => {
        try {
            await act();
            then();
        } catch (error) {
            setSaid((error as Error).message);
        }
    };
    const mark = (r: BugReport) => attempt(() => setBugDone(r.id, !r.done), () => setReports((all) => all.map((x) => (x.id === r.id ? { ...x, done: !r.done } : x))));
    const remove = async (r: BugReport) => {
        if (await gameConfirm("This report and its picture are removed for good.", { title: "Delete this report?", confirmLabel: "Delete", danger: true })) await attempt(() => deleteBugReport(r.id), () => setReports((all) => all.filter((x) => x.id !== r.id)));
    };

    return (
        <div className="bug-list">
            <div className="bug-list__head">
                <h1>Bug reports</h1>
                <Link href="/menu">Back to the menu</Link>
            </div>
            {!admin ? <p>There&apos;s nothing here.</p> : said && <p role="status">{said}</p>}
            {admin && reports.map((r) => (
                <article key={r.id} className={`bug-one ${r.done ? "is-done" : ""}`}>
                    <header><b>{r.from}</b><span>{new Date(r.createdAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</span></header>
                    <p className="bug-one__text">{r.text}</p>
                    {r.hasPicture && <a href={bugPictureUrl(r.id)} target="_blank" rel="noopener"><img src={bugPictureUrl(r.id)} alt="What they saw" loading="lazy" /></a>}
                    <small>{r.context.screen} · {r.context.size} · version {r.context.version}<br />{r.context.device}</small>
                    <footer>
                        <button type="button" onClick={() => void mark(r)}>{r.done ? "Open again" : "Mark as done"}</button>
                        {r.hasDuel && <a href={bugDuelUrl(r.id)} target="_blank" rel="noopener">The duel&apos;s moves</a>}
                        <button type="button" onClick={() => void remove(r)}>Delete</button>
                    </footer>
                </article>
            ))}
            {admin && more && <button type="button" onClick={() => void load(reports[reports.length - 1]!.id)}>Show older ones</button>}
        </div>
    );
}
