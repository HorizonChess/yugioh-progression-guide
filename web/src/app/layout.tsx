import type { Metadata, Viewport } from "next";
import { cinzel, fell, inter, outfit, russo } from "@/app/fonts";
import "./globals.css";
import { AuthProvider } from "@/context/AuthContext";
import { ProgressionProvider } from "@/context/ProgressionContext";
import { NotificationsProvider } from "@/context/NotificationsContext";
import GlobalBackground from "@/components/layout/GlobalBackground";
import AppNav, { PhoneTabBar } from "@/components/layout/AppNav";
import SeriesGate from "@/components/layout/SeriesGate";
import ImageReady from "@/components/layout/ImageReady";
import CardEraSync from "@/components/layout/CardEraSync";
import { GameDialogHost } from "@/components/ui/GameDialog";
import ReportBug from "@/components/bugs/ReportBug";
import LongPressDetails from "@/components/card/LongPressDetails";
import UiSound from "@/components/layout/UiSound";
import BackgroundMusic from "@/components/layout/BackgroundMusic";
import PushLanding from "@/components/layout/PushLanding";
import { ABOUT, SITE_URL } from "@/lib/about";


// The visible height, as --app-h: it follows the browser's own bars as they slide in and out, but
// not the on-screen keyboard (a text field focused and the view a keyboard's height shorter), so the
// page and its tab bar stay put while you type instead of jumping up above the keys.
const VISIBLE_HEIGHT = `(function(){var d=document.documentElement,v=window.visualViewport;function typing(){var a=document.activeElement;return!!a&&(a.isContentEditable||/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName))}function f(){var h=innerHeight;if(v)h=Math.min(h,v.height*v.scale);if(typing()&&innerHeight-h>140)return;d.style.setProperty("--app-h",h+"px")}f();addEventListener("resize",f);if(v)v.addEventListener("resize",f);addEventListener("focusout",function(){setTimeout(f,350)})})()`;

/**
 * Marks every image once it has loaded (or failed), so globals.css can show a
 * shimmer where a picture is still on its way. Inline and first in <body>, so it
 * hears images in the first HTML as well as every one added later (load and error
 * don't bubble, but they can be caught on the way down).
 *
 * Until React has hydrated the page (ImageReady calls __imgReady), an image is not
 * touched: an attribute React didn't render is a hydration mismatch. Its shimmer is
 * stopped by a rule for its src in a <style> of the script's own instead, and the
 * attribute is set once React is in. A few seconds in, it stops waiting regardless.
 *
 * A picture that fails is asked for again, three times, waiting longer each time: the
 * picture host turns requests away for a moment when it's busy, and a card stayed broken.
 */
const IMAGE_READY = `(function(){var ok=false,q=[],st;function set(t){t.setAttribute("data-loaded","")}function m(e){var t=e.target;if(!t||t.tagName!=="IMG")return;var s=t.getAttribute("src");if(e.type==="error"&&s&&(t.__src===s?++t.__n:(t.__src=s,t.__n=1))<4){t.removeAttribute("data-loaded");return void setTimeout(function(){if(t.isConnected&&t.getAttribute("src")===s)t.src=s},t.__n*t.__n*1000+Math.random()*700)}if(ok)return set(t);q.push(t);if(!s)return;if(!st){st=document.createElement("style");document.head.appendChild(st)}st.textContent+='img[src="'+s.replace(/[\\\\"]/g,"\\\\$&")+'"]{animation:none!important;background:none!important}'}window.__imgReady=function(){if(ok)return;ok=true;q.forEach(set);q=[];if(st)st.remove()};setTimeout(window.__imgReady,5000);document.addEventListener("load",m,true);document.addEventListener("error",m,true)})()`;

const BASE = process.env.NEXT_PUBLIC_BASE_PATH || "";

/** What a chat shows for a shared link (made by scripts/link-picture.mjs). */
const PREVIEW = { url: `${SITE_URL}/link-card.jpg`, width: 1200, height: 630, alt: "Progression Road, in gold over a stone road into the light" };

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: "YGO Progression Road",
  description: ABOUT,
  openGraph: { type: "website", siteName: "YGO Progression Road", title: "YGO Progression Road", description: ABOUT, url: SITE_URL, images: [PREVIEW] },
  twitter: { card: "summary_large_image", title: "YGO Progression Road", description: ABOUT, images: [PREVIEW] },
  // Installed on a phone's home screen it opens as an app (the manifest: app/manifest.ts).
  applicationName: "YGO Road",
  appleWebApp: { capable: true, title: "YGO Road", statusBarStyle: "black" },
  icons: { apple: `${BASE}/icons/apple-touch-icon.png` },
};

// The app is one fixed screen (only its own lists scroll), so the page is never zoomed: a pinch or
// a double tap used to leave it a few percent too big, and then the whole app could be dragged an
// inch off the screen in every direction. (A long press on a card opens it large instead.)
export const viewport: Viewport = {
  themeColor: "#0c0914",
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // The font variables live on <html> so the :root aliases in globals.css
  // (--font-heading → --font-outfit, …) can resolve them.
  return (
    <html lang="en" className={`${inter.variable} ${outfit.variable} ${russo.variable} ${cinzel.variable} ${fell.variable}`} suppressHydrationWarning>
      <body
        className={`h-screen h-dvh overflow-hidden grid grid-rows-[auto_1fr_auto]`}
        style={{ height: "var(--app-h, 100dvh)" }}
        suppressHydrationWarning
      >
        {/* Some phone browsers (Brave's bottom toolbar, for one) leave 100dvh taller
            than what is visible, which hides the tab bar and the pack opener's
            buttons behind the toolbar. Size the app from what is actually visible. */}
        <script dangerouslySetInnerHTML={{ __html: VISIBLE_HEIGHT }} />
        <script dangerouslySetInnerHTML={{ __html: IMAGE_READY }} />
        <ImageReady />
        <AuthProvider>
        <ProgressionProvider>
        <NotificationsProvider>
          <GlobalBackground />
          <CardEraSync />
          {/* Row 1 (auto): the ONE persistent nav. AppNav shows it only on the
              app-zone pages that opted in; it never unmounts or animates across
              those navigations, so it stays identical. */}
          <AppNav />
          {/* Row 2 (1fr): the routed page. min-h-0/min-w-0 let a page's own
              inner scroll containers work; relative anchors deck-builder's
              absolutely-positioned ScaleWrapper to this row (below the nav). */}
          <main className="relative row-start-2 min-h-0 min-w-0"><SeriesGate>{children}</SeriesGate></main>
          {/* Row 3 (auto): the phone tab bar, on the same pages as the nav. */}
          <PhoneTabBar />
          {/* The game's alert / confirm tablets, shown over everything. */}
          <GameDialogHost />
          <ReportBug />
          {/* A long press on any card (touch screens) opens its details. */}
          <LongPressDetails />
          <UiSound />
          <BackgroundMusic />
          <PushLanding />
        </NotificationsProvider>
        </ProgressionProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
