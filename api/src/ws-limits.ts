import type { WebSocket } from 'ws';

/** WebSocket close codes used when a client is turned away (RFC 6455). */
export const WS_POLICY_VIOLATION = 1008;
export const WS_TRY_AGAIN_LATER = 1013;

/** Closes a socket that's flooding the server (policy violation); a client that doesn't hang up is cut off a moment later. */
export function hangUp(socket: WebSocket): void {
    if (socket.readyState !== socket.OPEN) return;
    socket.close(WS_POLICY_VIOLATION, 'Too many messages');
    setTimeout(() => socket.terminate(), 1000).unref();
}

/**
 * A budget of messages for one socket: `burst` at once, refilled at `perSecond`. Returns the
 * charge for one message: true while it's within the budget. Once the budget is spent the socket
 * is hung up on, and everything after is refused. The limits are set far above what the game's
 * own pages send, so only a flood trips them.
 */
export function messageBudget(socket: WebSocket, { burst, perSecond }: { burst: number; perSecond: number }): () => boolean {
    let tokens = burst;
    let last = Date.now();
    let cut = false;
    return () => {
        if (cut) return false;
        const now = Date.now();
        tokens = Math.min(burst, tokens + ((now - last) / 1000) * perSecond);
        last = now;
        if (tokens >= 1) {
            tokens -= 1;
            return true;
        }
        cut = true;
        hangUp(socket);
        return false;
    };
}
