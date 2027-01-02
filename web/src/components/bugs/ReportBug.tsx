"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { bugContext, onBugReport, sendBugReport, shrinkScreenshot, type BugContext } from "@/lib/bug-report";
import "./bugs.css";

/** The form for a bug, on the game's own tablet. Mounted once, in the layout; what was written stays if it's closed by accident. */
export default function ReportBug() {
    const [about, setAbout] = useState<{ duelId?: string; context: BugContext } | null>(null);
    const [text, setText] = useState("");
    const [image, setImage] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);
    const [sent, setSent] = useState(false);
    const tablet = useRef<HTMLDivElement>(null);
    const file = useRef<HTMLInputElement>(null);

    useEffect(() => onBugReport(({ duelId }) => {
        setAbout({ duelId, context: bugContext() });
        setProblem(null);
        setSent(false);
    }), []);

    useEffect(() => {
        if (!about) return;
        const opener = document.activeElement as HTMLElement | null, box = tablet.current!;
        // (On a phone the keyboard would jump up over the form: it waits for a tap.)
        if (matchMedia("(pointer: fine)").matches) box.querySelector("textarea")?.focus();
        const key = (e: KeyboardEvent) => {
            // The keys are the form's: a duel or a close-up underneath doesn't get them.
            e.stopImmediatePropagation();
            if (e.key === "Escape") setAbout(null);
            if (e.key !== "Tab") return;
            const list = [...box.querySelectorAll<HTMLElement>("textarea, button, summary")].filter((el) => !(el as HTMLButtonElement).disabled), at = list.indexOf(document.activeElement as HTMLElement);
            e.preventDefault();
            list[(at + (e.shiftKey ? -1 : 1) + list.length) % list.length]?.focus();
        };
        window.addEventListener("keydown", key, true);
        return () => {
            window.removeEventListener("keydown", key, true);
            if (opener && document.contains(opener)) opener.focus({ preventScroll: true });
        };
    }, [about]);

    if (!about) return null;
    const close = () => setAbout(null);
    const take = async (picked: Blob | null | undefined) => {
        if (!picked) return;
        setProblem(null);
        setBusy(true);
        try {
            setImage(await shrinkScreenshot(picked));
        } catch {
            setProblem("That picture couldn't be read. Try another one, or send it without.");
        } finally {
            setBusy(false);
        }
    };
    const send = async () => {
        if (text.trim().length < 3) return setProblem("Say what happened, in a few words.");
        setBusy(true);
        setProblem(null);
        try {
            await sendBugReport({ text: text.trim(), context: about.context, ...(image ? { image } : {}), ...(about.duelId ? { duelId: about.duelId } : {}) });
            setSent(true);
            setText("");
            setImage(null);
        } catch (error) {
            const said = error instanceof Error ? error.message : "";
            setProblem(said === "Too Many Requests" ? "That's a lot of reports in an hour. Please try again a little later." : said || "It couldn't be sent. Try again in a moment.");
        } finally {
            setBusy(false);
        }
    };
    const { screen, size, device, version } = about.context;
    const button = (label: string, onClick: () => void, quiet = false) => (
        <button type="button" className={`gd__btn ${quiet ? "gd__btn--quiet" : ""}`} data-sound={quiet ? "back" : "confirm"} disabled={busy && !quiet} onClick={onClick}><span className="gd__btn-words">{label}</span></button>
    );
    return createPortal(
        <div className="gd" onPointerDown={(e) => e.target === e.currentTarget && close()}>
            <div ref={tablet} className="gd__tablet bug-form" role="dialog" aria-modal="true" aria-labelledby="bug-title" onPaste={(e) => void take([...e.clipboardData.files].find((f) => f.type.startsWith("image/")))}>
                <span className="gd__eye" aria-hidden="true" />
                <h2 id="bug-title" className="gd__title">{sent ? "Thank you!" : "Report a bug"}</h2>
                {sent ? (
                    <>
                        <div className="gd__message" role="status">Your report is in. It makes the game better for everyone.</div>
                        <div className="gd__buttons">{button("Back to the game", close)}</div>
                    </>
                ) : (
                    <>
                        <div className="gd__message bug-form__body">
                            <textarea value={text} maxLength={2000} rows={4} onChange={(e) => setText(e.target.value)} placeholder="What happened? What did you expect?" aria-label="What happened" />
                            <input ref={file} type="file" accept="image/*" hidden onChange={(e) => { const picked = e.target.files?.[0]; e.target.value = ""; void take(picked); }} />
                            <div className="bug-form__pic">
                                <button type="button" onClick={() => file.current?.click()} disabled={busy} className="bug-form__add">
                                    <i style={image ? { backgroundImage: `url(${image})` } : undefined}>{image ? "" : "+"}</i>
                                    <span><b>{image ? "Change the picture" : "Add a picture"}</b>{image ? "It goes with your report" : "A screenshot, if you have one"}</span>
                                </button>
                                {image && <button type="button" className="bug-form__drop" onClick={() => setImage(null)} aria-label="Take the picture away">✕</button>}
                            </div>
                            <details className="bug-form__with">
                                <summary>Sent with it: this screen, your device and the game&apos;s version{about.duelId ? ", and this duel" : ""}. <u>See exactly what</u></summary>
                                <dl>
                                    <dt>Screen</dt><dd>{screen}</dd>
                                    <dt>Its size</dt><dd>{size}</dd>
                                    <dt>Device and browser</dt><dd>{device}</dd>
                                    <dt>Game version</dt><dd>{version}</dd>
                                    {about.duelId && <><dt>This duel</dt><dd>Both decks and every move, without the players&apos; names</dd></>}
                                    <dt>From</dt><dd>Your duelist name if you&apos;re signed in, or &ldquo;Guest&rdquo;</dd>
                                </dl>
                            </details>
                        </div>
                        {problem && <p className="gd__wrong" role="alert">{problem}</p>}
                        <div className="gd__buttons">{button("Cancel", close, true)}{button(busy ? "One moment…" : "Send", () => void send())}</div>
                    </>
                )}
            </div>
        </div>,
        document.body,
    );
}
