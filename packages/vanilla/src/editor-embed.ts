import {
    MESSAGE_SOURCE,
    PROTOCOL_VERSION,
    isEnvelope,
    sessionIdFromSecret,
    type EditorClosed,
    type EditorEvent,
    type EditorIds,
    type EditorReady,
    type EditorSaved,
    type EmbedErrorCode,
} from './protocol';

declare const __SDK_VERSION__: string;

const DEFAULT_HOST = 'https://app.sajn.se';
const INIT_INTERVAL_MS = 500;
const DEFAULT_BOOTSTRAP_TIMEOUT_MS = 10_000;
const MAX_RESTARTS_PER_MINUTE = 3;
const FRAME_TIMEOUT_MESSAGE = 'The sajn frame did not answer. Check the session origins and your organization\'s embed domains.';

export type EditorEmbedError = { code: EmbedErrorCode; message: string };

export type EditorEmbedCallbacks = {
    onReady?: (ready: EditorReady) => void;
    /** The draft is saved: the user finished editing in a session with `action: 'return'`, or scheduled the send, which sets `scheduledAt`. */
    onSaved?: (saved: EditorSaved) => void;
    /** The document was sent, in a session with `action: 'send'`. A scheduled send calls `onSaved` instead. */
    onSent?: (ids: EditorIds) => void;
    /** The user left the editor. An offline exit carries saved: false. */
    onClosed?: (ids: EditorClosed) => void;
    onSessionExpired?: () => void;
    onError?: (error: EditorEmbedError) => void;
};

export type EditorEmbedOptions = EditorEmbedCallbacks & {
    /** The element the frame fills. Give it a height: the editor never grows to fit its content. */
    container: HTMLElement;
    /** Calls your backend, which calls `POST /api/v1/documents/:id/editor-sessions` and returns its `clientSecret`. Called again on session expiry. */
    fetchClientSecret: () => Promise<string>;
    /** Defaults to https://app.sajn.se. */
    host?: string;
    /** The frame's accessible name. */
    title?: string;
    bootstrapTimeoutMs?: number;
};

export type EditorEmbed = {
    destroy: () => void;
};

const isString = (value: unknown): value is string => typeof value === 'string';
const isUtcTimestamp = (value: unknown): value is string =>
    isString(value) && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(value) && !Number.isNaN(Date.parse(value));

// The frame is trusted only as far as its origin; a malformed event is dropped, never forwarded to the host's callbacks.
const toEditorEvent = (type: string, data: Record<string, unknown>): EditorEvent | null => {
    switch (type) {
        case 'embed.hello':
            return isString(data.protocol) ? { type, data: { protocol: data.protocol } } : null;
        case 'embed.ready':
            return isString(data.documentId) && typeof data.loadMs === 'number' ? { type, data: { documentId: data.documentId, loadMs: data.loadMs } } : null;
        case 'editor.saved':
            if (!isString(data.documentId)) return null;
            if (data.scheduledAt === undefined) return { type, data: { documentId: data.documentId } };
            return isUtcTimestamp(data.scheduledAt) ? { type, data: { documentId: data.documentId, scheduledAt: data.scheduledAt } } : null;
        case 'editor.sent':
            return isString(data.documentId) ? { type, data: { documentId: data.documentId } } : null;
        case 'editor.closed':
            if (data.saved !== undefined && data.saved !== false) return null;
            if (data.saved === false && isString(data.documentId)) return { type, data: { documentId: data.documentId, saved: false } };
            return isString(data.documentId) ? { type, data: { documentId: data.documentId } } : null;
        case 'embed.error':
            return isString(data.code) && isString(data.message) ? { type, data: { code: data.code as EmbedErrorCode, message: data.message } } : null;
        case 'embed.session_expired':
            return { type, data: {} };
        default:
            return null;
    }
};

export const createEditorEmbed = (options: EditorEmbedOptions): EditorEmbed => {
    const host = options.host ?? DEFAULT_HOST;
    const hostOrigin = new URL(host).origin;
    const bootstrapTimeoutMs = options.bootstrapTimeoutMs ?? DEFAULT_BOOTSTRAP_TIMEOUT_MS;

    let iframe: HTMLIFrameElement | null = null;
    let sessionId: string | null = null;
    let lastSeq = 0;
    let isConnected = false;
    let isDestroyed = false;
    let initTimer: ReturnType<typeof setInterval> | null = null;
    let timeoutTimer: ReturnType<typeof setTimeout> | null = null;
    const restarts: number[] = [];

    const fail = (error: EditorEmbedError) => options.onError?.(error);

    const post = (type: string, data: unknown) => {
        iframe?.contentWindow?.postMessage({ source: MESSAGE_SOURCE, v: 2, type, data }, hostOrigin);
    };

    const stopBootstrap = () => {
        if (initTimer) clearInterval(initTimer);
        if (timeoutTimer) clearTimeout(timeoutTimer);
        initTimer = null;
        timeoutTimer = null;
    };

    const armTimeout = (message: string) => {
        if (timeoutTimer) clearTimeout(timeoutTimer);
        timeoutTimer = setTimeout(() => {
            stopBootstrap();
            if (!isConnected) fail({ code: 'bootstrap_timeout', message });
        }, bootstrapTimeoutMs);
    };

    const handleEvent = (event: EditorEvent) => {
        switch (event.type) {
            case 'embed.hello':
                isConnected = true;
                stopBootstrap();
                return;
            case 'embed.ready':
                return options.onReady?.(event.data);
            case 'editor.saved':
                return options.onSaved?.(event.data);
            case 'editor.sent':
                return options.onSent?.(event.data);
            case 'editor.closed':
                return options.onClosed?.(event.data);
            case 'embed.error':
                stopBootstrap();
                return fail(event.data);
            case 'embed.session_expired':
                options.onSessionExpired?.();
                void restart();
                return;
        }
    };

    const onMessage = (event: MessageEvent) => {
        if (!iframe || event.source !== iframe.contentWindow || event.origin !== hostOrigin) return;
        if (!isEnvelope(event.data) || event.data.sessionId !== sessionId) return;
        // A reloaded frame document starts its sequence over, and always opens with hello.
        if (event.data.type !== 'embed.hello' && event.data.seq <= lastSeq) return;

        const editorEvent = toEditorEvent(event.data.type, event.data.data as Record<string, unknown>);
        if (!editorEvent) return;

        lastSeq = event.data.seq;
        handleEvent(editorEvent);
    };

    const mount = async () => {
        let clientSecret: string;

        isConnected = false;
        armTimeout('fetchClientSecret did not return a client secret.');

        try {
            clientSecret = await options.fetchClientSecret();
        } catch (error) {
            stopBootstrap();
            fail({ code: 'client_secret_failed', message: error instanceof Error ? error.message : String(error) });
            return;
        }

        if (isDestroyed) return;

        const id = sessionIdFromSecret(clientSecret);
        if (!id) {
            stopBootstrap();
            fail({ code: 'client_secret_failed', message: 'fetchClientSecret returned something that is not an embed session client secret' });
            return;
        }

        sessionId = id;
        lastSeq = 0;

        const frame = document.createElement('iframe');
        frame.src = new URL(`/embed/v2/editor/${id}`, host).toString();
        frame.title = options.title ?? 'Redigera dokument';
        frame.allow = 'clipboard-write';
        frame.referrerPolicy = 'strict-origin-when-cross-origin';
        frame.style.border = '0';
        frame.style.width = '100%';
        frame.style.height = '100%';
        frame.style.display = 'block';

        const sendInit = () => post('embed.init', {
            clientSecret,
            protocol: PROTOCOL_VERSION,
            sdkVersion: __SDK_VERSION__,
            capabilities: [],
        });

        // Every frame document needs its own handshake, including one the frame reloaded by itself.
        frame.addEventListener('load', () => {
            if (isDestroyed) return;
            isConnected = false;
            lastSeq = 0;
            stopBootstrap();
            sendInit();
            initTimer = setInterval(sendInit, INIT_INTERVAL_MS);
            armTimeout(FRAME_TIMEOUT_MESSAGE);
        });

        armTimeout(FRAME_TIMEOUT_MESSAGE);
        iframe?.remove();
        iframe = frame;
        options.container.appendChild(frame);
    };

    const restart = async () => {
        const now = Date.now();
        while (restarts.length && now - restarts[0] > 60_000) restarts.shift();
        if (restarts.length >= MAX_RESTARTS_PER_MINUTE) {
            fail({ code: 'session_expired', message: 'Sessions keep expiring right after they start.' });
            return;
        }

        restarts.push(now);
        stopBootstrap();
        await mount();
    };

    window.addEventListener('message', onMessage);
    void mount();

    return {
        destroy: () => {
            isDestroyed = true;
            stopBootstrap();
            window.removeEventListener('message', onMessage);
            iframe?.remove();
            iframe = null;
            sessionId = null;
        },
    };
};
