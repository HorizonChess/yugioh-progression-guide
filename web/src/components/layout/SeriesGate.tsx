"use client";

import CartoucheButton from "@/components/ui/CartoucheButton";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { useProgression } from "@/context/ProgressionContext";
import { NAV_ROUTES } from "@/components/layout/AppNav";
import Loader from "@/components/ui/Loader";

/** Game pages need a run: until one is picked they show a way back to the menu instead. */
export default function SeriesGate({ children }: { children: ReactNode }) {
    const pathname = usePathname().replace(/(.)\/$/, "$1");
    const { hasLoaded, activeSeriesId } = useProgression();

    if (!NAV_ROUTES.has(pathname) || (hasLoaded && activeSeriesId)) return <>{children}</>;

    return (
        <div className="h-full flex flex-col items-center justify-center gap-4 text-center p-8">
            {hasLoaded ? (
                <>
                    <h1 className="gate__title">No run picked yet</h1>
                    <p className="gate__note">Carry on with a run, or start a new one, from the menu.</p>
                    <CartoucheButton href="/menu" next className="w-48">To the menu</CartoucheButton>
                </>
            ) : (
                <Loader />
            )}
        </div>
    );
}
