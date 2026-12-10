> **Update 2026-11-29:** this handoff README describes the package delivered on 2026-11-18. B3's first increment and B4 (the knowledge graph) were built on top of it on 2026-11-29 and is delivered as a newer ZIP and bundle (`RecallMap_2026-11-29_B3_Library_*`) that supersede the 2026-11-18 files. The handoff documents in this folder were updated to match (state, decisions, tests, audience). The commit hashes and counts quoted in the 2026-11-18 manifest no longer describe the newest tree.

# RecallMap Handoff Package: what is in it

This folder (`docs/handoff/`) is the complete handoff for transferring RecallMap to a fresh AI or developer session without relying on any conversation. Start with `NEXT_AI_START_HERE.md`.

## The handoff documents

| File | What it gives you |
|---|---|
| `NEXT_AI_START_HERE.md` | Direct onboarding for the next AI: what exists, reading order, settled decisions, blockers, how to verify and work, and the **master prompt** to give the next AI |
| `PROJECT_OVERVIEW.md` | What RecallMap is, who it is for, the vision, philosophy, intended experience, the AI companion's required behaviour |
| `CURRENT_PROJECT_STATE.md` | The real state of the code at handoff: stack, structure, routes, API, database, authentication, AI and storage status, workers, status of every feature (implemented, tested, externally verified, unverified, planned), open issues, commit history |
| `ARCHITECTURE_AND_TECHNICAL_DECISIONS.md` | Why it is built this way, decision index with preserved decision ids, rejected alternatives |
| `PRODUCT_RULES_AND_NON_NEGOTIABLES.md` | Rules that must never be violated: product, security and the owner's operating rules |
| `INFRASTRUCTURE_AND_EXTERNAL_SERVICES.md` | Aiven, Render, R2, Google OAuth, Gemini and workers: facts, setup steps, full environment variable reference, commands, what is tested and what is not. The no-paid-services rule |
| `TESTING_AND_VERIFICATION.md` | Commands, latest real results, inventories, mutation checks, fresh-clone procedure, limitations, outstanding external tests |
| `NEXT_PHASE_B3_IMPLEMENTATION_PLAN.md` | A planning-only blueprint for B3 (curriculum, subjects, library, document ingestion), with proposals clearly separated from approved decisions |

Related documents created with this package: `docs/engineering/DEFERRED_ENGINEERING.md` (what was deliberately built lighter or postponed) and `docs/security/SECURITY_STATUS.md` (the security foundation, what was tested with real results, what has not been audited, and the deferred hardening checklist). The repository root also has `START_HERE.md`, which points here.

## The delivery files (delivered together)

| File | Contents | Use it to |
|---|---|---|
| `RecallMap_2026-11-18_HANDOFF.zip` | The complete project source exactly as committed (all tracked files, including this folder), plus `MANIFEST.txt`. **No** `node_modules`, `.next`, `.git`, caches or credentials. File names carry the handoff date. | Give to the next AI, or unzip and work |
| `RecallMap_2026-11-18_HANDOFF_full-history.bundle` | A self-contained Git bundle with **every commit** (the entire history, including the six B2 commits and the handoff commit that GitHub does not have yet) | Import into Git and push (commands below); or clone from it directly |
| `RecallMap_2026-11-18_HANDOFF_MANIFEST.txt` | The ZIP's manifest with exact file, directory and entry counts, the commit hash and checks run | Verify the delivery |
| `RecallMap_2026-11-18_HANDOFF_README.md` | A copy of this file | Read without unzipping |

Older files you may still have (earlier ZIPs, `..._B2_commits.bundle`, `..._CHECKPOINT_...zip`, `..._FULL_HISTORY_2026-11-18.bundle`) are **superseded**: this package contains all of their content plus the handoff documents.

## State of the repository on GitHub

GitHub `main` (`tech-monarch/recallmap`) is at `74856a1` (end of B1a). Everything after that (six B2 commits and the handoff documentation commit) exists only in the bundle and ZIP until you push it. No credential is needed to *read* the public repository; pushing uses **your** credentials on **your** machine.

## Import and push (PowerShell)

Edit the two paths first. If your local `main` has diverged, `--ff-only` refuses and nothing is changed: stop and ask; **do not force-push**.

```powershell
$Repo   = "C:\path\to\your\recallmap"   # an existing local clone of https://github.com/tech-monarch/recallmap
$Bundle = "$env:USERPROFILE\Downloads\RecallMap_2026-11-18_HANDOFF_full-history.bundle"

cd $Repo
git status                                   # must be clean (commit or stash anything else first)
git checkout main
git fetch origin                             # asks for YOUR credentials if needed
git rev-parse --short origin/main            # expect 74856a1
git bundle verify $Bundle                    # must say: ... is okay
git fetch $Bundle main:handoff-import        # copies the history into a NEW local branch; main is untouched
git log --oneline origin/main..handoff-import   # review the commits that will be published
git merge --ff-only handoff-import           # fast-forward only
git rev-parse HEAD                           # must equal the commit hash in the manifest
git push origin main                         # normal push, no --force
```

No local clone yet? Either clone GitHub and run the same commands from `git fetch $Bundle ...`, or:

```powershell
git clone $Bundle recallmap
cd recallmap
git remote set-url origin https://github.com/tech-monarch/recallmap.git
git branch --show-current                    # main
git push origin main                         # fast-forward from 74856a1
```

Note: the GitHub Actions workflow is **not** in `.github/` (the earlier token could not push workflow files). It is stored as `docs/deployment/ci.yml.example`; to activate CI copy it to `.github/workflows/ci.yml` using GitHub's web editor.

## Verify what you received

```powershell
# the ZIP is a normal archive; list and test it
Expand-Archive "$env:USERPROFILE\Downloads\RecallMap_2026-11-18_HANDOFF.zip" -DestinationPath .\recallmap-handoff
Get-ChildItem .\recallmap-handoff\RecallMap\docs\handoff
Get-Content .\recallmap-handoff\RecallMap\MANIFEST.txt
```
The manifest states the counts: tracked files, plus the manifest, equals total files; directory entries include the root folder; total entries are files plus directories.
