[DSA Gym](../README.md) › Updates, backup and settings

# Updates, backup and settings

- [Update](#update)
- [Back up and reset](#back-up-and-reset)
- [Where things are](#where-things-are)
- [config.json](#configjson)
- [Change the app](#change-the-app)

## Update

When a new version is out, the app shows a card. **Install** moves the app to the new release (a `git` fast-forward, then a build)
and the app restarts on its own.

A folder with your own changes is left alone: update that one by hand. The phone app has [its own updates](phone.md#updates).

## Back up and reset

Everything personal is in `~/dsa-gym/gym/`. Each start of the app makes one local git commit of that folder if anything changed. It
never pushes.

| To reset | Do this |
|---|---|
| one problem | delete `gym/workspace/<id>/` to get the starter code back |
| everything | move `gym/` away, then run `npm run install-launcher` in `app/` for a fresh one |

## Where things are

```
dsa-gym/
├── app/    the app (this repository)
└── gym/    your problems, code, notes and scores; made on install, never pushed
```

## config.json

Most settings are in the app. These are in `gym/config.json`. Close the window and open the app again after editing it.

| Key | Meaning |
|---|---|
| `port` | Local port (default 4517) |
| `coachReviews` | Ask the coach to review each Submit |
| `greetOnLaunch` | The coach greets you on the first launch of the day |
| `rememberChats` | The coach continues its last conversation (`claude --continue`). Restart gives a fresh chat |
| `model` | Model for the coach, passed as `--model`. `null` uses your account's default |
| `coachArgs` | Extra arguments for `claude`. The default keeps your global Claude Code hooks, skills, CLAUDE.md and MCP servers out of the coach |
| `useApiKeyFromEnv` | `false` (default) removes `ANTHROPIC_API_KEY` from the coach, so your subscription login is used |
| `scoring` | The constants behind score and mastery |

## Change the app

Use a separate Claude Code session started in `~/dsa-gym`, not in `gym/`, which is the coach.

```bash
cd ~/dsa-gym/app
npm run build   # server + client (an open app picks the new build up by itself)
npm test        # judge, CLI, server, coach (with a stub), launcher; uses a throwaway gym folder
```

The design system is [`app/design/DESIGN.md`](../app/design/DESIGN.md).
