import { API_BASE } from "@/lib/auth-client";
import { apiRequest } from "@/lib/repo/remote";

/** What goes with a report, besides what the player writes: the form lists exactly this. */
export interface BugContext { screen: string; size: string; device: string; version: string }
export interface BugReport {
    id: string;
    from: string;
    guest: boolean;
    text: string;
    context: BugContext;
    hasPicture: boolean;
    hasDuel: boolean;
    done: boolean;
    createdAt: string;
}

/** Opens the form (ReportBug, in the layout) from anywhere; from a duel, with the duel. */
type Listener = (about: { duelId?: string }) => void;
let listener: Listener | null = null;
export const openBugReport = (about: { duelId?: string } = {}) => listener?.(about);
export function onBugReport(l: Listener): () => void {
    listener = l;
    return () => void (listener === l && (listener = null));
}

export function bugContext(): BugContext {
    // (Without the address's query: a link's code isn't ours to send.)
    return {
        screen: location.pathname.slice(0, 120),
        size: `${innerWidth}x${innerHeight} @${Math.round(devicePixelRatio * 100) / 100}`,
        device: navigator.userAgent.slice(0, 300),
        version: process.env.NEXT_PUBLIC_VERSION || "development",
    };
}

/** The server takes 400KB, decoded. */
const MAX_CHARS = Math.floor((380 * 1024 * 4) / 3);
/** A screenshot made small enough to send and still read: a data: URL. Throws if the file isn't a picture. */
export async function shrinkScreenshot(file: Blob): Promise<string> {
    const picture = await createImageBitmap(file, { imageOrientation: "from-image" });
    try {
        for (const [side, quality] of [[1800, 0.82], [1500, 0.7], [1200, 0.6], [900, 0.5]] as const) {
            const by = Math.min(1, side / Math.max(picture.width, picture.height)), canvas = document.createElement("canvas");
            canvas.width = Math.max(1, Math.round(picture.width * by));
            canvas.height = Math.max(1, Math.round(picture.height * by));
            const pen = canvas.getContext("2d");
            if (!pen) break;
            pen.imageSmoothingQuality = "high";
            pen.drawImage(picture, 0, 0, canvas.width, canvas.height);
            const webp = canvas.toDataURL("image/webp", quality), url = webp.startsWith("data:image/webp") ? webp : canvas.toDataURL("image/jpeg", quality);
            if (url.length <= MAX_CHARS) return url;
        }
    } finally {
        picture.close();
    }
    throw new Error("too big");
}

export const sendBugReport = (report: { text: string; context: BugContext; image?: string; duelId?: string }) => apiRequest("POST", "/api/bug-reports", report);

/* For the admins' page. */
export const listBugReports = (before?: string) => apiRequest<{ reports: BugReport[]; more: boolean }>("GET", `/api/bug-reports${before ? `?before=${before}` : ""}`);
export const setBugDone = (id: string, done: boolean) => apiRequest("PUT", `/api/bug-reports/${id}`, { done });
export const deleteBugReport = (id: string) => apiRequest("DELETE", `/api/bug-reports/${id}`);
export const bugPictureUrl = (id: string) => `${API_BASE}/api/bug-reports/${id}/picture`;
export const bugDuelUrl = (id: string) => `${API_BASE}/api/bug-reports/${id}/duel`;

const MET = "ygo-scarab-met";
/** Whether this device's player has been shown what the scarab is for. */
export function scarabMet(): boolean {
    try {
        return !!localStorage.getItem(MET);
    } catch {
        return true; // (Storage is blocked: better never than every time.)
    }
}
export function meetScarab() {
    try {
        localStorage.setItem(MET, "1");
    } catch {
        /* shown again next time */
    }
}
