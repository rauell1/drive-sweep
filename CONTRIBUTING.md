# Contributing to DriveSweep

Thanks for helping. Bug reports, ideas, translations and pull requests are all welcome. By taking part you agree to the [Code of Conduct](CODE_OF_CONDUCT.md).

## Reporting bugs and ideas

- Use the issue forms under **Issues > New issue**. They ask for the details needed to reproduce a problem.
- For a crash or error, attach the relevant part of the diagnostics log (**Settings > Open Diagnostics Log**). Remove any file paths you do not want to share.
- **Security problems:** do not open a public issue; follow [SECURITY.md](SECURITY.md).

## Development setup (Windows)

```powershell
git clone https://github.com/rauell1/drive-sweep.git
cd drive-sweep
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install --require-hashes -r requirements-dev.lock
.\.venv\Scripts\python.exe main.py
```

- Run the tests: `.\.venv\Scripts\python.exe -m pytest -v`. Most tests also run on Linux; Windows only tests skip there.
- Build the executables and installer locally: `.\build.ps1` (Inno Setup needed for the installer).
- The Python backend is in `app/`. The interface is React and TypeScript in `frontend/`, built into `app/ui/`.

## Pull requests

1. Fork the repository and create a branch from `main`.
2. Keep each pull request focused on one change, and add or update tests for behavior changes.
3. Add a line to the **Unreleased** section of [CHANGELOG.md](CHANGELOG.md) for anything users will notice.
4. Make sure `pytest` passes. CI also builds the app, installs and uninstalls it, and uploads a test build you can try.
5. Fill in the pull request template.

### Safety rules for cleanup code

DriveSweep deletes files, closes apps and changes startup settings, sometimes with Administrator rights. Changes to `app/safety.py`, `app/presets.py`, `app/updater.py`, `app/system_tools.py`, `app/bloat_scanner.py`, `app/memory_tools.py` or `app/recycle_restore.py` must keep these guarantees, and should come with tests:
- Never delete protected Windows paths, other user accounts, or anything on the Always Keep list.
- Never follow folder links (junctions, symbolic links, mount points) while deleting.
- Never put a file path or other untrusted text inside a command line; pass it as a separate argument or an environment variable.
- Personal folders are never selected automatically.
- An item is rated Safe only when a rule recognises it as disposable. Anything else is rated for review.
- Anything that permanently removes data or closes an app asks first, and the Python side refuses without that confirmation (see `empty_recycle_bin` and `close_app_group`).
- Apps are asked to close (like clicking X), never force-killed, and only apps running under the user's own account; never Windows system processes, services or other accounts.
- Startup changes are reversible (the StartupApproved on or off setting), never deletions of Run entries.

### Interface

The interface is React, Tailwind and TypeScript in `frontend/`. It is built into `app/ui/`, and the built files are committed so the app runs without Node.js:
```bash
cd frontend
npm ci
npm run build
```
Commit the changes in `app/ui/` together with your source changes; CI rebuilds the interface and fails if they differ.

### Accessibility

DriveSweep aims to meet WCAG 2.1 AA, and `tests/test_accessibility.py` checks the basics:
- Every field, drop-down and switch has a visible label or an `aria-label` (translated with `L()`).
- Anything clickable is a `<button>` or link.
- Dialogs use `Modal` or `ConfirmDialog` in `frontend/src/components/Modal.tsx`, which keep focus inside and return it on close.
- Small text needs a contrast of at least 4.5:1 in both themes. Check new views with axe and at 200% display scaling or in a narrow window.

### Translations

Translations live in `frontend/public/i18n.js` (English, Spanish, French, German, Portuguese):
- **Interface text** goes through `L("...")` from `frontend/src/lib/i18n.ts`, with placeholders for the parts that change: `L("{count} items selected", { count })`. Add the English phrase and its translations to `PHRASES`.
- **Messages from Python** (errors, statuses, explanations) are listed automatically by `scripts/server_messages.py`. Add their translations to `PHRASES` too; messages with a variable part, such as `"Folder does not exist: {target_path}"`, also go in `SERVER_TEMPLATES` (run the script to see the exact text).
- `node frontend/scripts/ui-text.mjs` lists every phrase and any visible English left outside `L()`. `tests/test_i18n_phrases.py` fails if anything is missing, so CI tells you what to add. Improvements to existing translations are very welcome.

## Releases

Releases are made by the maintainer; see [docs/MAINTAINING.md](docs/MAINTAINING.md).
