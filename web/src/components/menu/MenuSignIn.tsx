"use client";

import MenuHead from "@/components/menu/MenuHead";
import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useAuth } from "@/context/AuthContext";
import * as auth from "@/lib/auth-client";

// The menu panel's own look, shared with the run list and the new-run setup.
const field = "slots__field";
const label = "slots__label block";
const link = "slots__quiet";

/** The menu's own sign-in (and forgot-password) box; signing up happens on the invitation letter (/?invite). */
export default function MenuSignIn({ onDone }: { onDone: () => void }) {
    const { signedIn } = useAuth();
    const [forgot, setForgot] = useState(false);
    const [identifier, setIdentifier] = useState("");
    const [password, setPassword] = useState("");
    const [notice, setNotice] = useState<{ error: boolean; text: string } | null>(null);
    const [busy, setBusy] = useState(false);

    const submit = async (e: FormEvent) => {
        e.preventDefault();
        setBusy(true);
        setNotice(null);
        if (forgot) {
            const result = await auth.forgotPassword(identifier);
            setNotice(result.ok ? { error: false, text: "If that email has an account, a reset link is on its way." } : { error: true, text: result.message });
        } else {
            const result = await auth.signIn({ identifier, password });
            if (result.ok) {
                signedIn(result.data);
                return onDone();
            }
            setNotice({ error: true, text: result.message });
        }
        setBusy(false);
    };

    return (
        <form onSubmit={submit} aria-label={forgot ? "Forgot password" : "Sign in"} className="signin">
            <MenuHead>{forgot ? "Reset Password" : "Sign In"}</MenuHead>
            <div>
                <label className={label} htmlFor="menu-identifier">{forgot ? "Email" : "Email or duelist name"}</label>
                <input
                    id="menu-identifier"
                    type={forgot ? "email" : "text"}
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    autoComplete={forgot ? "email" : "username"}
                    className={field}
                    autoFocus
                    required
                />
            </div>
            {!forgot && (
                <div>
                    <label className={label} htmlFor="menu-password">Password</label>
                    <input id="menu-password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" className={field} required />
                </div>
            )}
            {notice && (
                <p role="status" className={`signin__notice ${notice.error ? "signin__notice--error" : ""}`}>
                    {notice.text}
                </p>
            )}
            <div className="signin__row">
                {forgot ? (
                    <span />
                ) : (
                    <a href={auth.GOOGLE_START_URL} className={link}>Sign in with Google</a>
                )}
                <button type="submit" disabled={busy} className="slots__create">
                    {forgot ? "SEND RESET LINK" : busy ? "SIGNING IN…" : "SIGN IN"}
                </button>
            </div>
            <div className="signin__row signin__row--foot">
                <button type="button" onClick={() => { setForgot(!forgot); setNotice(null); }} className={link}>
                    {forgot ? "Back to sign in" : "Forgot password?"}
                </button>
                <Link href="/?invite" className={link}>No account? Sign up</Link>
            </div>
        </form>
    );
}
