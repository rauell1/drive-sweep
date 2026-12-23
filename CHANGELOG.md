# Changelog

All notable changes to DriveSweep are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

When you release, `scripts/bump_version.py` turns the **Unreleased** section into the new version, and the release workflow copies that section into the GitHub Release notes.

## [Unreleased]

## [0.10.0] - 2026-12-23

A line by line review of the whole app: the cleaning engine, the interface, the installer and the build. The look stays the same.

### Safety
- **Only recognised caches and temporary items are called Safe.** Before, any ordinary file, such as a song or a document outside your personal folders, was labelled Safe. Everything DriveSweep does not recognise now says **Review**, with the reason.
- **Permanent actions are confirmed twice.** Delete Forever, emptying the Recycle Bin, Docker cleanup and the WinSxS cleanup are refused by the cleaning engine itself unless you confirmed them in the window.
- **A duplicate group always keeps one copy.** The last remaining copy cannot be ticked, in any view.
- **Startup entries** can only be changed if they exist, and nothing is ever deleted.

### Privacy
- **The AI Advisor no longer sends your Windows account name.** Your user folder is sent as `%USERPROFILE%`. The advisor stays off until you turn it on.
- The privacy policy and the notes in the app now list exactly what the optional AI Advisor sends, and to whom. The earlier policy did not mention it.
- A saved AI key can be removed in Settings.

### Added
- **Startup Programs now lists everything Task Manager does:** 32 bit programs and the Startup folders were missing.
- **A selection bar** stays in view with the number of selected items, their size and the Clean button.
- **Works in small windows and at high display scaling.** The sidebar shrinks to icons, then to a menu, and tables, buttons and dialogs fit down to 480 pixels wide.
- `Shift+Enter` in the Command Palette asks the AI Advisor about the highlighted item.
- Loading, empty and error messages on every page, instead of blank panels or errors that went unseen.

### Changed
- **Smoother with big drives.** Pages load when you open them, long lists show more on request, progress checks wait for the previous answer, and searches start when you stop typing.
- **Finishing a scan no longer pulls you back to Overview** if you moved to another page while it ran.
- Quick Clean remembers what you ticked after a rescan. Only newly found Safe items are ticked for you.
- **Dev Projects** come only from the scan itself, not from guesses based on folder names.
- **Trends & Diff** no longer calls a folder new or removed when it was only too small to be in the saved list.
- Better contrast in the light theme, and full keyboard and screen reader support in every dialog. axe reports no WCAG 2.1 AA issues on the pages and dialogs checked, in either theme.
- About 100 more phrases translated into Spanish, French, German and Portuguese.

### Security and build
- Every Python, npm and GitHub Actions dependency is on its newest version. pywebview 6.2.1 or later is now required.
- CI also checks the interface's npm packages for known vulnerabilities, and a release waits for the interface checks. Dependabot now covers npm.
- `THIRD_PARTY_NOTICES.txt` includes the licenses of the interface components (React, Lucide, Tailwind CSS).
- Setup removes the previous version's interface files when it upgrades.

## [0.9.3] - 2026-12-14

### Added
- **Infinite treemap drill-down:** Zooming past the initial 4 directory levels now loads deeper subtrees on demand so you can explore any nested folder on your drive.
- **Find Any File search:** Added a paginated full-drive search sub-tab in Explorer & Bloat to filter every scanned file by filename, extension, minimum size in MB, category, or age.
- **Duplicate keep-strategy selector:** Choose whether to keep the newest copy, oldest copy, or shortest path per exact duplicate group before selecting extra copies.
- **Old Download Installers & Recycle Bin breakdown:** Restored the 14 / 30 / 90 day Old Download Installers card and per-drive Recycle Bin breakdown chips in System & RAM.
- **Crash recovery & diagnostics:** Added a React ErrorBoundary and global error listener that logs display errors locally, plus a **Clear Diagnostics Log** button in Settings.

### Changed
- **NVIDIA NIM AI Cleanup Advisor:** Replaced Google Gemini with NVIDIA NIM's free `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning` model by default (keeping local Ollama as the 100% offline option and Windows DPAPI encryption for saved keys).
- Updated `README.md` to document the v0.9 interface, treemap/sunburst, Dev Projects, Trends & Diff, Find Any File, Command Palette, and opt-in AI Advisor.

## [0.9.2] - 2026-12-10

### Fixed
- **Faster first view after a scan.** The disk map appears as soon as the scan finishes; dev projects, large files and the copy search load in the background instead of holding it up.
- **Copies and versions are more accurate.** Files that only share a name must now also be the same size to be listed. Several versions of one installer are still grouped, keeping the newest. The search no longer reads `node_modules` and similar build folders, and it runs without blocking the rest of the app.
- **Large Files and Folders cover the whole scan,** not just the top few levels.
- **Lighter startup.** The app asks for less at launch, and System & RAM refreshes only memory every 10 seconds instead of measuring every system folder again.
- **The low-disk reminder and scheduled cleanup settings save again.** The old slider in Settings looked like it worked but never saved.
- **No more sample text.** Some views showed made-up projects and savings before a scan; they now show real results or say that a scan is needed.

### Added
- **Bloat across all drives** is back in Explorer & Bloat, with Cancel, Refresh and "Select Likely Bloat".
- **Show in File Explorer** on file rows, **Stop** during a cleanup, **Cancel** for the exact duplicate search, and **Open Diagnostics Log** in Settings.
- **Before you start** notice on first launch, as in 0.8.

### Safety
- **Close App and Undo now ask first,** with what will happen and how much space is involved.
- **The AI Advisor key is encrypted** with Windows (DPAPI), so only your Windows account on this PC can read it. Keys saved by older versions are encrypted the next time settings are saved.

### Translations
- **The whole interface is translated again** into Spanish, French, German and Portuguese, including about 420 phrases added in 0.9, and messages from the cleaning engine are translated again.

### Accessibility
- **Readable small text in dark mode** (contrast raised to at least 4.5:1) and labels on every field and drop-down. axe reports no WCAG 2.1 AA issues on any page in either theme.

## [0.9.1] - 2026-12-10

### Fixed
- **PyWebView native bridge startup race:** Wait for `window.pywebview.api.get_app_info` to be attached before running startup queries so drives, Quick Clean, and System & RAM load reliably on launch without "method is not available" errors.
- **Quick Clean header and loading state:** Restored the always-visible Rescan button and added a scanning indicator while presets are measured.
- **Live System & RAM refresh:** Restored 10-second live RAM telemetry refresh while viewing the System & RAM tab, plus localized sidebar labels and refresh/admin feedback.

## [0.9.0] - 2026-12-10

### Added
- **Redesigned React + Tailwind interface:** Clean light and dark themes with tabular byte alignment, a `Ctrl+K` Command Palette, a floating **What-If Space Preview** staging bar, and a slide-over **Cleanup Preview & Safety Check** drawer.
- **Zoomable Squarified Treemap & Radial Sunburst:** Interactive disk map with click-to-zoom breadcrumbs, color-by Category / Age / Safety modes, and a minimum tile threshold filter.
- **Storage Trends & Scan-to-Scan Diffing:** Automatically captures compact local storage snapshots after drive scans and cleanups, plots usage over time, and diffs any two snapshots to highlight growing, new, reclaimed, and removed folders.
- **Dev Projects hub:** Groups software projects across scanned drives by manifest (`package.json`, `Cargo.toml`, `pyproject.toml`, `go.mod`, `build.gradle`), tracks project idle days and cache-to-source ratios, shows rebuild commands, and lets you select stale caches in one click.
- **Fuzzy / Versioned Duplicate detection:** Finds near-duplicates such as browser copies (`file (1).exe`), backup clones (`_copy`, `_backup`), and multi-version installers alongside exact SHA-256 duplicates.
- **Optional AI Cleanup Advisor (off by default):** Opt-in single-item safety verdicts and batch cleanup plans using your own Gemini API key or a 100% local Ollama instance, sending only path/size/age metadata.

## [0.8.7] - 2026-12-04

### Accessibility
- **Everything works from the keyboard.** Chart segments, file rows, folder group headers and the version badge can now be reached with Tab and opened with Enter or Space, and every focused item shows a visible outline. Group headers tell screen readers whether they are open or closed.
- **Dialogs behave properly.** Screen readers announce them by title, Tab stays inside the open dialog, the page behind cannot be reached until it closes, and focus returns to the button that opened it.
- **Every field and switch has a name.** Drop-down lists, on and off switches and selection boxes are now read out by screen readers in your chosen language, and the two sidebar sections have separate names.
- **Easier to read.** Coloured text (sizes, badges, warnings) and grey hint text meet the WCAG 2.1 AA contrast level in both the dark and light themes.
- **Works at high display scaling.** At 200% scaling or in a narrow window, the page header stacks its search box and buttons instead of pushing them off screen.

## [0.8.6] - 2026-12-04

### Changed
- **All-Drives Bloat no longer scans every drive each time DriveSweep starts.** It runs only when you open **Bloat & Large Files** (or click Refresh), never at startup or during other scans. Results are saved, so they appear at once next time with when they were found; saved results older than six hours are refreshed quietly in the background at low disk and processor priority, so the scan gives way to whatever you are doing. Files deleted since the last scan are left out.
- README screenshots show the current app, including the new **System & RAM** page.
- GitHub Actions used by the build updated to their latest versions.

## [0.8.5] - 2026-12-04

### Security
- **Close App** now asks first, then asks the app to close the way its X button does, so it can offer to save your work. Before, one click ended the app immediately and unsaved work was lost. DriveSweep never force-kills an app, only closes apps running under your own account (never Windows services or other accounts), and tells you when an app did not close all the way. The app's engine also refuses to close anything without that confirmation.
- Startup Programs rejects malformed entries instead of treating them as system-wide entries.

### Fixed
- Messages from the new bloat and RAM tools, and a few update status messages, are now translated into Spanish, French, German and Portuguese.
- The Likely Bloat check gives the same result for Windows paths on every platform (the unit tests failed outside Windows).

### Changed
- **Boost RAM is replaced by "What's using my memory".** Forcing memory out of apps and clearing Windows' cache freed memory only for a moment, then made apps slower while they loaded it back. **System & RAM** now shows instead:
  - how memory splits into In use, Cached and Free, and how much apps have reserved against the limit;
  - a plain verdict (fine, busy or running low) with advice;
  - the apps using the most memory, measured like Task Manager's Memory column so memory shared between a program's processes is no longer counted several times.

  It updates every 10 seconds while open. The Boost RAM buttons are gone from System & RAM and Quick Clean.
- README, privacy policy, contributing guide and the real PC test checklist now cover Bloat & Large Files and System & RAM.

## [0.8.4] - 2026-12-04

### Fixed
- Fixed **All-Drives Bloat** stalling at `Verifying duplicate hashes... 88%` on large files or cloud-mounted drives by using a fast 3-point BLAKE2b fingerprint for files over 32 MB, deduplicating drives that share the same volume serial number, bounding the duplicate phase to 12 seconds (largest groups first), and updating live progress from `75%` to `99%`.
- Updated sidebar navigation translations so **Bloat & Large Files** and **System & RAM** display their unified names instead of the old labels.

### Changed
- Polished UI visuals: removed harsh mouse-click focus outlines (`:focus-visible` only), refined active sidebar pill styling, improved segmented tab contrast, added subtle card elevation, smooth row hovers, and gradient accents on the RAM Optimizer hero card.

## [0.8.3] - 2026-12-04

### Changed
- Merged **All-Drives Bloat** and **Large Files & Folders** into a single **Bloat & Large Files** workspace with `All-Drives Bloat`, `Large Files`, and `Large Folders` views.
- Merged **RAM & Startup** and **Windows Tools** into a single **System & RAM** workspace, and added a 1-click **Boost RAM** button to the **Quick Clean** toolbar.
- All-Drives Bloat now automatically starts in the background whenever any scan runs (Quick Clean, Large Files, or Drive Scanner) so cross-drive bloat results and sidebar counts stay up to date.

## [0.8.2] - 2026-12-04

### Added
- **All-Drives Bloat** tab: scans every local fixed drive for leftover installers and disk images, temporary/dump/partial-download files, stale dev & build caches (`node_modules`, `.venv`, `target`, `__pycache__`, etc.), and cross-drive exact duplicates while protecting one copy.
- **Likely Bloat vs. Personal / Media** classification in **Large Files & Folders** with a type filter and 1-click **Select Likely Bloat** button.
- **RAM & Startup Optimizer** tab: live physical RAM and pagefile telemetry, 1-click **Boost RAM Now** (safe working-set trim + elevated Standby List purge), grouped top memory-using apps with safe **Close App**, and a Windows **Startup Programs** enable/disable manager.

## [0.8.1] - 2026-11-20

### Added
- **Undo** next to each earlier Recycle Bin cleanup in the Cleanup Log, not only the most recent one, while its files are still in the Recycle Bin.
- A "Suggest a cleanup location" issue form, to collect app caches that Quick Clean does not find yet.

### Fixed
- Undo now finds items when a cleaned folder's path was written in short form (such as `C:\Users\JOHNSM~1\AppData\Local\Temp`), which is common for the TEMP folder.
- The scheduled cleanup notification and the headings in exported CSV lists now use the language chosen in Settings. JSON exports stay in English for programs.

### Changed
- Undo and scheduled cleanup are now tested against the real Windows Recycle Bin on every pull request.

## [0.8.0] - 2026-11-20

### Added
- **Undo Last Cleanup** in the Cleanup Log puts the files from your most recent Recycle Bin cleanup back in their original folders. It restores only what that cleanup moved, never overwrites a file that exists again, and asks first. The Cleanup Complete window points to it.
- **Export List (CSV or JSON)** in **Review Selected** saves exactly what a cleanup would remove, without deleting anything.
- **Scheduled cleanup of Safe items** (off by default): on the same schedule as the low-disk reminder, the Quick Clean items marked Safe and recommended can go to the Recycle Bin automatically. Always Keep items, items whose app is running, Caution items and custom folders are skipped, and each run can be undone from the Cleanup Log.
- README screenshots and demo refreshed for 0.8.0.
- winget: a ready to submit folder for 0.7.6 and steps for submitting again after a closed pull request.

### Changed
- Messages from the app's engine are now translated too: update and Windows Tools errors, safety explanations on hover, cleanup item notes and Cleanup Log entries. Paths, numbers and file names inside them stay as they are.
- The lifetime space freed total no longer counts the same files twice: emptying the Recycle Bin is listed in the Cleanup Log but not added again, and an undo subtracts what it restored. Existing logs are recalculated the same way.

## [0.7.6] - 2026-11-18

### Security
- **Empty Recycle Bin** now always asks first. It shows how many items and how much space will go, and says that it also removes files you deleted earlier and cannot be undone. This applies to the button in **Cleanup Complete** and the one in **Windows Tools**. The app's backend also refuses to empty the Recycle Bin without that confirmation.

### Fixed
- Messages added in 0.7.3 to 0.7.5 are now translated into Spanish, French, German and Portuguese: the running apps tip, the Recycle Bin messages and the locked file notices in the cleanup summary. A few older button labels ("Copied", "Enabling...") are translated too.
- Emptying the Recycle Bin from **Cleanup Complete** now updates the space freed counter, like the button in **Windows Tools**.
- A test now flags interface text that skips translation.

## [0.7.5] - 2026-11-17

### Fixed
- Fixed table layout clipping on the right edge (`Keep` / `Open Folder` buttons, `Size`, and `Space` columns) when displaying long unbroken filenames in **Large Files & Folders** and **Drive Scanner** by using `table-layout: fixed`, proper word wrapping on item names, and single-line badges/sizes.

## [0.7.4] - 2026-11-17

### Added
- Added a 1-click **Empty Recycle Bin** button directly inside the **Cleanup Complete** modal so users can free disk space permanently right after reviewing Recycle Bin cleanup results.
- Added a running-app tip inside the cleanup confirmation modal when selected caches belong to currently open apps (such as Chrome or Docker Desktop).

### Fixed
- Fixed `[Errno 2]` fallback errors when a partial Recycle Bin batch already moved some files before hitting a locked file, and only batched files (not heavy cache subfolders) for faster, smoother deletion.
- Added friendly wording for `WinError 161` active cache path errors and wrapped long paths cleanly inside modal notices to remove horizontal scrollbars.

## [0.7.3] - 2026-11-17

### Fixed
- Batched Windows Recycle Bin cleanup for folder contents (`AppData\Local\Temp`, `SoftwareDistribution\Download`, `Logs`) so large temp folders clean much faster with live sub-item progress updates instead of appearing paused.
- Replaced raw Windows lock error arrays (`WinError 5` / `WinError 32`) with plain-English locked-file notices in a calmer cleanup summary box.

## [0.7.2] - 2026-11-17

### Added
- The whole interface is now available in Spanish, French, German and Portuguese, with proper accents and one consistent tone. This includes buttons, menus, messages, tooltips and the names and notes of cleanup items.
- Screenshots and a short demo in the README, and a social preview image for links to the repository.
- A step by step checklist for testing updates on a real PC, including the automatic rollback.

### Fixed
- Toolbar buttons such as **Re-scan**, **+ Add Custom Folder** and **Restart as Admin** no longer wrap onto two lines.
- Category names in the **Space by Category** chart are no longer cut off; long names wrap, and the list moves below the chart when space is tight.
- Counts such as "1 item selected" now use the correct singular or plural form.

## [0.7.1] - 2026-11-17

### Added
- Automatic rollback after an in place update: if the new portable or folder version does not open, the previous version is restored and started again.
- Every pull request now builds the app, checks that the built files start, installs and uninstalls Setup silently, and uploads a test build.
- One command version bumps (`scripts/bump_version.py`) and this changelog, which now feeds the release notes.
- Translations of the first run notice, the new warnings and the update descriptions into Spanish, French, German and Portuguese.
- Security policy, contributing guide, code of conduct, issue and pull request templates, and CodeQL code scanning.

### Changed
- GitHub Actions updated to their latest major versions (checkout, upload artifact, release, Azure signing), still pinned by commit.
- Python dependencies are refreshed weekly by a workflow that tests the new versions before opening a pull request.
- Installed apps now shows the name "DriveSweep" without a version number, so winget and upgrades match it reliably.
- Confirmed working on Windows 11 on ARM (the x64 build runs through Windows' built in emulation); checked automatically on every pull request.

## [0.7.0] - 2026-11-16

### Added
- Updates now replace the copy you run: Setup for installed copies, `DriveSweep.exe` in place for the portable version, and the program files in place for the zip folder version, each verified before the swap.
- First run notice with the disclaimer; update checks are now opt in.
- Privacy policy, third party license notices, and a Limits section explaining when the Recycle Bin cannot protect a file.
- Build provenance attestation and a software bill of materials with every release.

### Security
- Cleanup never follows folder links (junctions, symbolic links, mount points); deleting a link removes only the link.
- The Always Keep list is enforced by the cleanup engine itself, and the Users folder, other accounts and the ProgramData folder are protected.
- Fixed a command injection in Shrink Disk; the updater only accepts official, newer release downloads and verifies the file again right before it runs.
- The app runs as a standard user and asks for Administrator rights only when needed.
- Content Security Policy for the interface, quote safe HTML escaping, and formula safe CSV export.

### Changed
- Release pipeline signs in the right order (when signing is configured), pins every action by commit and installs only hash locked dependencies.

## [0.6.0] - 2026-11-16
- Interactive drill downs, duplicate keep rules, Windows.old cleanup and a lifetime space freed counter.

## [0.5.0] - 2026-11-16
- Plain English guidance throughout, one click Windows workflows and Windows 11 polish.

## [0.4.0] - 2026-11-15
- Interface design sweep and a full page Windows Space and Tools workspace.

## 0.3.0 to 0.3.9 - 2026-11-15
- Duplicate finder, fast NTFS MFT scanning, Windows tools, custom cleanup folders, low disk reminders and five languages (0.3.0).
- Diagnostics log, end to end UI tests and winget manifests (0.3.1); Explorer layout and stability fixes (0.3.2); faster, smoother updates (0.3.3, 0.3.4).
- Calmer interface, Known Folders and OneDrive safety, opt in Large Files and Folders, a segmented storage bar, Cleanup Log entries for system cleanups, and support for fragmented NTFS file tables (0.3.5 to 0.3.9).

## 0.2.0 to 0.2.8 - 2026-11-15
- First public release with Administrator mode and CI (0.2.0), then local only privacy guarantees, a SHA-256 verified updater, wider cache detection and interface polish.

[Unreleased]: https://github.com/rauell1/drive-sweep/compare/v0.10.0...HEAD
[0.10.0]: https://github.com/rauell1/drive-sweep/compare/v0.9.3...v0.10.0
[0.9.3]: https://github.com/rauell1/drive-sweep/compare/v0.9.2...v0.9.3
[0.9.2]: https://github.com/rauell1/drive-sweep/compare/v0.9.1...v0.9.2
[0.9.1]: https://github.com/rauell1/drive-sweep/compare/v0.9.0...v0.9.1
[0.9.0]: https://github.com/rauell1/drive-sweep/compare/v0.8.7...v0.9.0
[0.8.7]: https://github.com/rauell1/drive-sweep/compare/v0.8.6...v0.8.7
[0.8.6]: https://github.com/rauell1/drive-sweep/compare/v0.8.5...v0.8.6
[0.8.5]: https://github.com/rauell1/drive-sweep/compare/v0.8.4...v0.8.5
[0.8.4]: https://github.com/rauell1/drive-sweep/compare/v0.8.3...v0.8.4
[0.8.3]: https://github.com/rauell1/drive-sweep/compare/v0.8.2...v0.8.3
[0.8.2]: https://github.com/rauell1/drive-sweep/compare/v0.8.1...v0.8.2
[0.8.1]: https://github.com/rauell1/drive-sweep/compare/v0.8.0...v0.8.1
[0.8.0]: https://github.com/rauell1/drive-sweep/compare/v0.7.6...v0.8.0
[0.7.6]: https://github.com/rauell1/drive-sweep/compare/v0.7.5...v0.7.6
[0.7.5]: https://github.com/rauell1/drive-sweep/compare/v0.7.4...v0.7.5
[0.7.4]: https://github.com/rauell1/drive-sweep/compare/v0.7.3...v0.7.4
[0.7.3]: https://github.com/rauell1/drive-sweep/compare/v0.7.2...v0.7.3
[0.7.2]: https://github.com/rauell1/drive-sweep/compare/v0.7.1...v0.7.2
[0.7.1]: https://github.com/rauell1/drive-sweep/compare/v0.7.0...v0.7.1
[0.7.0]: https://github.com/rauell1/drive-sweep/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/rauell1/drive-sweep/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/rauell1/drive-sweep/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/rauell1/drive-sweep/compare/v0.3.9...v0.4.0
