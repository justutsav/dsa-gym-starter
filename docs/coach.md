[DSA Gym](../README.md) › The coach

# The coach

The coach is a coding agent on your laptop. It runs in your `gym/` folder, follows the rules in `gym/CLAUDE.md`, and sits in the
pane on the right of the app.

- [Which agent](#which-agent)
- [Talk to it](#talk-to-it)
- [What it does and does not do](#what-it-does-and-does-not-do)
- [Use an API key](#use-an-api-key)
- [Without a coach](#without-a-coach)

## Which agent

You need one of these. Install commands are in [step 4 of the install](install-linux.md#4-one-coding-agent-your-coach).

| Agent | Account | What it costs | Tested as the coach |
|---|---|---|---|
| **Antigravity CLI**, the default | Google, from age 18 | free with a personal account, up to a weekly limit | not with an account yet |
| **Claude Code** | Claude | your Claude plan, or an API key | yes, the coach is built with it |
| **Codex** | OpenAI | your ChatGPT plan, or an OpenRouter key | yes, the chat |
| **OpenCode** | none | free models | yes, the chat |
| **Gemini CLI** | Google | a paid Gemini API key or a company licence | not with an account yet |
| A command of your own | yours | yours | terminal only, no chat |

- **Gemini CLI**: Google moved personal accounts to Antigravity CLI on 18 June 2026.
- **OpenCode**: the limit of its free models is not published, and on some connections the first message already reaches it.
  It may use free chats to improve its service. Under legal age, its terms ask for a parent's permission.

Change the agent any time in **Settings**, "Profile, handles and agent". Today's chat stays: the new coach is told how it ended.

## Talk to it

- **Hint**, **Review** and **New problem** are buttons above the chat. For anything else, just write.
- **Chat | Terminal** at the bottom of the pane switches between the chat and the agent's own terminal. It is one conversation
  in two views.
- Paste or drop images into the chat (Claude Code and Codex).
- To talk to it from a terminal of your own, open your agent in `gym/`. For Claude Code:

```bash
cd ~/dsa-gym/gym && claude
```

## What it does and does not do

- It **never edits your code**: a permission rule blocks writes to `workspace/`. Asked for corrected code, it changes only the
  wrong lines of yours.
- A faster way to solve something goes to the **Advice** tab.
- It keeps `gym/learnings.md`, its notebook about you, and edits your notes when you ask.
- Problems you bring from outside the app are coached the same way and never touch a score.

## Use an API key

Optional. With a key you need no Claude or ChatGPT subscription. Paste it under **API key** on the setup screen, or later in
**Settings**, "Profile, handles and agent".

| Key | Works with | Billed to |
|---|---|---|
| **OpenRouter** (`sk-or-`) | Claude Code and Codex. OpenCode too, when its Model field names a model as `openrouter/...`. Not Antigravity CLI or Gemini CLI | your OpenRouter credit |
| **Claude API** (`sk-ant-`) | Claude Code, with the model and effort you pick | your Anthropic account |

**OpenRouter, step by step**

1. Make a key at [openrouter.ai/settings/keys](https://openrouter.ai/settings/keys) and give it a credit limit there.
2. Paste it in the app.
3. Optional: a model, such as `~anthropic/claude-sonnet-latest` or `openai/gpt-5`. Blank means the agent's default.

If Claude Code was signed in to a Claude account before, run `/logout` once in the coach pane, so that the key is used.

**Claude API key**: the button under the chat switches between the key and your plan. Your own Claude tabs stay on your plan.

**How the key is kept**

- In a file only your user can read (mode 600), such as `~/.config/dsa-gym/openrouter.key`. It is outside the gym folder and the
  app folder, so no backup or update touches it.
- The app never shows it again (only its last four characters) and never logs it. Only the coach's agent gets it.
- The trash button in Settings deletes it.

## Without a coach

The judge never depends on the coach. With no internet or no usage left, every problem on disk still runs and submits.
