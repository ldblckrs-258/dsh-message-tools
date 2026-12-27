# dsh-message-tools

[![npm](https://img.shields.io/npm/v/dsh-message-tools)](https://www.npmjs.com/package/dsh-message-tools)

English | [Tiếng Việt](README.vi.md)

A [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (DSH) plugin that adds four tools to the chat:

- Run a sent message again.
- Rewind to the point before a message was sent.
- Edit a sent message, with or without running it again.
- Edit the model's reply and thinking in a Markdown editor.

![Editing a sent message in its bubble](docs/edit-message.png)

## Requirements

DSH 0.4 with the web interface. Tested on 0.4.0-alpha.1 with simulated model replies; not yet tested with a real model.

## Install

In DSH, open **Plugins**, select **Add plugin**, enter `dsh-message-tools`, and select **Install**, then **Enable now**. Restart DSH if it asks you to.

You can also install it from a terminal, then reload the page:

```sh
dsh plugin --profile web add dsh-message-tools
```

## Use

The buttons are under each message. For older replies, point at the reply to show them.

| Button | What it does |
| --- | --- |
| **Run again from here** | Continues in a new conversation from that point and sends the same message again |
| **Rewind to before this message** | Continues in a new conversation that ends just before the message. Nothing runs |
| **Edit message** | Opens the text in place. **Save** only changes it; **Save and run again** also continues from there in a new conversation |
| **Edit reply and thinking** | Opens every reply and thinking part of that turn in a Markdown editor with a preview |

![Editing a reply](docs/edit-reply.png)

- **Running again and rewinding archive the previous conversation** and stop its running work. You can restore it from the archived conversations.
- **Only the conversation is rewound.** Files that the model changed stay as they are.
- **Save changes what the model sees from its next request on.** Later messages stay as they are, and the edit is kept after a restart. The original text also stays in the conversation's log file.
- Attached images and files are kept when a message runs again.
- The new conversation keeps the model, permissions, and plan mode that are selected now, not the ones from when the message was sent.

## Limits

- **Restart DSH after you disable or remove the plugin.** Until then, open conversations that contain edits report an error. After the restart they open with the original text.
- Models that sign their thinking, such as Claude, may ignore edited thinking.
- Search and export use the original text.
- DSH's own **Branch** button drops edits that were saved after the branch point.
- Messages that were compacted cannot be edited, because the model no longer sees them.
- An edit makes the model's prompt cache start again from the edited message.
- DSH has no official way to change how a sent message is shown, so a later DSH version may show the original text of edited messages until this plugin is updated.

## Development

```sh
pnpm install
pnpm test
pnpm build
```

`pnpm build` bundles `client/` into `lib/client.js`. The other files run as they are.

## License

MIT. The packages bundled into `lib/client.js` are listed in [THIRD-PARTY-LICENSES.txt](THIRD-PARTY-LICENSES.txt).
