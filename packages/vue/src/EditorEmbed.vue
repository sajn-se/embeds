<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';

import { createEditorEmbed, type EditorEmbed, type EditorEmbedError, type EditorClosed, type EditorIds, type EditorReady, type EditorSaved } from '@sajn/embed-js';

const props = defineProps<{
    fetchClientSecret: () => Promise<string>;
    host?: string;
    title?: string;
    /** How long to wait for a client secret, and then for the frame, before `bootstrap_timeout`. Defaults to 10000. */
    bootstrapTimeoutMs?: number;
}>();

const emit = defineEmits<{
    ready: [ready: EditorReady];
    saved: [saved: EditorSaved];
    sent: [ids: EditorIds];
    closed: [ids: EditorClosed];
    sessionExpired: [];
    error: [error: EditorEmbedError];
}>();

const container = ref<HTMLDivElement | null>(null);
let instance: EditorEmbed | null = null;

onMounted(() => {
    if (!container.value) return;

    instance = createEditorEmbed({
        container: container.value,
        host: props.host,
        title: props.title,
        bootstrapTimeoutMs: props.bootstrapTimeoutMs,
        fetchClientSecret: () => props.fetchClientSecret(),
        onReady: (ready) => emit('ready', ready),
        onSaved: (saved) => emit('saved', saved),
        onSent: (ids) => emit('sent', ids),
        onClosed: (ids) => emit('closed', ids),
        onSessionExpired: () => emit('sessionExpired'),
        onError: (error) => emit('error', error),
    });
});

onBeforeUnmount(() => {
    instance?.destroy();
    instance = null;
});
</script>

<template>
    <div ref="container" />
</template>
