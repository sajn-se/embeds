import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createEditorEmbed, type EditorEmbed } from './editor-embed';

const HOST = 'https://app.sajn.se';
const SESSION_A = `emb_${'a'.repeat(32)}`;
const SESSION_B = `emb_${'b'.repeat(32)}`;
const secretFor = (sessionId: string) => `${sessionId}_secret_xyz`;

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const frameOf = (container: HTMLElement) => container.querySelector('iframe') as HTMLIFrameElement;

const fromFrame = (frame: HTMLIFrameElement, message: Record<string, unknown>, origin = HOST) =>
    window.dispatchEvent(new MessageEvent('message', { data: { source: 'sajn-embed', v: 2, ...message }, origin, source: frame.contentWindow }));

describe('createEditorEmbed', () => {
    let container: HTMLElement;
    let embed: EditorEmbed | null = null;

    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
        container = document.createElement('div');
        document.body.appendChild(container);
    });

    afterEach(() => {
        embed?.destroy();
        container.remove();
        vi.useRealTimers();
    });

    const mount = async (overrides: Partial<Parameters<typeof createEditorEmbed>[0]> = {}) => {
        embed = createEditorEmbed({ container, fetchClientSecret: async () => secretFor(SESSION_A), ...overrides });
        await flush();
        return frameOf(container);
    };

    it('frames the editor route, fills the container, and sends init with no capabilities until hello', async () => {
        const frame = await mount();
        expect(frame.src).toBe(`${HOST}/embed/v2/editor/${SESSION_A}`);
        expect(frame.style.height).toBe('100%');

        const post = vi.spyOn(frame.contentWindow as Window, 'postMessage');
        frame.dispatchEvent(new Event('load'));
        vi.advanceTimersByTime(1100);
        const inits = post.mock.calls.filter(([message]) => message.type === 'embed.init');
        expect(inits.length).toBeGreaterThanOrEqual(3);
        expect(inits[0]).toEqual([{
            source: 'sajn-embed',
            v: 2,
            type: 'embed.init',
            data: { clientSecret: secretFor(SESSION_A), protocol: '2.1', sdkVersion: 'test', capabilities: [] },
        }, HOST]);

        fromFrame(frame, { type: 'embed.hello', seq: 1, sessionId: SESSION_A, data: { protocol: '2.1' } });
        post.mockClear();
        vi.advanceTimersByTime(2000);
        expect(post).not.toHaveBeenCalled();
    });

    it('forwards ready, saved, sent, and closed', async () => {
        const onReady = vi.fn();
        const onSaved = vi.fn();
        const onSent = vi.fn();
        const onClosed = vi.fn();
        const frame = await mount({ onReady, onSaved, onSent, onClosed });

        fromFrame(frame, { type: 'embed.hello', seq: 1, sessionId: SESSION_A, data: { protocol: '2.1' } });
        fromFrame(frame, { type: 'embed.ready', seq: 2, sessionId: SESSION_A, data: { documentId: 'doc', loadMs: 420 } });
        fromFrame(frame, { type: 'editor.saved', seq: 3, sessionId: SESSION_A, data: { documentId: 'doc' } });
        fromFrame(frame, { type: 'editor.sent', seq: 4, sessionId: SESSION_A, data: { documentId: 'doc' } });
        fromFrame(frame, { type: 'editor.closed', seq: 5, sessionId: SESSION_A, data: { documentId: 'doc' } });

        expect(onReady).toHaveBeenCalledWith({ documentId: 'doc', loadMs: 420 });
        expect(onSaved).toHaveBeenCalledWith({ documentId: 'doc' });
        expect(onSent).toHaveBeenCalledWith({ documentId: 'doc' });
        expect(onClosed).toHaveBeenCalledWith({ documentId: 'doc' });
    });

    it('forwards the time of a scheduled send with the save, and drops a malformed one', async () => {
        const onSaved = vi.fn();
        const onSent = vi.fn();
        const frame = await mount({ onSaved, onSent });
        const saved = { type: 'editor.saved', sessionId: SESSION_A };

        fromFrame(frame, { ...saved, seq: 1, data: { documentId: 'doc', scheduledAt: 1767261600000 } });
        fromFrame(frame, { ...saved, seq: 1, data: { documentId: 'doc', scheduledAt: '2026-01-01 10:00' } });
        fromFrame(frame, { ...saved, seq: 1, data: { documentId: 'doc', scheduledAt: '2026-01-01T10:00:00+01:00' } });
        fromFrame(frame, { ...saved, seq: 1, data: { documentId: 'doc', scheduledAt: '2026-13-01T10:00:00.000Z' } });
        expect(onSaved).not.toHaveBeenCalled();

        fromFrame(frame, { ...saved, seq: 1, data: { documentId: 'doc', scheduledAt: '2026-01-01T09:00:00.000Z', extra: true } });
        expect(onSaved).toHaveBeenCalledExactlyOnceWith({ documentId: 'doc', scheduledAt: '2026-01-01T09:00:00.000Z' });
        expect(onSent).not.toHaveBeenCalled();
    });

    it('reports an offline close without implying that changes were saved', async () => {
        const onClosed = vi.fn();
        const onSaved = vi.fn();
        const frame = await mount({ onClosed, onSaved });
        fromFrame(frame, { type: 'editor.closed', seq: 1, sessionId: SESSION_A, data: { documentId: 'doc', saved: 'false' } });
        fromFrame(frame, { type: 'editor.closed', seq: 2, sessionId: SESSION_A, data: { documentId: 'doc', saved: false } });
        expect(onClosed).toHaveBeenCalledExactlyOnceWith({ documentId: 'doc', saved: false });
        expect(onSaved).not.toHaveBeenCalled();
    });

    it('ignores messages from another origin, another window, another session, out of order, or of the wrong shape', async () => {
        const onSaved = vi.fn();
        const frame = await mount({ onSaved });
        const saved = { type: 'editor.saved', sessionId: SESSION_A, data: { documentId: 'doc' } };

        fromFrame(frame, { ...saved, seq: 1 }, 'https://evil.example.com');
        window.dispatchEvent(new MessageEvent('message', { data: { source: 'sajn-embed', v: 2, ...saved, seq: 1 }, origin: HOST, source: window }));
        fromFrame(frame, { ...saved, seq: 1, sessionId: SESSION_B });
        fromFrame(frame, { ...saved, seq: 1, data: { documentId: 42 } });
        fromFrame(frame, { ...saved, seq: 1, v: 1 });
        expect(onSaved).not.toHaveBeenCalled();

        fromFrame(frame, { ...saved, seq: 2 });
        fromFrame(frame, { ...saved, seq: 2 });
        fromFrame(frame, { ...saved, seq: 1 });
        expect(onSaved).toHaveBeenCalledTimes(1);
    });

    it('never sends appearance, locale, or state commands', async () => {
        const frame = await mount();
        const post = vi.spyOn(frame.contentWindow as Window, 'postMessage');

        frame.dispatchEvent(new Event('load'));
        fromFrame(frame, { type: 'embed.hello', seq: 1, sessionId: SESSION_A, data: { protocol: '2.1' } });

        expect(post.mock.calls.map(([message]) => message.type)).toEqual(['embed.init']);
    });

    it('reports the frame\'s errors and stops the handshake', async () => {
        const onError = vi.fn();
        const frame = await mount({ onError });
        const post = vi.spyOn(frame.contentWindow as Window, 'postMessage');

        frame.dispatchEvent(new Event('load'));
        fromFrame(frame, { type: 'embed.error', seq: 1, sessionId: SESSION_A, data: { code: 'document_unavailable', message: 'Not a draft' } });
        post.mockClear();
        vi.advanceTimersByTime(2000);

        expect(onError).toHaveBeenCalledWith({ code: 'document_unavailable', message: 'Not a draft' });
        expect(post).not.toHaveBeenCalled();
    });

    it('fetches a new session and reframes it when the frame says the session ended', async () => {
        const secrets = [secretFor(SESSION_A), secretFor(SESSION_B)];
        const fetchClientSecret = vi.fn(async () => secrets.shift() as string);
        const onSessionExpired = vi.fn();
        const frame = await mount({ fetchClientSecret, onSessionExpired });

        fromFrame(frame, { type: 'embed.session_expired', seq: 1, sessionId: SESSION_A, data: {} });
        await flush();

        expect(onSessionExpired).toHaveBeenCalledTimes(1);
        expect(frameOf(container).src).toBe(`${HOST}/embed/v2/editor/${SESSION_B}`);
        expect(container.querySelectorAll('iframe')).toHaveLength(1);
    });

    it('rejects a backend that returns something other than a client secret', async () => {
        const onError = vi.fn();
        await mount({ onError, fetchClientSecret: async () => 'sk_live_not_a_secret' });

        expect(onError).toHaveBeenCalledWith(expect.objectContaining({ code: 'client_secret_failed' }));
        expect(container.querySelector('iframe')).toBeNull();
    });

    it('reports a frame that never answers', async () => {
        const onError = vi.fn();
        const frame = await mount({ onError, bootstrapTimeoutMs: 1000 });

        frame.dispatchEvent(new Event('load'));
        vi.advanceTimersByTime(1100);

        expect(onError).toHaveBeenCalledWith(expect.objectContaining({ code: 'bootstrap_timeout' }));
    });

    it('removes the frame, stops listening, and stops the handshake on destroy', async () => {
        const onSaved = vi.fn();
        const frame = await mount({ onSaved });
        const post = vi.spyOn(frame.contentWindow as Window, 'postMessage');
        frame.dispatchEvent(new Event('load'));

        embed?.destroy();
        post.mockClear();
        vi.advanceTimersByTime(2000);
        fromFrame(frame, { type: 'editor.saved', seq: 1, sessionId: SESSION_A, data: { documentId: 'doc' } });

        expect(container.querySelector('iframe')).toBeNull();
        expect(post).not.toHaveBeenCalled();
        expect(onSaved).not.toHaveBeenCalled();
    });
});
