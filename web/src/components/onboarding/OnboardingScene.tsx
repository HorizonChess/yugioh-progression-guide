"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { cinzel, fellLetter as fell, script } from "@/app/fonts";
import gsap from "gsap";
import { useGSAP } from "@gsap/react";
import { useAuth } from "@/context/AuthContext";
import { verifyEmail } from "@/lib/auth-client";
import { ABOUT, FAN_NOTICE } from "@/lib/about";
import Desk from "./Desk";
import HangingStart from "./HangingStart";
import TitleHall from "./TitleHall";
import Envelope from "./Envelope";
import Letter from "./Letter";
import LetterForms, { type Landing, type LetterView } from "./LetterForms";
import { LEATHER, LINER, PAPER_GRAIN, PAPER_MOTTLE } from "./textures";
import { uiMoment } from "@/lib/ui-sound";
import { asset } from "@/lib/utils";
import "./onboarding.css";

gsap.registerPlugin(useGSAP);


type LetterState = { view: LetterView; from: DOMRect | "below"; landing?: Landing };
/** What's on the desk. The envelope stays (off screen) while its letter is out, so its shards and exit can finish. */
type Scene = { title: boolean; envelope: boolean; letter: LetterState | null };

const textures = {
    "--tex-grain": PAPER_GRAIN,
    "--tex-mottle": PAPER_MOTTLE,
    "--tex-leather": LEATHER,
    "--tex-liner": LINER,
} as React.CSSProperties;

/**
 * The title screen and the invitation (route: /). The title is the game's stone hall as its torches
 * catch: Press Start goes straight to the main menu, as a guest unless signed in. Signing up is the menu's (/?invite): a sealed invitation
 * lands on a candlelit desk, and breaking the seal unfolds the letter the account forms are written on.
 * Leaving the letter with an account goes to the menu, which opens the new-run setup if there's no run yet.
 * BACK TO TITLE comes back here; email links and the Google redirect land here too.
 */
export default function OnboardingScene() {
    const { user } = useAuth();
    const router = useRouter();
    const root = useRef<HTMLDivElement>(null);
    const [reduce, setReduce] = useState(false);
    const [scene, setScene] = useState<Scene | null>(null);
    const [banner, setBanner] = useState<string | null>(null);

    // Email links and the Google redirect arrive with ?verify=, ?reset= or ?google=.
    useEffect(() => {
        const params = new URLSearchParams(window.location.search);
        const verify = params.get("verify");
        const reset = params.get("reset") ?? undefined;
        const google = params.get("google") ?? undefined;
        if (params.size) router.replace("/");
        if (verify) void verifyEmail(verify).then((r) => setBanner(r.ok ? "Email confirmed. Thank you!" : r.message));
        const letter = (view: LetterView, landing: Landing): Scene => ({ title: false, envelope: false, letter: { view, from: "below", landing } });
        let next: Scene = { title: !params.has("invite"), envelope: params.has("invite"), letter: null };
        if (reset) next = letter("reset", { reset });
        else if (google === "claim") next = letter("claim", { google });
        else if (google && google !== "ok") next = letter("signin", { google });
        void Promise.resolve().then(() => {
            setReduce(window.matchMedia("(prefers-reduced-motion: reduce)").matches);
            if (google === "ok") setBanner("Signed in with Google.");
            setScene(next);
        });
    }, [router]);

    const { context } = useGSAP(
        () => {
            if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
            gsap.to(".ob-desk__warmth", { opacity: () => gsap.utils.random(0.82, 1), scale: () => gsap.utils.random(0.985, 1.02), duration: () => gsap.utils.random(0.08, 0.35), repeat: -1, repeatRefresh: true, ease: "sine.inOut" });
            gsap.to(".ob-logo__shine", { backgroundPosition: "-60% 0", duration: 2.4, repeat: -1, repeatDelay: 2.5, ease: "power2.inOut" });
        },
        { scope: root },
    );

    // Handlers add their animations to the hook's context, so they're scoped to the scene and reverted with it.
    useEffect(() => {
        if (scene) context.add(() => gsap.to(root.current, { "--lamp": 1, duration: reduce ? 0 : 1.4, ease: "power2.inOut" }));
    }, [scene, context, reduce]);

    // The menu is where everyone goes next: have it at hand.
    useEffect(() => router.prefetch("/menu/"), [router]);

    const leaving = useRef(false);
    const leave = (to: string, seconds: number) => {
        if (leaving.current) return;
        leaving.current = true;
        context.add(() => {
            gsap.to(".ob-stage", { autoAlpha: 0, y: -16, duration: reduce ? 0 : seconds * 0.6, ease: "power2.in" });
            gsap.to(root.current, { "--lamp": 0, duration: reduce ? 0 : seconds, ease: "power2.inOut", onComplete: () => router.push(to) });
        });
    };
    const enter = () => leave("/menu/?start", 0.9);
    const asGuest = () => leave("/menu/", 0.9);

    // Straight to the menu, without waiting to hear who's signed in (the menu does): a visitor is a guest.
    // The gloom lifts off the wall, which is the menu's too.
    const titleUp = !!scene?.title;
    const start = () => {
        if (!titleUp || leaving.current) return;
        leaving.current = true;
        uiMoment("start");
        context.add(() => {
            gsap.to(".ob-title, .ob-legal", { autoAlpha: 0, duration: reduce ? 0 : 0.28, ease: "power2.in" });
            gsap.to(root.current, { "--open": 1, "--lamp": 1, duration: reduce ? 0 : 0.45, ease: "power2.out", overwrite: true, onComplete: () => router.push("/menu/") });
        });
    };

    // Enter or Space starts from anywhere on the title (a focused button handles its own).
    const startRef = useRef(start);
    useEffect(() => { startRef.current = start; });
    useEffect(() => {
        if (!titleUp) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.repeat || (e.key !== "Enter" && e.key !== " ") || (e.target as HTMLElement).closest?.("button, a, input")) return;
            e.preventDefault();
            startRef.current();
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [titleUp]);

    return (
        <div ref={root} className={`ob-scene ${script.variable} ${fell.variable} ${cinzel.variable}`} style={textures}>
            {scene && (scene.title ? <TitleHall /> : <Desk />)}
            {scene?.title && (
                <div className="ob-stage ob-title" onClick={start}>
                    <h1 className="ob-logo">
                        <span className="ob-logo__main">YGO</span>
                        <span className="ob-logo__shine" aria-hidden>YGO</span>
                    </h1>
                    <p className="ob-logo-sub">Progression Road</p>
                    <img src={asset("/ui/title/beam.webp")} alt="" className="ob-beam" />
                    <HangingStart />
                    {banner && <p role="status" className="ob-banner">{banner}</p>}
                    {user && <p className="ob-welcome">Welcome back, {user.duelistName}</p>}
                </div>
            )}
            {/* Outside the title (a tap anywhere on that starts): small print along the bottom edge. */}
            {/* (In the page's own HTML too, unseen until the title is up: it's all a visitor without JavaScript, or Google's check of the site, can read.) */}
            {(!scene || scene.title) && (
                <footer className={`ob-legal ${scene ? "" : "ob-legal--waiting"}`}>
                    <p>{ABOUT}</p>
                    <p>{FAN_NOTICE} <Link href="/privacy">Privacy</Link> · <Link href="/terms">Terms</Link></p>
                </footer>
            )}
            {scene?.envelope && (
                <div className={`ob-stage ${scene.letter ? "ob-stage--behind" : ""}`}>
                    <Envelope
                        reduce={reduce}
                        onLetterOut={(from) => setScene({ title: false, envelope: true, letter: { view: "invite", from } })}
                        onSignIn={() => setScene({ title: false, envelope: false, letter: { view: "signin", from: "below" } })}
                        onGuest={asGuest}
                    />
                </div>
            )}
            {scene?.letter && (
                <div className="ob-stage">
                    <Letter from={scene.letter.from} reduce={reduce}>
                        <LetterForms start={scene.letter.view} landing={scene.letter.landing} reduce={reduce} onEnter={enter} onGuest={asGuest} />
                    </Letter>
                </div>
            )}
        </div>
    );
}
