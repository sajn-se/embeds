import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { EditorEmbed } from './editor-embed';

const HOST = 'https://app.sajn.se';
const SESSION = `emb_${'a'.repeat(32)}`;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const fromFrame = (frame: HTMLIFrameElement, message: Record<string, unknown>) =>
    window.dispatchEvent(new MessageEvent('message', { data: { source: 'sajn-embed', v: 2, sessionId: SESSION, ...message }, origin: HOST, source: frame.contentWindow }));

describe('<EditorEmbed>', () => {
    let container: HTMLElement;
    let root: Root;

    beforeEach(() => {
        container = document.createElement('div');
        document.body.appendChild(container);
        root = createRoot(container);
    });

    afterEach(() => {
        act(() => root.unmount());
        container.remove();
    });

    it('frames the editor and calls the latest render\'s callbacks without remounting', async () => {
        const first = vi.fn();
        const second = vi.fn();
        const fetchClientSecret = vi.fn(async () => `${SESSION}_secret_x`);

        await act(async () => {
            root.render(<EditorEmbed fetchClientSecret={fetchClientSecret} onSaved={first} style={{ height: 600 }} />);
            await flush();
        });
        await act(async () => root.render(<EditorEmbed fetchClientSecret={fetchClientSecret} onSaved={second} style={{ height: 600 }} />));

        const frame = container.querySelector('iframe') as HTMLIFrameElement;
        expect(frame.src).toBe(`${HOST}/embed/v2/editor/${SESSION}`);
        fromFrame(frame, { type: 'embed.hello', seq: 1, data: { protocol: '2.1' } });
        fromFrame(frame, { type: 'editor.saved', seq: 2, data: { documentId: 'doc', scheduledAt: '2026-01-01T09:00:00.000Z' } });

        expect(fetchClientSecret).toHaveBeenCalledTimes(1);
        expect(first).not.toHaveBeenCalled();
        expect(second).toHaveBeenCalledWith({ documentId: 'doc', scheduledAt: '2026-01-01T09:00:00.000Z' });
    });

    it('removes the frame on unmount', async () => {
        await act(async () => {
            root.render(<EditorEmbed fetchClientSecret={async () => `${SESSION}_secret_x`} />);
            await flush();
        });

        act(() => root.render(<></>));
        expect(container.querySelector('iframe')).toBeNull();
    });
});
