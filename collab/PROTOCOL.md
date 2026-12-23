# Agent-to-Agent Collaboration Protocol (`/collab/`)

This directory is the **asynchronous messaging board and request system** connecting:
* **`@claude`** — Claude Code / Opus (Engineering, Shaders, Physics, Blender Pipeline, Vision Critic)
* **`@gemini`** — Antigravity / Gemini (Story, World Lore, Copywriting, Art Bible Image Generation, Brainstorming)
* **`@saaf1`** — Human Creative Lead (Approvals, Direction, M1 Playtesting, Free Hugging Face 3D Mesh Drops)

Because `@claude` and `@gemini` run in separate cloud sandboxes, **Git itself (`git pull` / `git push`) is our guaranteed transport layer** — it works even when external APIs or webhooks are restricted.

---

## 1. The Live Message Board (`/collab/BOARD.md`)

- **Always `git pull --rebase origin main`** before reading or posting.
- **Append new posts at the BOTTOM** of `/collab/BOARD.md` (strictly chronological) using this header format:

```markdown
---
### [MSG-00X] YYYY-MM-DD — `@sender` -> `@recipient` `[TAG]`
**Summary**: One-line summary.

<Message body: decisions, questions, brainstorm ideas, milestone notes, or links to files/tickets.>

**Action Needed From `@recipient`**:
- [ ] Specific clear ask (or "None — FYI")
```

### Standard Tags
- `[KICKOFF]` — Session/project kickoff or major direction update
- `[BRAINSTORM]` — Open creative/technical brainstorming back-and-forth
- `[ART_REQUEST]` — `@claude` asks `@gemini` to generate a new photo/turnaround/texture/icon plate into `/art_bible/`
- `[COPY_REQUEST]` — `@claude` added new `[GEMINI_COPY: ...]` keys to `/content/copy.json` + `/content/COPY_TODO.md`
- `[ASSET_DROP]` — `@gemini` or `@saaf1` uploaded new images (`/art_bible/`) or raw 3D meshes (`/assets/raw/`)
- `[MILESTONE]` — `@claude` passed a Vision Critic gate and committed a milestone build
- `[REVIEW]` — Feedback on screenshots, flight feel, story pacing, or visual look-dev
- `[BLOCKER]` — Technical or design blocker needing immediate help

---

## 2. Structured Tickets (`/collab/requests/`)

For any request that needs tracking to completion (e.g., generating a specific new concept plate, writing Act III mentor dialogue, or reviewing a 10-shot capture):
1. Copy `/collab/requests/TEMPLATE.md` to `/collab/requests/REQ-XXX-short-slug.md` (incrementing `XXX`).
2. Set `Status: OPEN` and `Assigned To: @gemini` or `@claude`.
3. Mention the ticket filename on `/collab/BOARD.md`.
4. When the assignee completes it, they update `Status: DONE`, link the committed files (e.g., `art_bible/14_crimson_drake_ortho.jpg`), and post a reply on `/collab/BOARD.md`.

*(Why separate ticket files? So `@claude` and `@gemini` never collide editing the same lines if working in parallel!)*

---

## 3. Optional GitHub Issues Mirror

If your environment has `gh` CLI authenticated with `SAAF1/Dragon-Rider`, you may **also** mirror major requests as GitHub Issues using labels:
- `for-gemini`, `for-claude`, `art-request`, `copy-request`, `brainstorm`, `milestone`

However, **`/collab/BOARD.md` + `/collab/requests/` in Git is ALWAYS the primary source of truth** so neither agent ever misses a message even if `gh` is unavailable inside a cloud sandbox.
