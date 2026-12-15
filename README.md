# sajn embed SDK

Show the sajn signing page inside your own web application. Your server creates an embed session through the sajn API, and the SDK shows the signing page in an iframe on your page.

> **Beta.** 1.0 is in beta and published under the `beta` tag on npm. It can change in ways that break your integration before the first stable release, estimated for November 2026. Pin the exact version. For production, 0.x (embedding v1) is stable.

Full guide: [Embedded signing](https://docs.sajn.se/guides/embedding-v2/overview).

## Packages

| Package | Version | For |
|---------|---------|-----|
| [`@sajn/embed-js`](packages/vanilla) | 1.0.0-beta.2 | Any web page. Exports `createSigningEmbed` and `createEditorEmbed`. |
| [`@sajn/embed-react`](packages/react) | 1.0.0-beta.2 | React 18 and 19. Exports `<SigningEmbed>` and `<EditorEmbed>`. |
| [`@sajn/embed-vue`](packages/vue) | 1.0.0-beta.2 | Vue 3.3 and later. Exports `<SigningEmbed>` and `<EditorEmbed>`. |
| [`@sajn/embed-react-native`](packages/react-native) | 1.0.0-beta.2 | React Native apps on iOS and Android. Exports `<SigningEmbed>`. |

The React and Vue packages wrap `@sajn/embed-js`.

## Before you begin

- sajn turns on embedded signing for each organization. Contact [hej@sajn.se](mailto:hej@sajn.se).
- Add the domains that show the signing page in the sajn app, under **Inställningar** > **Utvecklare** > **Inbäddning** (Settings > Developer > Embedding). `*.example.com` covers subdomains, not `example.com` itself.
- Create and send the document through the API, with the party's `delivery` set to `[]`.

## Create a session on your server

Call `POST /api/v1/embed-sessions` with your API key and API version `2026-10`, and return only the `clientSecret` to the browser:

```javascript
app.post("/api/sajn/embed-session", requireSignedInUser, async (req, res) => {
  const { documentId, partyId } = await findSigningForUser(req.user.id);

  const response = await fetch("https://app.sajn.se/api/v1/embed-sessions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.SAJN_API_KEY}`,
      "Sajn-Version": "2026-10",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      documentId,
      partyId,
      origins: ["https://app.example.com"],
      features: { rejection: true },
    }),
  });
  const session = await response.json();
  if (!response.ok) return res.status(502).json({ message: session.userMessage });

  res.json({ clientSecret: session.clientSecret });
});
```

The SDK calls your endpoint again each time a session ends, so create a new session on every call. A client secret is redeemable for 10 minutes. A session ends after an hour without activity, and after 24 hours at most.

## Show the signing page

### JavaScript

```javascript
import { createSigningEmbed } from "@sajn/embed-js";

const embed = createSigningEmbed({
  container: document.getElementById("signing"),
  fetchClientSecret: async () => {
    const response = await fetch("/api/sajn/embed-session", { method: "POST" });
    if (!response.ok) throw new Error("Signing isn't available right now.");
    return (await response.json()).clientSecret;
  },
  onSigned: ({ documentId, partyId }) => console.log("Signed", documentId, partyId),
  onError: ({ code, message }) => console.error(code, message),
});

// Later
embed.destroy();
```

The React, Vue, and CDN examples use the same `fetchClientSecret` function.

### React

```tsx
import { SigningEmbed } from "@sajn/embed-react";

export const SigningPage = () => (
  <SigningEmbed
    fetchClientSecret={fetchClientSecret}
    style={{ height: "80vh" }}
    onSigned={(ids) => console.log("Signed", ids)}
  />
);
```

### Vue

```vue
<script setup lang="ts">
import { SigningEmbed } from "@sajn/embed-vue";
</script>

<template>
  <SigningEmbed
    :fetch-client-secret="fetchClientSecret"
    style="height: 80vh"
    @signed="(ids) => console.log('Signed', ids)"
  />
</template>
```

### CDN

Always pin the version:

```html
<script src="https://unpkg.com/@sajn/embed-js@1.0.0-beta.2/dist/index.umd.js"></script>
<script>
  sajn.createSigningEmbed({ container: document.getElementById("signing"), fetchClientSecret });
</script>
```

## Events

Events are hints. Confirm outcomes on your server with the `document.party.signed` webhook.

| Callback | Vue event | When |
|----------|-----------|------|
| `onReady` | `@ready` | The document rendered, and the party can act. |
| `onSigned` | `@signed` | The party signed. |
| `onRejected` | `@rejected` | The party rejected the document. Carries `reasonGiven`. |
| `onFieldsSubmitted` | `@fields-submitted` | The party submitted their form fields. |
| `onVerified` | `@verified` | The party passed the access check. |
| `onStateChange` | `@state-change` | The signing state changed. |
| `onResize` | `@resize` | The content height changed, in `inline` mode. |
| `onSessionExpired` | `@session-expired` | The session ended, and the SDK is fetching a new one. |
| `onError` | `@error` | An error occurred, with a `code` and a `message`. |

Every event except `onResize`, `onSessionExpired`, and `onError` carries `documentId`, `partyId`, and `externalId`. For the error codes, the appearance options, and troubleshooting, see the [full guide](https://docs.sajn.se/guides/embedding-v2/overview).

## Edit a draft in your page

The editor embed shows the sajn document editor for one draft. Your users edit the content, and depending on the session, the parties, the design, and the sections, without leaving your application.

### Create an editor session on your server

Use an API key in an Enterprise workspace where sajn has enabled draft editing. Enabling embedded signing alone does not allow editor sessions. Check the user’s draft access on your server every time the SDK requests a secret. Call `POST /api/v1/documents/{documentId}/editor-sessions` with API version `2026-10`, and return only the `clientSecret` to the browser:

```javascript
const response = await fetch(`https://app.sajn.se/api/v1/documents/${documentId}/editor-sessions`, {
  method: "POST",
  headers: {
    Authorization: `Bearer ${process.env.SAJN_API_KEY}`,
    "Sajn-Version": "2026-10",
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    origins: ["https://app.example.com"],
    permissions: {
      content: true,
      parties: { add: true, edit: true },
      settings: { reminders: true, language: true },
      signatureMethods: ["SE_BANKID", "CLICK_TO_SIGN"],
      sections: ["TEXT", "TABLE"],
    },
    externalUserId: "user_8f2c",
    action: "return",
  }),
});
```

| Field | Default | Description |
|-------|---------|-------------|
| `origins` | Required | The origins allowed to frame the editor. |
| `permissions.content` | `true` | The user can rename the draft, edit its content, assign fields to existing parties, and fill in variable values. |
| `permissions.fieldsOnly` | `false` | The user can edit only recipient fields in existing text, form, and PDF sections. It overrides `content`. If `sections` includes `FORM`, the user can also add form sections. The editor opens the fields panel by default. |
| `permissions.parties` | `false` | `true` allows every party action. An object allows only the actions set to `true`: `add`, `edit`, `remove`, and `reorder`. `reorder` changes the signing order and switches between sequential and parallel signing. An omitted action is denied. |
| `permissions.signatureMethods` | All methods in the workspace | Limits the signature methods the user can choose for parties and for sending. The user can choose only a method that is both listed and available in the workspace. `NONE` and `MANUAL` are not accepted. |
| `permissions.design` | `false` | The user can change the document's design. |
| `permissions.settings` | `false` | `true` allows every setting. An object allows only the settings set to `true`: `deadline`, `afterExpiry`, `reminders`, `language`, `verification`, `forceRead`, `delegation`, `copies`, and `schedule`. An omitted setting is denied. `schedule` takes effect only with `action: "send"`. |
| `permissions.comments` | `false` | The user can read and write shared comments on the draft. |
| `permissions.versionHistory` | `false` | The user can see the draft's version history. It does not let the user restore a version. |
| `permissions.sections` | All supported types | The section types the user can add. An empty array prevents new sections. The allowed types are `TEXT`, `PDF`, `FORM`, `TABLE`, `PRODUCT_TABLE`, `SPACER`, `PAGE_BREAK`, and `DURATION`. |
| `startPanel` | None | The panel that opens first: `parties`, `fields`, `data`, `content`, `settings`, `design`, `comments`, or `versionHistory`. If the session does not allow that panel, the editor opens an allowed one. It grants no permission. |
| `externalUserId` | None | Your stable ID for the person who edits, up to 128 characters. sajn stores it for internal attribution. It grants no access and does not change the sender, who is the API key's user. |
| `appearance` | None | The same appearance tokens as an embed session. |
| `action` | `return` | `return` saves the draft and hands control back to your page. `send` sends the document. |
| `buttonLabel` | None | The label on the button that ends the session. |

To revoke a session, call `DELETE /api/v1/embed-sessions/{sessionId}`. The editor calls `onError` with `session_revoked` and does not request another secret.

### Show the editor

```javascript
import { createEditorEmbed } from "@sajn/embed-js";

const editor = createEditorEmbed({
  container: document.getElementById("editor"),
  fetchClientSecret,
  onSaved: ({ documentId }) => console.log("Saved", documentId),
  onSent: ({ documentId }) => console.log("Sent", documentId),
  onClosed: () => editor.destroy(),
  onError: ({ code, message }) => console.error(code, message),
});
```

React exports `<EditorEmbed>` and Vue exports `<EditorEmbed>`, with the same callbacks as props and events.

The editor fills its container and never grows to fit its content, so give the container a height. Set appearance when creating the session on your server.

| Callback | Vue event | When |
|----------|-----------|------|
| `onReady` | `@ready` | The editor rendered. Carries `documentId` and `loadMs`. |
| `onSaved` | `@saved` | The draft is saved. In a `return` session, the user finished editing. In a `send` session, the user scheduled the send, and the event carries `scheduledAt`, a UTC ISO 8601 timestamp. |
| `onSent` | `@sent` | The document was sent, in a `send` session. A scheduled send calls `onSaved` instead. |
| `onClosed` | `@closed` | The user closed the editor. If they chose to leave offline, the event carries `saved: false`. |
| `onSessionExpired` | `@session-expired` | The session ended, and the SDK is fetching a new one. |
| `onError` | `@error` | An error occurred, with a `code` and a `message`. |

Unmount the editor or call `destroy()` after `onSaved`, `onSent` or `onClosed`. Destroying the frame does not save it. Confirm delivery on your server with a webhook. On an offline exit, revoke the session from your backend when connectivity returns.

## Versions

1.0 is a new, session-based API. 0.x used the party's signing token and the v1 frame routes, and keeps working until sajn retires them, 12 months after v2 is generally available. To move from 0.x, see [Migrate from embed v1](https://docs.sajn.se/guides/embedding-v2/migrate-from-v1) and [CHANGELOG.md](CHANGELOG.md).

## Get help

Open an issue on GitHub for bugs or questions. Enterprise customers can also write to [dev@sajn.se](mailto:dev@sajn.se).
