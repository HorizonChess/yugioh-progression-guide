"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { motion, MotionConfig } from "framer-motion";
import { PENDING_JOIN_KEY } from "@/lib/duo-client";
import { asset } from '@/lib/utils';
import { FAN_NOTICE, SOURCE_URL } from "@/lib/about";
import SaveSlotList from "@/components/layout/SaveSlotList";
import { useAuth } from "@/context/AuthContext";
import { alertRepoError, useProgression } from "@/context/ProgressionContext";
import { useNotifications } from "@/context/NotificationsContext";
import GuideSprite from "@/components/layout/GuideSprite";
import { useWelcome } from "@/lib/guide/welcome";
import MenuItem, { MenuItemData } from "@/components/menu/MenuItem";
import MenuSignIn from "@/components/menu/MenuSignIn";
import MenuOptions from "@/components/menu/MenuOptions";
import NewRunSetup from "@/components/menu/NewRunSetup";
import KnowTheRules from "@/components/menu/KnowTheRules";
import { rulesAsked, setRulesAsked } from "@/lib/tutorial/asked";
import { MenuBack } from "@/components/menu/MenuHead";

type View = "menu" | "runs" | "new" | "signin" | "options";
const GLIDE = { duration: 0.28, ease: [0.22, 0.8, 0.3, 1] } as const;

/**
 * The main MENU (route: /menu), on the hieroglyph wall: slanted lacquer tablets on the
 * left, Yugi in the torchlight on the right (above the menu on phones), and a status
 * footer. The golden tablet is always the way to play: CONTINUE goes straight back onto
 * the last run's road, or NEW GAME opens the run setup when there's no run yet. LOAD GAME
 * lists them all. A visitor is a guest: SIGN UP opens the invitation letter (/?invite), SIGN IN
 * and SIGN OUT stay here. Coming from the letter with an account and no run (/menu/?start)
 * opens the setup at once.
 */
export default function Menu() {
    const [view, setView] = useState<View>("menu");
    // Whether the new run's setup was opened from the Load Game list (so Back returns there).
    const [fromRuns, setFromRuns] = useState(false);
    // Each screen is a step in the browser's history, so a phone's own Back leaves it as the button does.
    const open = (next: View) => {
        window.history.pushState({ menuView: next }, "");
        setView(next);
    };
    const before: View = view === "new" && fromRuns ? "runs" : "menu";
    const goBack = () => {
        if ((window.history.state as { menuView?: View } | null)?.menuView === view) window.history.back();
        else setView(before); // (Opened without a step of its own: a first run's setup.)
    };
    useEffect(() => {
        const onPop = (e: PopStateEvent) => setView((e.state as { menuView?: View } | null)?.menuView ?? "menu");
        window.addEventListener("popstate", onPop);
        return () => window.removeEventListener("popstate", onPop);
    }, []);
    const { seriesList, activeSeriesId, hasLoaded, loadSeries } = useProgression();
    const { user, loading, signOut } = useAuth();
    const { invites } = useNotifications();
    const router = useRouter();
    const ready = !loading && hasLoaded;

    // A join link opened while signed out picks up again once signed in.
    useEffect(() => {
        if (loading || !user) return;
        let code: string | null = null;
        try {
            code = sessionStorage.getItem(PENDING_JOIN_KEY);
            sessionStorage.removeItem(PENDING_JOIN_KEY);
        } catch {
            // Storage blocked: there's nothing to resume.
        }
        if (code) router.replace(`/join/?code=${encodeURIComponent(code)}`);
    }, [loading, user, router]);

    // Straight from the letter with nothing to continue: the first thing to do is start a run.
    const nothingYet = seriesList.length === 0 && invites.length === 0;
    useEffect(() => {
        if (!ready || !new URLSearchParams(window.location.search).has("start")) return;
        router.replace("/menu/");
        if (nothingYet) setView("new");
        // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the runs are known
    }, [ready]);

    // Before a player's very first run: do they know the game? (Asked once; the tutorial is in Options too.)
    const [knows, setKnows] = useState(false);
    const asking = view === "new" && nothingYet && !knows && !rulesAsked();

    // The run to carry on with: the one in play, else the one played last.
    const last = seriesList.find((s) => s.id === activeSeriesId) ?? [...seriesList].sort((a, b) => b.lastPlayed - a.lastPlayed)[0];
    const carryOn = async () => {
        if (!last) return;
        await loadSeries(last.id).catch(alertRepoError);
        router.push("/timeline");
    };

    const play: MenuItemData = last
        ? { label: "CONTINUE", action: () => void carryOn(), description: `${last.name} · Stage ${last.currentSetIndex + 1}${last.currentSetName ? ` · ${last.currentSetName}` : ""}` }
        : { label: "NEW GAME", action: () => open("new"), description: user ? "Start your first run" : "Start your first run, as a guest on this device" };
    const runs: MenuItemData[] = nothingYet
        ? []
        : [{
              label: "LOAD GAME",
              action: () => open("runs"),
              description: invites.length
                  ? `${invites.length} invite${invites.length === 1 ? "" : "s"} waiting`
                  : `${seriesList.length} run${seriesList.length === 1 ? "" : "s"} · pick one to play`,
          }];
    // With a run to continue, a new one still has its own tablet.
    const fresh: MenuItemData[] = last
        ? [{ label: "NEW GAME", action: () => { setFromRuns(false); open("new"); }, description: "Start another run from scratch" }]
        : [];
    const account: MenuItemData[] = !user
        ? [
              { label: "SIGN UP", href: "/?invite", description: "Keep your progress, and play with a friend", guide: "account" },
              { label: "SIGN IN", action: () => open("signin"), description: "Already have an account" },
          ]
        : [{ label: "SIGN OUT", action: () => void signOut(), description: `Signed in as ${user.duelistName}`, guide: "account" }];
    const menuItems: MenuItemData[] = !ready
        ? []
        : [
              play,
              ...fresh,
              ...runs,
              { label: "OPTIONS", action: () => open("options"), description: "Sound and the guide", guide: "options" },
              ...account,
              { label: "BACK TO TITLE", href: "/", description: "Return to the title screen" },
          ];

    // Yugi's hello wherever the player starts, then a word on the screen in front of them.
    const who = { account: user ? "member" : "guest" } as const;
    useWelcome("hello", ready && (view === "menu" || view === "new") && !asking, who);
    useWelcome("menu", ready && view === "menu", who);
    useWelcome("campaign", view === "runs", who);
    useWelcome("new-run", view === "new" && !asking, who);

    return (
        <MotionConfig reducedMotion="user">
        <main className="menu-screen">
            {/* No nav here: the menu is a front-end screen. */}
            {/* Going from screen to screen, Yugi and the title glide to their new place (on a phone he makes room). */}
            <motion.div layoutScroll className={`menu-screen__body ${view !== "menu" ? "menu-screen__body--form" : ""}`}>
                {/* Yugi in the torchlight: cut out of his black, his own shadow on the wall */}
                <motion.div layout layoutDependency={view} transition={GLIDE} className="menu-yugi" aria-hidden="true">
                    <img src={asset("/sprites/yugi_menu.webp")} alt="" />
                    <span className="menu-yugi__glow" />
                </motion.div>

                {/* The menu, or the screen one of its tablets opens */}
                <div className="menu-screen__left">
                    <motion.div layout="position" layoutDependency={view} transition={GLIDE} className="menu-word">
                        <small>The road through history</small>
                        <b>Progression Road</b>
                    </motion.div>
                    {view !== "menu" ? (
                        <div key={view} className="menu-form menu-enter">
                            <MenuBack.Provider value={{ label: before === "runs" ? "Back to load game" : "Back to the menu", go: goBack }}>
                            {view === "runs" ? <SaveSlotList onNew={() => { setFromRuns(true); open("new"); }} />
                                : asking ? <KnowTheRules onKnow={() => { setRulesAsked(); setKnows(true); }} />
                                : view === "new" ? <NewRunSetup onCancel={goBack} />
                                : view === "options" ? <MenuOptions />
                                : <MenuSignIn onDone={goBack} />}
                            </MenuBack.Provider>
                        </div>
                    ) : (
                        <div key="menu" className="menu-items menu-enter">
                            {menuItems.map((item, idx) =>
                                item.href ? (
                                    <Link key={item.label} data-guide={item.guide} href={item.href} className="block group relative">
                                        <MenuItem item={item} main={idx === 0} />
                                    </Link>
                                ) : (
                                    <button key={item.label} data-guide={item.guide} onClick={item.action} className="block w-full text-left group relative">
                                        <MenuItem item={item} main={idx === 0} />
                                    </button>
                                )
                            )}
                        </div>
                    )}
                </div>
            </motion.div>

            <div className="menu-screen__foot">
                <span>System · Online</span>
                <span>Version 0.9 Beta</span>
                <nav className="menu-screen__links" aria-label="About this game">
                    <Link href="/privacy">Privacy</Link>
                    <Link href="/terms">Terms</Link>
                    <a href={SOURCE_URL} target="_blank" rel="noopener noreferrer">Source</a>
                </nav>
                <p className="menu-screen__notice">{FAN_NOTICE}</p>
            </div>
            {/* Just his tablet: he's already painted beside the menu. */}
            <GuideSprite bare />
        </main>
        </MotionConfig>
    );
}
