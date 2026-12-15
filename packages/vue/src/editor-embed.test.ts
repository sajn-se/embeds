import { createApp, h, type App } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import EditorEmbed from './EditorEmbed.vue';

const HOST = 'https://app.sajn.se';
const SESSION = `emb_${'a'.repeat(32)}`;

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('<EditorEmbed> (Vue)', () => {
    let container: HTMLElement;
    let app: App | null = null;

    beforeEach(() => {
        container = document.createElement('div');
        document.body.appendChild(container);
    });

    afterEach(() => {
        app?.unmount();
        app = null;
        container.remove();
    });

    it('frames the editor, emits its events, and removes the frame on unmount', async () => {
        const onSent = vi.fn();
        const onSaved = vi.fn();
        app = createApp({ render: () => h(EditorEmbed, { fetchClientSecret: async () => `${SESSION}_secret_x`, onSent, onSaved }) });
        app.mount(container);
        await flush();

        const frame = container.querySelector('iframe') as HTMLIFrameElement;
        expect(frame.src).toBe(`${HOST}/embed/v2/editor/${SESSION}`);
        window.dispatchEvent(new MessageEvent('message', {
            data: { source: 'sajn-embed', v: 2, type: 'editor.sent', seq: 1, sessionId: SESSION, data: { documentId: 'doc' } },
            origin: HOST,
            source: frame.contentWindow,
        }));
        expect(onSent).toHaveBeenCalledWith({ documentId: 'doc' });
        window.dispatchEvent(new MessageEvent('message', {
            data: { source: 'sajn-embed', v: 2, type: 'editor.saved', seq: 2, sessionId: SESSION, data: { documentId: 'doc', scheduledAt: '2026-01-01T09:00:00.000Z' } },
            origin: HOST,
            source: frame.contentWindow,
        }));
        expect(onSaved).toHaveBeenCalledWith({ documentId: 'doc', scheduledAt: '2026-01-01T09:00:00.000Z' });

        app.unmount();
        app = null;
        expect(container.querySelector('iframe')).toBeNull();
    });
});
