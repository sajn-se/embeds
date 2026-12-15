'use client';

import { useEffect, useRef, type CSSProperties } from 'react';

import { createEditorEmbed, type EditorEmbedCallbacks } from '@sajn/embed-js';

export type EditorEmbedProps = EditorEmbedCallbacks & {
    fetchClientSecret: () => Promise<string>;
    host?: string;
    title?: string;
    /** How long to wait for a client secret, and then for the frame, before `bootstrap_timeout`. Defaults to 10000. */
    bootstrapTimeoutMs?: number;
    className?: string;
    /** Give the container a height here or through `className`: the editor fills it and never grows to fit its content. */
    style?: CSSProperties;
};

export const EditorEmbed = ({ fetchClientSecret, host, title, bootstrapTimeoutMs, className, style, ...callbacks }: EditorEmbedProps) => {
    const containerRef = useRef<HTMLDivElement>(null);

    // Read through a ref, so a new inline callback each render never remounts the frame or fires a stale closure.
    const latest = useRef({ fetchClientSecret, callbacks });
    latest.current = { fetchClientSecret, callbacks };

    useEffect(() => {
        const container = containerRef.current;
        if (!container) return;

        const forward = <K extends keyof EditorEmbedCallbacks>(key: K) =>
            ((...args: unknown[]) => (latest.current.callbacks[key] as ((...a: unknown[]) => void) | undefined)?.(...args)) as NonNullable<EditorEmbedCallbacks[K]>;

        const instance = createEditorEmbed({
            container,
            host,
            title,
            bootstrapTimeoutMs,
            fetchClientSecret: () => latest.current.fetchClientSecret(),
            onReady: forward('onReady'),
            onSaved: forward('onSaved'),
            onSent: forward('onSent'),
            onClosed: forward('onClosed'),
            onSessionExpired: forward('onSessionExpired'),
            onError: forward('onError'),
        });

        return () => instance.destroy();
    }, [host, title, bootstrapTimeoutMs]);

    return <div ref={containerRef} className={className} style={style} />;
};
